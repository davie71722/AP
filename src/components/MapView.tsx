// 地圖：事發地點、動線點位、醫院與車程；picking 時點地圖回傳座標（用於設定事發地點或動線點位）
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { HOSPITALS } from '../data/hospitals';
import { effectiveTravel } from '../engine/plan';
import { useStore } from '../store/store';
import { haversineKm } from '../travel/offline';
import { POINT_KINDS } from '../types';

const pin = (icon: string, label: string, cls = '') =>
  L.divIcon({ className: `map-pin ${cls}`, html: `<span class="mp-ic">${icon}</span><span class="mp-lb">${label}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] });

/** 標記不攔截點擊：點在圖示上也能設定位置 */
const mark = (lat: number, lng: number, icon: L.DivIcon, z = 0) => L.marker([lat, lng], { icon, interactive: false, keyboard: false, zIndexOffset: z });

export function MapView({ picking, onTap, draft }: { picking: boolean; onTap: (lat: number, lng: number) => void; /** 尚未確認的新位置 */ draft?: { lat: number; lng: number } | null }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const tap = useRef({ picking, onTap });
  tap.current = { picking, onTap };
  const [tileFail, setTileFail] = useState(false);
  const loc = useStore((s) => s.incident.location);
  const points = useStore((s) => s.incident.points);
  const travel = useStore((s) => s.travel.byHospital);
  const runtime = useStore((s) => s.runtime);
  const settings = useStore((s) => s.incident.settings);

  // 建立地圖（只建一次）
  useEffect(() => {
    if (!box.current || map.current) return;
    const center: L.LatLngExpression = loc ? [loc.lat, loc.lng] : [24.8, 121.05];
    const m = L.map(box.current).setView(center, loc ? 16 : 11);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
    let fails = 0;
    tiles.on('tileerror', () => {
      fails += 1;
      if (fails >= 3) setTileFail(true);
    });
    tiles.on('tileload', () => {
      fails = 0;
      setTileFail(false);
    });
    tiles.addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => {
      if (tap.current.picking) tap.current.onTap(e.latlng.lat, e.latlng.lng);
    });
    map.current = m;
    // 尺寸改變（手機網址列收合、切換字級、轉向）時補載底圖，否則會留下灰色區塊
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => m.invalidateSize({ pan: false }));
    ro?.observe(box.current);
    return () => {
      ro?.disconnect();
      m.remove();
      map.current = null;
      layer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 更新標記
  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    // 醫院：事發地點 40 公里內，標車程（沒有地點時全部列出）
    for (const h of HOSPITALS) {
      if (loc && haversineKm(loc.lat, loc.lng, h.lat, h.lng) > 40) continue;
      const tr = loc ? effectiveTravel(travel[h.id], runtime[h.id], settings) : null;
      const closed = runtime[h.id]?.bypass;
      mark(h.lat, h.lng, pin('🏥', `${h.short}${tr ? ` ${Math.round(tr.go)}′` : ''}${closed ? '（關閉）' : ''}`, `mp-hosp ${closed ? 'mp-closed' : ''}`)).addTo(g);
    }
    if (loc) mark(loc.lat, loc.lng, pin('🚨', draft ? '目前地點' : '事發地點', `mp-incident ${draft ? 'mp-closed' : ''}`), 500).addTo(g);
    for (const k of POINT_KINDS) {
      const pt = points?.[k.id];
      if (pt) mark(pt.lat, pt.lng, pin(k.icon, k.name.replace(/（.*）/, ''), `mp-point mp-${k.id}`), 600).addTo(g);
    }
    if (draft) mark(draft.lat, draft.lng, pin('📍', '新地點', 'mp-draft'), 900).addTo(g);
  }, [loc, points, travel, runtime, settings, draft]);

  // 事發地點改變時移過去
  useEffect(() => {
    if (map.current && loc) map.current.setView([loc.lat, loc.lng], Math.max(map.current.getZoom(), 15));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc?.lat, loc?.lng]);

  return (
    // 狀態樣式放外層：地圖元素的 class 由 Leaflet 管理，React 若改寫會洗掉（拖曳、縮放失效）
    <div className={`map-wrap ${picking ? 'picking' : ''}`}>
      <div ref={box} className="map-box" />
      {tileFail && <p className="small muted map-note">底圖無法載入（可能離線）：仍可用 GPS、搜尋或快選設定位置</p>}
    </div>
  );
}
