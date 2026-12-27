import { afterEach, describe, expect, it, vi } from 'vitest';

// 主要網址用 fetch 連伺服器：伺服器忙線、逾時、共享失效時回 { error }，HTTP 狀態仍是 200
describe('伺服器回錯誤不可當成成功', () => {
  afterEach(() => void vi.unstubAllGlobals());
  const reply = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body })));
  it('有 error 一律丟出；正常回覆照常', async () => {
    const { callMapService } = await import('./routes');
    for (const error of ['Lock timeout', 'room_not_found', 'bad_key', 'read_only']) {
      reply({ error });
      await expect(callMapService({ sync: 'put' }), error).rejects.toThrow(error);
    }
    reply({ rev: 5 });
    await expect(callMapService({ sync: 'put' })).resolves.toEqual({ rev: 5 });
    reply({ places: [], error: 'x' });
    await expect(callMapService({ search: 'a' })).resolves.toMatchObject({ places: [] });
  });
  it('名冊密碼錯誤：顯示看得懂的訊息', async () => {
    reply({ error: 'bad_code' });
    const { fetchRoster } = await import('../roster/roster');
    await expect(fetchRoster('x')).rejects.toThrow('名冊密碼不正確');
  });
});
