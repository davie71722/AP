import { describe, expect, it } from 'vitest';
import { circleRing, destination, dirName, downwindSquare, fmtM, hazardText, hazardZones, pointInRing, pointsAtRisk } from './hazmatZone';
import { useStore } from '../store/store';
import type { Incident } from '../types';

const P: [number, number] = [24.8139, 121.0232];
const near = (a: number, b: number, t: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(t);
const distM = (a: [number, number], b: [number, number]) => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const x = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(x));
};

describe('危害範圍幾何', () => {
  it('下風正方形：邊長等於下風距離，且位於下風側', () => {
    const s = downwindSquare(P, 45, 400); // 東北風 → 吹向西南
    for (let i = 0; i < 4; i++) near(distM(s[i], s[(i + 1) % 4]), 400, 1);
    const mid: [number, number] = [(s[1][0] + s[2][0]) / 2, (s[1][1] + s[2][1]) / 2];
    near(distM(P, mid), 400, 1);
    expect(mid[0]).toBeLessThan(P[0]); // 往南
    expect(mid[1]).toBeLessThan(P[1]); // 往西
  });
  it('圓與點內外判斷', () => {
    const r = circleRing(P, 500);
    expect(pointInRing(P, r)).toBe(true);
    expect(pointInRing(destination(P, 90, 450), r)).toBe(true);
    expect(pointInRing(destination(P, 90, 600), r)).toBe(false);
  });
  it('風向中文與距離格式', () => {
    expect([0, 45, 90, 180, 350].map(dirName)).toEqual(['北', '東北', '東', '南', '北']);
    expect([fmtM(900), fmtM(1500), fmtM(1500, true), fmtM(undefined)]).toEqual(['900 m', '1.5 km', '1.5 km＋', '—']);
  });
  it('沒有地點或沒有距離就沒有範圍；風向未知時下風以整圓表示', () => {
    expect(hazardZones(null, { isoM: 100 }).iso).toBeNull();
    expect(hazardZones({ lat: P[0], lng: P[1] }, {}).down).toBeNull();
    const z = hazardZones({ lat: P[0], lng: P[1] }, { isoM: 60, downM: 400 });
    expect(z.allRound).toBe(true);
    expect(z.down).toHaveLength(72);
    const z2 = hazardZones({ lat: P[0], lng: P[1] }, { isoM: 60, downM: 400, wind: { from: 45, at: 1 } });
    expect([z2.allRound, z2.down?.length]).toEqual([false, 4]);
  });
});

describe('動線點位落在危害範圍內', () => {
  const inc = (over: Partial<Incident>) => ({ location: { lat: P[0], lng: P[1] }, ...over }) as unknown as Incident;
  const at = (b: number, m: number) => {
    const [lat, lng] = destination(P, b, m);
    return { lat, lng, at: 1 };
  };
  it('隔離區優先於下風區；上風與範圍外不警示', () => {
    const r = pointsAtRisk(
      inc({
        hazmat: { isoM: 100, downM: 800, wind: { from: 0, at: 1 } }, // 北風 → 吹向南
        points: { staging: at(180, 50), triage: at(180, 400), treatment: at(0, 400), loading: at(180, 3000) },
      }),
    );
    expect(r.map((x) => [x.kind, x.zone])).toEqual([
      ['staging', 'iso'],
      ['triage', 'down'],
    ]);
  });
  it('沒有化災資料時不警示', () => {
    expect(pointsAtRisk(inc({ points: { staging: at(180, 50) } }))).toEqual([]);
  });
});

describe('危害範圍摘要', () => {
  it('組合距離、風向與依據', () => {
    expect(hazardText({ isoM: 60, downM: 400, wind: { from: 45, speed: 3.2, at: 1 }, basis: 'ERG 表 1' })).toBe(
      '隔離 60 m｜下風 400 m｜東北風 45° 3.2 m/s｜ERG 表 1',
    );
    expect(hazardText({ name: '氯氣' })).toBe('');
  });
});

describe('化災資料與風向（store）', () => {
  const s = () => useStore.getState();
  it('距離與風向記入案件經過；清除風向', () => {
    s().clearIncident();
    s().setCaseInfo({ name: '化災', drill: true });
    s().setHazmat({ name: '氯氣', un: '1017', tih: true, isoM: 60, downM: 400, basis: 'ERG 表 1', src: 'windline' });
    s().setHazmatWind(45, 3.2, '湖口測站');
    expect(s().incident.hazmat).toMatchObject({ un: '1017', tih: true, isoM: 60, wind: { from: 45, speed: 3.2 } });
    s().setHazmatWind(null);
    expect(s().incident.hazmat?.wind).toBeUndefined();
    const log = s().incident.log.map((l) => l.text);
    expect(log.some((t) => t.startsWith('危害範圍：隔離 60 m｜下風 400 m'))).toBe(true);
    expect(log).toContain('風向：東北風 45°，3.2 m/s（湖口測站）');
    expect(log).toContain('風向：清除');
  });
  it('角度正規化；風速未填為未知', () => {
    s().clearIncident();
    s().setHazmatWind(-90);
    expect(s().incident.hazmat?.wind).toMatchObject({ from: 270, speed: undefined });
  });
});
