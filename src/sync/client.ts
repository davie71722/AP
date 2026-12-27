// 交接 QR Code 與多人即時同步（GAS 後端；每 3 秒同步一次，本機修改後 0.4 秒內送出）
import { redactForView } from './redact';
import { create } from 'zustand';
import { callMapService, inGasPage, mapServiceConfigured } from '../travel/routes';
import { offlineTravelState } from '../travel';
import { isEditing, locKey, noteRemote, setReadOnly, useStore } from '../store/store';
import { patientLabel } from '../types';
import { deriveUsed } from '../engine/actions';
import { audit, operatorIdh, operatorName, reenterName, useConsent } from '../security/consent';
import { isDuplicateName, nameTaken, operatorLabel, withOperator, type Operators } from './operators';
import { alignVehicles } from './merge';
import { INCIDENT_FIELDS, applyChanges, dedupeLabels, emptyWire, hasChanges, Tracker, type Changes, type Shared, type Wire } from './wire';

export type Role = 'edit' | 'view';

interface SyncState {
  room: string | null;
  key: string | null;
  role: Role | null;
  url: string;
  keys: { editKey?: string; viewKey?: string };
  lastOk: number | null;
  error: string | null;
  busy: boolean;
  /** 尚未送出的本機修改筆數（R4） */
  pending: number;
  /** 派車衝突說明（D17），顯示到使用者關閉 */
  conflicts: string[];
  /** 加入時被擋下的姓名（同名、員編不同）；空字串＝沒有 */
  blocked: string;
  /** 共享被伺服器中斷（失效或交接碼錯誤）：其他人看不到之後的修改 */
  lost: boolean;
}

export const useSync = create<SyncState>(() => ({
  room: null,
  key: null,
  role: null,
  url: '',
  keys: {},
  lastOk: null,
  error: null,
  busy: false,
  pending: 0,
  conflicts: [],
  blocked: '',
  lost: false,
}));

const SAVE_KEY = 'zhuxian-mci-sync';
/** 尚未送到伺服器的本機修改（重開或當機後仍要送出） */
const PENDING_KEY = 'zhuxian-mci-sync-pending';
const POLL_MS = 3000;

function deviceId(): string {
  try {
    let d = localStorage.getItem('zhuxian-mci-device');
    if (!d) {
      d = Math.random().toString(36).slice(2, 10);
      localStorage.setItem('zhuxian-mci-device', d);
    }
    return d;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

let tracker = new Tracker(deviceId());
let server: Wire = emptyWire();
let rev = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let kick: ReturnType<typeof setTimeout> | null = null;
let running = false;
/** 重開後尚未和伺服器對齊：先合併再同步 */
let needResume = false;
/** 正在寫入他人的修改（不算本機未送出） */
let applyingRemote = false;
let pendingKeys = new Set<string>();

/** 未送出的項目在上次同步時的內容（重開後逐項合併用；舊版存檔沒有） */
let pendingBase: Record<string, unknown> = {};
function loadPending(room: string): Set<string> {
  pendingBase = {};
  try {
    const d = JSON.parse(localStorage.getItem(PENDING_KEY) ?? '{}');
    if (d.room !== room || !Array.isArray(d.keys)) return new Set();
    if (d.base && typeof d.base === 'object') pendingBase = d.base;
    return new Set(d.keys);
  } catch {
    return new Set();
  }
}
function persistPending() {
  const { room } = useSync.getState();
  try {
    if (room && pendingKeys.size) {
      const keys = [...pendingKeys];
      // 還沒和伺服器對齊前（needResume）沿用上次存的基準
      const base = Object.fromEntries(keys.map((k) => [k, needResume ? pendingBase[k] : tracker.refs.get(k)?.ref]).filter(([k, v]) => (v && typeof v === 'object') || (v === null && String(k).startsWith('i:'))));
      try {
        localStorage.setItem(PENDING_KEY, JSON.stringify({ room, keys, base }));
      } catch {
        // 空間不足：至少留下清單
        localStorage.setItem(PENDING_KEY, JSON.stringify({ room, keys }));
      }
    } else localStorage.removeItem(PENDING_KEY);
  } catch {
    /* 忽略 */
  }
}
function keysOf(c: Changes): string[] {
  return [
    ...Object.keys(c.patients).map((id) => `p:${id}`),
    ...Object.keys(c.vehicles).map((id) => `v:${id}`),
    ...Object.keys(c.runtime).map((id) => `r:${id}`),
    ...Object.keys(c.incident).map((f) => `i:${f}`),
  ];
}
/** 已和伺服器對齊後，以追蹤器重算未送出清單 */
function pendingFromTracker() {
  if (needResume) return;
  pendingKeys = new Set(keysOf(tracker.collect(shared(), Date.now())));
  persistPending();
}
/** 本機修改：比對前後狀態，記下改了哪些（立刻存，當機也不會漏） */
function markLocalChanges(s: ReturnType<typeof useStore.getState>, p: ReturnType<typeof useStore.getState>) {
  const add = (k: string) => pendingKeys.add(k);
  if (s.patients !== p.patients) {
    const prev = new Map(p.patients.map((x) => [x.id, x]));
    for (const x of s.patients) if (prev.get(x.id) !== x) add(`p:${x.id}`);
    const now = new Set(s.patients.map((x) => x.id));
    for (const id of prev.keys()) if (!now.has(id)) add(`p:${id}`);
  }
  if (s.vehicles !== p.vehicles) {
    const prev = new Map(p.vehicles.map((x) => [x.id, x]));
    for (const x of s.vehicles) if (prev.get(x.id) !== x) add(`v:${x.id}`);
    const now = new Set(s.vehicles.map((x) => x.id));
    for (const id of prev.keys()) if (!now.has(id)) add(`v:${id}`);
  }
  if (s.runtime !== p.runtime) for (const [h, r] of Object.entries(s.runtime)) if (p.runtime[h] !== r) add(`r:${h}`);
  if (s.incident !== p.incident)
    for (const f of Object.keys(s.incident) as (keyof typeof s.incident)[]) if (s.incident[f] !== p.incident[f]) add(`i:${f}`);
  persistPending();
}

const noChanges = (): Changes => ({ patients: {}, vehicles: {}, runtime: {}, incident: {}, log: {}, counters: { R: 0, Y: 0, G: 0, K: 0 }, seq: 0 });

export function syncAvailable(): boolean {
  return mapServiceConfigured();
}

function shared(): Shared {
  const s = useStore.getState();
  return { incident: s.incident, patients: s.patients, vehicles: s.vehicles, runtime: s.runtime, counters: s.counters, seq: s.seq };
}

/** 寫入本機（同時處理重複代碼與地點變更） */
function applyLocal(sh: Shared) {
  applyingRemote = true;
  try {
    applyLocalInner(sh);
  } finally {
    applyingRemote = false;
  }
}
function applyLocalInner(sh: Shared) {
  const before = useStore.getState();
  const dd = dedupeLabels(sh.patients, sh.counters);
  let patients = sh.patients;
  let counters = sh.counters;
  if (dd.changed) {
    const sys = sh.incident.settings.triageSystem;
    patients = dd.patients.map((p) => {
      const label = patientLabel(p.color, p.num, p.redClass, sys);
      return label === p.label ? p : { ...p, label };
    });
    counters = dd.counters;
  }
  const locChanged =
    sh.incident.location && (!before.incident.location || locKey(sh.incident.location) !== locKey(before.incident.location));
  // 已送牌數由病人資料重算（衝突時被退回的車趟不會多算）
  const runtime = deriveUsed(sh.runtime, patients);
  // 車輛狀態、趟數與傷患資料對齊（兩人同時撤銷、派車、返場時）
  const vehicles = alignVehicles(sh.vehicles, patients, sh.incident.settings);
  noteRemote(before, { ...sh, patients, vehicles, counters, runtime });
  useStore.setState({
    incident: sh.incident,
    patients,
    vehicles,
    runtime,
    counters,
    seq: sh.seq,
    ...(locChanged ? { travel: offlineTravelState(sh.incident.location!, Date.now()) } : {}),
  });
  if (locChanged) void useStore.getState().refreshTravel();
  if (sh.incident.startAt && before.tab === 'incident' && !before.incident.startAt) useStore.setState({ tab: 'scene' });
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  return callMapService<T>(body);
}

/** 可操作的裝置登記操作人員姓名（同名時紀錄自動編號，見 operators.ts） */
function registerOperator() {
  if (useSync.getState().role !== 'edit') return;
  const name = operatorName();
  const inc = useStore.getState().incident;
  // 從唯讀連結進來、卻有操作權限的人：補填員編
  if (useConsent.getState().operator && !operatorIdh()) return reenterName(true);
  if (!name || isEditing() || inc.endAt) return;
  const cur = inc.operators;
  const dev = deviceId();
  // 同名、員編不同：不登記，畫面會擋住並請對方改填（IdentityBlock）
  if (nameTaken(cur, dev, name, operatorIdh())) return;
  const next = withOperator(cur, dev, name, Date.now(), operatorIdh());
  if (next === cur) return;
  useStore.setState((s) => ({ incident: { ...s.incident, operators: next } }));
  if (isDuplicateName(next, dev, name)) useStore.getState().logNote(`${operatorLabel(next, dev, name)} 加入共同操作（與另一支裝置同名）`);
}

function save() {
  const { room, key, role } = useSync.getState();
  try {
    if (room && key) localStorage.setItem(SAVE_KEY, JSON.stringify({ room, key, role }));
    else localStorage.removeItem(SAVE_KEY);
  } catch {
    /* 忽略 */
  }
}

function startLoop() {
  if (timer) return;
  timer = setInterval(() => void tick(), POLL_MS);
  void tick();
}

/** 本機一有修改就盡快送出 */
useStore.subscribe((s, p) => {
  if (!useSync.getState().room || useSync.getState().role !== 'edit') return;
  if (s.patients === p.patients && s.vehicles === p.vehicles && s.runtime === p.runtime && s.incident === p.incident) return;
  if (!applyingRemote) markLocalChanges(s, p);
  if (kick) clearTimeout(kick);
  kick = setTimeout(() => void tick(), 400);
});

/**
 * 重開後（含當機、離線中開啟）：和伺服器合併，不取代本機。
 * 本機未送出的修改保留並送出；其他資料以伺服器為準（含他人修改）。
 */
async function resume(room: string, key: string) {
  const r = await call<{ rev: number; role: Role; url: string; keys?: SyncState['keys']; state: Wire }>({ sync: 'get', room, key, rev: -1 });
  const st = r.state ? (r.role === 'view' ? redactForView(r.state) : r.state) : emptyWire();
  tracker = new Tracker(deviceId());
  const local = shared();
  const pend = r.role === 'edit' ? pendingKeys : new Set<string>();
  // 未在清單上的本機資料＝已同步過：以伺服器為準
  for (const p of local.patients) if (!pend.has(`p:${p.id}`)) tracker.refs.set(`p:${p.id}`, { ref: p, u: -1 });
  for (const v of local.vehicles) if (!pend.has(`v:${v.id}`)) tracker.refs.set(`v:${v.id}`, { ref: v, u: -1 });
  for (const [h, x] of Object.entries(local.runtime)) if (!pend.has(`r:${h}`)) tracker.refs.set(`r:${h}`, { ref: x, u: -1 });
  // 用完整欄位表：本機還沒有內容的欄位也要記成「沒有」，否則兩人同時新增第一筆時會互相蓋掉
  for (const f of INCIDENT_FIELDS) if (!pend.has(`i:${f}`)) tracker.refs.set(`i:${f}`, { ref: (local.incident as unknown as Record<string, unknown>)[f] ?? null, u: -1 });
  // 未送出的修改：接回上次同步的內容，之後只送出自己改的項目，不會蓋掉別人在這段時間的修改
  if (r.role === 'edit') for (const k of pend) if (k in pendingBase) tracker.refs.set(k, { ref: pendingBase[k], u: -1 });
  // 本機離線時刪除的資料：維持刪除（下次送出刪除）
  const delP = new Set<string>();
  const delV = new Set<string>();
  for (const k of pend) {
    const id = k.slice(2);
    if (k.startsWith('p:') && !local.patients.some((x) => x.id === id) && st.patients[id]?.v) {
      tracker.refs.set(k, { ref: st.patients[id].v, u: st.patients[id].u });
      delP.add(id);
    }
    if (k.startsWith('v:') && !local.vehicles.some((x) => x.id === id) && st.vehicles[id]?.v) {
      tracker.refs.set(k, { ref: st.vehicles[id].v, u: st.vehicles[id].u });
      delV.add(id);
    }
  }
  let next = tracker.adopt(local, st, noChanges(), r.role === 'view');
  if (delP.size || delV.size) next = { ...next, patients: next.patients.filter((x) => !delP.has(x.id)), vehicles: next.vehicles.filter((x) => !delV.has(x.id)) };
  server = st;
  rev = r.rev;
  needResume = false;
  useSync.setState({ url: r.url, keys: r.keys ?? {}, error: null, lastOk: Date.now() });
  setRole(r.role);
  applyLocal(next);
  save();
}

async function tick() {
  const st = useSync.getState();
  if (running || !st.room || !st.key) return;
  if (needResume) {
    running = true;
    useSync.setState({ busy: true });
    try {
      await resume(st.room, st.key);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (msg === 'room_not_found' || msg === 'bad_key') {
        useSync.setState({ error: msg === 'room_not_found' ? '共享已失效（超過 6 小時無人使用）' : '交接碼錯誤' });
        needResume = false;
        leave();
      } else useSync.setState({ error: '離線：恢復連線後自動同步', pending: pendingKeys.size });
    } finally {
      running = false;
      useSync.setState({ busy: false });
    }
    if (needResume) return;
  }
  if (typeof document !== 'undefined' && document.hidden && st.role === 'view') return;
  running = true;
  useSync.setState({ busy: true });
  try {
    const c = tracker.collect(shared(), Date.now());
    // 視窗開啟中（可能按返回不存檔）：先不送出本機修改，只接收他人的修改
    if (st.role === 'edit' && hasChanges(c) && !isEditing()) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const conflicts: string[] = [];
        const next = applyChanges(server, c, conflicts);
        const r = await call<{ rev: number; conflict?: boolean; state?: Wire }>({ sync: 'put', room: st.room, key: st.key, rev, state: next });
        if (r.conflict && r.state) {
          // 伺服器版本倒退（快取遺失後由備份還原）：下次送出本機全部資料補回最近的修改
          const regressed = r.rev < rev;
          server = r.state;
          rev = r.rev;
          if (regressed) {
            tracker = new Tracker(deviceId());
            if (kick) clearTimeout(kick);
            kick = setTimeout(() => void tick(), 200);
            break;
          }
          continue;
        }
        // 沒有拿到新版本號就不算送出，下次再送
        if (typeof r.rev !== 'number') throw new Error('同步回應格式錯誤');
        rev = r.rev;
        server = next;
        tracker.markSent(c);
        applyLocal(tracker.adopt(shared(), server, c));
        if (conflicts.length) {
          useSync.setState((x) => ({ conflicts: [...x.conflicts, ...conflicts] }));
          for (const m of conflicts) useStore.getState().logNote(`⚠ 派車衝突：${m}`);
        }
        break;
      }
    } else {
      const r = await call<{ rev: number; role: Role; url?: string; keys?: SyncState['keys']; state?: Wire }>({
        sync: 'get',
        room: st.room,
        key: st.key,
        rev,
      });
      if (r.role !== st.role) setRole(r.role);
      if (r.url || r.keys) useSync.setState({ url: r.url || st.url, keys: r.keys ?? st.keys });
      if (r.state) {
        if (r.role === 'view') r.state = redactForView(r.state);
        const regressed = r.rev < rev && st.role === 'edit';
        server = r.state;
        rev = r.rev;
        if (regressed) {
          // 伺服器版本倒退（由備份還原）：重送本機全部資料，不採用較舊的伺服器內容
          tracker = new Tracker(deviceId());
          if (kick) clearTimeout(kick);
          kick = setTimeout(() => void tick(), 200);
        } else applyLocal(tracker.adopt(shared(), server, noChanges()));
      }
    }
    // 視窗關閉後盡快送出
    if (st.role === 'edit' && isEditing()) {
      if (kick) clearTimeout(kick);
      kick = setTimeout(() => void tick(), 1500);
    }
    registerOperator();
    pendingFromTracker();
    useSync.setState({ lastOk: Date.now(), error: null, pending: countChanges(tracker.collect(shared(), Date.now())) });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    useSync.setState({ pending: countChanges(tracker.collect(shared(), Date.now())) });
    useSync.setState({ error: msg === 'room_not_found' ? '共享已失效（超過 6 小時無人使用）' : msg === 'bad_key' ? '交接碼錯誤' : msg });
    if (msg === 'room_not_found' || msg === 'bad_key') {
      leave();
      useSync.setState({ lost: true });
    }
  } finally {
    running = false;
    useSync.setState({ busy: false });
  }
}

/** 尚未送出的修改筆數 */
function countChanges(c: Changes): number {
  return Object.keys(c.patients).length + Object.keys(c.vehicles).length + Object.keys(c.runtime).length + Object.keys(c.incident).length + Object.keys(c.log).length;
}

/** 關閉派車衝突提示 */
export function clearConflicts() {
  useSync.setState({ conflicts: [] });
}

function setRole(role: Role) {
  useSync.setState({ role, lost: false });
  setReadOnly(role === 'view');
}

/** 產生交接：建立共享，回傳房號 */
export async function startShare(): Promise<void> {
  if (useSync.getState().room) return;
  // 新的共享：操作人員名單從自己開始
  const me = operatorName();
  if (me) useStore.setState((s) => ({ incident: { ...s.incident, operators: withOperator(undefined, deviceId(), me, Date.now(), operatorIdh()) } }));
  tracker = new Tracker(deviceId());
  const c = tracker.collect(shared(), Date.now());
  const wire = applyChanges(emptyWire(), c);
  const r = await call<{ room: string; editKey: string; viewKey: string; rev: number; url: string }>({ sync: 'create', state: wire });
  tracker.markSent(c);
  server = wire;
  rev = r.rev;
  needResume = false;
  pendingKeys = new Set();
  useSync.setState({ room: r.room, key: r.editKey, url: r.url, keys: { editKey: r.editKey, viewKey: r.viewKey }, error: null, lastOk: Date.now() });
  setRole('edit');
  save();
  startLoop();
}

/** 掃描 QR 後加入（以共享資料取代本機） */
export async function join(room: string, key: string): Promise<void> {
  const r = await call<{ rev: number; role: Role; url: string; keys?: SyncState['keys']; state: Wire }>({ sync: 'get', room, key, rev: -1 });
  const me = operatorName();
  if (r.role === 'edit' && nameTaken((r.state?.incident?.operators?.v ?? undefined) as Operators | undefined, deviceId(), me, operatorIdh())) {
    // 這個姓名已有員編不同的人先加入：不取用案件資料，本機資料也不動
    audit('同名但員編不同，未能加入案件', me);
    useSync.setState({ blocked: me });
    return;
  }
  tracker = new Tracker(deviceId());
  server = r.state ? (r.role === 'view' ? redactForView(r.state) : r.state) : emptyWire();
  rev = r.rev;
  needResume = false;
  pendingKeys = new Set();
  useSync.setState({ room, key, url: r.url, keys: r.keys ?? {}, error: null, lastOk: Date.now() });
  setRole(r.role);
  applyLocal(tracker.adopt(shared(), server, noChanges(), true));
  save();
  startLoop();
}

/** 離開共享（本機保留目前資料） */
export function leave() {
  if (timer) clearInterval(timer);
  timer = null;
  needResume = false;
  pendingKeys = new Set();
  useSync.setState({ room: null, key: null, role: null, keys: {}, url: '' });
  setReadOnly(false);
  save();
  persistPending();
  // 唯讀者離開後可以自己建立案件：補填員編
  const op = useConsent.getState().operator;
  if (op && !op.eid) reenterName(true);
}

export function shareUrl(mode: Role): string {
  const { url, room, keys } = useSync.getState();
  const key = mode === 'edit' ? keys.editKey : keys.viewKey;
  if (!room || !key) return '';
  // 在 GAS 網頁內用伺服器給的網址；放在自己的網站（GitHub Pages）時用目前網址，交接 QR 也不會出現 Google 提示列
  const here = typeof location !== 'undefined' ? location.origin + location.pathname : '';
  const base = (inGasPage() ? url : here) || url || here;
  // v=1：唯讀連結，進入時不用填員編（能不能操作仍由伺服器依 key 決定）
  return `${base}?room=${room}&k=${key}${mode === 'view' ? '&v=1' : ''}`;
}

/** 讀取網址參數（GAS 網頁在 iframe 中，需透過 google.script.url） */
function readParams(): Promise<Record<string, string>> {
  type GUrl = { getLocation(cb: (l: { parameter: Record<string, string> }) => void): void };
  const g = (globalThis as unknown as { google?: { script?: { url?: GUrl } } }).google;
  if (g?.script?.url) return new Promise((res) => g.script!.url!.getLocation((l) => res(l.parameter ?? {})));
  const p: Record<string, string> = {};
  if (typeof location !== 'undefined') new URLSearchParams(location.search).forEach((v, k) => (p[k] = v));
  return Promise.resolve(p);
}

/** 這次是不是從唯讀連結（或上次的唯讀案件）進來 */
export async function enteringAsViewer(): Promise<boolean> {
  const p = await readParams();
  if (p.room) return p.v === '1';
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}').role === 'view';
  } catch {
    return false;
  }
}

/** 開啟時：網址帶交接碼則加入；否則恢復上次的共享 */
export async function bootSync(confirmReplace: () => boolean): Promise<void> {
  if (!syncAvailable()) return;
  useSync.setState({ blocked: '' });
  const p = await readParams();
  let saved: { room?: string; key?: string; role?: Role } = {};
  try {
    saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}');
  } catch {
    /* 忽略 */
  }
  try {
    const s = useStore.getState();
    const hasLocal = !!s.incident.startAt && s.patients.length + s.vehicles.length > 0;
    const same = !!p.room && saved.room === p.room && saved.key === p.k;
    if (p.room && p.k && !same) {
      if (hasLocal && saved.room !== p.room && !confirmReplace()) return;
      await join(p.room, p.k);
    } else if (saved.room && saved.key) {
      // 重開（含當機、離線中開啟）：繼續同一個共享，先合併本機未送出的修改，不取代
      if (!hasLocal) return void (await join(saved.room, saved.key));
      pendingKeys = loadPending(saved.room);
      needResume = true;
      useSync.setState({ room: saved.room, key: saved.key, error: null, pending: pendingKeys.size });
      setRole(saved.role === 'view' ? 'view' : 'edit');
      startLoop();
    }
  } catch (e) {
    useSync.setState({ error: String((e as Error)?.message ?? e) });
    if (/room_not_found|bad_key/.test(String((e as Error)?.message))) {
      try {
        localStorage.removeItem(SAVE_KEY);
      } catch {
        /* 忽略 */
      }
    }
  }
}

// 測試用
export const __test = { tick, reset: () => ((tracker = new Tracker('t')), (server = emptyWire()), (rev = 0), leave()) };
