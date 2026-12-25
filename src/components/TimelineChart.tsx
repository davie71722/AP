// 事後檢討時間軸（AI 系統自動產生與計算，僅供參考）：
// 藍線＝可派車數、灰虛線＝留守車、紅底＝紅黃待送且無可派車的時段、圓點＝每次派車（依病人顏色）
import { DEBRIEF_NOTE, debriefStats, type TrackSample } from '../report/debrief';
import type { Patient } from '../types';
import { fmtClock } from '../engine/actions';

const COLOR: Record<string, string> = { R: '#ff3b3b', Y: '#ffd400', G: '#2ecc71', K: '#6b7280' };

export function TimelineChart({ track, patients, start, end }: { track: TrackSample[]; patients: Patient[]; start: number; end: number }) {
  if (end <= start) return null;
  const stats = debriefStats(track, patients, end);
  const W = 640;
  const H = 230;
  const L = 34;
  const R = 10;
  const T = 34;
  const B = 34;
  const plotW = W - L - R;
  const plotH = H - T - B;
  const x = (t: number) => L + ((Math.min(end, Math.max(start, t)) - start) / (end - start)) * plotW;
  const maxCars = Math.max(1, ...track.map((s) => s[1] + s[2]));
  const y = (n: number) => T + plotH - (n / maxCars) * plotH;
  const step = (idx: 1 | 2) => {
    if (!track.length) return '';
    let d = `M ${x(track[0][0])} ${y(track[0][idx])}`;
    for (let i = 1; i < track.length; i++) d += ` H ${x(track[i][0])} V ${y(track[i][idx])}`;
    return d + ` H ${x(end)}`;
  };
  const bands: [number, number][] = [];
  track.forEach((s, i) => {
    const next = i + 1 < track.length ? track[i + 1][0] : end;
    if (s[3] + s[4] > 0 && s[1] === 0) bands.push([s[0], next]);
  });
  const minutes = Math.ceil((end - start) / 60000);
  const tickEvery = minutes <= 30 ? 5 : minutes <= 90 ? 10 : minutes <= 180 ? 30 : 60;
  const ticks = Array.from({ length: Math.floor(minutes / tickEvery) + 1 }, (_, i) => i * tickEvery);
  return (
    <div className="timeline">
      <div className="tr-sub">事後檢討時間軸</div>
      {!track.length && <p className="muted small">這個案件沒有時間軸紀錄（結束前未在這支手機操作）</p>}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="事後檢討時間軸">
        <rect x={L} y={T} width={plotW} height={plotH} className="tl-bg" />
        {bands.map(([a, b], i) => (
          <rect key={i} x={x(a)} y={T} width={Math.max(1, x(b) - x(a))} height={plotH} fill="rgba(255,59,59,0.28)" />
        ))}
        {Array.from({ length: maxCars + 1 }, (_, n) => (
          <g key={n}>
            <line x1={L} x2={L + plotW} y1={y(n)} y2={y(n)} className="tl-grid" />
            <text x={L - 6} y={y(n) + 4} textAnchor="end" className="tl-axis">
              {n}
            </text>
          </g>
        ))}
        {ticks.map((m) => (
          <text key={m} x={x(start + m * 60000)} y={H - B + 16} textAnchor="middle" className="tl-axis">
            {m}′
          </text>
        ))}
        <path d={step(2)} fill="none" stroke="#9aa7b4" strokeWidth={2} strokeDasharray="5 4" />
        <path d={step(1)} fill="none" stroke="#3ea6ff" strokeWidth={3} />
        {stats.trips.map((t, i) => (
          <g key={i}>
            {t.colors.map((c, k) => (
              <circle key={k} cx={x(t.at)} cy={14 + k * 7} r={4} fill={COLOR[c] ?? '#999'} stroke="#000" strokeWidth={0.6} />
            ))}
          </g>
        ))}
        <text x={L} y={H - 4} className="tl-axis">
          {fmtClock(start)} 開始
        </text>
        <text x={L + plotW} y={H - 4} textAnchor="end" className="tl-axis">
          {fmtClock(end)} 結束（{minutes} 分）
        </text>
      </svg>
      <p className="small tl-legend">
        <span style={{ color: '#3ea6ff' }}>━ 可派車數</span>　<span className="muted">┅ 留守車</span>　
        <span style={{ color: '#ff3b3b' }}>■ 紅黃待送且無可派車</span>　● 派車（每點一位病人，依檢傷顏色）
      </p>
      <p className="small muted tl-note">⚠ {DEBRIEF_NOTE}</p>
    </div>
  );
}
