// 上車規則（依現場實務與法規）：
// - 救護車行照與保險核定 5 人（含 EMT2、EMTP、義消／役男等隨車人員）
// - 後送官審核現場狀況後可加到第 6 人，須跳出警示並確認；超過 6 人不可
// - 紅傷一車一名，可加 1 名綠傷（不強制，由後送官決定）；紅傷不能和黃傷同車；黃傷可加綠傷
// - 黑牌：現場狀況允許後才派車，單獨一車（不與傷患同車）
export const SEAT_LIMIT = 5;
export const SEAT_HARD_MAX = SEAT_LIMIT + 1;
/** 隨車人員未登錄時以 2 名計 */
export const DEFAULT_CREW = 2;
/** 建議派車時綠傷每車上限（以 2 名隨車人員計：5 − 2 = 3） */
export const MAX_PATIENTS_PER_CAR = SEAT_LIMIT - DEFAULT_CREW;

export function crewOf(v?: { emtp?: number; emt2?: number; aux?: number } | null): number {
  const n = (v?.emtp ?? 0) + (v?.emt2 ?? 0) + (v?.aux ?? 0);
  return n > 0 ? n : DEFAULT_CREW;
}

/** 待送名單順序：紅 → 黃 → 綠，同色先登錄的在前。後來才到的紅傷不會排在一大串綠傷後面 */
export function byPriority<T extends { color: string; num: number }>(ps: T[]): T[] {
  const rank: Record<string, number> = { R: 0, Y: 1, G: 2, K: 3 };
  return [...ps].sort((a, b) => rank[a.color] - rank[b.color] || a.num - b.num);
}

/** 這車只有 1 名紅傷、還坐得下、現場也有綠傷：可以再帶 1 名綠傷（只提示，不強制） */
export function canAddGreen(chosen: { color: string }[], crew: number, greensWaiting: number): boolean {
  return chosen.length === 1 && chosen[0].color === 'R' && greensWaiting > 0 && seatState(2, crew) === 'ok';
}

export type SeatState = 'ok' | 'sixth' | 'over';

/** 座位：隨車人員＋傷患 ≤ 5 正常；＝ 6 須確認；> 6 不可 */
export function seatState(patients: number, crew: number): SeatState {
  const total = patients + crew;
  if (total <= SEAT_LIMIT) return 'ok';
  if (total === SEAT_HARD_MAX) return 'sixth';
  return 'over';
}

/** 檢傷顏色組合是否可同車（不含座位數） */
export function loadProblem(ps: { color: string }[]): string | null {
  if (!ps.length) return null;
  const n = (c: string) => ps.filter((p) => p.color === c).length;
  if (n('K') && n('K') < ps.length) return '黑牌單獨一車，不與傷患同車';
  if (n('R') > 1) return '紅傷一車一名';
  if (n('R') && n('Y')) return '紅傷不能和黃傷同車';
  if (n('R') && n('G') > 1) return '紅傷最多加 1 名綠傷';
  return null;
}
