import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { TravelState } from '../types';
import { travelPlan } from './schedule';

vi.mock('./routes', async (orig) => ({ ...(await orig<typeof import('./routes')>()), routesEnabled: () => true, fetchOnlineTravel: vi.fn() }));
import { fetchOnlineTravel } from './routes';
import { setReadOnly, useStore } from '../store/store';

const H = 3600000;
const loc = { kind: 'township' as const, label: '竹北', lat: 24.8383, lng: 121.0177, township: '竹北' };
const mock = vi.mocked(fetchOnlineTravel);
type Args = Parameters<typeof fetchOnlineTravel>;
const answer = (miss: string[] = []) => async (...a: Args) => {
  const [, hs, us] = a;
  return {
    byHospital: Object.fromEntries(hs.map((h) => [h.id, { go: 10, back: 10, source: miss.includes(h.id) ? ('offline' as const) : ('online' as const) }])),
    unitEta: Object.fromEntries(us.map((u) => [u.id, 5])),
    failed: hs.map((h) => h.id).filter((id) => miss.includes(id)),
    failedUnits: [],
    queriedAt: Date.now(),
  };
};
const s = () => useStore.getState();
const flush = () => vi.advanceTimersByTimeAsync(10);
/** 模擬 App 每分鐘檢查一次 */
const run = async (min: number) => {
  for (let i = 0; i < min; i++) {
    await vi.advanceTimersByTimeAsync(60000);
    void s().refreshTravel();
    await flush();
  }
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T10:00:00+08:00') });
  setReadOnly(false);
  s().clearIncident();
  mock.mockReset();
  mock.mockImplementation(answer());
});
afterEach(() => vi.useRealTimers());

describe('車程同一地點只查一次', () => {
  it('選地點 → 確認事件 → 連續 7 小時 59 分：只查 1 次；滿 8 小時更新 1 次', async () => {
    s().setCaseInfo({ name: '測試', drill: true, date: '2026-12-25' });
    s().setLocation(loc);
    s().startIncident(); // 查詢還在進行時就確認事件，也不重複查
    await flush();
    expect(mock).toHaveBeenCalledTimes(1);
    await run(7 * 60 + 58);
    expect(mock).toHaveBeenCalledTimes(1);
    await run(5);
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it('重複點同一地點不重查；換地點才重查', async () => {
    s().setLocation(loc);
    await flush();
    s().setLocation(loc);
    await flush();
    expect(mock).toHaveBeenCalledTimes(1);
    expect(s().travel.source).toBe('online');
    s().setLocation({ ...loc, label: '湖口', lat: 24.9 });
    await flush();
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it('部分沒查到：只補查那幾家、不重查分隊，最多補 3 次內停止，查詢時間不變', async () => {
    mock.mockImplementation(answer(['tungyuan']));
    s().setLocation(loc);
    await flush();
    const at = s().travel.updatedAt;
    await run(60);
    expect(mock).toHaveBeenCalledTimes(3);
    expect(mock.mock.calls[1][1].map((h) => h.id)).toEqual(['tungyuan']);
    expect(mock.mock.calls[1][2]).toEqual([]);
    expect(s().travel.updatedAt).toBe(at);
    expect(Object.keys(s().travel.byHospital).length).toBeGreaterThan(20);
  });
  it('額度用完：一小時才再試一次；使用者按按鈕可立即再試', async () => {
    mock.mockRejectedValue(new Error('Service invoked too many times for one day: route.'));
    s().setLocation(loc);
    await flush();
    await run(59);
    expect(mock).toHaveBeenCalledTimes(1);
    await s().refreshTravel({ user: true });
    expect(mock).toHaveBeenCalledTimes(2);
    await run(61);
    expect(mock).toHaveBeenCalledTimes(3);
    expect(s().travel.byHospital.tungyuan.source).toBe('offline');
  });
  it('8 小時更新失敗時沿用原本查到的車程', async () => {
    s().setLocation(loc);
    await flush();
    mock.mockRejectedValue(new Error('timeout'));
    await run(8 * 60 + 2);
    expect(s().travel.source).toBe('online');
    expect(s().travel.byHospital.tungyuan.go).toBe(10);
  });
  it('唯讀觀看者與已結束案件不查；重新查詢略過暫存', async () => {
    s().setLocation(loc);
    await flush();
    await s().refreshTravel({ fresh: true });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock.mock.calls[1][5]).toBe(true);
    setReadOnly(true);
    await run(9 * 60);
    expect(mock).toHaveBeenCalledTimes(2);
    setReadOnly(false);
    useStore.setState((x) => ({ incident: { ...x.incident, endAt: Date.now() } }));
    await run(2);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});

describe('車程查詢時機', () => {
  const t = (p: Partial<TravelState>): TravelState => ({ byHospital: {}, updatedAt: 0, source: 'online', forKey: 'k', ...p });
  it('一般失敗：前 3 次隔 1 分、之後隔 10 分；恢復連線立即補查', () => {
    const f = t({ source: 'offline', error: 'timeout', lastTryAt: 1000 });
    expect(travelPlan({ ...f, tries: 1 }, 'k', 31000)).toBe('none');
    expect(travelPlan({ ...f, tries: 1 }, 'k', 61000)).toBe('full');
    expect(travelPlan({ ...f, tries: 4 }, 'k', 61000)).toBe('none');
    expect(travelPlan({ ...f, tries: 4 }, 'k', 601000)).toBe('full');
    expect(travelPlan({ ...f, tries: 4 }, 'k', 2000, true)).toBe('full');
    expect(travelPlan(t({}), 'k', 8 * H - 1)).toBe('none');
    expect(travelPlan(t({}), 'k', 8 * H)).toBe('full');
  });
});

describe('伺服器車程暫存（gas/Code.gs）', () => {
  it('第二支手機共用結果並帶回原查詢時間；fresh 才重查', () => {
    const src = readFileSync(new URL('../../gas/Code.gs', import.meta.url), 'utf8');
    const store = new Map<string, string>();
    let google = 0;
    const cache = { get: (k: string) => store.get(k) ?? null, put: (k: string, v: string) => void store.set(k, v) };
    const f = new Function('CacheService', 'route', `${src}\nroute_ = route; return matrix_;`);
    const matrix = f({ getScriptCache: () => cache }, () => (google++, { sec: 600, staticSec: 500, meters: 8000 })) as (o: object[], d: object[], fresh: boolean) => { at: number; duration: string }[];
    const o = [{ lat: 24.8, lng: 121 }];
    const d = [{ lat: 24.81, lng: 121 }, { lat: 24.82, lng: 121 }];
    const a = matrix(o, d, false);
    const b = matrix(o, d, false);
    expect(google).toBe(2);
    expect(b.map((x) => x.at)).toEqual(a.map((x) => x.at));
    expect(b[0].duration).toBe('600s');
    matrix(o, d, true);
    expect(google).toBe(4);
  });
});
