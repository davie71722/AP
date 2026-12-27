// 2026/12/26 演練回饋的修正：用測試鎖住，避免日後改壞
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, hospitalState, parseAge, POINT_KINDS } from '../types';
import { useStore } from '../store/store';
import { computeNotices } from './notices';
import { byPriority, canAddGreen, loadProblem } from './loading';
import { buildReport } from '../report/report';
import { initialRuntimes } from '../data/hospitals';
import type { Incident, Patient, Vehicle } from '../types';

const inc = (over: Partial<Incident> = {}): Incident =>
  ({ id: 'i1', drill: true, name: '測試', startAt: 1, settings: DEFAULT_SETTINGS, log: [], types: [], ...over }) as Incident;
const pt = (id: string, color: Patient['color'], n = 1): Patient =>
  ({ id, num: n, label: id, prevLabels: [], seq: n, history: [], color, status: 'waiting', tags: [], addedAt: 1 }) as unknown as Patient;
const veh = (id: string, over: Partial<Vehicle> = {}): Vehicle =>
  ({ id, name: id, unit: '竹北', status: 'standby', trips: 0, addedAt: 1, emtp: 1, emt2: 1, ...over }) as unknown as Vehicle;

describe('通報門檻', () => {
  it('未達門檻的項目標為 due=false，畫面據此停用按鈕', () => {
    const few = Array.from({ length: 5 }, (_, i) => pt(`g${i}`, 'G', i + 1));
    const ns = computeNotices(inc(), few, initialRuntimes(), false, 0);
    expect(ns.find((n) => n.id === 'health')!.due).toBe(false);
    expect(ns.find((n) => n.id === 'eoc')!.due).toBe(false);
  });
  it('達 15 人時衛生局通報才成立', () => {
    const many = Array.from({ length: 15 }, (_, i) => pt(`g${i}`, 'G', i + 1));
    expect(computeNotices(inc(), many, initialRuntimes(), false, 0).find((n) => n.id === 'health')!.due).toBe(true);
  });
});

describe('回報人力口徑', () => {
  it('現場現有與累計到場分開列：運送中的車不算現場人力', () => {
    const vs = [veh('A'), veh('B', { status: 'transport' })];
    const txt = buildReport(inc(), [pt('g1', 'G')], vs, initialRuntimes(), Date.now());
    expect(txt).toContain('現場現有人力');
    expect(txt).toContain('累計到場人力');
    // A 在現場（TP1 T2 1）、B 運送中 → 現場 EMTP 1，累計 EMTP 2
    const scene = txt.split('\n').find((l) => l.includes('現場現有人力'))!;
    const total = txt.split('\n').find((l) => l.includes('累計到場人力'))!;
    expect(scene).toContain('EMTP 1');
    expect(total).toContain('EMTP 2');
  });
});

describe('動線點位', () => {
  it('新增指揮站與大體安置區（黑牌放置區）', () => {
    const ids = POINT_KINDS.map((k) => k.id);
    expect(ids).toContain('command');
    expect(ids).toContain('morgue');
    expect(POINT_KINDS.find((k) => k.id === 'morgue')!.name).toContain('黑牌');
  });
});

describe('黑牌區', () => {
  it('大體安置區是動線點位之一，黑牌區以它為開關', () => {
    expect(POINT_KINDS.find((k) => k.id === 'morgue')).toBeTruthy();
  });
});

describe('出發分享', () => {
  it('自動分享整個移除：不再有這個設定，舊案件存的「自動」也不起作用', () => {
    expect(DEFAULT_SETTINGS).not.toHaveProperty('autoShare');
  });
});

describe('醫院狀態三選一（Bug 3）', () => {
  it('關閉優先於滿載，三者只會有一個', () => {
    expect(hospitalState({ strain: 0, bypass: false })).toBe('normal');
    expect(hospitalState({ strain: 1 })).toBe('normal');
    expect(hospitalState({ strain: 2 })).toBe('full');
    expect(hospitalState({ strain: 2, bypass: true })).toBe('closed');
  });
  it('改狀態不會動到「已聯絡」的時間', () => {
    const id = Object.keys(useStore.getState().runtime)[0];
    const rt = () => useStore.getState().runtime[id];
    const at = rt().confirmedAt;
    for (const s of ['full', 'closed', 'normal'] as const) {
      useStore.getState().setHospitalState(id, s);
      expect(hospitalState(rt())).toBe(s);
      expect(rt().confirmedAt).toBe(at);
    }
    useStore.getState().setStrain(id, 2);
    useStore.getState().toggleBypass(id);
    expect(rt().confirmedAt).toBe(at);
  });
});

describe('年齡只收 0–99（Bug 6）', () => {
  it('收 0–99 與空白，全形數字視同半形、去掉前面的 0', () => {
    expect(['', '0', '7', '07', '99', ' 45 ', '７８'].map(parseAge)).toEqual(['', '0', '7', '7', '99', '45', '78']);
  });
  it('文字、負數、小數、超過 99 整個不收，不截成另一個歲數', () => {
    for (const x of ['abc', '-5', '4.5', '1e1', '45歲', '四十', 'ㄅ', '100', '105', '135', '4 5']) expect(parseAge(x), x).toBeNull();
  });
});

describe('通報對象一律是指揮官', () => {
  it('四項都以「通報指揮官：」開頭；回報文字不寫成已通報衛生局', () => {
    const st = useStore.getState();
    const i = { ...st.incident, notices: { health: { at: new Date(2026, 11, 27, 0, 20).getTime() } } } as typeof st.incident;
    const ps = Array.from({ length: 15 }, (_, n) => ({ ...pt(`n${n}`, 'G') }));
    const ns = computeNotices(i, ps, initialRuntimes(), false);
    expect(ns).toHaveLength(4);
    for (const n of ns) expect(n.title.startsWith('通報指揮官：'), n.title).toBe(true);
    const txt = buildReport(i, ps, [], initialRuntimes(), Date.now());
    expect(txt).toContain('• 通報指揮官：醫院收治機制 00:20 已通報');
    expect(txt).not.toContain('衛生局');
  });
});

describe('一紅可配一綠，不強制', () => {
  const R = { color: 'R' }, G = { color: 'G' }, Y = { color: 'Y' };
  it('紅傷單獨、紅＋1 綠都可以派', () => {
    expect(loadProblem([R])).toBeNull();
    expect(loadProblem([R, G])).toBeNull();
  });
  it('只在「1 名紅傷、坐得下、現場有綠傷」時提示', () => {
    expect(canAddGreen([R], 2, 3)).toBe(true);
    expect(canAddGreen([R], 4, 3)).toBe(false);
    expect(canAddGreen([R], 2, 0)).toBe(false);
    expect(canAddGreen([R, G], 2, 3)).toBe(false);
    expect(canAddGreen([Y], 2, 3)).toBe(false);
  });
});

describe('待送名單順序', () => {
  it('後來才到的紅傷排最前面，不會落在一大串綠傷後面', () => {
    const ps = [{ color: 'G', num: 1 }, { color: 'Y', num: 1 }, { color: 'G', num: 2 }, { color: 'R', num: 2 }, { color: 'R', num: 1 }];
    expect(byPriority(ps).map((p) => p.color + p.num)).toEqual(['R1', 'R2', 'Y1', 'G1', 'G2']);
  });
});
