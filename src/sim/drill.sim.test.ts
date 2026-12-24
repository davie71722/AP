// 全縣演練模擬：各分隊轄區 10 人、竹北體育場 30 人場館倒塌（全縣出動）。
// 以 App 真正的狀態與派車邏輯逐分鐘模擬；後送官每次採用畫面上的預設選擇
// （系統建議的病人組合 → 待命最久的車 → 醫院排序第一，新竹縣市優先）。
// 結果寫入 docs/SIMULATION.md。執行：SIM_REPORT=1 npx vitest run src/sim
import { writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { HOSPITALS, HOSPITAL_BY_ID } from '../data/hospitals';
import { FIRE_UNITS, SUPPORT_SOURCES } from '../data/places';
import { computePlan, effectiveCap, fitClass, localFirst } from '../engine/plan';
import { combineRules } from '../engine/rules';
import { useStore } from '../store/store';
import { etaFromUnit } from '../travel';
import { dispatchOrder, type Color, type IncidentLocation, type RedClass } from '../types';
import { Tracker, applyChanges, emptyWire } from '../sync/wire';

const MIN = 60000;
const T0 = new Date(2026, 11, 26, 14, 0).getTime();
const report: string[] = [];

interface Arrival {
  at: number; // 分
  unit: string;
  num: number;
  tp: number;
  t2: number;
}
interface Scenario {
  title: string;
  loc: IncidentLocation;
  types: string[];
  /** [顏色, 紅傷分類, 受困到第幾分脫困] */
  patients: [Color, RedClass?, number?][];
  arrivals: Arrival[];
}
interface Result {
  title: string;
  area: string;
  clearMin: number | null;
  trips: number;
  vehicles: number;
  perHospital: Record<string, Record<'R' | 'Y' | 'G', number>>;
  redGeneral: number;
  outCounty: number;
  maxRedGo: number;
  overCap: string[];
  stalls: string[];
  waitingLeft: number;
  payloadKB: number;
  errors: string[];
  wire: unknown;
}

function now() {
  return Date.now();
}

function run(sc: Scenario): Result {
  const st = useStore.getState;
  vi.setSystemTime(T0);
  st().clearIncident();
  st().setCaseInfo({ name: sc.title, date: '2026-12-26', drill: true });
  st().setLocation(sc.loc);
  for (const t of sc.types) st().toggleType(t);
  st().startIncident(false);
  const errors: string[] = [];
  const stalls: string[] = [];
  // 病人一次全部檢傷登錄（第 0–2 分）
  for (const [c, cls] of sc.patients) st().addPatient(c, cls);
  const trapAt = new Map<string, number>();
  st().patients.forEach((p, i) => {
    const t = sc.patients[i]?.[2];
    if (t !== undefined) {
      st().setTrapped(p.id, true);
      trapAt.set(p.id, t);
    }
  });
  const rules = combineRules(st().incident.types);
  const area = st().incident.location?.area ?? st().incident.location?.township;
  let clearMin: number | null = null;
  let trips = 0;
  const goByPatient = new Map<string, number>();
  for (let m = 0; m <= 300; m++) {
    vi.setSystemTime(T0 + m * MIN);
    st().tick();
    try {
      for (const a of sc.arrivals.filter((x) => x.at === m)) st().addVehicle(a.unit, a.num, a.tp, a.t2);
      for (const [id, t] of trapAt) if (t === m) st().setTrapped(id, false);
      for (const v of st().vehicles) if (v.status === 'transport' && v.returnAt && v.returnAt <= now()) st().setVehicleStatus(v.id, 'standby');
      // 後送官：有可派的車與待送病人就派
      for (let guard = 0; guard < 20; guard++) {
        const s = st();
        const waiting = s.patients.filter((p) => p.status === 'waiting' && p.color !== 'K');
        if (!waiting.length) break;
        const ready = dispatchOrder(s.vehicles).filter((v) => v.status === 'standby' && (!v.held || waiting.length <= 2));
        if (!ready.length) break;
        const plan = computePlan({ now: now(), patients: s.patients, vehicles: s.vehicles, hospitals: HOSPITALS, runtime: s.runtime, travel: s.travel.byHospital, settings: s.incident.settings, rules, area });
        const sug = plan.suggestions.find((x) => x.availableMin <= 0 && x.patientIds.every((id) => waiting.some((p) => p.id === id && !p.trapped)));
        const free = waiting.filter((p) => !p.trapped);
        if (!free.length) break;
        const ids = sug ? sug.patientIds : [free[0].id];
        if (!sug) stalls.push(`${m}′ 無建議組合，手動選 ${free[0].label}`);
        const ranking = localFirst(
          computePlan({ now: now(), patients: s.patients, vehicles: s.vehicles, hospitals: HOSPITALS, runtime: s.runtime, travel: s.travel.byHospital, settings: s.incident.settings, rules, area, rankFor: ids }).ranking ?? [],
          HOSPITALS,
          area,
        );
        const hid = ranking.find((r) => r.fits)?.hospitalId ?? ranking[0]?.hospitalId;
        if (!hid) {
          stalls.push(`${m}′ 沒有可收治醫院`);
          break;
        }
        const before = st().patients.filter((p) => p.status === 'sent').length;
        const v = ready[0];
        if (v.held) st().overrideHold(v.id, '剩最後病人');
        st().dispatchManual(ids, v.id, hid);
        if (st().patients.filter((p) => p.status === 'sent').length === before) {
          stalls.push(`${m}′ 派車未成功（${ids.length} 人 → ${HOSPITAL_BY_ID[hid].short}）`);
          break;
        }
        trips++;
        const go = ranking.find((r) => r.hospitalId === hid)?.goMin ?? 0;
        ids.forEach((id) => goByPatient.set(id, go));
      }
    } catch (e) {
      errors.push(`${m}′ ${String((e as Error).message ?? e)}`);
    }
    const left = st().patients.filter((p) => p.status === 'waiting' && p.color !== 'K').length;
    if (!left && clearMin === null) clearMin = m;
    if (clearMin !== null && m > clearMin + 1) break;
  }
  const s = st();
  const perHospital: Result['perHospital'] = {};
  let redGeneral = 0;
  let outCounty = 0;
  let maxRedGo = 0;
  for (const p of s.patients) {
    if (p.status !== 'sent' || !p.hospitalId || p.color === 'K') continue;
    const h = HOSPITAL_BY_ID[p.hospitalId];
    const c = p.color as 'R' | 'Y' | 'G';
    perHospital[h.short] ??= { R: 0, Y: 0, G: 0 };
    perHospital[h.short][c]++;
    // 紅傷送到「創傷分級也只有一般級」的醫院才算不當（竹東榮總為一般級但外傷中度，可收紅傷）
    if (c === 'R' && fitClass(h, 'R', rules.trauma) === 'general') redGeneral++;
    if (h.county !== '新竹縣' && h.county !== '新竹市') outCounty++;
    if (c === 'R') maxRedGo = Math.max(maxRedGo, goByPatient.get(p.id) ?? 0);
  }
  const overCap: string[] = [];
  for (const h of HOSPITALS) {
    const rt = s.runtime[h.id];
    const cap = effectiveCap(h, rt, s.incident.settings);
    for (const c of ['R', 'Y', 'G'] as const) if (rt.used[c] > cap[c]) overCap.push(`${h.short}${c} ${rt.used[c]}/${cap[c]}`);
  }
  // 同步資料量：整個案件轉成同步格式的大小
  const tr = new Tracker('sim');
  const wire = applyChanges(emptyWire(), tr.collect({ incident: s.incident, patients: s.patients, vehicles: s.vehicles, runtime: s.runtime, counters: s.counters, seq: s.seq }, now()));
  return {
    title: sc.title,
    area: `${s.incident.location?.unit ?? '—'}分隊轄區`,
    clearMin,
    trips,
    vehicles: s.vehicles.length,
    perHospital,
    redGeneral,
    outCounty,
    maxRedGo: Math.round(maxRedGo),
    overCap,
    stalls,
    waitingLeft: s.patients.filter((p) => p.status === 'waiting' && p.color !== 'K').length,
    payloadKB: Math.round(JSON.stringify(wire).length / 1024),
    errors,
    wire,
  };
}

/** 依分隊到現場的車程排出到場順序（轄區分隊先到） */
function arrivalsFor(loc: IncidentLocation, units: string[], perUnit: number, extraSupport: string[] = []): Arrival[] {
  const out: Arrival[] = [];
  for (const name of units) {
    const u = FIRE_UNITS.find((x) => x.name === name)!;
    const eta = Math.max(4, Math.round(etaFromUnit(u, loc)));
    for (let k = 0; k < perUnit; k++) out.push({ at: eta + k * 6, unit: name, num: 91 + k, tp: 1, t2: 1 });
  }
  extraSupport.forEach((name, i) => {
    const src = SUPPORT_SOURCES.find((x) => x.name === name)!;
    out.push({ at: 25 + i * 5, unit: name, num: 1 + (i % 4), tp: 0, t2: 2 });
    void src;
  });
  return out;
}

function nearestUnits(loc: IncidentLocation, n: number): string[] {
  return FIRE_UNITS.map((u) => ({ u, eta: etaFromUnit(u, loc) }))
    .sort((a, b) => a.eta - b.eta)
    .slice(0, n)
    .map((x) => x.u.name);
}

function fmtHosp(r: Result) {
  return Object.entries(r.perHospital)
    .map(([h, c]) => `${h} ${['R', 'Y', 'G'].map((k) => (c[k as 'R'] ? `${k}${c[k as 'R']}` : '')).filter(Boolean).join('')}`)
    .join('、');
}

const unitResults: Result[] = [];

describe('全縣演練模擬', () => {
  for (const u of FIRE_UNITS) {
    it(`${u.name}分隊轄區 10 人`, () => {
      // 轄區內、離分隊約 1.5 公里處（交通事故）
      const loc: IncidentLocation = { kind: 'pin', label: `${u.name}分隊轄區事故`, lat: u.lat + 0.008, lng: u.lng + 0.009 };
      const pts: Scenario['patients'] = [['R', 'C'], ['R', 'B', 12], ['Y'], ['Y'], ['Y'], ['G'], ['G'], ['G'], ['G'], ['K']];
      const units = nearestUnits(loc, 4);
      const r = run({ title: `${u.name}轄區車禍演練`, loc, types: ['traffic'], patients: pts, arrivals: arrivalsFor(loc, units, 1) });
      unitResults.push(r);
      expect(r.errors).toEqual([]);
      expect(r.waitingLeft).toBe(0);
      expect(r.redGeneral).toBe(0);
    });
  }

  it('竹北體育場 30 人場館倒塌（全縣出動）', async () => {
    const loc: IncidentLocation = { kind: 'pin', label: '新竹縣立體育場（竹北）', lat: 24.8216, lng: 121.0264 };
    const pts: Scenario['patients'] = [
      ['R', 'C', 15], ['R', 'B'], ['R', 'A', 25], ['R', 'C'], ['R', 'D'], ['R', 'C', 35],
      ['Y'], ['Y', undefined, 20], ['Y'], ['Y'], ['Y'], ['Y'], ['Y'], ['Y'], ['Y'],
      ['G'], ['G'], ['G'], ['G'], ['G'], ['G'], ['G'], ['G'], ['G'], ['G'], ['G'], ['G'],
      ['K'], ['K'], ['K'],
    ];
    const all = FIRE_UNITS.map((u) => u.name);
    const r = run({ title: '竹北體育場場館倒塌', loc, types: ['collapse'], patients: pts, arrivals: arrivalsFor(loc, all, 1, ['新竹市支援', '新竹市支援', '桃園支援']) });
    expect(r.errors).toEqual([]);
    expect(r.waitingLeft).toBe(0);
    expect(r.redGeneral).toBe(0);
    // 壓力測試用：匯出案件結束時的同步資料
    if (process.env.SIM_WIRE_OUT) writeFileSync(process.env.SIM_WIRE_OUT, JSON.stringify(r.wire));
    report.push(
      '## 竹北體育場 30 人場館倒塌（全縣 22 分隊各 1 車＋新竹市 2、桃園 1 支援）',
      '',
      `- 病人：紅 6（3 位受困，第 15、25、35 分脫困）、黃 9（1 位受困至第 20 分）、綠 12、黑 3`,
      `- 車輛 ${r.vehicles} 台、共 ${r.trips} 趟；現場清空：第 ${r.clearMin} 分`,
      `- 紅傷最遠車程 ${r.maxRedGo} 分；紅傷送到不能收紅傷的醫院：${r.redGeneral}；送外縣市：${r.outCounty} 人`,
      `- 醫院分配：${fmtHosp(r)}`,
      `- 超過收治量能：${r.overCap.join('、') || '無'}`,
      `- 卡住紀錄：${r.stalls.join('；') || '無'}`,
      `- 同步資料量（整個案件）：約 ${r.payloadKB} KB`,
      '',
    );
  });

  afterAll(() => {
    const rows = unitResults.map(
      (r) =>
        `| ${r.title.replace('轄區車禍演練', '')} | ${r.area} | ${r.clearMin ?? '未清空'} | ${r.trips} | ${r.maxRedGo} | ${r.outCounty} | ${fmtHosp(r)} | ${[...r.overCap, ...r.stalls, ...r.errors].join('；') || '—'} |`,
    );
    const body = [
      '# 全縣演練模擬結果',
      '',
      '以 App 實際的派車與醫院建議邏輯逐分鐘模擬；後送官每次都採用畫面上的預設選擇。車程用離線估算（不耗 Google 額度）。',
      '各分隊情境：轄區內交通事故 10 人（紅 2〔1 位受困至第 12 分〕、黃 3、綠 4、黑 1），最近 4 個分隊各 1 車依車程陸續到場，第 1 輛留守。',
      '',
      '| 分隊 | 判定轄區 | 清空（分） | 趟數 | 紅傷最遠車程（分） | 外縣市（人） | 醫院分配 | 問題 |',
      '|---|---|---|---|---|---|---|---|',
      ...rows,
      '',
      ...report,
    ].join('\n');
    // 只在要求時更新報告（SIM_REPORT=1），一般測試不改檔案
    if (process.env.SIM_REPORT) writeFileSync(new URL('../../docs/SIMULATION.md', import.meta.url), body + '\n');
  });
});

vi.useFakeTimers({ toFake: ['Date'] });
