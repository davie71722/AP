// 化災危害範圍：初始隔離區（圓）與下風防護區（ERG 正方形，外洩點在上風邊中點）。
// 距離數值一律由外部給（WindLine 判讀 ERG，或人工輸入 ERG 原文），本檔只做幾何與警示。
import { POINT_KINDS, type Hazmat, type Incident, type PointKind } from '../types';

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
export type LatLng = [number, number];

/** 自某點依方位角前進若干公尺 */
export function destination([lat, lng]: LatLng, bearing: number, m: number): LatLng {
  const d = m / R;
  const b = rad(bearing);
  const p = rad(lat);
  const q = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b));
  const l = rad(lng) + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q));
  return [deg(q), ((deg(l) + 540) % 360) - 180];
}

export const circleRing = (c: LatLng, m: number, n = 72): LatLng[] =>
  Array.from({ length: n }, (_, i) => destination(c, (i * 360) / n, m));

/** ERG 下風防護區：邊長等於下風距離的正方形，外洩點位於上風邊中點 */
export function downwindSquare(src: LatLng, windFrom: number, m: number): LatLng[] {
  const to = (windFrom + 180) % 360;
  const a = destination(src, to - 90, m / 2);
  const b = destination(src, to + 90, m / 2);
  return [a, destination(a, to, m), destination(b, to, m), b];
}

export function pointInRing([y, x]: LatLng, ring: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i];
    const [d, e] = ring[j];
    if (a > y !== d > y && x < ((e - b) * (y - a)) / (d - a) + b) inside = !inside;
  }
  return inside;
}

const DIRS = ['北', '北北東', '東北', '東北東', '東', '東南東', '東南', '南南東', '南', '南南西', '西南', '西南西', '西', '西北西', '西北', '北北西'];
/** 風向度數 → 中文（風從哪裡來） */
export const dirName = (d: number) => DIRS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];

export const fmtM = (m?: number | null, plus?: boolean) =>
  m == null ? '—' : (m >= 1000 ? `${+(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`) + (plus ? '＋' : '');

export interface HazardZones {
  /** 初始隔離區（圓） */
  iso: LatLng[] | null;
  /** 下風防護區；風向未知時以整圓表示 */
  down: LatLng[] | null;
  /** 下風區是否因風向未知而以整圓表示 */
  allRound: boolean;
}

/** 依事故地點、距離與風向算出範圍；沒有地點或距離就回傳 null */
export function hazardZones(loc: { lat: number; lng: number } | null | undefined, hz: Hazmat | undefined): HazardZones {
  const out: HazardZones = { iso: null, down: null, allRound: false };
  if (!loc || !hz) return out;
  const at: LatLng = [loc.lat, loc.lng];
  if (hz.isoM) out.iso = circleRing(at, hz.isoM);
  if (hz.downM) {
    const from = hz.wind?.from;
    out.allRound = from === undefined;
    out.down = from === undefined ? circleRing(at, hz.downM) : downwindSquare(at, from, hz.downM);
  }
  return out;
}

export type ZoneKind = 'iso' | 'down';
export const ZONE_NAME: Record<ZoneKind, string> = { iso: '初始隔離區', down: '下風防護區' };

export interface PointRisk {
  kind: PointKind;
  name: string;
  icon: string;
  zone: ZoneKind;
}

/** 哪些動線點位落在危害範圍內（隔離區優先） */
export function pointsAtRisk(incident: Pick<Incident, 'location' | 'points' | 'hazmat'>): PointRisk[] {
  const z = hazardZones(incident.location, incident.hazmat);
  if (!z.iso && !z.down) return [];
  const out: PointRisk[] = [];
  for (const k of POINT_KINDS) {
    const pt = incident.points?.[k.id];
    if (!pt) continue;
    const at: LatLng = [pt.lat, pt.lng];
    const zone: ZoneKind | null = z.iso && pointInRing(at, z.iso) ? 'iso' : z.down && pointInRing(at, z.down) ? 'down' : null;
    if (zone) out.push({ kind: k.id, name: k.name, icon: k.icon, zone });
  }
  return out;
}

/** 危害範圍摘要（回報、通報醫院用） */
export function hazardText(hz: Hazmat | undefined): string {
  if (!hz?.isoM && !hz?.downM) return '';
  const w = hz?.wind;
  return [
    hz.isoM && `隔離 ${fmtM(hz.isoM)}`,
    hz.downM && `下風 ${fmtM(hz.downM, hz.plus)}`,
    w && `${dirName(w.from)}風 ${Math.round(w.from)}°${w.speed != null ? ` ${w.speed} m/s` : ''}`,
    hz.basis,
  ]
    .filter(Boolean)
    .join('｜');
}
