// 一鍵計算車程：Google 地圖即時路況，現場 → 各醫院、各分隊 → 現場
import { useStore } from '../store/store';
import { HOSPITALS } from '../data/hospitals';
import { routesEnabled, mapServiceConfigured } from '../travel/routes';
import { isQuotaError } from '../travel/schedule';
import { effectiveTravel } from '../engine/plan';
import { clockAfter, DoubleTapButton } from './common';

export function TravelButton({ compact = false }: { compact?: boolean }) {
  const loc = useStore((s) => s.incident.location);
  const travel = useStore((s) => s.travel);
  const now = useStore((s) => s.now);
  const runtime = useStore((s) => s.runtime);
  const settings = useStore((s) => s.incident.settings);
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
  const wrapUp = !!running && running.done >= running.total;
  if (running) status = wrapUp ? '醫院已算完，正在算各分隊到場時間…' : `計算中… ${running.done}/${running.total} 家醫院`;
  else if (!can) {
    status = '此版本未連地圖服務，使用離線估算';
    cls = 'warn';
  } else if (!netOk) {
    status = '離線中：使用離線估算，恢復連線自動重算';
    cls = 'warn';
  } else if (travel.error && !online) {
    status = isQuotaError(travel.error) ? '今日 Google 地圖額度已用完：使用離線估算' : '查詢失敗：使用離線估算，稍後自動重試';
    cls = 'warn';
  } else if (online && travel.updatedAt) {
    const ago = !age ? '剛剛' : age < 60 ? `${age} 分前` : `${Math.floor(age / 60)} 小時 ${age % 60} 分前`;
    status = `✔ Google 路況 ${okCount}/${HOSPITALS.length} 家｜${clockAfter(travel.updatedAt, 0)} 查詢（${ago}）｜超過 8 小時才更新`;
    cls = okCount < HOSPITALS.length ? 'warn' : 'ok';
  } else status = '目前為離線估算';

  const nearest = online
    ? HOSPITALS.map((h) => ({ h, go: effectiveTravel(travel.byHospital[h.id], runtime[h.id], settings)?.go ?? 999 }))
        .sort((a, b) => a.go - b.go)
        .slice(0, 5)
    : [];

  return (
    <div className={`travel-box ${compact ? 'compact' : ''}`}>
      {online && !running ? (
        // 已查過：重查會再用掉約 50 次 Google 每日額度，按兩次才執行
        netOk && (
          <DoubleTapButton className="sm full" armedText="再按一次重新查詢（會用掉 Google 每日額度）" onConfirm={() => void refresh({ fresh: true })}>
            🗺 重新查詢車程
          </DoubleTapButton>
        )
      ) : (
        <button className={`btn ${compact ? 'sm' : ''} primary full`} disabled={!!running || !can || !netOk} onClick={() => void refresh({ user: true })}>
          {running ? (wrapUp ? '🗺 整理結果中…' : `🗺 計算中 ${Math.round((running.done / Math.max(1, running.total)) * 100)}%`) : '🗺 計算車程（Google 路況）'}
        </button>
      )}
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
