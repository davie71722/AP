import { describe, expect, it, vi } from 'vitest';
import { VILLAGE_SHAPES, villageAt } from './boundaries';
import { FIRE_UNITS, jurisdiction, locate } from './places';
import { VILLAGE_UNIT } from './jurisdiction';

describe('村里界線', () => {
  it('收錄新竹縣 192 個村里，13 個鄉鎮都有', () => {
    expect(VILLAGE_SHAPES).toHaveLength(192);
    expect(new Set(VILLAGE_SHAPES.map((v) => v.township)).size).toBe(13);
  });
  it('已知座標落在正確村里（取自消防局 GIS 畫面）', () => {
    expect(villageAt(24.876081, 120.99651)).toEqual({ township: '新豐', name: '忠孝村' });
    // 竹北縣政府、竹東鎮公所附近
    expect(villageAt(24.8268, 121.013)?.township).toBe('竹北');
    expect(villageAt(24.7357, 121.0885)?.township).toBe('竹東');
    // 縣外（新竹市）無村里
    expect(villageAt(25.04, 121.51)).toBeNull();
  });
  it('每個村里的中心點都查得到自己', () => {
    const miss: string[] = [];
    for (const v of VILLAGE_SHAPES) {
      let sx = 0, sy = 0, n = 0;
      for (const p of v.polygons) for (const [x, y] of p[0]) { sx += x; sy += y; n++; }
      const got = villageAt(sy / n, sx / n);
      // 凹形村里的幾何中心可能落在鄰村，只要查得到同鄉鎮即可
      if (!got || got.township !== v.township) miss.push(`${v.township}/${v.name}→${got?.township ?? '無'}`);
    }
    // 少數凹形或離島狀村里允許落在鄰鄉鎮
    expect(miss.length).toBeLessThanOrEqual(6);
  });
});

describe('救護轄區判定', () => {
  it('對照表有填的村里以對照表為準，優先於推算', async () => {
    const mod = await import('./jurisdiction');
    const spy = vi.spyOn(mod, 'VILLAGE_UNIT', 'get');
    void spy;
    // 直接驗證邏輯：忠孝村若指定給新豐分隊，jurisdiction 應回新豐
    const key = '新豐/忠孝村';
    const before = jurisdiction(24.876081, 120.99651).name;
    VILLAGE_UNIT[key] = '新豐';
    expect(jurisdiction(24.876081, 120.99651).name).toBe('新豐');
    delete VILLAGE_UNIT[key];
    expect(jurisdiction(24.876081, 120.99651).name).toBe(before);
  });
  it('對照表指到不存在的分隊時退回推算，不會壞掉', () => {
    VILLAGE_UNIT['新豐/忠孝村'] = '不存在分隊';
    const u = jurisdiction(24.876081, 120.99651);
    expect(FIRE_UNITS.map((x) => x.name)).toContain(u.name);
    delete VILLAGE_UNIT['新豐/忠孝村'];
  });
  it('個別例外仍有效：橫山內灣村由尖石分隊負責', () => {
    expect(jurisdiction(24.7066, 121.1822).name).toBe('尖石');
  });
  it('locate 回傳鄉鎮、常送分區與分隊', () => {
    const r = locate(24.8268, 121.013);
    expect(r.township).toBe('竹北');
    expect(FIRE_UNITS.map((x) => x.name)).toContain(r.unit);
    expect(r.area).toBeTruthy();
  });
});
