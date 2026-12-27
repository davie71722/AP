// 50 人規模隨機操作：每一步核對「人、車、醫院、報告」有沒有對上。
// 只做畫面上按得到的操作；種子固定，出錯可重現。FUZZ_SEEDS=次數 可加量
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HOSPITALS } from '../data/hospitals';
import { FIRE_UNITS } from '../data/places';
import { deriveUsed } from '../engine/actions';
import { crewOf, loadProblem, seatState } from '../engine/loading';
import { buildReport, buildSummary, buildTransportReport, dispatchShareText, headcount, hospitalNotice, manifestRows, patientsToCsv, tripsShareText } from '../report/report';
import { parseImport, planImport } from '../exchange/onestop';
import { useStore } from '../store/store';
import { CREW_KINDS, crewTotal, dispatchOrder, holdUnlocked, type Color, type IncidentLocation, type Patient, type Vehicle } from '../types';

const st = () => useStore.getState();
const loc = { kind: 'township', label: '竹北', lat: 24.8383, lng: 121.0077, township: '竹北' } as unknown as IncidentLocation;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 測試自己記的帳：和系統比對，抓「資料不見、偷偷變回去」 */
interface Book {
  patients: Set<string>;
  vehicles: Set<string>;
  notes: Map<string, string>;
  tags: Map<string, string>;
  crew: number;
}

const tripKey = (p: Patient) => `${p.vehicleId}@${p.sentAt}`;

function check(b: Book): string[] {
  const s = st();
  const bad: string[] = [];
  const ids = new Set(s.patients.map((p) => p.id));
  for (const id of b.patients) if (!ids.has(id)) bad.push('傷患不見了');
  if (ids.size !== b.patients.size) bad.push('多出不該有的傷患');
  const vids = new Set(s.vehicles.map((v) => v.id));
  for (const id of b.vehicles) if (!vids.has(id)) bad.push('車輛不見了');
  if (vids.size !== b.vehicles.size) bad.push('多出不該有的車輛');
  for (const p of s.patients) {
    if ((p.note ?? '') !== (b.notes.get(p.id) ?? '')) bad.push('註解變回舊的');
    if ((p.personal?.patNo ?? '') !== (b.tags.get(p.id) ?? '')) bad.push('拍拍尺號碼不見');
  }
  if (new Set(s.patients.map((p) => p.label)).size !== s.patients.length) bad.push('代碼重複');
  if (!headcount(s.patients).ok) bad.push('人數核對不符');
  if (deriveUsed(s.runtime, s.patients) !== s.runtime) bad.push('醫院已送牌數和傷患不符');
  const trips = new Map<string, Patient[]>();
  for (const p of s.patients) {
    if (p.status === 'sent') {
      if (!p.sentAt) bad.push('已送但沒有出發時間');
      if (p.vehicleId) trips.set(tripKey(p), [...(trips.get(tripKey(p)) ?? []), p]);
      else if (!p.byDuty) bad.push('已送但沒有車');
      if (p.trapped) bad.push('受困中卻已送出');
      if (p.arriveAt && p.arriveAt < p.sentAt!) bad.push('抵院早於出發');
    } else {
      if (p.vehicleId || p.hospitalId || p.arriveAt || p.byDuty) bad.push(`${p.status === 'left' ? '自行離開' : '待送'}卻還留著車或醫院`);
      if (p.sharedAt || p.corrected || p.crewSent || p.crewAtSent || p.etaSource) bad.push('撤回後還留著上一趟的標記');
    }
  }
  for (const ps of trips.values()) {
    const err = loadProblem(ps);
    if (err) bad.push(`同車不合規：${err}`);
    if (seatState(ps.length, ps[0].crewAtSent ?? 2) === 'over') bad.push('超過 6 人出車');
    if (new Set(ps.map((p) => p.hospitalId)).size > 1) bad.push('同一趟送不同醫院');
  }
  for (const v of s.vehicles) {
    if (v.status === 'transport' && !v.returnAt) bad.push('運送中卻沒有返場時間');
    if (v.status !== 'transport' && v.returnAt) bad.push('不在運送卻有返場時間');
    if (v.held && v.status !== 'standby') bad.push('留守車不在現場');
    if (CREW_KINDS.some((k) => (v[k] ?? 0) < 0)) bad.push('車上人力變負數');
    const n = [...trips.values()].filter((ps) => ps[0].vehicleId === v.id).length;
    if (n !== v.trips) bad.push(`車輛趟數不符（${v.trips > n ? '多算' : '少算'}）`);
  }
  const helpers = s.incident.helpers ?? [];
  if (s.vehicles.reduce((n, v) => n + crewTotal(v), 0) + helpers.length !== b.crew) bad.push('救護人力總數對不上');
  return [...new Set(bad)];
}

function checkText(): string[] {
  const s = st();
  const bad: string[] = [];
  const by = new Map<string, Patient[]>();
  for (const p of s.patients.filter((x) => x.status === 'sent')) {
    const k = p.vehicleId ? tripKey(p) : p.id;
    by.set(k, [...(by.get(k) ?? []), p]);
  }
  const trips = [...by.values()];
  const texts: Record<string, string> = {
    回報: buildReport(s.incident, s.patients, s.vehicles, s.runtime, Date.now()),
    總結: buildSummary(s.incident, s.patients, s.vehicles, s.runtime, Date.now(), s.track),
    傷情報告: buildTransportReport(s.patients, s.vehicles),
    彙整: tripsShareText(trips, s.vehicles, s.incident, Date.now()),
    清單: patientsToCsv(s.patients, s.vehicles),
    清冊: manifestRows(s.patients, s.vehicles).map((r) => r.join('|')).join('\n'),
    ...(trips[0] ? { 發車: dispatchShareText(trips[0], s.vehicles, s.incident, Date.now()), 通報: hospitalNotice(trips[0], s.vehicles.find((v) => v.id === trips[0][0].vehicleId), s.incident, Date.now()) } : {}),
  };
  for (const [k, t] of Object.entries(texts)) if (/undefined|NaN|null|\[object|不符/.test(t)) bad.push(`${k}文字有「${t.match(/undefined|NaN|null|\[object|不符/)![0]}」`);
  const sent = s.patients.filter((p) => p.status === 'sent').length;
  if (sent && (texts.傷情報告.match(/^• /gm) ?? []).length !== sent) bad.push('傷情報告人數不符');
  for (const p of s.patients.filter((x) => x.status === 'sent')) if (p.vehicleId && !s.vehicles.some((v) => v.id === p.vehicleId)) bad.push('報告裡這趟沒有車號（車已刪）');
  return [...new Set(bad)];
}

function run(seed: number, steps: number): { bad: string; step: string; n: number }[] {
  const r = rng(seed);
  const pick = <T,>(xs: T[]): T | undefined => xs[Math.floor(r() * xs.length)];
  let t = new Date(2026, 11, 27, 14, 0).getTime();
  vi.setSystemTime(t);
  st().clearIncident();
  st().setCaseInfo({ name: `隨機 ${seed}`, drill: true });
  st().setLocation(loc);
  st().startIncident(false);
  const b: Book = { patients: new Set(), vehicles: new Set(), notes: new Map(), tags: new Map(), crew: 0 };
  const found: { bad: string; step: string; n: number }[] = [];
  const seen = new Set<string>();
  const sync = () => {
    for (const p of st().patients) b.patients.add(p.id);
    for (const v of st().vehicles) if (!b.vehicles.has(v.id)) (b.vehicles.add(v.id), (b.crew += crewTotal(v)));
  };
  const acts: [number, string, () => void][] = [
    [14, '檢傷', () => { if (st().patients.length >= 50) return; const c = pick(['R', 'Y', 'Y', 'G', 'G', 'G', 'K'] as Color[])!; st().addPatient(c, c === 'R' ? pick(['A', 'B', 'C', 'D'] as const) : undefined); sync(); }],
    [5, '救護車到場', () => { const u = pick(FIRE_UNITS)!; if (st().vehicles.length < 16) { const n = pick([91, 92, 93])!; if (r() < 0.5) st().addVehicle(u.name, n, 0, 0, 0, 1 + Math.floor(r() * 3)); else st().addVehicle(u.name, n, Math.floor(r() * 2), 1 + Math.floor(r() * 2), Math.floor(r() * 2)); } sync(); }],
    [2, '改回等級未知', () => { const v = pick(st().vehicles); if (v) st().crewToUnknown(v.id); }],
    // 一站通匯入：混入已掃過的號碼（會改級）、沒掃過的號碼、同一份重複匯入
    [3, '匯入名單', () => {
      const known = st().patients.map((p) => p.personal?.patNo).filter(Boolean) as string[];
      const rows = Array.from({ length: 1 + Math.floor(r() * 4) }, () => `${known.length && r() < 0.6 ? pick(known) : `IM${Math.floor(r() * 300)}`} ${pick(['紅', '黃', '綠', '黑'])}`);
      if (r() < 0.3 && st().vehicles.length < 16) rows.push(`${pick(FIRE_UNITS)!.name}${pick([91, 92, 93])}`);
      const plan = () => planImport(parseImport(rows.join('\n')), st().patients, st().vehicles, st().incident);
      if (st().patients.length < 60) { st().importList(plan()); if (plan().items.some((x) => x.kind === 'new') || plan().vehicles.length) importAgain++; }
      for (const p of st().patients) if (!b.patients.has(p.id)) b.tags.set(p.id, p.personal!.patNo!);
      sync();
    }],
    [22, '派車', () => {
      const w = st().patients.filter((p) => p.status === 'waiting' && !p.trapped);
      const sel: Patient[] = [];
      for (let i = 0; i < 1 + Math.floor(r() * 4); i++) { const p = pick(w); if (p && !sel.includes(p) && !loadProblem([...sel, p])) sel.push(p); }
      const v = pick(dispatchOrder(st().vehicles).filter((x) => !x.held || holdUnlocked(st().patients)));
      if (!sel.length || !v || seatState(sel.length, crewOf(v)) === 'over') return;
      st().dispatchManual(sel.map((p) => p.id), v.id, pick(HOSPITALS)!.id, { sixth: true, noTag: true });
    }],
    [4, '其他車輛', () => { const g = st().patients.filter((p) => p.status === 'waiting' && p.color === 'G' && !p.trapped).slice(0, 3); if (g.length) st().otherTransport(g.map((p) => p.id), pick(HOSPITALS)!.id, '巴士', { noTag: true }); }],
    [10, '返場', () => { const v = pick(st().vehicles.filter((x) => x.status === 'transport')); if (v) st().setVehicleStatus(v.id, 'standby'); }],
    [6, '撤銷上一筆', () => { if (st().undoStack.length) st().undo(); }],
    [6, '更正車趟', () => {
      const p = pick(st().patients.filter((x) => x.status === 'sent' && x.vehicleId)); if (!p) return;
      const ids = st().patients.filter((x) => x.status === 'sent' && tripKey(x) === tripKey(p)).map((x) => x.id);
      const cars = st().vehicles.filter((v) => v.id !== p.vehicleId && v.status === 'standby' && !v.held);
      st().correctTrip(ids, r() < 0.5 ? { hospitalId: pick(HOSPITALS)!.id } : { vehicleId: pick(cars)?.id }, '派錯');
    }],
    [5, '再檢傷', () => { const p = pick(st().patients.filter((x) => x.status === 'waiting')); if (p) st().retriage(p.id, pick(['R', 'Y', 'G', 'K'] as Color[])!, 'B'); }],
    [4, '受困切換', () => { const p = pick(st().patients.filter((x) => x.status === 'waiting' && x.color !== 'K')); if (p) st().setTrapped(p.id, !p.trapped); }],
    [4, '自行離開', () => { const p = pick(st().patients.filter((x) => x.color === 'G' && !x.trapped && x.status === 'waiting')); if (p) st().setLeft(p.id, true); }],
    [2, '恢復待送', () => { const p = pick(st().patients.filter((x) => x.status === 'left')); if (p) st().setLeft(p.id, false); }],
    [6, '寫註解', () => { const p = pick(st().patients); if (p) { const n = `註解${Math.floor(r() * 1e4)}`; st().setPatientNote(p.id, n); b.notes.set(p.id, n); } }],
    [8, '掃拍拍尺', () => { const p = pick(st().patients.filter((x) => x.color !== 'K')); if (p) { const n = `PP-${Math.floor(r() * 1e6)}`; st().setPersonal(p.id, { patNo: n }); b.tags.set(p.id, n); } }],
    [3, '檢傷−1', () => { const c = pick(['R', 'Y', 'G', 'K'] as Color[])!; const before = st().patients.map((p) => p.id); st().removeLastPatient(c); const now = new Set(st().patients.map((p) => p.id)); const gone = before.filter((id) => !now.has(id)); if (gone.length > 1) found.push({ bad: '−1 撤銷刪掉不只一人', step: '檢傷−1', n: 0 }); gone.forEach((id) => (b.patients.delete(id), b.notes.delete(id), b.tags.delete(id))); }],
    [2, '留 1 人', () => { const v = pick(st().vehicles.filter((x) => x.status === 'standby' && crewTotal(x) >= 2)); if (v) st().leaveHelper(v.id); }],
    [2, '歸隊', () => { const h = pick(st().incident.helpers ?? []); const v = h && (st().vehicles.find((x) => x.id === h.fromId && x.status === 'standby') ?? st().vehicles.find((x) => x.status === 'standby')); if (h && v) st().returnHelper(h.id, v.id); }],
    [2, '離線', () => { const v = pick(st().vehicles.filter((x) => x.status !== 'offline')); if (v) st().setVehicleStatus(v.id, 'offline'); }],
    [2, '恢復', () => { const v = pick(st().vehicles.filter((x) => x.status === 'offline')); if (v) st().setVehicleStatus(v.id, 'standby'); }],
    [1, '刪除車輛', () => { const v = pick(st().vehicles); if (v) { st().deleteVehicle(v.id); if (!st().vehicles.some((x) => x.id === v.id)) { b.crew -= crewTotal(v as Vehicle); b.vehicles.delete(v.id); } } }],
    [2, '刪除傷患', () => { const p = pick(st().patients); if (!p) return; st().deletePatient(p.id); if (!st().patients.some((x) => x.id === p.id)) (b.patients.delete(p.id), b.notes.delete(p.id), b.tags.delete(p.id)); }],
    [2, '留守切換', () => { const v = pick(st().vehicles.filter((x) => x.status === 'standby')); if (v) st().setHold(v.id, !v.held); }],
    [2, '黑牌移交', () => { const p = pick(st().patients.filter((x) => x.color === 'K')); if (p) st().setPolice(p.id, !p.policeAt); }],
    [2, '醫院狀態', () => st().setHospitalState(pick(HOSPITALS)!.id, pick(['normal', 'full', 'closed'] as const)!)],
    [2, '車程修正', () => st().adjustTravel(pick(HOSPITALS)!.id, pick([-5, 5])!)],
  ];
  let importAgain = 0;
  const total = acts.reduce((n, a) => n + a[0], 0);
  const trail: string[] = [];
  for (let i = 0; i < steps; i++) {
    t += Math.floor(r() * 90) * 1000 + 1000;
    vi.setSystemTime(t);
    st().tick();
    let k = r() * total;
    const a = acts.find((x) => (k -= x[0]) < 0) ?? acts[0];
    try { a[2](); } catch (e) { found.push({ bad: `程式錯誤：${(e as Error).message}`, step: a[1], n: i }); break; }
    trail.push(a[1]);
    for (const x of [...check(b), ...(i % 5 === 0 ? checkText() : [])]) if (!seen.has(x)) (seen.add(x), found.push({ bad: x, step: trail.slice(-3).join(' → '), n: i }));
    // 帳已經亂了就停，避免連鎖誤報
    if (seen.size) break;
  }
  if (importAgain) found.push({ bad: '同一份名單再匯入會重複', step: '匯入名單', n: steps });
  return found;
}

const all = new Map<string, { n: number; ex: string }>();
describe('50 人隨機操作', () => {
  beforeAll(() => void vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());
  it('每一步人、車、醫院、報告都對得上', () => {
    const seeds = Number(process.env.FUZZ_SEEDS ?? 40);
    for (let s = 1; s <= seeds; s++)
      for (const f of run(s, 260)) {
        const k = `${f.bad}｜最後動作：${f.step.split(' → ').at(-1)}`;
        const o = all.get(k);
        all.set(k, { n: (o?.n ?? 0) + 1, ex: o?.ex ?? `種子 ${s} 第 ${f.n} 步：${f.step}` });
      }
    if (all.size && process.env.FUZZ_PRINT) console.log([...all].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `${v.n}×  ${k}\n        ${v.ex}`).join('\n'));
    expect([...all.keys()]).toEqual([]);
  }, 60000);
});
