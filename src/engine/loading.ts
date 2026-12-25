// 上車規則（依現場實務與法規）：
// - 一台救護車最多坐 5 人（含 2 名救護員）→ 傷患最多 3 名
// - 紅傷一車一名，可加 1 名綠傷；紅傷不能和黃傷同車
// - 黃傷可加綠傷；綠傷一車最多 3 名
// - 黑牌不派車
export const MAX_PATIENTS_PER_CAR = 3;

export function loadProblem(ps: { color: string }[]): string | null {
  if (!ps.length) return null;
  const n = (c: string) => ps.filter((p) => p.color === c).length;
  if (n('K')) return '黑牌不派車';
  if (ps.length > MAX_PATIENTS_PER_CAR) return `一台車最多 ${MAX_PATIENTS_PER_CAR} 名傷患（連同 2 名救護員共 5 人）`;
  if (n('R') > 1) return '紅傷一車一名';
  if (n('R') && n('Y')) return '紅傷不能和黃傷同車';
  if (n('R') && n('G') > 1) return '紅傷最多加 1 名綠傷';
  return null;
}
