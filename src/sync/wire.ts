// 多人同步：資料以「單一病人／車輛／醫院／事件欄位」為單位，各自帶最後修改時間，
// 合併時逐項處理：只寫入本機改過的項目（見 merge.ts），同一項目兩人都改時以後到者為準。
// 紀錄（案件經過）只會新增，取聯集。
import type { Color, HospitalRuntime, Incident, LogEntry, Patient, Vehicle } from '../types';
import { dropMove, dropTrip, mergePatient, mergeRuntime, mergeValue, mergeVehicle } from './merge';

export interface Stamped<T> {
  /** 最後修改時間（ms） */
  u: number;
  /** 修改的裝置 */
  d?: string;
  /** null = 已刪除 */
  v: T | null;
}

export const INCIDENT_FIELDS = ['types', 'location', 'startAt', 'settings', 'milestones', 'endAt', 'morgue', 'drill', 'name', 'date', 'notices', 'mci', 'caseNo', 'expected', 'helpers', 'points', 'hazmat', 'checklist', 'operators', 'settingsSaved'] as const;
export type IncidentField = (typeof INCIDENT_FIELDS)[number];

export interface Wire {
  patients: Record<string, Stamped<Patient>>;
  vehicles: Record<string, Stamped<Vehicle>>;
  runtime: Record<string, Stamped<HospitalRuntime>>;
  incident: Partial<Record<IncidentField, Stamped<unknown>>>;
  log: Record<string, LogEntry>;
  counters: Record<Color, number>;
  seq: number;
}

/** 本機的共享資料 */
export interface Shared {
  incident: Incident;
  patients: Patient[];
  vehicles: Vehicle[];
  runtime: Record<string, HospitalRuntime>;
  counters: Record<Color, number>;
  seq: number;
}

/** 本機的一筆修改；b＝上次同步時的內容（逐項合併用，不送到伺服器；null＝當時還沒有內容） */
export interface Change<T> extends Stamped<T> {
  b?: T | null;
}

export interface Changes {
  patients: Record<string, Change<Patient>>;
  vehicles: Record<string, Change<Vehicle>>;
  runtime: Record<string, Change<HospitalRuntime>>;
  incident: Partial<Record<IncidentField, Change<unknown>>>;
  log: Record<string, LogEntry>;
  counters: Record<Color, number>;
  seq: number;
}

export function emptyWire(): Wire {
  return { patients: {}, vehicles: {}, runtime: {}, incident: {}, log: {}, counters: { R: 0, Y: 0, G: 0, K: 0 }, seq: 0 };
}

export function logKey(l: LogEntry): string {
  let h = 0;
  for (let i = 0; i < l.text.length; i++) h = (h * 31 + l.text.charCodeAt(i)) | 0;
  return `${l.at}:${(h >>> 0).toString(36)}`;
}

export function hasChanges(c: Changes): boolean {
  return (
    Object.keys(c.patients).length + Object.keys(c.vehicles).length + Object.keys(c.runtime).length + Object.keys(c.incident).length + Object.keys(c.log).length >
    0
  );
}

const newer = <T>(a: Stamped<T> | undefined, b: Stamped<T>) => !a || b.u > a.u || (b.u === a.u && (b.d ?? '') > (a.d ?? ''));

/** 目前這一趟的代號：舊資料沒有 outAt 時用返場時間 */
const carTrip = (v: Vehicle) => v.outAt ?? v.returnAt;

/**
 * 派車衝突：別的裝置在我上次同步之後，已經派出同一位傷患或同一台車 → 我這一趟不採用。
 * 伺服器上的那一趟如果是我早就知道的（我接著返場、撤銷再派），就不是衝突。
 */
export function dispatchConflicts(w: Wire, c: Changes): { trips: Set<string>; messages: string[] } {
  const trips = new Set<string>();
  const messages: string[] = [];
  const tripOf = (p: Patient) => `${p.vehicleId ?? p.byKind ?? 'duty'}@${p.sentAt}`;
  const vname = (id?: string) => (id && w.vehicles[id]?.v?.name) || '其他車輛';
  for (const [id, s] of Object.entries(c.patients)) {
    const lp = s.v;
    const sp = w.patients[id];
    if (!lp || lp.status !== 'sent' || !sp?.v || sp.v.status !== 'sent') continue;
    if (sp.v.sentAt === lp.sentAt) continue;
    if (s.b ? s.b.status === 'sent' && s.b.sentAt === sp.v.sentAt : sp.d === s.d) continue;
    trips.add(tripOf(lp));
    messages.push(`${sp.v.label} 已由其他裝置派出（${vname(sp.v.vehicleId)}），你的派車未生效`);
  }
  for (const [id, s] of Object.entries(c.vehicles)) {
    const lv = s.v;
    const sv = w.vehicles[id];
    if (!lv || lv.status !== 'transport' || !sv?.v || sv.v.status !== 'transport') continue;
    if (carTrip(sv.v) === carTrip(lv)) {
      // 出發時間相同：車上有不是我派的人，表示是別人在同一刻派的另一趟
      const others = Object.entries(w.patients).some(([pid, x]) => x.v?.status === 'sent' && x.v.vehicleId === id && x.v.sentAt === lv.outAt && c.patients[pid]?.v?.sentAt !== lv.outAt);
      const iStarted = !!s.b && carTrip(s.b) !== carTrip(lv);
      if (lv.outAt === undefined || !others || !iStarted) continue;
    } else if (s.b ? s.b.status === 'transport' && carTrip(s.b) === carTrip(sv.v) : sv.d === s.d) continue;
    // 本機這台車最近一趟的病人
    const mine = Object.values(c.patients)
      .map((x) => x.v)
      .filter((p): p is Patient => !!p && p.status === 'sent' && p.vehicleId === id);
    const last = lv.outAt ?? Math.max(0, ...mine.map((p) => p.sentAt ?? 0));
    trips.add(`${id}@${last}`);
    messages.push(`${lv.name} 已由其他裝置派出，你的派車未生效`);
  }
  return { trips, messages: [...new Set(messages)] };
}

/** 寫入一筆：有共同基準就逐項合併，否則較新者為準 */
function apply<T extends object>(cur: Stamped<T> | undefined, s: Change<T>, merge: (b: T | null, m: T, t: T) => T): Stamped<T> | undefined {
  const { b, ...mine } = s;
  if (b !== undefined && mine.v && cur?.v && typeof mine.v === 'object') {
    const v = merge(b, mine.v, cur.v);
    // 合併後和本機送出的不同：版本往前一號，本機才會換成合併後的內容
    if (JSON.stringify(v) === JSON.stringify(mine.v)) return { u: Math.max(cur.u, mine.u), d: mine.d, v: mine.v };
    return { u: Math.max(cur.u, mine.u) + 1, d: mine.d, v };
  }
  return newer(cur, mine) ? mine : cur;
}

/** 把本機變更合併進伺服器狀態（不修改原物件）；有派車衝突時只退回本機那一趟，傷患、車輛和其他修改都保留 */
export function applyChanges(w: Wire, c: Changes, conflicts?: string[]): Wire {
  const { trips, messages } = dispatchConflicts(w, c);
  if (conflicts) conflicts.push(...messages);
  if (trips.size) {
    // 退回的內容和本機不同：版本加一，本機才會換成退回後的內容
    const patients: Changes['patients'] = {};
    const cars = new Set<string>();
    for (const [id, s] of Object.entries(c.patients)) {
      const p = s.v;
      const hit = p && p.status === 'sent' && trips.has(`${p.vehicleId ?? p.byKind ?? 'duty'}@${p.sentAt}`);
      patients[id] = hit ? { ...s, u: s.u + 1, v: dropTrip(p, s.b ?? w.patients[id]?.v) } : s;
      if (hit && p.vehicleId) cars.add(`${p.vehicleId}@${p.sentAt}`);
    }
    for (const t of trips) cars.add(t);
    const vehicles: Changes['vehicles'] = {};
    for (const [id, s] of Object.entries(c.vehicles)) {
      const v = s.v;
      const hit = v && v.status === 'transport' && (v.outAt !== undefined ? cars.has(`${id}@${v.outAt}`) : [...cars].some((x) => x.startsWith(`${id}@`)));
      vehicles[id] = hit ? { ...s, u: s.u + 1, v: dropMove(v, s.b ?? w.vehicles[id]?.v) } : s;
    }
    c = { ...c, patients, vehicles };
  }
  const out: Wire = {
    patients: { ...w.patients },
    vehicles: { ...w.vehicles },
    runtime: { ...w.runtime },
    incident: { ...w.incident },
    log: { ...w.log, ...c.log },
    counters: { ...w.counters },
    seq: Math.max(w.seq, c.seq),
  };
  const keep = <T,>(rec: Record<string, Stamped<T>>, k: string, v: Stamped<T> | undefined) => {
    if (v) rec[k] = v;
  };
  for (const [k, s] of Object.entries(c.patients)) keep(out.patients, k, apply(out.patients[k], s, (b, m, t) => mergePatient(b!, m, t)));
  for (const [k, s] of Object.entries(c.vehicles)) keep(out.vehicles, k, apply(out.vehicles[k], s, (b, m, t) => mergeVehicle(b!, m, t)));
  for (const [k, s] of Object.entries(c.runtime)) keep(out.runtime, k, apply(out.runtime[k], s, (b, m, t) => mergeRuntime(b!, m, t)));
  for (const [f, s] of Object.entries(c.incident) as [IncidentField, Change<unknown>][])
    keep(out.incident as Record<string, Stamped<unknown>>, f, apply(out.incident[f] as Stamped<object> | undefined, s as Change<object>, (b, m, t) => mergeValue(b, m, t) as object));
  for (const k of Object.keys(c.counters) as Color[]) out.counters[k] = Math.max(out.counters[k] ?? 0, c.counters[k] ?? 0);
  return out;
}

/** 追蹤本機已同步的物件參照，用來找出本機改了哪些 */
export class Tracker {
  /** key → 上次同步時的物件參照與時間 */
  refs = new Map<string, { ref: unknown; u: number }>();
  logs = new Set<string>();

  constructor(public device: string) {}

  /** 找出自上次同步後本機的變更 */
  collect(s: Shared, now: number): Changes {
    const c: Changes = { patients: {}, vehicles: {}, runtime: {}, incident: {}, log: {}, counters: { ...s.counters }, seq: s.seq };
    const d = this.device;
    const seen = new Set<string>();
    /** 上次同步時的內容 */
    const base = <T,>(k: string): { b?: T } => {
      const r = this.refs.get(k);
      // 事件欄位原本沒有內容（null）也算已知的基準：兩人同時新增第一筆時都保留
      if (r && r.ref === null && k.startsWith('i:')) return { b: null as T };
      return r?.ref && typeof r.ref === 'object' ? { b: r.ref as T } : {};
    };
    for (const p of s.patients) {
      const k = `p:${p.id}`;
      seen.add(k);
      if (this.refs.get(k)?.ref !== p) c.patients[p.id] = { u: now, d, v: p, ...base<Patient>(k) };
    }
    for (const v of s.vehicles) {
      const k = `v:${v.id}`;
      seen.add(k);
      if (this.refs.get(k)?.ref !== v) c.vehicles[v.id] = { u: now, d, v, ...base<Vehicle>(k) };
    }
    for (const [hid, r] of Object.entries(s.runtime)) {
      const k = `r:${hid}`;
      seen.add(k);
      if (this.refs.get(k)?.ref !== r) c.runtime[hid] = { u: now, d, v: r, ...base<HospitalRuntime>(k) };
    }
    for (const f of INCIDENT_FIELDS) {
      const k = `i:${f}`;
      seen.add(k);
      const val = s.incident[f] ?? null;
      const prev = this.refs.get(k);
      if (!prev || (prev.ref !== val && JSON.stringify(prev.ref) !== JSON.stringify(val))) {
        c.incident[f] = { u: now, d, v: val, ...base<unknown>(k) };
      }
    }
    // 刪除
    for (const [k, r] of this.refs) {
      if (seen.has(k) || r.ref === null) continue;
      const id = k.slice(2);
      if (k.startsWith('p:')) c.patients[id] = { u: now, d, v: null };
      else if (k.startsWith('v:')) c.vehicles[id] = { u: now, d, v: null };
    }
    for (const l of s.incident.log) {
      const k = logKey(l);
      if (!this.logs.has(k)) c.log[k] = l;
    }
    return c;
  }

  /**
   * 採用伺服器狀態。sent 為本次送出的變更：送出後本機又改過的物件保留本機版本（下次再送）。
   * 回傳新的本機共享資料。
   */
  adopt(local: Shared, w: Wire, pending: Changes, replace = false): Shared {
    if (replace) {
      this.refs.clear();
      this.logs.clear();
      local = { ...local, patients: [], vehicles: [], incident: { ...local.incident, log: [] } };
    }
    const keepLocal = (k: string, ref: unknown) => {
      if (replace) return false;
      const r = this.refs.get(k);
      // 本機在送出後又修改（參照不同於已記錄、也不同於剛送出的版本）
      return r?.ref !== ref && !isPending(pending, k, ref);
    };

    const localP = new Map(local.patients.map((p) => [p.id, p]));
    const patients: Patient[] = [];
    const ids = new Set([...Object.keys(w.patients), ...localP.keys()]);
    for (const id of ids) {
      const k = `p:${id}`;
      const lp = localP.get(id);
      const s = w.patients[id];
      if (lp && keepLocal(k, lp)) {
        patients.push(lp);
        continue;
      }
      if (!s) {
        // 伺服器沒有、本機有：尚未送出的新增，保留
        if (lp) patients.push(lp);
        continue;
      }
      if (s.v === null) {
        this.refs.set(k, { ref: null, u: s.u });
        continue;
      }
      const prev = this.refs.get(k);
      const use = lp && prev && prev.u === s.u && lp === prev.ref ? lp : s.v;
      this.refs.set(k, { ref: use, u: s.u });
      patients.push(use);
    }
    patients.sort((a, b) => (a.history[0]?.at ?? 0) - (b.history[0]?.at ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const localV = new Map(local.vehicles.map((v) => [v.id, v]));
    const vehicles: Vehicle[] = [];
    for (const id of new Set([...Object.keys(w.vehicles), ...localV.keys()])) {
      const k = `v:${id}`;
      const lv = localV.get(id);
      const s = w.vehicles[id];
      if (lv && keepLocal(k, lv)) {
        vehicles.push(lv);
        continue;
      }
      if (!s) {
        if (lv) vehicles.push(lv);
        continue;
      }
      if (s.v === null) {
        this.refs.set(k, { ref: null, u: s.u });
        continue;
      }
      const prev = this.refs.get(k);
      const use = lv && prev && prev.u === s.u && lv === prev.ref ? lv : s.v;
      this.refs.set(k, { ref: use, u: s.u });
      vehicles.push(use);
    }
    vehicles.sort((a, b) => a.addedAt - b.addedAt);

    const runtime: Record<string, HospitalRuntime> = { ...local.runtime };
    for (const [hid, s] of Object.entries(w.runtime)) {
      const k = `r:${hid}`;
      if (s.v === null) continue;
      if (local.runtime[hid] && keepLocal(k, local.runtime[hid])) continue;
      const prev = this.refs.get(k);
      const use = prev && prev.u === s.u && local.runtime[hid] === prev.ref ? local.runtime[hid] : s.v;
      runtime[hid] = use;
      this.refs.set(k, { ref: use, u: s.u });
    }

    const incident: Incident = { ...local.incident };
    for (const f of INCIDENT_FIELDS) {
      const k = `i:${f}`;
      const s = w.incident[f];
      const lv = local.incident[f] ?? null;
      if (!s) continue;
      const r = this.refs.get(k);
      const localEdit = !replace && JSON.stringify(r ? r.ref ?? null : undefined) !== JSON.stringify(lv) && !isPending(pending, k, lv);
      if (localEdit) continue;
      const val = JSON.stringify(lv) === JSON.stringify(s.v) ? lv : s.v;
      (incident as unknown as Record<string, unknown>)[f] = val ?? (f === 'types' ? [] : f === 'startAt' || f === 'location' ? null : undefined);
      this.refs.set(k, { ref: val, u: s.u });
    }
    // 紀錄：聯集
    const logMap = new Map<string, LogEntry>();
    for (const l of local.incident.log) logMap.set(logKey(l), l);
    for (const [k, l] of Object.entries(w.log)) {
      if (!logMap.has(k)) logMap.set(k, l);
      this.logs.add(k);
    }
    for (const k of Object.keys(pending.log)) this.logs.add(k);
    incident.log = [...logMap.values()].sort((a, b) => a.at - b.at);

    const counters = { ...local.counters };
    for (const c of Object.keys(w.counters) as Color[]) counters[c] = Math.max(counters[c] ?? 0, w.counters[c] ?? 0);
    return { incident, patients, vehicles, runtime, counters, seq: Math.max(local.seq, w.seq) };
  }

  /** 送出成功：記錄這批物件為已同步 */
  markSent(c: Changes) {
    for (const [id, s] of Object.entries(c.patients)) this.refs.set(`p:${id}`, { ref: s.v, u: s.u });
    for (const [id, s] of Object.entries(c.vehicles)) this.refs.set(`v:${id}`, { ref: s.v, u: s.u });
    for (const [id, s] of Object.entries(c.runtime)) this.refs.set(`r:${id}`, { ref: s.v, u: s.u });
    for (const [f, s] of Object.entries(c.incident)) this.refs.set(`i:${f}`, { ref: s!.v, u: s!.u });
    for (const k of Object.keys(c.log)) this.logs.add(k);
  }
}

function isPending(c: Changes, k: string, ref: unknown): boolean {
  const id = k.slice(2);
  if (k.startsWith('p:')) return c.patients[id]?.v === ref;
  if (k.startsWith('v:')) return c.vehicles[id]?.v === ref;
  if (k.startsWith('r:')) return c.runtime[id]?.v === ref;
  if (k.startsWith('i:')) return JSON.stringify(c.incident[id as IncidentField]?.v ?? null) === JSON.stringify(ref ?? null);
  return false;
}

/** 兩人同時新增造成重複代碼（如兩個紅3）：較晚建立者改用下一個號碼（各裝置算法一致） */
export function dedupeLabels(patients: Patient[], counters: Record<Color, number>): { patients: Patient[]; counters: Record<Color, number>; changed: boolean } {
  const seen = new Map<string, Patient>();
  const sorted = [...patients].sort((a, b) => (a.history[0]?.at ?? 0) - (b.history[0]?.at ?? 0) || (a.id < b.id ? -1 : 1));
  const renum = new Map<string, number>();
  const next = { ...counters };
  for (const c of ['R', 'Y', 'G', 'K'] as Color[]) next[c] = Math.max(next[c] ?? 0, ...patients.filter((p) => p.color === c).map((p) => p.num));
  for (const p of sorted) {
    const k = `${p.color}${p.num}`;
    if (!seen.has(k)) {
      seen.set(k, p);
      continue;
    }
    next[p.color] += 1;
    renum.set(p.id, next[p.color]);
  }
  if (!renum.size) return { patients, counters, changed: false };
  return { patients: patients.map((p) => (renum.has(p.id) ? { ...p, num: renum.get(p.id)! } : p)), counters: next, changed: true };
}
