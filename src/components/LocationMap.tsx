// 用地圖設定事發地點：點地圖 → 確認後才套用（變更地點會重算所有車程，避免誤觸）
import { useState } from 'react';
import { refineLocation } from '../data/geo';
import { useStore } from '../store/store';
import { LazyMap } from './LazyMap';

export function LocationMap() {
  const loc = useStore((s) => s.incident.location);
  const setLocation = useStore((s) => s.setLocation);
  // 選地點時展開；案件開始後地點已定，預設收合少佔版面
  const [open, setOpen] = useState(() => !useStore.getState().incident.startAt);
  // 案件結束後只能看，不能改地點
  const ended = useStore((s) => !!s.incident.endAt);
  const [draft, setDraft] = useState<{ lat: number; lng: number } | null>(null);
  const next = draft && refineLocation(loc, draft.lat, draft.lng);

  return (
    <div className="loc-map">
      <button
        className={`btn sm full ${open ? 'on' : ''}`}
        onClick={() => {
          setOpen(!open);
          setDraft(null);
        }}
      >
        🗺 在地圖上選事發地點 {open ? '▲' : '▼'}
      </button>
      {open && (
        <>
          {!ended && <p className="small pick-hint">{draft ? '位置不對可再點一次；正確請按下方確認' : '👆 在地圖上點一下事發位置（可放大、拖曳）'}</p>}
          <LazyMap picking={!ended} onTap={(lat, lng) => setDraft({ lat, lng })} draft={draft} />
          {next && (
            <div className="loc-confirm">
              <button className="btn" onClick={() => setDraft(null)}>
                取消
              </button>
              <button
                className="btn go"
                onClick={() => {
                  setLocation(next);
                  setDraft(null);
                }}
              >
                ✔ 設為事發地點
                <span className="small">
                  {next.label}
                  {next.unit ? `｜${next.unit}分隊轄區` : ''}
                </span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
