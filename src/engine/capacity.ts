// 現場能量（參考 MCI-Game 後送訓練的觀念）：
// 1. 輕傷送不送：送出後現場還剩幾台車可接紅黃（含 5 分鐘內到場／返場的車），要保留餘裕
// 2. 紅傷待送、只剩留守車：提示解除留守
// 3. 救護員照顧量：一名救護員可照顧紅 1、黃 3、綠 5 名
import { vehicleAvailableMin } from './plan';
import type { Patient, Vehicle } from '../types';

/** 幾分鐘內會到場或返場的車，算可掌握的能量 */
export const SOON_MIN = 5;
/** 紅傷待送時，幾分鐘內沒有其他車就提示解除留守 */
export const HOLD_RELEASE_SOON_MIN = 3;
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

export function sceneCapacity(patients: Patient[], vehicles: Vehicle[], now: number): SceneCapacity {
  const active = vehicles.filter((v) => v.status !== 'offline' && v.status !== 'decon');
  const ready = active.filter((v) => v.status === 'standby' && !v.held).length;
  const soon = active.filter((v) => {
    if (v.status === 'standby') return false;
    const a = vehicleAvailableMin(v, now);
    return a !== null && a <= SOON_MIN;
  }).length;
  const waiting = patients.filter((p) => p.status === 'waiting' && p.color !== 'K');
  const urgent = waiting.filter((p) => p.color === 'R' || p.color === 'Y').length;
  const left = ready - 1 + soon - urgent;
  const need = Math.min(2, Math.max(1, active.length - 1));
  let greenAdvice: GreenAdvice;
  if (urgent === 0) greenAdvice = left >= 0 ? 'good' : 'tight';
  else if (left >= need && ready >= 2) greenAdvice = 'good';
  else greenAdvice = left >= 1 ? 'tight' : 'early';
  const onScene = active.filter((v) => v.status === 'standby');
  const staff = onScene.reduce((n, v) => n + (v.emtp ?? 0) + (v.emt2 ?? 0), 0);
  const cnt = (c: 'R' | 'Y' | 'G') => waiting.filter((p) => p.color === c).length;
  const staffNeed = cnt('R') / CARE_RATIO.R + Math.ceil(cnt('Y') / CARE_RATIO.Y) + Math.ceil(cnt('G') / CARE_RATIO.G);
  return { ready, soon, urgent, left, need, greenAdvice, staff, staffNeed };
}

export const GREEN_ADVICE_TEXT: Record<GreenAdvice, string> = {
  good: '現場能量足夠，可以送輕傷',
  tight: '偏緊：送輕傷後能接紅黃的車不多',
  early: '先不要為輕傷派車：保留給紅黃',
};

/** 紅傷待送、只剩留守車可用、短時間內沒有其他車：建議解除留守 */
export function suggestHoldRelease(patients: Patient[], vehicles: Vehicle[], now: number): Vehicle | null {
  const redReady = patients.some((p) => p.status === 'waiting' && p.color === 'R' && !p.trapped);
  if (!redReady) return null;
  if (vehicles.some((v) => v.status === 'standby' && !v.held)) return null;
  const held = vehicles.find((v) => v.held && v.status === 'standby');
  if (!held) return null;
  const soon = vehicles.some((v) => {
    if (v.held || v.status === 'standby') return false;
    const a = vehicleAvailableMin(v, now);
    return a !== null && a <= HOLD_RELEASE_SOON_MIN;
  });
  return soon ? null : held;
}
