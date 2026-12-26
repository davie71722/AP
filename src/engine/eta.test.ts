// 2026/12/27 回饋：救護車速度 1.5 倍、預估抵院即時更新、分享時間以按下當時為準
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HOSPITALS, initialRuntimes } from '../data/hospitals';
import { dispatchShareText, etaText, hospitalNotice, tripsShareText } from '../report/report';
import { sourceEtaMin, useStore } from '../store/store';
import { DEFAULT_SETTINGS, type IncidentLocation, type Patient, type TravelEntry } from '../types';
import { computePlan, effectiveTravel } from './plan';
import { combineRules } from './rules';

const st = () => useStore.getState();
const min = 60000;
const loc = { kind: 'township', label: '竹北', lat: 24.8383, lng: 121.0077, township: '竹北' } as unknown as IncidentLocation;
/** 每家醫院一般行車 go 分 */
const online = (go: (i: number) => number) => Object.fromEntries(HOSPITALS.map((h, i) => [h.id, { go: go(i), back: go(i), source: 'online', km: 20 } as TravelEntry]));

describe('救護車車程', () => {
  const t = { go: 30, back: 24, source: 'online', km: 20 } as TravelEntry;
  it('一般行車 30 分 → 救護車 20 分；一般車輛照 30 分；人工修正直接加減', () => {
    expect(effectiveTravel(t, undefined, DEFAULT_SETTINGS)).toEqual({ go: 20, back: 16, road: 30 });
    expect(effectiveTravel(t, undefined, DEFAULT_SETTINGS, 1)!.go).toBe(30);
    expect(effectiveTravel(t, { travelAdjustMin: 5 } as never, DEFAULT_SETTINGS)!.go).toBe(25);
    expect(effectiveTravel(t, undefined, { ...DEFAULT_SETTINGS, ambulanceSpeed: undefined as never })!.go).toBe(20);
  });
  it('分隊到現場也照救護車速度', () => {
    const travel = { byHospital: {}, unitEta: { 竹北: 9 }, forKey: `${loc.lat},${loc.lng}`, updatedAt: 1, source: 'online' } as never;
    const a = sourceEtaMin('竹北', loc, travel, DEFAULT_SETTINGS)!, b = sourceEtaMin('竹北', loc, travel, { ...DEFAULT_SETTINGS, ambulanceSpeed: 1 })!;
    expect(b.min / a.min).toBeCloseTo(1.5);
  });
  it('醫院建議的順序不受救護車速度影響', () => {
    for (const color of ['R', 'Y', 'G'] as const) {
      const p = { id: 'p', color, label: 'x', num: 1, seq: 1, tags: [], prevLabels: [], status: 'waiting', history: [], redClass: 'A' } as unknown as Patient;
      for (const seed of [3, 7, 11, 17]) {
        const order = (speed: number) =>
          computePlan({ now: 0, patients: [p], vehicles: [], hospitals: HOSPITALS, runtime: initialRuntimes(), travel: online((i) => 6 + ((i * seed) % 45)), settings: { ...DEFAULT_SETTINGS, ambulanceSpeed: speed }, rules: combineRules([]), area: '竹北', rankFor: ['p'] }).ranking!.map((r) => r.hospitalId);
        expect(order(1.5)).toEqual(order(1));
      }
    }
  });
});

describe('預估抵院即時更新', () => {
  const T0 = new Date(2026, 11, 27, 1, 0).getTime();
  const HID = HOSPITALS[0].id;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    st().clearIncident();
    st().setCaseInfo({ name: '測試', drill: true });
    useStore.setState((s) => ({ incident: { ...s.incident, location: loc, startAt: T0, settings: { ...DEFAULT_SETTINGS, firstVehicleHold: false } }, travel: { byHospital: online(() => 30), updatedAt: T0, source: 'online', forKey: 'x' } as never }));
    st().addVehicle('竹北', 91, 1, 1);
    st().addPatient('R', 'A');
    st().dispatchManual([st().patients[0].id], st().vehicles[0].id, HID);
    return () => vi.useRealTimers();
  });
  const eta = () => (st().patients[0].arriveAt! - T0) / min;

  it('出發＋上車 5 分＋30÷1.5＝25 分', () => expect(eta()).toBe(25));
  it('途中改車速、人工修正車程：跟著更新', () => {
    st().updateSettings({ ambulanceSpeed: 1 });
    expect(eta()).toBe(35);
    st().updateSettings({ ambulanceSpeed: 1.5 });
    st().adjustTravel(HID, 5);
    expect(eta()).toBe(30);
    expect(st().patients[0].etaSource).toBe('manual');
  });
  it('已過預估抵院時間：保留當時紀錄，不回頭改', () => {
    vi.setSystemTime(T0 + 40 * min);
    st().updateSettings({ ambulanceSpeed: 1 });
    expect(eta()).toBe(25);
  });
  it('分享文字的剩餘時間以按下當時為準', () => {
    const ps = [st().patients[0]], vs = st().vehicles, inc = st().incident;
    expect(etaText(ps[0].arriveAt, T0 + 10 * min)).toBe('01:25（約 15 分後）');
    expect(dispatchShareText(ps, vs, inc, T0 + 10 * min)).toContain('ETA 01:25（約 15 分後）');
    expect(hospitalNotice(ps, vs[0], inc, T0 + 18 * min)).toContain('• 預估抵院：01:25（約 7 分後）');
    expect(tripsShareText([ps, ps], vs, inc, T0 + 30 * min)).toContain('ETA 01:25（應已抵院）');
    expect(dispatchShareText(ps, vs, inc)).toContain('ETA 01:25（01:00 出發）');
  });
});
