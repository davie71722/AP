// 時段與救護車速度
//
// 車程分兩步：先估「一般行車時間」（Google 路況，或離線估算 × 時段係數），
// 再除以救護車速度倍數（預設 1.5）。勤務車、巴士等一般車輛不除。

/** 時段係數（依裝置當地時間） */
export function rushFactor(at: Date): number {
  const m = at.getHours() * 60 + at.getMinutes();
  if (m >= 22 * 60 || m < 6 * 60) return 0.9; // 夜間
  const day = at.getDay();
  if (day === 0 || day === 6) return 1.0; // 週末
  const inR = (a: number, b: number) => m >= a && m < b;
  if (inR(7 * 60, 9 * 60) || inR(17 * 60, 19 * 60)) return 1.3; // 上下班尖峰
  if (inR(6 * 60 + 30, 7 * 60) || inR(9 * 60, 9 * 60 + 30) || inR(16 * 60 + 30, 17 * 60) || inR(19 * 60, 19 * 60 + 30)) return 1.15;
  return 1.0;
}

export function trafficLabel(at: Date): string {
  const f = rushFactor(at);
  if (f >= 1.3) return '尖峰';
  if (f > 1) return '近尖峰';
  if (f < 1) return '夜間';
  return '離峰';
}

/** 一般行車時間的時段係數：manual > 0 為手動倍率 */
export function timeFactor(at: Date, manual = 0): number {
  return manual > 0 ? manual : rushFactor(at);
}

/** 救護車速度倍數（舊案件、舊版手機沒有這個設定時用 1.5） */
export function ambulanceSpeed(st: { ambulanceSpeed?: number }): number {
  return st.ambulanceSpeed && st.ambulanceSpeed > 0 ? st.ambulanceSpeed : 1.5;
}
