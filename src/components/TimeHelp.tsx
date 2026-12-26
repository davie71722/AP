// 時間怎麼算：待命、車程、預估抵院、返場。平常只佔一行，點開才顯示
import { useState } from 'react';
import { useStore } from '../store/store';

export function TimeHelp() {
  const [open, setOpen] = useState(false);
  const load = useStore((s) => s.incident.settings.loadMin);
  const hand = useStore((s) => s.incident.settings.handoverMin);
  return (
    <div className="time-help">
      <button className="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        ⓘ 時間怎麼算 {open ? '▲' : '▼'}
      </button>
      {open && (
        <ul>
          <li><b>車程</b>：現場到醫院的單趟時間</li>
          <li><b>預估抵院</b>：出發時間＋上車 {load} 分＋車程，所以會比車程多 {load} 分</li>
          <li><b>返場</b>：預估抵院＋醫院交接 {hand} 分＋回程，畫面上是還剩幾分鐘</li>
          <li><b>待命</b>：這台車已在現場等了幾分鐘</li>
          <li>上車與交接時間可在「回報 → 進階設定」調整</li>
        </ul>
      )}
    </div>
  );
}
