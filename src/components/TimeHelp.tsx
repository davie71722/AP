// 時間怎麼算：待命、車程、預估抵院、返場。平常只佔一行，點開才顯示
import { useState } from 'react';
import { useStore } from '../store/store';
import { ambulanceSpeed } from '../travel/traffic';

export function TimeHelp() {
  const [open, setOpen] = useState(false);
  const load = useStore((s) => s.incident.settings.loadMin);
  const speed = useStore((s) => ambulanceSpeed(s.incident.settings));
  const hand = useStore((s) => s.incident.settings.handoverMin);
  return (
    <div className="time-help">
      <button className="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        ⓘ 時間怎麼算 {open ? '▲' : '▼'}
      </button>
      {open && (
        <ul>
          <li><b>車程</b>：Google 一般行車時間 ÷ {speed}（救護車速度）。勤務車、巴士照一般車速</li>
          <li><b>預估抵院</b>：出發時間＋上車 {load} 分＋車程，所以會比車程多 {load} 分</li>
          <li><b>返場</b>：預估抵院＋醫院交接 {hand} 分＋回程，畫面上是還剩幾分鐘</li>
          <li><b>待命</b>：這台車已在現場等了幾分鐘</li>
          <li>分享時的「約幾分後」以<b>按下當時</b>計算；車程或速度改了，途中車輛的預估抵院會跟著更新</li>
          <li>醫院建議的順序用一般行車時間比較，不受救護車速度影響</li>
          <li>救護車速度、上車與交接時間可在「事件 → 進階設定」調整</li>
        </ul>
      )}
    </div>
  );
}
