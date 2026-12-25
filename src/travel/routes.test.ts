import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOnlineTravel } from './routes';

const hs = Array.from({ length: 16 }, (_, i) => ({ id: `h${i}`, lat: 24.8 + i * 0.01, lng: 121 }));
const fb = Object.fromEntries(hs.map((h) => [h.id, { go: 30, back: 30, source: 'offline' as const, km: 10 }]));

afterEach(() => vi.unstubAllGlobals());

describe('一鍵計算車程（拆批並行）', () => {
  it('拆批查詢、進度到 100%、暫時失敗自動重試、持續失敗的醫院改用離線估算', async () => {
    let calls = 0;
    let flaky = 0;
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
      calls++;
      const req = JSON.parse(init.body) as { origins: unknown[]; destinations: { lat: number }[] };
      const first = req.destinations[0].lat;
      // 第 1 批第一次失敗（重試後成功）；第 3 批一直失敗
      if (req.origins.length === 1 && Math.abs(first - 24.8) < 1e-6 && flaky++ === 0) return { ok: false, status: 500 };
      if (req.origins.length === 1 && Math.abs(first - 24.94) < 1e-6) return { ok: false, status: 500 };
      return {
        ok: true,
        json: async () => req.destinations.map((_, j) => ({ originIndex: 0, destinationIndex: j, duration: '600s', staticDuration: '600s', distanceMeters: 8000 })),
      };
    });
    const progress: number[] = [];
    const r = await fetchOnlineTravel({ lat: 24.8, lng: 121 }, hs, [], fb, (p) => progress.push(p.done));
    expect(progress.at(-1)).toBe(16);
    expect(r.failed).toEqual(['h14', 'h15']);
    expect(r.byHospital.h0).toMatchObject({ source: 'online', go: 10 });
    expect(r.byHospital.h15).toMatchObject({ source: 'offline', go: 30 });
    expect(calls).toBe(2 + 1 + 3); // 第 1 批重試 1 次、第 3 批重試 2 次後放棄
  }, 20000);

  it('查詢時間：沿用伺服器暫存的時間；手機時鐘誤差過大時用手機時間', async () => {
    const at = (offset: number) => async (_u: string, init: { body: string }) => {
      const q = JSON.parse(init.body) as { origins: unknown[]; destinations: unknown[] };
      return { ok: true, json: async () => q.destinations.map((_, j) => ({ originIndex: 0, destinationIndex: j, duration: '600s', at: Date.now() + offset })) };
    };
    const ask = () => fetchOnlineTravel({ lat: 24.8, lng: 121 }, hs, [], fb);
    vi.stubGlobal('fetch', at(-2 * 3600000));
    expect(Date.now() - (await ask()).queriedAt).toBeGreaterThan(1.9 * 3600000);
    for (const off of [-9 * 3600000, 9 * 3600000]) {
      vi.stubGlobal('fetch', at(off));
      expect(Math.abs(Date.now() - (await ask()).queriedAt)).toBeLessThan(5000);
    }
  });
});
