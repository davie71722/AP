// 地圖：事發地點、動線點位、醫院與車程；picking 時點地圖回傳座標（用於設定事發地點或動線點位）
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { HOSPITALS } from '../data/hospitals';
import { effectiveTravel } from '../engine/plan';
import { useStore } from '../store/store';
import { haversineKm } from '../travel/offline';
import { POINT_KINDS } from '../types';
import { destination, hazardZones } from '../engine/hazmatZone';

const pin = (icon: string, label: string, cls = '') =>
  L.divIcon({ className: `map-pin ${cls}`, html: `<span class="mp-ic">${icon}</span><span class="mp-lb">${label}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] });

/** 標記不攔截點擊：點在圖示上也能設定位置 */
const mark = (lat: number, lng: number, icon: L.DivIcon, z = 0) => L.marker([lat, lng], { icon, interactive: false, keyboard: false, zIndexOffset: z });

type Pt = { x: number; y: number };
const DIRS = ['b', 'r', 'l', 't', 'br', 'bl', 'tr', 'tl'] as const;
/** 標籤左上角相對圖示中心的位置 */
function labelAt(d: (typeof DIRS)[number], w: number, h: number, far: number): Pt {
  const x = d.includes('r') ? 14 : d.includes('l') ? -14 - w : -w / 2;
  const y = d.includes('b') ? 14 + far : d.includes('t') ? -14 - h - far : -h / 2;
  return { x, y };
}
/** 標籤自動避開其他標籤與圖示：依重要性排序，逐一挑重疊最少的方向 */
function layoutLabels(m: L.Map, ms: L.Marker[]) {
  const size = m.getSize();
  const items = ms
    .map((k) => ({ c: m.latLngToContainerPoint(k.getLatLng()), lb: k.getElement()?.querySelector<HTMLElement>('.mp-lb') }))
    .filter((i) => i.lb && i.c.x > -60 && i.c.y > -60 && i.c.x < size.x + 60 && i.c.y < size.y + 60);
  const used = items.map((i) => ({ x: i.c.x - 13, y: i.c.y - 13, w: 26, h: 26 }));
  for (const { c, lb } of items) {
    const w = lb!.offsetWidth;
    const h = lb!.offsetHeight;
    let best = { cost: Infinity, p: { x: 0, y: 0 } };
    // 先試緊貼圖示的 8 個方向，都被占住再往上下推開一個標籤高
    for (const [d, far] of [0, h + 2].flatMap((f) => DIRS.map((x) => [x, f] as const))) {
      const p = labelAt(d, w, h, far);
      const r = { x: c.x + p.x, y: c.y + p.y, w, h };
      let cost = 0;
      for (const u of used) cost += Math.max(0, Math.min(r.x + w, u.x + u.w) - Math.max(r.x, u.x)) * Math.max(0, Math.min(r.y + h, u.y + u.h) - Math.max(r.y, u.y));
      // 盡量不超出地圖邊緣
      cost += (Math.max(0, -r.x) + Math.max(0, r.x + w - size.x)) * h + (Math.max(0, -r.y) + Math.max(0, r.y + h - size.y)) * w;
      if (cost < best.cost) best = { cost, p };
      if (!cost) break;
    }
    lb!.style.left = `${14 + best.p.x}px`;
    lb!.style.top = `${14 + best.p.y}px`;
    used.push({ x: c.x + best.p.x, y: c.y + best.p.y, w, h });
  }
}

export function MapView({ picking, onTap, draft }: { picking: boolean; onTap: (lat: number, lng: number) => void; /** 尚未確認的新位置 */ draft?: { lat: number; lng: number } | null }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  /** 目前的標記，重要的在前（標籤優先挑位置） */
  const marks = useRef<L.Marker[]>([]);
  const tap = useRef({ picking, onTap });
  tap.current = { picking, onTap };
  const [tileFail, setTileFail] = useState(false);
  const loc = useStore((s) => s.incident.location);
  const points = useStore((s) => s.incident.points);
  const travel = useStore((s) => s.travel.byHospital);
  const runtime = useStore((s) => s.runtime);
  const settings = useStore((s) => s.incident.settings);
  const hazmat = useStore((s) => s.incident.hazmat);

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
    m.on('zoomend moveend resize', () => layoutLabels(m, marks.current));
    // 尺寸改變（手機網址列收合、切換字級、轉向）時補載底圖，否則會留下灰色區塊
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => m.invalidateSize({ pan: false }));
    ro?.observe(box.current);
    return () => {
      ro?.disconnect();
      // 縮放動畫中切換分頁：Leaflet 的動畫計時器在地圖移除後仍會執行而出錯，先標記動畫已結束
      (m as unknown as { _animatingZoom: boolean })._animatingZoom = false;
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
    // 化災危害範圍：紅＝初始隔離、橘＝下風防護（風向未知時為整圓）
    const hz = hazardZones(loc, hazmat);
    if (hz.down) L.polygon(hz.down, { color: '#c77700', weight: 3, dashArray: hz.allRound ? '3 7' : '9 6', fillOpacity: hz.allRound ? 0.08 : 0.16, interactive: false }).addTo(g);
    if (hz.iso) L.polygon(hz.iso, { color: '#b52a1c', weight: 3, fillOpacity: 0.22, interactive: false }).addTo(g);
    if (loc && hazmat?.wind && hz.down)
      L.polyline([[loc.lat, loc.lng], destination([loc.lat, loc.lng], hazmat.wind.from + 180, hazmat.downM!)], { color: '#16211f', weight: 3, interactive: false }).addTo(g);
    const ms: L.Marker[] = [];
    if (draft) ms.push(mark(draft.lat, draft.lng, pin('📍', '新地點', 'mp-draft'), 900));
    for (const k of POINT_KINDS) {
      const pt = points?.[k.id];
      if (pt) ms.push(mark(pt.lat, pt.lng, pin(k.icon, k.name.replace(/（.*）/, ''), 'mp-point'), 600));
    }
    if (loc) ms.push(mark(loc.lat, loc.lng, pin('🚨', draft ? '目前地點' : '事發地點', `mp-incident ${draft ? 'mp-closed' : ''}`), 500));
    // 醫院：事發地點 40 公里內，標車程（沒有地點時全部列出）
    for (const h of HOSPITALS) {
      if (loc && haversineKm(loc.lat, loc.lng, h.lat, h.lng) > 40) continue;
      const tr = loc ? effectiveTravel(travel[h.id], runtime[h.id], settings) : null;
      const closed = runtime[h.id]?.bypass;
      ms.push(mark(h.lat, h.lng, pin('🏥', `${h.short}${tr ? ` ${Math.round(tr.go)}′` : ''}${closed ? '（關閉）' : ''}`, `mp-hosp ${closed ? 'mp-closed' : ''}`)));
    }
    ms.forEach((k) => k.addTo(g));
    marks.current = ms;
    if (map.current) layoutLabels(map.current, ms);
  }, [loc, points, travel, runtime, settings, draft, hazmat]);

  // 事發地點改變時移過去
  useEffect(() => {
    if (map.current && loc) map.current.setView([loc.lat, loc.lng], Math.max(map.current.getZoom(), 15), { animate: false });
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
