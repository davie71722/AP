// 底部固定派車列：手機上捲到任何位置，都看得到「選了誰、哪台車、哪間醫院、能不能走」
// 寬螢幕（平板、桌機）改用左右兩欄，不需要這條列，由 CSS 隱藏。
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/** 捲到派車面板的某一區（底部列的晶片點下去用） */
function scrollTo(sel: string) {
  document.querySelector(`.dispatch-panel ${sel}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

export function DispatchBar({
  labels, vehicleName, vehicleCrew, hospital, seatText, block, warn, canGo, goTail, onGo, onClear,
}: {
  labels: string[];
  vehicleName?: string;
  vehicleCrew?: string;
  hospital?: string;
  seatText?: string;
  /** 不能出發的原因（空字串＝可以走） */
  block: string;
  /** 不擋、但要提醒的事 */
  warn: string;
  canGo: boolean;
  goTail: string;
  onGo: () => void;
  onClear: () => void;
}) {
  // 面板裡的輸入框取得焦點時先收起，免得被手機鍵盤頂上來疊在一起
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const on = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) setTyping(e.type === 'focusin');
    };
    document.addEventListener('focusin', on);
    document.addEventListener('focusout', on);
    return () => {
      document.removeEventListener('focusin', on);
      document.removeEventListener('focusout', on);
    };
  }, []);
  if (!labels.length || typing) return null;

  return createPortal(
    <div className={`dispatch-bar ${block ? 'blocked' : warn ? 'warned' : ''}`} role="region" aria-label="派車">
      {block && <div className="db-msg">🚫 {block}</div>}
      {!block && warn && <div className="db-msg">⚠ {warn}</div>}
      <div className="db-row">
        <button className="db-who" onClick={() => scrollTo('.note-row')}>
          <b>{labels.length} 位</b>
          <span>{labels.join('、')}</span>
        </button>
        <button className="btn sm db-x" onClick={onClear} aria-label="取消選取">✕</button>
      </div>
      <div className="db-row db-pick">
        <button className="db-chip" onClick={() => scrollTo('h3')}>
          🚑 {vehicleName ?? '選車'}
          {vehicleCrew && <span className="muted"> {vehicleCrew}</span>}
        </button>
        <button className="db-chip" onClick={() => scrollTo('.btn.hit')}>
          🏥 {hospital ?? '選醫院'}
        </button>
        {seatText && <span className="db-seat">{seatText}</span>}
      </div>
      <button className="btn go full db-go" disabled={!canGo} onClick={onGo}>
        出發{goTail}
      </button>
    </div>,
    document.body,
  );
}
