// 地圖服務（車程、地點搜尋、短網址展開）。三種後端，同一套請求格式：
//  1. GAS 網頁（本程式放在 Google Apps Script 上）：google.script.run.api(req)
//  2. GAS 網址（VITE_ROUTES_PROXY_URL=https://script.google.com/macros/s/…/exec）
//  3. Cloudflare Worker（proxy/cloudflare-worker.js，Google Routes／Places API，需金鑰）
// 一律以 text/plain 送 JSON，GAS 才不會因跨網域預檢而失敗。
import type { TravelEntry } from '../types';
import { haversineKm } from './offline';
import { shoulderAdjust, timeFactor } from './traffic';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MatrixElement {
  originIndex: number;
  destinationIndex: number;
  durationSec: number | null;
  /** 不含路況的車程（有路況資料時才有） */
  staticSec?: number | null;
  distanceMeters?: number;
  /** 向 Google 查詢的時間 */
  queriedAt?: number;
}

export const ROUTES_PROXY_URL: string = (import.meta.env?.VITE_ROUTES_PROXY_URL as string | undefined) ?? '';
/** 選用：GAS 後端設定 TOKEN 時一併送出，降低網址外流被濫用的機會 */
const MAP_TOKEN: string = (import.meta.env?.VITE_MAP_TOKEN as string | undefined) ?? '';

type GasRun = {
  withSuccessHandler(f: (r: unknown) => void): GasRun;
  withFailureHandler(f: (e: unknown) => void): GasRun;
  api(req: string): void;
};
function gasRun(): GasRun | null {
  const g = (globalThis as unknown as { google?: { script?: { run?: GasRun } } }).google;
  return g?.script?.run ?? null;
}

/** 是否在 GAS 網頁裡執行 */
export function inGasPage(): boolean {
  return !!gasRun();
}

/** 是否有可用的地圖服務 */
export function mapServiceConfigured(): boolean {
  return !!gasRun() || !!ROUTES_PROXY_URL;
}

/** 後端是 GAS（內建 Maps 服務有每日額度，需省著用） */
export function isGasBackend(): boolean {
  return !!gasRun() || /script\.google(usercontent)?\.com/.test(ROUTES_PROXY_URL);
}

export function routesEnabled(): boolean {
  return mapServiceConfigured() && typeof navigator !== 'undefined' && navigator.onLine;
}

/** 呼叫地圖服務 */
export async function callMapService<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const req = JSON.stringify(MAP_TOKEN ? { ...body, token: MAP_TOKEN } : body);
  const run = gasRun();
  if (run) {
    return new Promise<T>((resolve, reject) => {
      run
        .withSuccessHandler((r) => {
          try {
            const v = typeof r === 'string' ? JSON.parse(r) : r;
            if (v && typeof v === 'object' && 'error' in v && !('places' in v)) reject(new Error(String(v.error)));
            else resolve(v as T);
          } catch (e) {
            reject(e);
          }
        })
        .withFailureHandler((e) => reject(e instanceof Error ? e : new Error(String(e))))
        .api(req);
    });
  }
  const res = await fetch(ROUTES_PROXY_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: req, signal });
  if (!res.ok) throw new Error(`地圖服務回應 ${res.status}`);
  return (await res.json()) as T;
}

function parseDuration(d: unknown): number | null {
  if (typeof d !== 'string') return null;
  const m = d.match(/^([\d.]+)s$/);
  return m ? parseFloat(m[1]) : null;
}

export async function computeRouteMatrix(
  origins: LatLng[],
  destinations: LatLng[],
  signal?: AbortSignal,
  /** 略過伺服器暫存，向 Google 重查 */
  fresh = false,
): Promise<MatrixElement[]> {
  const data = await callMapService<Array<Record<string, unknown>>>({ origins, destinations, ...(fresh ? { fresh: 1 } : {}) }, signal);
  if (!Array.isArray(data)) throw new Error('地圖服務回應格式錯誤');
  return data
    .filter((e) => e.condition === undefined || e.condition === 'ROUTE_EXISTS')
    .map((e) => ({
      originIndex: (e.originIndex as number) ?? 0,
      destinationIndex: (e.destinationIndex as number) ?? 0,
      durationSec: parseDuration(e.duration),
      staticSec: parseDuration(e.staticDuration),
      distanceMeters: e.distanceMeters as number | undefined,
      queriedAt: typeof e.at === 'number' ? e.at : undefined,
    }));
}

/** 一次請求最多查幾家醫院（GAS 逐筆查，拆小批並行較快） */
const CHUNK = 7;
/** 單批失敗重試次數與間隔 */
const RETRY_DELAYS = [1500, 4000];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 查一批，失敗自動重試；額度用完不重試 */
async function matrixWithRetry(origins: LatLng[], destinations: LatLng[], signal: AbortSignal, fresh: boolean): Promise<MatrixElement[]> {
  for (let i = 0; ; i++) {
    try {
      return await computeRouteMatrix(origins, destinations, signal, fresh);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (signal.aborted || /quota|too many|unauthorized/i.test(msg) || i >= RETRY_DELAYS.length) throw e;
      await sleep(RETRY_DELAYS[i]);
    }
  }
}

export interface TravelProgress {
  done: number;
  total: number;
}

/**
 * 一鍵查詢：現場 → 各醫院（回程沿用同一時間）、各分隊 → 現場。
 * 醫院拆成小批同時查（速度約快 3–4 倍），每批失敗自動重試；
 * 部分失敗時，成功的用即時、失敗的用離線估算（failed 列出），全部失敗才丟出例外。
 */
export async function fetchOnlineTravel(
  scene: LatLng,
  hospitals: { id: string; lat: number; lng: number }[],
  units: { id: string; lat: number; lng: number }[],
  fallback: Record<string, TravelEntry>,
  onProgress?: (p: TravelProgress) => void,
  fresh = false,
): Promise<{
  byHospital: Record<string, TravelEntry>;
  unitEta: Record<string, number>;
  failed: string[];
  failedUnits: string[];
  /** 實際向 Google 查詢的時間（多支手機共用伺服器暫存時，會早於現在） */
  queriedAt: number;
  /** 部分失敗的原因 */
  error?: string;
}> {
  // GAS 可能冷啟動，等候較久
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), isGasBackend() ? 90000 : 20000);
  try {
    const chunks: { start: number; list: typeof hospitals }[] = [];
    for (let i = 0; i < hospitals.length; i += CHUNK) chunks.push({ start: i, list: hospitals.slice(i, i + CHUNK) });
    let done = 0;
    onProgress?.({ done, total: hospitals.length });
    const goEls: MatrixElement[] = [];
    const errors: unknown[] = [];
    // 分隊 → 現場：同樣拆批並行；失敗不影響醫院車程
    const unitTask = Promise.all(
      Array.from({ length: Math.ceil(units.length / 10) }, (_, k) =>
        matrixWithRetry(units.slice(k * 10, k * 10 + 10), [scene], ctrl.signal, fresh)
          .then((els) => els.map((e) => ({ ...e, originIndex: e.originIndex + k * 10 })))
          .catch((e) => {
            errors.push(e);
            return [] as MatrixElement[];
          }),
      ),
    ).then((x) => x.flat());
    await Promise.all(
      chunks.map(async (c) => {
        try {
          const els = await matrixWithRetry([scene], c.list, ctrl.signal, fresh);
          els.forEach((e) => goEls.push({ ...e, destinationIndex: e.destinationIndex + c.start }));
        } catch (e) {
          errors.push(e);
        } finally {
          done += c.list.length;
          onProgress?.({ done, total: hospitals.length });
        }
      }),
    );
    const unitEls = await unitTask;
    if (!goEls.length && (hospitals.length || !unitEls.length)) throw errors[0] instanceof Error ? errors[0] : new Error(String(errors[0] ?? '地圖服務無回應'));
    const now = new Date();
    /** 救護車車程（秒→分）：有路況時長程延誤只計部分（走路肩）；無路況資料時依時段估 */
    const ambulanceMin = (e: MatrixElement, fallbackKm: number) => {
      const km = e.distanceMeters ? e.distanceMeters / 1000 : fallbackKm;
      if (e.durationSec == null) return null;
      if (e.staticSec != null) return shoulderAdjust(e.durationSec, e.staticSec, km) / 60;
      return (e.durationSec * timeFactor(km, now)) / 60;
    };
    const byHospital: Record<string, TravelEntry> = {};
    const failed: string[] = [];
    hospitals.forEach((h, i) => {
      const el = goEls.find((e) => e.destinationIndex === i);
      const fb = fallback[h.id];
      const go = el ? ambulanceMin(el, fb?.km ?? 15) : null;
      const km = el?.distanceMeters ? el.distanceMeters / 1000 : fb?.km;
      if (go == null) failed.push(h.id);
      byHospital[h.id] =
        go != null ? { go, back: go, source: 'online', km } : { go: fb?.go ?? 60, back: fb?.back ?? 60, source: 'offline', km: fb?.km };
    });
    const unitEta: Record<string, number> = {};
    units.forEach((u, k) => {
      const el = unitEls.find((e) => e.originIndex === k);
      const d = el ? ambulanceMin(el, haversineKm(u.lat, u.lng, scene.lat, scene.lng) * 1.35) : null;
      if (d != null) unitEta[u.id] = d;
    });
    // 伺服器暫存最長 6 小時；差距更大代表手機時鐘不準，改用手機時間，避免誤判過期而一直重查
    const ats = [...goEls, ...unitEls].map((e) => e.queriedAt).filter((x): x is number => x !== undefined && now.getTime() - x < 7 * 3600000);
    return {
      byHospital,
      unitEta,
      failed,
      failedUnits: units.filter((u) => unitEta[u.id] === undefined).map((u) => u.id),
      queriedAt: ats.length ? Math.min(now.getTime(), ...ats) : now.getTime(),
      error: errors.length ? String((errors[0] as Error)?.message ?? errors[0]) : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 預先喚醒 GAS（冷啟動約數秒），讓之後按「計算車程」更快 */
export function warmUpMapService(): void {
  if (!mapServiceConfigured()) return;
  void callMapService({ ping: 1 }).catch(() => undefined);
}

/** 地址 → 座標（經代理呼叫 Google Geocoding） */
export async function geocodeAddress(address: string): Promise<{ lat: number; lng: number; label: string } | null> {
  const r = await callMapService<{ lat?: number; lng?: number; label?: string; error?: string }>({ address });
  return r.lat !== undefined && r.lng !== undefined ? { lat: r.lat, lng: r.lng, label: r.label ?? address } : null;
}

/** Google 地圖短網址展開 */
export async function resolveShortLink(url: string): Promise<string> {
  const r = await callMapService<{ url: string }>({ resolve: url });
  return r.url;
}

export interface PlaceHit {
  name: string;
  address: string;
  lat: number;
  lng: number;
  /** 只對到鄉鎮等概略位置（未找到該地標本身） */
  approximate?: boolean;
}

/** 店家、地標、地址搜尋（經代理呼叫 Google Places Text Search），回傳最多 5 個候選 */
export async function searchPlaces(query: string): Promise<PlaceHit[]> {
  const r = await callMapService<{ places?: PlaceHit[] }>({ search: query });
  return r.places ?? [];
}
