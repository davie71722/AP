// 50 人規模、兩支手機同時隨機操作、同步時有時無：最後兩邊要一致，資料不能不見。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HOSPITALS } from '../data/hospitals';
import { FIRE_UNITS } from '../data/places';
import { deriveUsed } from '../engine/actions';
import { crewOf, loadProblem, seatState } from '../engine/loading';
import { headcount } from '../report/report';
import { useStore } from '../store/store';
import { alignVehicles } from '../sync/merge';
import { INCIDENT_FIELDS, applyChanges, dedupeLabels, emptyWire, Tracker, type Shared, type Wire } from '../sync/wire';
import { crewTotal, dispatchOrder, holdUnlocked, patientLabel, type Color, type IncidentLocation, type Patient } from '../types';

const st = () => useStore.getState();
const loc = { kind: 'township', label: '竹北', lat: 24.8383, lng: 121.0077, township: '竹北' } as unknown as IncidentLocation;
const tripKey = (p: Patient) => `${p.vehicleId}@${p.sentAt}`;
type Snap = Shared & { undoStack: ReturnType<typeof st>['undoStack']; travel: ReturnType<typeof st>['travel'] };
const take = (): Snap => { const s = st(); return { incident: s.incident, patients: s.patients, vehicles: s.vehicles, runtime: s.runtime, counters: s.counters, seq: s.seq, undoStack: s.undoStack, travel: s.travel }; };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** mode：mix＝時斷時續；calm＝每步都同步（不該有任何衝突） */
function run(seed: number, steps: number, mode: 'mix' | 'calm' = 'mix'): { bad: string; ex: string }[] {
  const r = rng(seed);
  const pick = <T,>(xs: T[]): T | undefined => xs[Math.floor(r() * xs.length)];
  let t = new Date(2026, 11, 27, 14, 0).getTime();
  vi.setSystemTime(t);
  st().clearIncident();
  st().setCaseInfo({ name: `同步 ${seed}`, drill: true });
  st().setLocation(loc);
  st().startIncident(false);
  let server: Wire = emptyWire();
  const conflicts: string[] = [];
  const dev = [0, 1].map((i) => ({ name: 'AB'[i], tr: new Tracker('AB'[i]), snap: take(), online: true }));
  const load = (d: (typeof dev)[0]) => useStore.setState(d.snap as never);
  const settle = (sh: Shared, d: (typeof dev)[0]): Snap => {
    const dd = dedupeLabels(sh.patients, sh.counters);
    const patients = dd.changed ? dd.patients.map((p) => { const label = patientLabel(p.color, p.num, p.redClass, sh.incident.settings.triageSystem); return label === p.label ? p : { ...p, label }; }) : sh.patients;
    return { ...d.snap, ...sh, vehicles: alignVehicles(sh.vehicles, patients, sh.incident.settings), patients, counters: dd.counters, runtime: deriveUsed(sh.runtime, patients) };
  };
  const sync = (d: (typeof dev)[0]) => {
    const c = d.tr.collect(d.snap, t);
    server = applyChanges(server, c, conflicts);
    d.tr.markSent(c);
    d.snap = settle(d.tr.adopt(d.snap, server, c), d);
  };
  sync(dev[0]);
  dev[1].snap = settle(dev[1].tr.adopt(dev[1].snap, server, applyChanges(emptyWire(), dev[1].tr.collect(dev[1].snap, 0)) as never, true), dev[1]);
  const made = new Set<string>();
  /** 只由其中一支改的項目：最後一定要是它最後寫的 */
  const tagBook = new Map<string, string>();
  const noteBook = new Map<string, string>();
  let who = 0;
  let left = 0;
  const cars = new Set<string>();
  const trail: string[] = [];
  const acts: [number, string, () => void][] = [
    [14, '檢傷', () => { if (st().patients.length < 50) { const c = pick(['R', 'Y', 'Y', 'G', 'G', 'G', 'K'] as Color[])!; st().addPatient(c, c === 'R' ? 'A' : undefined); made.add(st().patients.at(-1)!.id); } }],
    [5, '到場', () => { if (st().vehicles.length < 14) { const n = st().vehicles.length; r() < 0.5 ? st().addVehicle(pick(FIRE_UNITS)!.name, pick([91, 92, 93])!, 1, 1, 0) : st().addVehicle(pick(FIRE_UNITS)!.name, pick([91, 92, 93])!, 0, 0, 0, 2); if (st().vehicles.length > n) cars.add(st().vehicles.at(-1)!.id); } }],
    [20, '派車', () => {
      const w = st().patients.filter((p) => p.status === 'waiting' && !p.trapped);
      const sel: Patient[] = [];
      for (let i = 0; i < 1 + Math.floor(r() * 3); i++) { const p = pick(w); if (p && !sel.includes(p) && !loadProblem([...sel, p])) sel.push(p); }
      const v = pick(dispatchOrder(st().vehicles).filter((x) => !x.held || holdUnlocked(st().patients)));
      if (sel.length && v && seatState(sel.length, crewOf(v)) !== 'over') st().dispatchManual(sel.map((p) => p.id), v.id, pick(HOSPITALS)!.id, { sixth: true });
    }],
    [9, '返場', () => { const v = pick(st().vehicles.filter((x) => x.status === 'transport')); if (v) st().setVehicleStatus(v.id, 'standby'); }],
    [5, '撤銷', () => st().undo()],
    [4, '更正', () => { const p = pick(st().patients.filter((x) => x.status === 'sent' && x.vehicleId)); if (p) st().correctTrip(st().patients.filter((x) => x.status === 'sent' && tripKey(x) === tripKey(p)).map((x) => x.id), { hospitalId: pick(HOSPITALS)!.id }, '改送'); }],
    [6, '改人力', () => { const v = pick(st().vehicles); if (v) st().adjustCrew(v.id, 'aux', 1); }],
    [8, '註解（只有 B）', () => { const p = pick(st().patients); if (p && who === 1) { const n = `n${Math.floor(r() * 1e6)}`; st().setPatientNote(p.id, n); noteBook.set(p.id, n); } }],
    [8, '掃拍拍尺（只有 A）', () => { const p = pick(st().patients); if (p && who === 0) { const n = `PP${Math.floor(r() * 1e6)}`; st().setPersonal(p.id, { patNo: n }); tagBook.set(p.id, n); } }],
    [3, '留 1 人', () => { const v = pick(st().vehicles.filter((x) => x.status === 'standby' && crewTotal(x) >= 2)); if (v) (st().leaveHelper(v.id), left++); }],
    [4, '再檢傷', () => { const p = pick(st().patients.filter((x) => x.status === 'waiting')); if (p) st().retriage(p.id, pick(['R', 'Y', 'G'] as Color[])!, 'B'); }],
    [3, '受困', () => { const p = pick(st().patients.filter((x) => x.status === 'waiting' && x.color !== 'K')); if (p) st().setTrapped(p.id, !p.trapped); }],
  ];
  const total = acts.reduce((n, a) => n + a[0], 0);
  const out: { bad: string; ex: string }[] = [];
  for (let i = 0; i < steps; i++) {
    t += 1000 + Math.floor(r() * 20) * 1000;
    vi.setSystemTime(t);
    const d = pick(dev)!;
    who = dev.indexOf(d);
    load(d);
    let k = r() * total;
    const a = acts.find((x) => (k -= x[0]) < 0)!;
    a[2]();
    d.snap = take();
    trail.push(`${d.name}${d.online ? '' : '(斷線)'}${a[1]}`);
    if (mode === 'calm') {
      for (const x of [d, ...dev.filter((y) => y !== d)]) (t += 300, vi.setSystemTime(t), sync(x));
      continue;
    }
    if (r() < 0.04) d.online = !d.online;
    // 網頁被系統關掉再打開：同步狀態從存檔接回（同 client.ts 的 resume）
    if (r() < 0.03) {
      const c = d.tr.collect(d.snap, t);
      const pend = new Set([...Object.keys(c.patients).map((k) => `p:${k}`), ...Object.keys(c.vehicles).map((k) => `v:${k}`), ...Object.keys(c.runtime).map((k) => `r:${k}`), ...Object.keys(c.incident).map((k) => `i:${k}`)]);
      const old = d.tr;
      const copy = <T,>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
      d.snap = { ...copy(d.snap), undoStack: copy(d.snap.undoStack) };
      d.tr = new Tracker(d.name);
      const link = (k: string, cur: unknown) => { const ref = pend.has(k) ? copy(old.refs.get(k)?.ref) : cur; if (!pend.has(k) || (ref && typeof ref === 'object') || (ref === null && k.startsWith('i:'))) d.tr.refs.set(k, { ref, u: -1 }); };
      for (const p of d.snap.patients) link(`p:${p.id}`, p);
      for (const v of d.snap.vehicles) link(`v:${v.id}`, v);
      for (const [h, x] of Object.entries(d.snap.runtime)) link(`r:${h}`, x);
      for (const f of INCIDENT_FIELDS) link(`i:${f}`, d.snap.incident[f] ?? null);
      trail.push(`${d.name}重開網頁`);
    }
    // 約每 1–2 個動作同步一次
    for (const x of dev) if (x.online && r() < 0.6) (t += 300, vi.setSystemTime(t), sync(x));
  }
  for (let i = 0; i < 4; i++) for (const d of dev) (t += 1000, vi.setSystemTime(t), sync(d));
  const say = (bad: string) => { if (!out.some((o) => o.bad === bad)) out.push({ bad, ex: `種子 ${seed}：…${trail.slice(-6).join(' → ')}` }); };
  const [A, B] = dev.map((d) => d.snap);
  /** 欄位順序不影響比較 */
  const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x);
  const norm = (s: Snap) => JSON.stringify(sorted([[...s.patients].sort((x, y) => (x.id < y.id ? -1 : 1)), [...s.vehicles].sort((x, y) => (x.id < y.id ? -1 : 1)), Object.values(s.runtime).map((x) => x.used)]));
  if (norm(A) !== norm(B)) {
    say('兩支手機最後不一致');
    if (process.env.FUZZ_PRINT) for (const k of ['patients', 'vehicles'] as const) for (const x of A[k]) { const y = (B[k] as { id: string }[]).find((z) => z.id === x.id) as object | undefined; const ks = Object.keys({ ...x, ...y }).filter((q) => JSON.stringify(sorted((x as never)[q])) !== JSON.stringify(sorted((y as never)?.[q]))); if (ks.length && !out.some((o) => o.ex.startsWith('差異'))) out.push({ bad: `不一致的欄位：${k} ${ks.join(',')}`, ex: `差異 種子 ${seed} ${ks.slice(0, 2).map((q) => `${q} ${JSON.stringify((x as never)[q])?.slice(0, 120)} ／ ${JSON.stringify((y as never)?.[q])?.slice(0, 120)}`).join('；')}` }); }
  }
  for (const id of made) if (!A.patients.some((p) => p.id === id)) say('傷患不見了');
  for (const id of cars) if (!A.vehicles.some((v) => v.id === id)) say('車輛不見了');
  for (const p of A.patients) {
    if ((p.personal?.patNo ?? '') !== (tagBook.get(p.id) ?? '')) say('拍拍尺號碼被蓋掉');
    if ((p.note ?? '') !== (noteBook.get(p.id) ?? '')) say('註解被蓋掉');
  }
  if ((A.incident.helpers ?? []).length !== left) say('現場協助人員不見');
  if (mode === 'calm' && conflicts.length) say(`沒有同時派車卻誤報衝突：${conflicts[0].replace(/[黃紅綠黑]\d+(-\w)?|（.*?）|^\S+\d+/g, 'X')}`);
  if (new Set(A.patients.map((p) => p.label)).size !== A.patients.length) say('代碼重複');
  if (!headcount(A.patients).ok) say('人數不符');
  const trips = new Map<string, Patient[]>();
  for (const p of A.patients) {
    if (p.status === 'sent') trips.set(tripKey(p), [...(trips.get(tripKey(p)) ?? []), p]);
    else if (p.vehicleId || p.hospitalId) say('待送卻留著車或醫院');
  }
  for (const ps of trips.values()) {
    if (new Set(ps.map((p) => p.hospitalId)).size > 1) say('同一趟送不同醫院');
  }
  for (const v of A.vehicles) {
    const mine = [...trips.values()].filter((ps) => ps[0].vehicleId === v.id);
    if (mine.length !== v.trips) say(`車輛趟數不符（${v.trips > mine.length ? '多算' : '少算'}）`);
    if (v.status === 'transport' && !mine.length) say('車在運送中，車上卻沒有人');
    if ((v.status === 'transport') !== !!v.returnAt) say('運送狀態與返場時間不符');
  }
  return out;
}

const all = new Map<string, { n: number; ex: string }>();
describe('兩支手機同時操作 50 人', () => {
  beforeAll(() => void vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());
  it('最後兩邊一致、資料不遺失、車與人對得上', () => {
    for (let s = 1; s <= Number(process.env.FUZZ_SEEDS ?? 30); s++) for (const f of [...run(s, 200), ...run(s, 120, 'calm')]) all.set(f.bad, { n: (all.get(f.bad)?.n ?? 0) + 1, ex: all.get(f.bad)?.ex ?? f.ex });
    if (all.size && process.env.FUZZ_PRINT) console.log([...all].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `${v.n}×  ${k}\n        ${v.ex}`).join('\n'));
    expect([...all.keys()]).toEqual([]);
  }, 60000);
});
