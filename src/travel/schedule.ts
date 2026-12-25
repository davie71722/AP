// 車程查詢時機：同一地點只查一次，超過 8 小時才更新（Google 每日額度有限，每次全查約 50 筆）
import type { TravelState } from '../types';

export const TRAVEL_MAX_AGE_MS = 8 * 3600000;
/** 部分沒查到時，最多補查幾次 */
const MAX_PARTIAL_TRIES = 3;

export function isQuotaError(msg?: string): boolean {
  return /quota|too many/i.test(msg ?? '');
}

/** none：不用查｜full：全部查｜partial：只補查上次沒查到的 */
export type TravelPlan = 'none' | 'full' | 'partial';

/** @param retryNow 恢復連線或使用者按下按鈕：不等失敗後的間隔 */
export function travelPlan(t: TravelState, key: string, now: number, retryNow = false): TravelPlan {
  const valid = t.source === 'online' && t.forKey === key && t.updatedAt !== null && now - t.updatedAt < TRAVEL_MAX_AGE_MS;
  const missing = (t.failed?.length ?? 0) + (t.failedUnits?.length ?? 0) > 0;
  const plan: TravelPlan = !valid ? 'full' : missing && (t.tries ?? 0) < MAX_PARTIAL_TRIES ? 'partial' : 'none';
  if (plan === 'none' || !t.lastTryAt || !t.tries) return plan;
  // 失敗後的間隔：額度用完 60 分、前 3 次 1 分、之後 10 分
  const quota = isQuotaError(t.error);
  if (retryNow && !quota) return plan;
  const wait = (quota ? 60 : t.tries <= 3 ? 1 : 10) * 60000;
  return now - t.lastTryAt < wait ? 'none' : plan;
}
