// 進階設定的項目表：畫面、存檔紀錄共用。只列目前真的有作用的項目
import { ambulanceSpeed } from '../travel/traffic';
import type { Settings } from '../types';

export type SettingGroup = 'time' | 'scene' | 'support';
export const SETTING_GROUPS: { id: SettingGroup; name: string; hint?: string }[] = [
  { id: 'time', name: '時間與車程' },
  { id: 'scene', name: '現場規則' },
  { id: 'support', name: '外縣市支援估算', hint: '只影響「請求外縣市救護車」的提醒，不會限制你派車' },
];

export interface SettingRow {
  id: string;
  group: SettingGroup;
  label: string;
  /** 目前值的文字（存檔紀錄用） */
  text: (s: Settings) => string;
  options?: { name: string; patch: Partial<Settings> }[];
  stepper?: { get: (s: Settings) => number; patch: (v: number, s: Settings) => Partial<Settings>; min: number; max: number; step: number; unit: string };
  show?: (s: Settings) => boolean;
}

type NumKey = 'loadMin' | 'handoverMin' | 'longHaulMin' | 'reserveVehicles' | 'noticeEocAt' | 'photoKeepDays';
type BoolKey = 'firstVehicleHold' | 'hazmatVehicleDecon' | 'reassessOn' | 'redPlusGreen' | 'yellowPlusGreen';

const num = (id: NumKey, group: SettingGroup, label: string, unit: string, min: number, max: number, step = 1): SettingRow => ({
  id, group, label, text: (s) => `${s[id]}${unit}`,
  stepper: { get: (s) => s[id], patch: (v) => ({ [id]: v }) as Partial<Settings>, min, max, step, unit },
});
const bool = (id: BoolKey, group: SettingGroup, label: string, names: [string, string] = ['否', '是']): SettingRow => ({
  id, group, label, text: (s) => names[s[id] ? 1 : 0],
  options: names.map((name, i) => ({ name, patch: { [id]: i === 1 } as Partial<Settings> })),
});

export const SETTING_ROWS: SettingRow[] = [
  { id: 'ambulanceSpeed', group: 'time', label: '救護車速度（一般行車的倍數）', text: (s) => `${ambulanceSpeed(s)}倍`, options: [1, 1.25, 1.5, 1.75].map((v) => ({ name: String(v), patch: { ambulanceSpeed: v } })) },
  num('loadMin', 'time', '裝載時間（上車到出發）', '分', 0, 60),
  num('handoverMin', 'time', '交接時間（到院後）', '分', 0, 120, 5),
  {
    id: 'traffic', group: 'time', label: '車程時段（沒有 Google 路況時才用）', text: (s) => (s.trafficAuto ? '自動' : `×${s.trafficFactor.toFixed(1)}`),
    options: [{ name: '自動', patch: { trafficAuto: true } }, ...[1, 1.3, 1.6].map((f) => ({ name: `×${f.toFixed(1)}`, patch: { trafficAuto: false, trafficFactor: f } }))],
  },
  num('longHaulMin', 'time', '長程門檻（一般行車時間）', '分', 10, 120, 5),
  bool('firstVehicleHold', 'scene', '第 1 輛到場車留守'),
  { id: 'triageSystem', group: 'scene', label: '檢傷系統', text: (s) => s.triageSystem, options: (['START', 'TST'] as const).map((v) => ({ name: v, patch: { triageSystem: v } })) },
  bool('hazmatVehicleDecon', 'scene', '化災：車輛每趟需除污'),
  num('noticeEocAt', 'scene', '提醒請指揮官通報 EOC（人數達）', '人', 10, 200, 5),
  bool('reassessOn', 'scene', '再評估提醒', ['關', '開']),
  ...(['R', 'Y', 'G'] as const).map((c): SettingRow => ({
    id: `reassess${c}`, group: 'scene', label: `再評估間隔：${{ R: '紅', Y: '黃', G: '綠' }[c]}傷`, text: (s) => `${s.reassessMin[c]}分`, show: (s) => s.reassessOn,
    stepper: { get: (s) => s.reassessMin[c], patch: (v, s) => ({ reassessMin: { ...s.reassessMin, [c]: v } }), min: 5, max: 120, step: 5, unit: '分' },
  })),
  num('photoKeepDays', 'scene', '照片保存天數（結束後）', '天', 1, 365),
  num('reserveVehicles', 'support', '縣內保留車', '台', 0, 20),
  { id: 'greensPerVehicle', group: 'support', label: '綠傷每車', text: (s) => `${s.greensPerVehicle}人`, options: ([1, 2, 3] as const).map((v) => ({ name: `${v}人`, patch: { greensPerVehicle: v } })) },
  bool('redPlusGreen', 'support', '紅傷併載綠傷'),
  bool('yellowPlusGreen', 'support', '黃傷併載綠傷'),
];

/** 這個選項是不是目前的值 */
export function optionOn(s: Settings, patch: Partial<Settings>): boolean {
  if (patch.ambulanceSpeed !== undefined) return ambulanceSpeed(s) === patch.ambulanceSpeed;
  return (Object.keys(patch) as (keyof Settings)[]).every((k) => s[k] === patch[k]);
}

/** 改了哪些項目：「裝載時間 5分→3分」 */
export function settingDiff(a: Settings, b: Settings): string[] {
  return SETTING_ROWS.filter((r) => r.text(a) !== r.text(b)).map((r) => `${r.label.replace(/（.*）/, '')} ${r.text(a)}→${r.text(b)}`);
}
