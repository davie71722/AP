// 分享標記、更正車趟、多趟彙整文字
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Incident, type Patient, type Vehicle } from '../types';
import { correctTrip } from './actions';
import { HOSPITALS, initialRuntimes } from '../data/hospitals';
import { tripsShareText } from '../report/report';
import { localFirst, localTest } from './plan';

const T = Date.UTC(2026, 11, 26, 6, 0);
const P = (id: string, over: Partial<Patient>): Patient =>
  ({ id, num: 1, label: id, color: 'R', prevLabels: [], seq: 1, history: [], status: 'sent', tags: [], vehicleId: 'v1', hospitalId: 'tungyuan', sentAt: T, arriveAt: T + 15 * 60000, ...over }) as Patient;
const V = (id: string, over: Partial<Vehicle> = {}): Vehicle =>
  ({ id, name: id === 'v1' ? '竹北91' : '光明91', unit: '竹北', status: 'transport', trips: 1, addedAt: T, emtp: 1, emt2: 1, returnAt: T + 40 * 60000, ...over }) as Vehicle;
const other = HOSPITALS.find((h) => h.id !== 'tungyuan')!;
const inc = { name: '國1追撞', date: '2026-12-26', drill: true, types: [], settings: DEFAULT_SETTINGS } as unknown as Incident;

describe('更正車趟', () => {
  const st = { patients: [P('紅1-A', { sharedAt: T + 60000 })], vehicles: [V('v1')], runtime: initialRuntimes(), log: [] };
  const r = correctTrip(st, ['紅1-A'], { hospitalId: other.id, arriveAt: T + 25 * 60000, returnAt: T + 60 * 60000 }, '醫院拒收', T + 120000);
  it('改了醫院就變回未分享，提醒重新通報', () => expect(r.patients[0].sharedAt).toBeUndefined());
  it('標示原本的車與醫院、原因', () => {
    expect(r.patients[0].corrected).toMatchObject({ from: '竹北91 ➔ 竹北東元', reason: '醫院拒收' });
  });
  it('返場時間跟著新醫院重算', () => expect(r.vehicles[0].returnAt).toBe(T + 60 * 60000));
  it('沒填原因或沒改就不動', () => {
    expect(correctTrip(st, ['紅1-A'], { hospitalId: other.id }, ' ', T)).toBe(st);
    expect(correctTrip(st, ['紅1-A'], { hospitalId: 'tungyuan' }, '登錄錯誤', T)).toBe(st);
  });
});

describe('多趟一起分享', () => {
  const personal = { name: '陳某某', phone: '0912345678', patNo: 'A123' };
  const trips = [[P('紅1-A', { personal })], [P('黃1', { color: 'Y', vehicleId: 'v2', hospitalId: other.id }), P('綠1', { color: 'G', vehicleId: 'v2', hospitalId: other.id })]];
  const text = tripsShareText(trips, [V('v1'), V('v2')], inc);
  it('案件只寫一次，逐趟列出', () => {
    expect(text.split('\n')[0]).toBe('【演練】【後送彙整】國1追撞｜2 趟 3 人（紅1 黃1 綠1）');
    expect(text).toContain('1. 竹北91（TP×1、T2×1） ➔ 竹北東元');
    expect(text).toContain(`2. 光明91（TP×1、T2×1） ➔ ${other.short}`);
    expect(text.match(/國1追撞/g)).toHaveLength(1);
  });
  it('不含姓名與電話；拍拍尺號碼照帶', () => {
    expect(text).not.toContain('陳某某');
    expect(text).not.toContain('0912345678');
    expect(text).toContain('A123');
  });
  it('只選一趟時用原本的發車格式', () => expect(tripsShareText([trips[0]], [V('v1')], inc)).toContain('【發車】'));
});

describe('醫院分組', () => {
  const list = HOSPITALS.map((h, i) => ({ hospitalId: h.id, goMin: i }));
  it('分組標題和排序用同一條規則', () => {
    const isLocal = localTest(HOSPITALS, '竹北');
    const sorted = localFirst(list, HOSPITALS, '竹北');
    const firstOut = sorted.findIndex((x) => !isLocal(x));
    expect(firstOut).toBeGreaterThan(0);
    expect(sorted.slice(firstOut).every((x) => !isLocal(x))).toBe(true);
  });
});
