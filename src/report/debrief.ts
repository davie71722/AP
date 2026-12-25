// 事後檢討（AI 系統自動產生與計算，僅供參考；只列數據，不做評價）
import type { Patient } from '../types';

/** 時間軸取樣：[時間, 可派車, 留守車, 待送紅, 待送黃, 待送綠] */
export type TrackSample = [number, number, number, number, number, number];

export const DEBRIEF_NOTE = '本段由 AI 系統依案件紀錄自動產生與計算，僅供參考';

export interface DebriefStats {
  /** 紅黃待送、但沒有可派車（不含留守車）的累計分鐘 */
  noCarMin: number;
  /** 派車趟數（依病人出發時間與車輛分趟） */
  trips: { at: number; colors: string[] }[];
  /** 紅傷現場等待（分）：每位紅傷從檢傷（受困者自脫困）到出發 */
  redWaits: { label: string; min: number; waiting: boolean }[];
}

export function debriefStats(track: TrackSample[], patients: Patient[], end: number): DebriefStats {
  let noCarMin = 0;
  for (let i = 0; i < track.length; i++) {
    const [at, ready, , r, y] = track[i];
    const next = i + 1 < track.length ? track[i + 1][0] : end;
    if (r + y > 0 && ready === 0) noCarMin += Math.max(0, next - at) / 60000;
  }
  const byTrip = new Map<string, { at: number; colors: string[] }>();
  for (const p of patients) {
    if (p.status !== 'sent' || !p.sentAt) continue;
    const k = `${p.vehicleId ?? p.byKind ?? 'other'}@${p.sentAt}`;
    const t = byTrip.get(k) ?? { at: p.sentAt, colors: [] };
    t.colors.push(p.color);
    byTrip.set(k, t);
  }
  const trips = [...byTrip.values()].sort((a, b) => a.at - b.at);
  const redWaits = patients
    .filter((p) => p.color === 'R' && p.status !== 'left')
    .map((p) => {
      const from = p.extricatedAt ?? p.history[0]?.at ?? end;
      const to = p.status === 'sent' && p.sentAt ? p.sentAt : end;
      return { label: p.label, min: Math.max(0, Math.round((to - from) / 60000)), waiting: p.status === 'waiting' };
    });
  return { noCarMin: Math.round(noCarMin), trips, redWaits };
}

/** 總結用文字（只有數據） */
export function debriefLines(track: TrackSample[], patients: Patient[], end: number): string[] {
  const s = debriefStats(track, patients, end);
  const out = [`【事後檢討數據】（${DEBRIEF_NOTE}）`];
  const cnt = (c: string) => s.trips.reduce((n, t) => n + t.colors.filter((x) => x === c).length, 0);
  out.push(`• 派車：${s.trips.length} 趟（紅 ${cnt('R')}、黃 ${cnt('Y')}、綠 ${cnt('G')} 人次）`);
  if (s.redWaits.length) {
    const avg = Math.round(s.redWaits.reduce((n, w) => n + w.min, 0) / s.redWaits.length);
    const max = s.redWaits.reduce((a, b) => (b.min > a.min ? b : a));
    const still = s.redWaits.filter((w) => w.waiting).length;
    out.push(`• 紅傷現場等待：平均 ${avg} 分、最久 ${max.min} 分（${max.label}）${still ? `｜仍在現場 ${still} 位` : ''}`);
  }
  if (track.length) out.push(`• 紅黃待送且無可派車（不含留守車）：累計 ${s.noCarMin} 分`);
  return out;
}
