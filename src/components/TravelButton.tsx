// 一鍵計算車程：Google 地圖即時路況，現場 → 各醫院、各分隊 → 現場
import { useStore } from '../store/store';
import { HOSPITALS } from '../data/hospitals';
import { routesEnabled, mapServiceConfigured } from '../travel/routes';
import { clockAfter } from './common';

/** 自動更新間隔（分）：案件進行中，車程逾此時間自動重算一次 */
export const TRAVEL_AUTO_MIN = 20;

export function TravelButton({ compact = false }: { compact?: boolean }) {
  const loc = useStore((s) => s.incident.location);
  const travel = useStore((s) => s.travel);
  const now = useStore((s) => s.now);
  const refresh = useStore((s) => s.refreshTravel);
  if (!loc) return null;
  const running = travel.running && now - travel.running.startedAt < 120000 ? travel.running : null;
  const online = travel.source === 'online';
  const okCount = online ? HOSPITALS.length - (travel.failed?.length ?? 0) : 0;
  const age = travel.updatedAt ? Math.max(0, Math.floor((now - travel.updatedAt) / 60000)) : null;
  const can = mapServiceConfigured();
  const netOk = routesEnabled();

  let status: string;
  let cls = '';
  if (running) status = `計算中… ${running.done}/${running.total} 家醫院`;
  else if (!can) {
    status = '此版本未連地圖服務，使用離線估算';
    cls = 'warn';
  } else if (!netOk) {
    status = '離線中：使用離線估算，恢復連線自動重算';
    cls = 'warn';
  } else if (travel.error && !online) {
    status = /quota|too many/i.test(travel.error) ? '今日 Google 地圖額度已用完：使用離線估算' : '查詢失敗：使用離線估算，1 分鐘後自動重試';
    cls = 'warn';
  } else if (online && travel.updatedAt) {
    status = `✔ Google 即時路況 ${okCount}/${HOSPITALS.length} 家｜${clockAfter(travel.updatedAt, 0)}（${age ? `${age} 分前` : '剛剛'}）｜每 ${TRAVEL_AUTO_MIN} 分自動更新`;
    cls = okCount < HOSPITALS.length ? 'warn' : 'ok';
  } else status = '目前為離線估算';

  const nearest = online
    ? HOSPITALS.map((h) => ({ h, go: travel.byHospital[h.id]?.go ?? 999 }))
        .sort((a, b) => a.go - b.go)
        .slice(0, 5)
    : [];

  return (
    <div className={`travel-box ${compact ? 'compact' : ''}`}>
      <button className={`btn ${compact ? 'sm' : ''} ${online && !running ? '' : 'primary'} full`} disabled={!!running || !can || !netOk} onClick={() => void refresh(true)}>
        {running ? `🗺 計算中 ${Math.round((running.done / Math.max(1, running.total)) * 100)}%` : online ? '🗺 重新計算車程' : '🗺 計算車程（Google 即時路況）'}
      </button>
      {running && (
        <div className="travel-bar">
          <span style={{ width: `${(running.done / Math.max(1, running.total)) * 100}%` }} />
        </div>
      )}
      <p className={`travel-status ${cls}`}>{status}</p>
      {!compact && nearest.length > 0 && (
        <div className="travel-nearest">
          {nearest.map(({ h, go }) => (
            <span key={h.id} className="chip">
              {h.short} {Math.round(go)}′
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
