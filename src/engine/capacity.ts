// 現場能量（參考 MCI-Game 後送訓練的觀念）：
// 1. 輕傷送不送：送出後現場還剩幾台車可接紅黃（含 5 分鐘內到場／返場的車），要保留餘裕
// 2. 救護員照顧量：一名救護員可照顧紅 1、黃 3、綠 5 名
import { vehicleAvailableMin } from './plan';
import type { Patient, Vehicle } from '../types';

/** 幾分鐘內會到場或返場的車，算可掌握的能量 */
export const SOON_MIN = 5;
export const CARE_RATIO = { R: 1, Y: 3, G: 5 } as const;

export type GreenAdvice = 'good' | 'tight' | 'early';

export interface SceneCapacity {
  /** 現在可派（待命、不含留守） */
  ready: number;
  /** 幾分鐘內到場或返場 */
  soon: number;
  /** 待送紅黃（含受困） */
  urgent: number;
  /** 送走這一車之後，可接紅黃的車還剩幾台（扣掉待送紅黃） */
  left: number;
  /** 建議保留幾台 */
  need: number;
  greenAdvice: GreenAdvice;
  /** 現場救護員（待命與留守車上的人員） */
  staff: number;
  /** 照顧待送病人需要的救護員 */
  staffNeed: number;
}

export function sceneCapacity(
  patients: Patient[],
  vehicles: Vehicle[],
  now: number,
  /** 預告第二波：紅黃算入待送、另多保留最多 2 台車 */
  expected?: { n: number; R: number; Y: number } | null,
  /** 留在現場協助的救護員人數 */
  helpers = 0,
): SceneCapacity {
  const active = vehicles.filter((v) => v.status !== 'offline' && v.status !== 'decon');
  const ready = active.filter((v) => v.status === 'standby' && !v.held).length;
  const soon = active.filter((v) => {
    if (v.status === 'standby') return false;
    const a = vehicleAvailableMin(v, now);
    return a !== null && a <= SOON_MIN;
  }).length;
  const waiting = patients.filter((p) => p.status === 'waiting' && p.color !== 'K');
  const urgent = waiting.filter((p) => p.color === 'R' || p.color === 'Y').length + (expected ? expected.R + expected.Y : 0);
  const left = ready - 1 + soon - urgent;
  const need = Math.min(2, Math.max(1, active.length - 1)) + (expected ? Math.min(2, expected.n) : 0);
  let greenAdvice: GreenAdvice;
  if (urgent === 0 && !expected) greenAdvice = left >= 0 ? 'good' : 'tight';
  else if (left >= need && ready >= 2) greenAdvice = 'good';
  else greenAdvice = left >= 1 ? 'tight' : 'early';
  const onScene = active.filter((v) => v.status === 'standby');
  // 救護員照顧量只算 TP、T2；義消／役男不列入
  const staff = onScene.reduce((n, v) => n + (v.emtp ?? 0) + (v.emt2 ?? 0) + (v.unk ?? 0), 0) + helpers;
  const cnt = (c: 'R' | 'Y' | 'G') => waiting.filter((p) => p.color === c).length;
  const staffNeed = cnt('R') / CARE_RATIO.R + Math.ceil(cnt('Y') / CARE_RATIO.Y) + Math.ceil(cnt('G') / CARE_RATIO.G);
  return { ready, soon, urgent, left, need, greenAdvice, staff, staffNeed };
}

export const GREEN_ADVICE_TEXT: Record<GreenAdvice, string> = {
  good: '現場能量足夠，可以送輕傷',
  tight: '偏緊：送輕傷後能接紅黃的車不多',
  early: '先不要為輕傷派車：保留給紅黃',
};
