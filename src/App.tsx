import { useEffect, useState } from "react";
import { Header } from "./components/Header";
import { purgeOldPhotos } from "./store/db";
import { APP_VERSION } from "./version";
import { installBackGuard } from "./components/backGuard";
import { warmUpMapService } from "./travel/routes";
import { audit } from "./security/consent";
import { ConflictBanner, SyncLostBanner } from "./components/ShareSection";
import { IdentityBlock, SameNameBanner } from "./components/OperatorName";
import { CompositeKeeper } from "./components/Photos";
import { HazmatTab } from "./components/HazmatTab";
import { IncidentTab } from "./components/IncidentTab";
import { ProgressTab } from "./components/ProgressTab";
import { PrintManifest, ReportTab } from "./components/ReportTab";
import { SceneTab } from "./components/SceneTab";
import { useStore, type Tab } from "./store/store";
import { bootSync, useSync } from "./sync/client";

const TABS: { id: Tab; name: string; ic: string }[] = [
  { id: "incident", name: "事件", ic: "⚑" },
  { id: "hazmat", name: "化災", ic: "☣️" },
  { id: "scene", name: "現場", ic: "＋" },
  { id: "progress", name: "送醫進度", ic: "🚑" },
  { id: "report", name: "回報", ic: "📋" },
];

export default function App() {
  const hydrated = useStore((s) => s.hydrated);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const tick = useStore((s) => s.tick);
  const refreshTravel = useStore((s) => s.refreshTravel);
  const theme = useStore((s) => s.theme);
  const role = useSync((s) => s.role);
  const ended = useStore((s) => !!s.incident.endAt);
  const hazmat = useStore((s) => s.incident.types.includes("hazmat"));
  const enRoute = useStore(
    (s) => s.vehicles.filter((v) => v.status === "transport").length,
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "day" ? "#ffffff" : "#000000");
  }, [theme]);

  useEffect(() => {
    void useStore.getState().hydrate();
    const t = setInterval(tick, 1000);
    // 恢復連線時補查（同一地點已查過則略過）
    const onNet = () => {
      tick();
      void refreshTravel({ retryNow: true });
    };
    window.addEventListener("online", onNet);
    window.addEventListener("offline", tick);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", onNet);
      window.removeEventListener("offline", tick);
    };
  }, [tick, refreshTravel]);

  useEffect(() => {
    if (!hydrated) return;
    // 先確定身分（唯讀觀看者不查車程）再檢查車程
    void bootSync(() =>
      window.confirm("加入交接的案件，會取代本機目前的資料。確定加入？"),
    ).finally(() => void refreshTravel());
    warmUpMapService();
    // D15：案件結束超過保存天數的照片自動刪除
    const days = useStore.getState().incident.settings.photoKeepDays;
    void purgeOldPhotos(days).then((n) => {
      if (n > 0) {
        audit("照片保存期限刪除", `${n} 件案件（逾 ${days} 天）`);
        useStore.getState().bumpPhotos();
        useStore.getState().bumpComposites();
      }
    });
  }, [hydrated, refreshTravel]);

  // 車程：同一地點只查一次；每分鐘檢查是否需要補查失敗的、或已逾 8 小時（規則在 travelPlan）
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible" && useStore.getState().hydrated)
        void useStore.getState().refreshTravel();
    };
    const t = setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  if (!hydrated) return <div className="empty">載入中…</div>;
  return <Shell role={role} tab={tab} ended={ended} enRoute={enRoute} setTab={setTab} hazmat={hazmat} />;
}

function Shell({ role, tab, ended, enRoute, setTab, hazmat }: { role: string | null; tab: Tab; ended: boolean; enRoute: number; setTab: (t: Tab) => void; hazmat: boolean }) {
  // 化災分頁只在選了化災時出現，平時維持四個分頁
  const tabs = TABS.filter((t) => t.id !== "hazmat" || hazmat);
  const [toast, setToast] = useState('');
  // 切換分頁時回到最上方：重要提示（案件已結束、尚未建立案件）都在最上面
  useEffect(() => {
    document.querySelector('.main')?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [tab]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    installBackGuard((m) => {
      setToast(m);
      if (t) clearTimeout(t);
      t = setTimeout(() => setToast(''), 2000);
    });
  }, []);

  return (
    <div className={`app ${role === "view" ? "readonly" : ""}`}>
      <Header />
      <CompositeKeeper />
      <PrintManifest />
      <IdentityBlock />
      <main className={`main tab-${role === "view" ? "report" : tab}`}>
        {ended && tab !== "report" && (
          <div className="ended-bar">🏁 案件已結束｜總結在「回報」</div>
        )}
        {role === "view" && (
          <div className="readonly-bar">
            👁 唯讀：只能看回報，不含病患傷勢與處置
          </div>
        )}
        <ConflictBanner />
        <SyncLostBanner />
        <SameNameBanner />
        {/* D0：試辦提醒（機關審查完成前） */}
        <div className="trial-bar">
          試辦版 v{APP_VERSION}
          ：系統建議僅供參考，最終決定以指揮體系與醫療指導為準
        </div>
        {/* 唯讀觀看者只能看回報頁 */}
        {role === "view" ? (
          <ReportTab />
        ) : (
          <>
            {tab === "incident" && <IncidentTab />}
            {tab === "hazmat" && <HazmatTab />}
            {tab === "scene" && <SceneTab />}
            {tab === "progress" && <ProgressTab />}
            {tab === "report" && <ReportTab />}
          </>
        )}
      </main>
      {toast && <div className="back-toast">{toast}</div>}
      {role !== "view" && (
        <nav className={`tabbar n${tabs.length}`}>
          {tabs.map((t) => (
            <button
              key={t.id}
              className={tab === t.id ? "on" : ""}
              onClick={() => setTab(t.id)}
            >
              <span className="ic">{t.ic}</span>
              {t.name}
              {t.id === "progress" && enRoute > 0 && (
                <span className="badge-n">{enRoute}</span>
              )}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
