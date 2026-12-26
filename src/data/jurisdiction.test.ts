import { describe, expect, it } from 'vitest';
import { townshipAt } from './boundaries';
import { GIS_LINES, gisUnit } from './jurisdiction';
import { FIRE_UNITS, jurisdiction, locate } from './places';

const unit = (lat: number, lng: number) => jurisdiction(lat, lng).name;

describe('消防局 GIS 救難轄區界線', () => {
  it('分隊名稱都存在，且界線由西到東', () => {
    const names = FIRE_UNITS.map((u) => u.name);
    for (const b of GIS_LINES) {
      for (const n of [b.north, b.south, b.west, b.east]) if (n) expect(names).toContain(n);
      expect(b.line[0][0]).toBeLessThan(b.line[b.line.length - 1][0]);
    }
  });
  it('四個分隊自己的位置都在自己的轄區', () => {
    for (const n of ['新豐', '山崎', '湖口', '新工']) {
      const u = FIRE_UNITS.find((x) => x.name === n)!;
      expect(unit(u.lat, u.lng)).toBe(n);
    }
  });
  it('GIS 畫面上標示的位置：忠孝國中一帶屬山崎', () => expect(unit(24.8791, 120.9999)).toBe('山崎'));
  it('界線兩側只差一條路就分屬不同分隊（崎頂村、波羅村被界線切開）', () => {
    // 建興路：崎頂村內
    expect([unit(24.8866, 120.9925), unit(24.8829, 120.9925)]).toEqual(['新豐', '山崎']);
    // 八德路一段：波羅村內
    expect([unit(24.8868, 121.0215), unit(24.8848, 121.0215)]).toEqual(['湖口', '新工']);
  });
  it('以前用直線距離會判錯的地方：員山村北端尖角屬山崎', () => {
    expect(townshipAt(24.8935, 120.9978)).toBe('新豐');
    expect(unit(24.8935, 120.9978)).toBe('山崎');
  });
  it('截圖沒拍到的範圍不硬套界線，改用推算', () => {
    expect(gisUnit(24.89, 120.965, '新豐')).toBeNull();
    expect(gisUnit(24.88, 121.055, '湖口')).toBeNull();
    expect(gisUnit(24.83, 121.01, '竹北')).toBeNull();
  });
  it('村里例外仍有效：橫山內灣村由尖石分隊負責', () => expect(unit(24.7066, 121.1822)).toBe('尖石'));
  it('locate 回傳鄉鎮、常送分區與分隊', () => {
    const r = locate(24.8268, 121.013);
    expect(r.township).toBe('竹北');
    expect(FIRE_UNITS.map((x) => x.name)).toContain(r.unit);
    expect(r.area).toBeTruthy();
  });
});
