import { describe, expect, it } from 'vitest';
import { initialRuntimes } from '../data/hospitals';
import { DEFAULT_SETTINGS, type Patient } from '../types';
import { applyChanges, dedupeLabels, emptyWire, Tracker, type Shared, type Wire } from './wire';

const pat = (id: string, num: number, at: number, extra: Partial<Patient> = {}): Patient => ({
  id,
  color: 'Y',
  label: `黃${num}`,
  num,
  prevLabels: [],
  seq: num,
  tags: [],
  status: 'waiting',
  history: [{ at, action: '新增' }],
  ...extra,
});

const shared = (patients: Patient[] = []): Shared => ({
  incident: { types: [], location: null, startAt: 1, settings: DEFAULT_SETTINGS, log: [] },
  patients,
  vehicles: [],
  runtime: initialRuntimes(),
  counters: { R: 0, Y: patients.length, G: 0, K: 0 },
  seq: patients.length,
});

/** 模擬一台裝置的一次同步：送出本機變更後採用伺服器狀態 */
function sync(t: Tracker, local: Shared, server: Wire, now: number): { local: Shared; server: Wire } {
  const c = t.collect(local, now);
  const next = applyChanges(server, c);
  t.markSent(c);
  return { local: t.adopt(local, next, c), server: next };
}

describe('多人同步合併', () => {
  it('兩人各改不同病人：兩邊的修改都保留', () => {
    let server = emptyWire();
    const a = new Tracker('A');
    const b = new Tracker('B');
    let la = shared([pat('p1', 1, 1), pat('p2', 2, 2)]);
    ({ local: la, server } = sync(a, la, server, 10));
    let lb = b.adopt(shared(), server, applyChanges(emptyWire(), a.collect(la, 0)) as never, true);
    expect(lb.patients.map((p) => p.id)).toEqual(['p1', 'p2']);

    // A 改 p1 註解、B 改 p2 狀態
    la = { ...la, patients: la.patients.map((p) => (p.id === 'p1' ? { ...p, note: 'A 的註解' } : p)) };
    lb = { ...lb, patients: lb.patients.map((p) => (p.id === 'p2' ? { ...p, status: 'sent' as const, hospitalId: 'h' } : p)) };
    ({ local: la, server } = sync(a, la, server, 20));
    ({ local: lb, server } = sync(b, lb, server, 21));
    ({ local: la, server } = sync(a, la, server, 22));
    for (const l of [la, lb]) {
      expect(l.patients.find((p) => p.id === 'p1')!.note).toBe('A 的註解');
      expect(l.patients.find((p) => p.id === 'p2')!.status).toBe('sent');
    }
  });

  it('同一病人兩人都改：較晚者為準', () => {
    let server = emptyWire();
    const a = new Tracker('A');
    const b = new Tracker('B');
    let la = shared([pat('p1', 1, 1)]);
    ({ local: la, server } = sync(a, la, server, 10));
    let lb = b.adopt(shared(), server, { patients: {}, vehicles: {}, runtime: {}, incident: {}, log: {}, counters: la.counters, seq: 0 }, true);
    la = { ...la, patients: [{ ...la.patients[0], note: '舊' }] };
    lb = { ...lb, patients: [{ ...lb.patients[0], note: '新' }] };
    ({ local: la, server } = sync(a, la, server, 30));
    ({ local: lb, server } = sync(b, lb, server, 31));
    ({ local: la, server } = sync(a, la, server, 32));
    expect(la.patients[0].note).toBe('新');
    expect(lb.patients[0].note).toBe('新');
  });

  it('刪除會同步；新增紀錄取聯集', () => {
    let server = emptyWire();
    const a = new Tracker('A');
    const b = new Tracker('B');
    let la = shared([pat('p1', 1, 1), pat('p2', 2, 2)]);
    la = { ...la, incident: { ...la.incident, log: [{ at: 5, text: '事件開始' }] } };
    ({ local: la, server } = sync(a, la, server, 10));
    let lb = b.adopt(shared(), server, { patients: {}, vehicles: {}, runtime: {}, incident: {}, log: {}, counters: la.counters, seq: 0 }, true);
    la = { ...la, patients: la.patients.filter((p) => p.id !== 'p2'), incident: { ...la.incident, log: [...la.incident.log, { at: 20, text: 'A 刪除' }] } };
    lb = { ...lb, incident: { ...lb.incident, log: [...lb.incident.log, { at: 21, text: 'B 派車' }] } };
    ({ local: la, server } = sync(a, la, server, 30));
    ({ local: lb, server } = sync(b, lb, server, 31));
    ({ local: la, server } = sync(a, la, server, 32));
    expect(lb.patients.map((p) => p.id)).toEqual(['p1']);
    expect(la.incident.log.map((l) => l.text)).toEqual(['事件開始', 'A 刪除', 'B 派車']);
    expect(lb.incident.log.map((l) => l.text)).toEqual(['事件開始', 'A 刪除', 'B 派車']);
  });

  it('同步後未再修改的物件不會被當成本機變更重送', () => {
    let server = emptyWire();
    const a = new Tracker('A');
    let la = shared([pat('p1', 1, 1)]);
    ({ local: la, server } = sync(a, la, server, 10));
    const c = a.collect(la, 20);
    expect(Object.keys(c.patients)).toEqual([]);
    expect(Object.keys(c.incident)).toEqual([]);
  });

  it('兩人同時新增造成重複代碼時，較晚者改號', () => {
    const r = dedupeLabels([pat('a', 3, 100), pat('b', 3, 101), pat('c', 1, 50)], { R: 0, Y: 3, G: 0, K: 0 });
    expect(r.changed).toBe(true);
    expect(r.patients.find((p) => p.id === 'a')!.num).toBe(3);
    expect(r.patients.find((p) => p.id === 'b')!.num).toBe(4);
    expect(r.counters.Y).toBe(4);
  });
});

describe('派車衝突（D17）', () => {
  const veh = (id: string, extra: Partial<import('../types').Vehicle> = {}) =>
    ({ id, name: id === 'v1' ? '竹北91' : '竹北92', unit: '竹北', source: 'county', originLat: 0, originLng: 0, status: 'standby', addedAt: 1, trips: 0, emt2: 2, emtp: 0, ...extra }) as import('../types').Vehicle;
  const base = (): Shared => ({ ...shared([pat('p1', 1, 1, { color: 'R', label: '紅1' })]), vehicles: [veh('v1'), veh('v2')] });

  it('兩台裝置幾乎同時派同一病人：保留先送出者，後者那一趟不採用並提示', () => {
    let server = emptyWire();
    const a = new Tracker('A');
    const b = new Tracker('B');
    let A = sync(a, base(), server, 1);
    server = A.server;
    let B = sync(b, base(), server, 2);
    server = B.server;
    // A 派 紅1 → 竹北91
    const aLocal: Shared = {
      ...A.local,
      patients: A.local.patients.map((p) => ({ ...p, status: 'sent', vehicleId: 'v1', hospitalId: 'tungyuan', sentAt: 10 })),
      vehicles: A.local.vehicles.map((v) => (v.id === 'v1' ? { ...v, status: 'transport', returnAt: 100, trips: 1 } : v)),
    };
    A = sync(a, aLocal, server, 10);
    server = A.server;
    // B 尚未收到 A 的更新，派 紅1 → 竹北92
    const bLocal: Shared = {
      ...B.local,
      patients: B.local.patients.map((p) => ({ ...p, status: 'sent', vehicleId: 'v2', hospitalId: 'mackay-hc', sentAt: 11 })),
      vehicles: B.local.vehicles.map((v) => (v.id === 'v2' ? { ...v, status: 'transport', returnAt: 120, trips: 1 } : v)),
    };
    const c = b.collect(bLocal, 11);
    const conflicts: string[] = [];
    const next = applyChanges(server, c, conflicts);
    b.markSent(c);
    const bAfter = b.adopt(bLocal, next, c);
    expect(conflicts).toEqual(['紅1 已由其他裝置派出（竹北91），你的派車未生效']);
    expect(next.patients['p1'].v).toMatchObject({ vehicleId: 'v1', hospitalId: 'tungyuan' });
    expect(next.vehicles['v2'].v!.status).toBe('standby');
    expect(bAfter.patients[0]).toMatchObject({ vehicleId: 'v1', hospitalId: 'tungyuan' });
    expect(bAfter.vehicles.find((v) => v.id === 'v2')!.status).toBe('standby');
  });

  it('同一台車被兩人派不同病人：保留先派者', () => {
    let server = emptyWire();
    const a = new Tracker('A');
    const b = new Tracker('B');
    const two = (): Shared => ({ ...shared([pat('p1', 1, 1, { color: 'R', label: '紅1' }), pat('p2', 2, 2, { color: 'R', label: '紅2' })]), vehicles: [veh('v1')] });
    let A = sync(a, two(), server, 1);
    server = A.server;
    const B = sync(b, two(), server, 2);
    server = B.server;
    const send = (s: Shared, pid: string, at: number, ret: number): Shared => ({
      ...s,
      patients: s.patients.map((p) => (p.id === pid ? { ...p, status: 'sent', vehicleId: 'v1', hospitalId: 'tungyuan', sentAt: at } : p)),
      vehicles: s.vehicles.map((v) => ({ ...v, status: 'transport', returnAt: ret, trips: 1 })),
    });
    A = sync(a, send(A.local, 'p1', 10, 100), server, 10);
    server = A.server;
    const conflicts: string[] = [];
    const next = applyChanges(server, b.collect(send(B.local, 'p2', 11, 110), 11), conflicts);
    expect(conflicts).toEqual(['竹北91 已由其他裝置派出，你的派車未生效']);
    expect(next.patients['p2'].v!.status).toBe('waiting');
    expect(next.vehicles['v1'].v!.returnAt).toBe(100);
  });
});

describe('派車衝突：邊界情況', () => {
  const car = (x: Partial<import('../types').Vehicle> = {}) =>
    ({ id: 'v1', name: '竹北91', unit: '竹北', source: 'county', originLat: 0, originLng: 0, status: 'standby', addedAt: 1, trips: 0, emt2: 2, emtp: 0, ...x }) as import('../types').Vehicle;
  const two = (): Shared => ({ ...shared([pat('p1', 1, 1), pat('p2', 2, 2)]), vehicles: [car()] });
  const send = (s: Shared, pid: string, at: number): Shared => ({
    ...s,
    patients: s.patients.map((p) => (p.id === pid ? { ...p, status: 'sent', vehicleId: 'v1', hospitalId: 'tungyuan', sentAt: at } : p)),
    vehicles: s.vehicles.map((v) => ({ ...v, status: 'transport', returnAt: at + 100, outAt: at, trips: v.trips + 1 })),
  });
  const back = (s: Shared): Shared => ({ ...s, vehicles: s.vehicles.map((v) => ({ ...v, status: 'standby', returnAt: undefined, outAt: undefined })) });
  const start = () => {
    const a = new Tracker('A'), b = new Tracker('B');
    const A = sync(a, two(), emptyWire(), 1);
    return { a, b, la: A.local, lb: b.adopt(two(), A.server, applyChanges(emptyWire(), b.collect(two(), 0)) as never, true), server: A.server };
  };
  it('同一毫秒派同一台車、不同病人：仍要擋下後送出的', () => {
    const { a, b, la, lb, server } = start();
    const s1 = sync(a, send(la, 'p1', 50), server, 50).server;
    const conflicts: string[] = [];
    const next = applyChanges(s1, b.collect(send(lb, 'p2', 50), 51), conflicts);
    expect(conflicts).toHaveLength(1);
    expect(next.patients.p1.v!.status).toBe('sent');
    expect(next.patients.p2.v!.status).toBe('waiting');
  });
  it('送出成功但沒收到回覆，重送同一趟：不是衝突', () => {
    const { a, la, server } = start();
    const c = a.collect(send(la, 'p1', 50), 50);
    const conflicts: string[] = [];
    applyChanges(applyChanges(server, c), c, conflicts);
    expect(conflicts).toEqual([]);
  });
  it('A 派出、B 斷線中按返場再派下一趟：不是衝突', () => {
    const { a, b, la, server } = start();
    const s1 = sync(a, send(la, 'p1', 50), server, 50).server;
    const lb = b.adopt(two(), s1, applyChanges(emptyWire(), b.collect(two(), 0)) as never, true);
    const conflicts: string[] = [];
    const next = applyChanges(s1, b.collect(send(back(lb), 'p2', 90), 90), conflicts);
    expect(conflicts).toEqual([]);
    expect(next.patients.p2.v!.sentAt).toBe(90);
    expect(next.vehicles.v1.v!.outAt).toBe(90);
  });
});

describe('進階設定同步', () => {
  it('兩人同時存不同項目：兩邊都保留；同一項目以後到者為準', () => {
    let server = emptyWire();
    const a = new Tracker('A');
    const b = new Tracker('B');
    let la = shared();
    ({ local: la, server } = sync(a, la, server, 10));
    let lb = b.adopt(shared(), server, emptyWire() as never, true);
    const put = (x: Shared, p: object): Shared => ({ ...x, incident: { ...x.incident, settings: { ...x.incident.settings, ...p } } });
    la = put(la, { ambulanceSpeed: 1.25 });
    lb = put(lb, { loadMin: 3 });
    ({ local: la, server } = sync(a, la, server, 20));
    ({ local: lb, server } = sync(b, lb, server, 21));
    ({ local: la, server } = sync(a, la, server, 22));
    for (const x of [la, lb]) expect(x.incident.settings).toMatchObject({ ambulanceSpeed: 1.25, loadMin: 3, handoverMin: DEFAULT_SETTINGS.handoverMin });
    expect(server.incident.settings).not.toHaveProperty('k');
    // 沒有再改：不重送
    expect(a.collect(la, 30).incident.settings).toBeUndefined();
    lb = put(lb, { ambulanceSpeed: 1 });
    ({ local: lb, server } = sync(b, lb, server, 40));
    ({ local: la, server } = sync(a, la, server, 41));
    expect(la.incident.settings.ambulanceSpeed).toBe(1);
  });
});
