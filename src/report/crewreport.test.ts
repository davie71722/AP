// 2026/12/27 演練回饋：回報標註 TP／T2／義消役男、拍拍尺；傷情報告不寫處置；黑牌位置以動線點位為準
import { describe, expect, it } from 'vitest';
import { confirmDispatch, correctTrip } from '../engine/actions';
import { sceneCapacity } from '../engine/capacity';
import { crewOf, seatState } from '../engine/loading';
import { initialRuntimes } from '../data/hospitals';
import { combineRules } from '../engine/rules';
import { crewLine, crewShort, DEFAULT_SETTINGS, emtHelpers, morguePlace, spareCrewKind, type Incident, type Patient, type Vehicle } from '../types';
import { buildReport, buildTransportReport, crewSumLine, dispatchShareText, morgueText, tripsShareText } from './report';

const T = (h: number, m: number) => new Date(2026, 11, 27, h, m).getTime();
const V = (id: string, name: string, emtp: number, emt2: number, aux = 0, p: Partial<Vehicle> = {}): Vehicle =>
  ({ id, name, unit: name, source: 'county', originLat: 0, originLng: 0, status: 'standby', addedAt: 0, trips: 0, emtp, emt2, aux, ...p }) as Vehicle;
const P = (id: string, color: Patient['color'], label: string, p: Partial<Patient> = {}): Patient =>
  ({ id, color, label, num: 1, seq: 1, prevLabels: [], tags: [], status: 'sent', history: [], hospitalId: 'dongyuan', ...p }) as Patient;
const inc = (p: Partial<Incident> = {}) =>
  ({ types: [], log: [], settings: DEFAULT_SETTINGS, drill: true, name: '國一追撞', startAt: T(0, 0), ...p }) as unknown as Incident;
const HID = Object.keys(initialRuntimes())[0];
const sug = (vid: string, ids: string[]) => ({ patientIds: ids, vehicleId: vid, hospitalId: HID, goMin: 10, backMin: 10 }) as never;

describe('隨車人力標註', () => {
  it('短寫與回報寫法', () => {
    expect(crewShort({ emtp: 1, emt2: 2, aux: 1 })).toBe('TP＋T2×2＋義消/役男');
    expect(crewLine({ emtp: 1, emt2: 2, aux: 1 })).toBe('TP×1、T2×2、義消/役男×1');
    expect(crewLine({ emtp: 0, emt2: 2 })).toBe('T2×2');
  });
  it('義消／役男佔座位，但不算救護員照顧人力', () => {
    const v = V('a', '新工92', 1, 1, 1);
    expect(crewOf(v)).toBe(3);
    expect(seatState(3, crewOf(v))).toBe('sixth');
    expect(sceneCapacity([], [v], 0).staff).toBe(2);
    expect(emtHelpers([{ kind: 'aux' }, { kind: 'emt2' }])).toBe(1);
  });
  it('留 1 人在現場：先留義消／役男，再來 T2、TP', () => {
    expect([spareCrewKind({ emtp: 1, emt2: 1, aux: 1 }), spareCrewKind({ emtp: 1, emt2: 2 }), spareCrewKind({ emtp: 3 })]).toEqual(['aux', 'emt2', 'emtp']);
  });
  it('後送彙整：每趟標註、上方合計；同一台車跑兩趟合計只算一次', () => {
    const vs = [V('a', '新工92', 1, 1), V('b', '湖口92', 0, 2, 1)];
    const trips = [
      [P('1', 'R', '紅1-A', { vehicleId: 'a', sentAt: T(0, 10) })],
      [P('2', 'Y', '黃1', { vehicleId: 'b', sentAt: T(0, 12) }), P('3', 'G', '綠1', { vehicleId: 'b', sentAt: T(0, 12) })],
      [P('4', 'R', '紅2-A', { vehicleId: 'a', sentAt: T(1, 0) })],
    ];
    const t = tripsShareText(trips, vs, inc());
    expect(t).toContain('• 隨車人力合計：TP×1、T2×3、義消/役男×1');
    expect(t).toContain('1. 新工92（TP×1、T2×1） ➔');
    expect(t).toContain('2. 湖口92（T2×2、義消/役男×1） ➔');
    expect(dispatchShareText(trips[0], vs)).toContain('新工92（TP×1、T2×1） ➔');
  });
  it('以出發當下為準：出發後車上換人，不會改到先前那一趟；更正換車才跟著換', () => {
    const vs = [V('a', '新工92', 1, 1, 1), V('b', '湖口92', 0, 2)];
    const p = P('1', 'R', '紅1-A', { status: 'waiting', hospitalId: undefined });
    let d = confirmDispatch({ patients: [p], vehicles: vs, runtime: initialRuntimes(), log: [] }, sug('a', ['1']), T(0, 10), DEFAULT_SETTINGS, combineRules([]));
    d = { ...d, vehicles: d.vehicles.map((v) => (v.id === 'a' ? { ...v, emt2: 0, aux: 0 } : v)) };
    expect(buildTransportReport(d.patients, d.vehicles)).toContain('新工92（TP×1、T2×1、義消/役男×1）後送');
    const c = correctTrip(d, ['1'], { vehicleId: 'b' }, '派錯車', T(0, 15));
    expect(c.patients[0].crewAtSent).toBe(2);
    expect(buildTransportReport(c.patients, c.vehicles)).toContain('湖口92（T2×2）後送');
  });
  it('其他車輛沒有人力，不寫空括號', () => {
    const g = P('1', 'G', '綠1', { byDuty: true, byKind: '巴士', sentAt: T(0, 10) });
    expect(crewSumLine([g], [])).toBe('');
    expect(buildTransportReport([g], [])).toMatch(/00:10 巴士後送$/);
  });
  it('回報文字列出義消／役男', () => {
    expect(buildReport(inc(), [], [V('a', '新工92', 1, 1, 2)], initialRuntimes(), T(0, 20))).toContain('• 現場現有人力：EMTP 1、EMT-2 1、義消/役男 2');
  });
});

describe('傷情初步報告', () => {
  const p = P('1', 'R', '紅1-C', {
    vehicleId: 'a', sentAt: T(0, 10), note: '意識模糊', personal: { patNo: 'PP-778', name: '王小明', phone: '0912345678' },
    trauma: [{ id: 'r-ptx', name: '氣血胸', sides: ['左'], acts: ['呼吸音減弱(左)', '已針刺減壓(左)', 'NRM給氧'] }, { id: 'r-art', name: '動脈大出血', sides: ['右下肢'], acts: ['已上止血帶(00:05)'] }],
  });
  const t = buildTransportReport([p], [V('a', '新工92', 1, 1)]);
  it('有拍拍尺與傷勢（含評估、註解）', () => {
    expect(t).toContain('• 紅1-C｜拍拍尺 PP-778｜');
    expect(t).toContain('左側氣血胸併呼吸音減弱');
    expect(t).toContain('右下肢動脈大出血');
    expect(t).toContain('意識模糊');
  });
  it('不寫處置、姓名、電話', () => {
    for (const x of ['處置', '針刺', '給氧', '止血帶', '王小明', '0912']) expect(t, x).not.toContain(x);
  });
  it('沒掃到會標「未掃」；唯讀者與黑牌不提示', () => {
    const q = { ...p, personal: undefined };
    expect(buildTransportReport([q], [])).toContain('｜拍拍尺未掃｜');
    expect(buildTransportReport([q], [], true)).not.toContain('拍拍尺');
    expect(buildTransportReport([{ ...q, color: 'K', label: '黑1' }], [])).not.toContain('拍拍尺');
  });
});

describe('黑牌暫置區位置', () => {
  const pt = { lat: 24.8, lng: 121, at: 1 };
  const k = [P('k', 'K', '黑1', { status: 'waiting' })];
  it('動線設了大體安置區就算有位置，說明可不填', () => {
    expect(morguePlace({ points: { morgue: pt } })).toBe('已設定（見動線點位）');
    expect(morguePlace({ points: { morgue: { ...pt, note: '南側空地' } } })).toBe('南側空地');
    expect(morgueText(inc({ points: { morgue: pt } }), k)).not.toContain('暫置區未指定');
  });
  it('舊案件先前填的文字仍保留；都沒有才是未指定', () => {
    expect(morguePlace({ morgue: { location: '收費站' } })).toBe('收費站');
    expect(morguePlace({ points: { morgue: pt }, morgue: { location: '收費站' } })).toBe('收費站');
    expect(morgueText(inc(), k)).toContain('暫置區未指定');
  });
});
