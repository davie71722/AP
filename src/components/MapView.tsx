// 現場地圖：事發地點、動線點位、醫院與車程；先選點位再點地圖即可設定
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { HOSPITALS } from '../data/hospitals';
import { effectiveTravel } from '../engine/plan';
import { useStore } from '../store/store';
import { POINT_KINDS, type PointKind } from '../types';

const pin = (icon: string, label: string, cls = '') =>
  L.divIcon({ className: `map-pin ${cls}`, html: `<span class="mp-ic">${icon}</span><span class="mp-lb">${label}</span>`, iconSize: undefined, iconAnchor: [14, 14] });

/** 兩點距離（公里） */
function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export function MapView({ pick, onPick }: { pick: PointKind | null; onPick: (kind: PointKind, lat: number, lng: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const [tileFail, setTileFail] = useState(false);
  const loc = useStore((s) => s.incident.location);
  const points = useStore((s) => s.incident.points);
  const travel = useStore((s) => s.travel.byHospital);
  const runtime = useStore((s) => s.runtime);
  const settings = useStore((s) => s.incident.settings);

  // 建立地圖（只建一次）
  useEffect(() => {
    if (!box.current || map.current) return;
    const center: L.LatLngExpression = loc ? [loc.lat, loc.lng] : [24.83, 121.01];
    const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView(center, loc ? 16 : 11);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
    let fails = 0;
    tiles.on('tileerror', () => {
      fails += 1;
      if (fails >= 3) setTileFail(true);
    });
    tiles.on('tileload', () => setTileFail(false));
    tiles.addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => {
      if (pickRef.current) onPickRef.current(pickRef.current, e.latlng.lat, e.latlng.lng);
    });
    map.current = m;
    // 面板展開動畫後重新計算大小
    setTimeout(() => m.invalidateSize(), 200);
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // 更新標記
  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    if (loc) L.marker([loc.lat, loc.lng], { icon: pin('🚨', '事發地點', 'mp-incident') }).addTo(g);
    for (const k of POINT_KINDS) {
      const pt = points?.[k.id];
      if (pt) L.marker([pt.lat, pt.lng], { icon: pin(k.icon, k.name.replace(/（.*）/, ''), 'mp-point') }).addTo(g);
    }
    // 醫院：事發地點 40 公里內，標車程
    for (const h of HOSPITALS) {
      if (loc && km(loc, h) > 40) continue;
      const tr = effectiveTravel(travel[h.id], runtime[h.id], settings);
      const closed = runtime[h.id]?.bypass;
      L.marker([h.lat, h.lng], { icon: pin('🏥', `${h.short}${tr ? ` ${Math.round(tr.go)}′` : ''}${closed ? '（關閉）' : ''}`, `mp-hosp ${closed ? 'mp-closed' : ''}`) }).addTo(g);
    }
  }, [loc, points, travel, runtime, settings]);

  // 事發地點改變時移過去
  useEffect(() => {
    if (map.current && loc) map.current.setView([loc.lat, loc.lng], Math.max(map.current.getZoom(), 15));
  }, [loc?.lat, loc?.lng]);

  return (
    <div className="map-wrap">
      <div ref={box} className={`map-box ${pick ? 'picking' : ''}`} />
      {tileFail && <p className="small muted map-note">底圖無法載入（可能離線）：點位與 Google 地圖連結仍可使用</p>}
    </div>
  );
}
