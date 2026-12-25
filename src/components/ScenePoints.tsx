// 救護車動線點位：集結區、裝載區、檢傷區、黑牌暫置區；GPS／地圖設定，分享 Google 地圖連結
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { googleMapsUrl } from "../data/geo";
import { pointsShareText } from "../report/report";
import { useStore } from "../store/store";
import { useSync } from "../sync/client";
import { POINT_KINDS, type PointKind } from "../types";
import { DoubleTapButton, ShareButtons } from "./common";

const MapView = lazy(() =>
  import("./MapView").then((m) => ({ default: m.MapView })),
);

// 嵌在其他頁面（GAS）時瀏覽器不提供定位
const EMBEDDED = (() => {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
})();

export function ScenePoints() {
  const incident = useStore((s) => s.incident);
  const setPoint = useStore((s) => s.setPoint);
  const setNote = useStore((s) => s.setPointNote);
  const logNote = useStore((s) => s.logPointNote);
  const clearPoint = useStore((s) => s.clearPoint);
  // 唯讀觀看者、案件結束後不可更改
  const role = useSync((s) => s.role);
  const viewOnly = role === "view" || !!incident.endAt;
  const [showMap, setShowMap] = useState(false);
  const [pick, setPick] = useState<PointKind | null>(null);
  const [msg, setMsg] = useState("");
  const points = incident.points ?? {};
  const setN = POINT_KINDS.filter((k) => points[k.id]).length;
  const canGps =
    !EMBEDDED && typeof navigator !== "undefined" && "geolocation" in navigator;
  const share = pointsShareText(incident);
  const mapRef = useRef<HTMLDivElement>(null);
  // 選了要點選的點位：把地圖捲到畫面中（小螢幕、大字時地圖可能在畫面外）
  useEffect(() => {
    if (!pick) return;
    const t = setTimeout(
      () =>
        mapRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }),
      250,
    );
    return () => clearTimeout(t);
  }, [pick]);

  const gps = (kind: PointKind) => {
    setMsg("定位中…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPoint(
          kind,
          { lat: pos.coords.latitude, lng: pos.coords.longitude },
          `GPS ±${Math.round(pos.coords.accuracy)}m`,
        );
        setMsg("");
      },
      (err) => setMsg(`定位失敗：${err.message}（可改用地圖點選）`),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  return (
    <section className="section points-sec">
      <h2>
        📍 救護車動線{" "}
        <span className="muted small">
          已設定 {setN}/{POINT_KINDS.length}
        </span>
        <button
          className={`btn sm map-toggle ${showMap ? "on" : ""}`}
          onClick={() => setShowMap(!showMap)}
        >
          🗺 地圖 {showMap ? "▲" : "▼"}
        </button>
      </h2>
      {showMap && (
        <>
          {!viewOnly && (
            <div className="pick-bar">
              <span className="small">點地圖設定：</span>
              {POINT_KINDS.map((k) => (
                <button
                  key={k.id}
                  className={`btn sm ${pick === k.id ? "on" : ""}`}
                  onClick={() => setPick(pick === k.id ? null : k.id)}
                >
                  {k.icon} {k.name.replace(/（.*）/, "")}
                </button>
              ))}
            </div>
          )}
          {pick && (
            <p className="small pick-hint">
              👆 在地圖上點一下，設定「
              {POINT_KINDS.find((k) => k.id === pick)?.name}」
            </p>
          )}
          <div ref={mapRef}>
            <Suspense fallback={<div className="empty">地圖載入中…</div>}>
              <MapView
                picking={!!pick}
                onTap={(lat, lng) => {
                  if (!pick) return;
                  setPoint(pick, { lat, lng }, "地圖點選");
                  setPick(null);
                }}
              />
            </Suspense>
          </div>
        </>
      )}
      {msg && <p className="small warn-line">{msg}</p>}
      <div className="point-list">
        {POINT_KINDS.map((k) => {
          const pt = points[k.id];
          return (
            <div key={k.id} className={`point-row ${pt ? "set" : ""}`}>
              <div className="pt-name">
                {k.icon} <b>{k.name}</b>
                {!pt && <span className="muted small"> {k.hint}</span>}
              </div>
              {pt ? (
                <div className="pt-set">
                  <input
                    value={pt.note ?? ""}
                    placeholder="位置說明（例：收費站南側空地）"
                    disabled={viewOnly}
                    onChange={(e) => setNote(k.id, e.target.value)}
                    onBlur={() => logNote(k.id)}
                  />
                  <a
                    className="btn sm"
                    href={googleMapsUrl(pt.lat, pt.lng)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    導航
                  </a>
                  {!viewOnly && (
                    <DoubleTapButton
                      className="sm del-sm"
                      armedText="再按一次清除"
                      onConfirm={() => clearPoint(k.id)}
                    >
                      清除
                    </DoubleTapButton>
                  )}
                </div>
              ) : (
                !viewOnly && (
                  <div className="pt-actions">
                    {canGps && (
                      <button className="btn sm" onClick={() => gps(k.id)}>
                        📍 設在這裡（GPS）
                      </button>
                    )}
                    <button
                      className="btn sm"
                      onClick={() => {
                        setShowMap(true);
                        setPick(k.id);
                      }}
                    >
                      🗺 地圖點選
                    </button>
                    {incident.location && (
                      <button
                        className="btn sm"
                        onClick={() =>
                          setPoint(
                            k.id,
                            {
                              lat: incident.location!.lat,
                              lng: incident.location!.lng,
                            },
                            "同事發地點",
                          )
                        }
                      >
                        同事發地點
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
          );
        })}
      </div>
      {share && (
        <ShareButtons className="mt8" copyLabel="📋 複製動線" text={share} />
      )}
    </section>
  );
}
