import { describe, expect, it } from 'vitest';
import { useStore } from '../store/store';
import { DEFAULT_SETTINGS } from '../types';
import { optionOn, settingDiff, SETTING_ROWS } from './settingRows';

describe('進階設定項目', () => {
  it('改了哪些項目寫得清楚', () => {
    expect(settingDiff(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, ambulanceSpeed: 1.25, loadMin: 3, firstVehicleHold: false })).toEqual(['救護車速度 1.5倍→1.25倍', '裝載時間 5分→3分', '第 1 輛到場車留守 是→否']);
    expect(settingDiff(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS })).toEqual([]);
  });
  it('每個選項按了都會變成目前的值，且預設值一定有對應選項', () => {
    for (const r of SETTING_ROWS) {
      if (r.stepper) expect(r.stepper.get({ ...DEFAULT_SETTINGS, ...r.stepper.patch(20, DEFAULT_SETTINGS) }), r.id).toBe(20);
      for (const o of r.options ?? []) expect(optionOn({ ...DEFAULT_SETTINGS, ...o.patch }, o.patch), r.id).toBe(true);
      if (r.options) expect(r.options.filter((o) => optionOn(DEFAULT_SETTINGS, o.patch)), r.id).toHaveLength(1);
    }
  });
  it('存檔：套用、記下時間、寫入案件經過；清除案件後要重新確認', () => {
    const st = () => useStore.getState();
    st().clearIncident();
    useStore.setState((s) => ({ incident: { ...s.incident, startAt: Date.now(), settings: { ...DEFAULT_SETTINGS } } }));
    st().saveSettings({ loadMin: 4 });
    expect(st().incident.settings.loadMin).toBe(4);
    expect(st().incident.settingsSaved?.at).toBeGreaterThan(0);
    expect(st().incident.log.at(-1)!.text).toBe('進階設定存檔：裝載時間 5分→4分');
    st().saveSettings({});
    expect(st().incident.log.at(-1)!.text).toBe('進階設定已確認（沒有修改）');
    st().clearIncident();
    expect(st().incident.settingsSaved).toBeUndefined();
  });
});
