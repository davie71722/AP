import { describe, expect, it } from 'vitest';
import { sceneCapacity } from './capacity';
import type { Patient, Vehicle } from '../types';

const NOW = 1_000_000;
const V = (id: string, p: Partial<Vehicle> = {}): Vehicle => ({ id, name: id, unit: '竹北', source: 'county', status: 'standby', addedAt: NOW, etaToSceneMin: 0, trips: 0, emt2: 2, emtp: 0, standbySince: NOW, ...p }) as Vehicle;
const P = (id: string, color: Patient['color'], p: Partial<Patient> = {}): Patient => ({ id, color, label: id, status: 'waiting', tags: [], history: [], prevLabels: [], ...p }) as Patient;

describe('現場能量', () => {
  it('紅黃待送多、車少：先不要送輕傷；車夠：可送', () => {
    const ps = [P('r1', 'R'), P('y1', 'Y'), P('g1', 'G')];
    expect(sceneCapacity(ps, [V('a'), V('b')], NOW).greenAdvice).toBe('early');
    const many = [V('a'), V('b'), V('c'), V('d'), V('e')];
    expect(sceneCapacity(ps, many, NOW).greenAdvice).toBe('good');
    // 紅黃都送走：剩輕傷，有車就可送
    expect(sceneCapacity([P('g1', 'G')], [V('a')], NOW).greenAdvice).toBe('good');
  });
  it('5 分鐘內返場的車算能量；照顧量依紅 1、黃 3、綠 5', () => {
    const ps = [P('r1', 'R'), P('y1', 'Y'), P('y2', 'Y'), P('g1', 'G'), P('g2', 'G')];
    const vs = [V('a'), V('b'), V('c', { status: 'transport', returnAt: NOW + 3 * 60000 }), V('d', { status: 'transport', returnAt: NOW + 4 * 60000 })];
    const c = sceneCapacity(ps, vs, NOW);
    expect(c.soon).toBe(2);
    expect(c.staffNeed).toBe(1 + 1 + 1);
    expect(c.staff).toBe(4);
  });
});

describe('預告第二波', () => {
  it('預告的紅黃算入待送、多保留車輛：原本可送輕傷會變成先等', () => {
    const vs = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id, unit: '竹北', source: 'county', status: 'standby', addedAt: 0, etaToSceneMin: 0, trips: 0, emt2: 2, emtp: 0 })) as unknown as Vehicle[];
    const ps = [{ id: 'g', color: 'G', label: 'g', status: 'waiting', tags: [], history: [], prevLabels: [] }] as unknown as Patient[];
    expect(sceneCapacity(ps, vs, 0).greenAdvice).toBe('good');
    expect(sceneCapacity(ps, vs, 0, { n: 6, R: 2, Y: 2 }).greenAdvice).not.toBe('good');
  });
});
