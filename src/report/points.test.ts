import { describe, expect, it } from 'vitest';
import { hazmatText, type Incident, type Patient, type Vehicle } from '../types';
import { dispatchShareText, hospitalNotice, pointItems, pointsShareText } from './report';
import { useStore } from '../store/store';

describe('化學物質文字', () => {
  it('名稱、UN 編號組合', () => {
    expect(hazmatText({ name: '氯氣', un: '1017' })).toBe('氯氣（UN 1017）');
    expect(hazmatText({ name: '氨' })).toBe('氨');
    expect(hazmatText({ un: 'UN 1005' })).toBe('UN 1005');
    expect(hazmatText({})).toBe('');
    expect(hazmatText(undefined)).toBe('');
  });
});

describe('動線點位與化災帶入文字', () => {
  const s = () => useStore.getState();
  it('設定、說明、清除都記入案件經過；分享文字含 Google 地圖連結', () => {
    s().clearIncident();
    s().setCaseInfo({ name: '動線測試', drill: true });
    s().setPoint('staging', { lat: 24.8123456, lng: 121.0234567 }, 'GPS ±5m');
    s().setPointNote('staging', '收費站南側空地');
    s().logPointNote('staging');
    s().setPoint('loading', { lat: 24.81, lng: 121.02 }, '地圖點選');
    const inc = s().incident;
    expect(inc.points?.staging?.lat).toBe(24.812346);
    const txt = pointsShareText(inc);
    expect(txt.split('\n')[0]).toBe('【演練】【救護車動線】動線測試（' + inc.date!.replace(/-/g, '/') + '）');
    expect(txt).toContain('🅿️ 救護車集結區：收費站南側空地');
    expect(txt).toContain('https://www.google.com/maps/search/?api=1&query=24.812346,121.023457');
    expect(txt).toContain('🚑 裝載區（後送出口）');
    expect(pointItems(inc).map((x) => x[0])).toEqual(['救護車集結區', '裝載區（後送出口）']);
    s().clearPoint('loading');
    const log = s().incident.log.map((l) => l.text);
    expect(log).toContain('救護車集結區：設定（GPS ±5m）');
    expect(log).toContain('救護車集結區說明：收費站南側空地');
    expect(log).toContain('裝載區（後送出口）：清除');
    expect(s().incident.points?.loading).toBeUndefined();
  });
  it('檢核表手動勾選與取消記入案件經過', () => {
    s().clearIncident();
    s().toggleCheck('count', '與檢傷官核對傷患總數');
    expect(s().incident.checklist?.count).toBeGreaterThan(0);
    s().toggleCheck('count', '與檢傷官核對傷患總數');
    expect(s().incident.checklist?.count).toBeUndefined();
    const log = s().incident.log.map((l) => l.text);
    expect(log).toContain('✔ 完成：與檢傷官核對傷患總數');
    expect(log).toContain('↶ 取消：與檢傷官核對傷患總數');
  });
  it('化學物質帶入通報醫院與發車分享', () => {
    s().clearIncident();
    s().setCaseInfo({ name: '化災測試', drill: false });
    s().setHazmat({ name: '氯氣', un: '1017' });
    s().logHazmat();
    const inc = s().incident as Incident;
    const p = { id: 'p', color: 'Y', label: '黃1', num: 1, prevLabels: [], seq: 1, tags: [], status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v', sentAt: Date.now(), arriveAt: Date.now() + 600000, history: [] } as unknown as Patient;
    const v = { id: 'v', name: '竹北91' } as unknown as Vehicle;
    expect(hospitalNotice([p], v, inc)).toContain('• 化學物質：氯氣（UN 1017）');
    expect(dispatchShareText([p], [v], inc)).toContain('• 化學物質：氯氣（UN 1017）');
    expect(s().incident.log.map((l) => l.text)).toContain('化學物質：氯氣（UN 1017）');
  });
});
