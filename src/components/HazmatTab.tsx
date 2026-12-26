// 化災分頁：物質、危害範圍、風向、動線點位警示、收治與除污提示。
// 距離與物質可人工輸入（照 ERG 原文），接上風界 WindLine 後改由它帶入；見 docs/HAZMAT-INTEGRATION.md
import { useState } from 'react';
import { HOSPITALS } from '../data/hospitals';
import { dirName, fmtM, hazardZones, pointsAtRisk, ZONE_NAME } from '../engine/hazmatZone';
import { useStore } from '../store/store';
import { useSync } from '../sync/client';
import { hazmatText } from '../types';
import { LazyMap } from './LazyMap';
import { HazmatSubstance } from './IncidentTab';

export function HazmatTab() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const setTab = useStore((s) => s.setTab);
  const viewOnly = useSync((s) => s.role === 'view') || !!incident.endAt;
  const hz = incident.hazmat;
  const risks = pointsAtRisk(incident);
  const z = hazardZones(incident.location, hz);

  return (
    <>
      {!incident.types.includes('hazmat') && (
        <section className="section warn-sec">
          <p style={{ margin: 0 }}>此案件未選「化災」。若為化學災害，請到「事件」勾選化災。</p>
        </section>
      )}

      <section className="section">
        <h2>☣️ 化學物質</h2>
        <HazmatSubstance />
      </section>

      <HazardRange />

      <WindInput />

      {risks.length > 0 && (
        <section className="section danger-sec">
          <h2>⚠ 動線點位落在危害範圍內</h2>
          <ul className="risk-list">
            {risks.map((r) => (
              <li key={r.kind}>
                {r.icon} <b>{r.name}</b> 位於{ZONE_NAME[r.zone]}內，應移至上風、範圍外
              </li>
            ))}
          </ul>
          <button className="btn sm full" onClick={() => setTab('incident')}>
            前往「救護車動線」調整點位
          </button>
        </section>
      )}

      {(z.iso || z.down) && (
        <section className="section">
          <h2>
            危害範圍地圖 <span className="muted small">紅：隔離　橘：下風</span>
          </h2>
          {z.allRound && <p className="warn-line small-line">風向未設定：下風範圍先以全方向標示</p>}
          <LazyMap picking={false} onTap={() => {}} />
        </section>
      )}

      <section className="section">
        <h2>收治與除污</h2>
        <p className="small" style={{ marginTop: 0 }}>
          化災責任醫院：
          {HOSPITALS.filter((h) => h.tags.includes('hazmat'))
            .map((h) => h.short)
            .join('、')}
          。傷患量超過其收治能力時，<b>通報指揮官，請衛生局協調非化災責任醫院收治</b>，並先告知對方物質與除污情形。
        </p>
        <ul className="hz-tips">
          <li>未除污傷患不可派車；派車面板會擋下。</li>
          <li>通報醫院與發車分享會自動帶入物質{hz?.tih ? '，本物質具吸入毒性（TIH），請特別註明' : ''}。</li>
          <li>救護車載運未除污傷患後需除污，可在設定開啟「載後需除污」。</li>
        </ul>
        {patients.some((p) => p.status === 'waiting' && !p.tags.includes('decontaminated')) && (
          <p className="warn-line">
            尚有待送傷患未標記「已除污」：{patients.filter((p) => p.status === 'waiting' && !p.tags.includes('decontaminated')).length} 位
          </p>
        )}
      </section>

      <section className="section link-sec">
        <h2>風界 WindLine（現場危害研判）</h2>
        <p className="small" style={{ marginTop: 0 }}>
          ERG 物質查詢、隔離與下風距離判讀、氣象署測站風向，由帶隊官在風界操作。完成後會把物質與距離帶進本頁，
          本系統負責後送：醫院分配、動線警示與通報。
        </p>
        <p className="muted small">尚未接通；目前請照 ERG 原文或風界畫面，手動填入上方的物質與距離。</p>
      </section>

      {viewOnly && <p className="muted small">唯讀或案件已結束，無法修改。</p>}
    </>
  );
}

/** 初始隔離半徑與下風防護距離（公尺） */
function HazardRange() {
  const hz = useStore((s) => s.incident.hazmat);
  const loc = useStore((s) => s.incident.location);
  const setHazmat = useStore((s) => s.setHazmat);
  const viewOnly = useSync((s) => s.role === 'view') || useStore((s) => !!s.incident.endAt);
  const num = (v: string) => (v.trim() === '' ? undefined : Math.max(0, Math.min(99000, Math.round(Number(v) || 0))));
  return (
    <section className="section">
      <h2>
        危害範圍 <span className="muted small">依 ERG 原文填寫</span>
      </h2>
      {!loc && <p className="warn-line small-line">尚未設定事發地點，無法在地圖上畫出範圍</p>}
      <div className="hz-range">
        <label>
          初始隔離半徑 m
          <input
            type="number"
            min={0}
            inputMode="numeric"
            disabled={viewOnly}
            value={hz?.isoM ?? ''}
            onChange={(e) => setHazmat({ isoM: num(e.target.value) })}
          />
        </label>
        <label>
          下風防護距離 m
          <input
            type="number"
            min={0}
            inputMode="numeric"
            disabled={viewOnly}
            value={hz?.downM ?? ''}
            onChange={(e) => setHazmat({ downM: num(e.target.value) })}
          />
        </label>
      </div>
      <label className="hz-basis">
        依據（例：ERG 表 1 · 小洩漏 · 夜間）
        <input disabled={viewOnly} value={hz?.basis ?? ''} onChange={(e) => setHazmat({ basis: e.target.value.slice(0, 60) })} />
      </label>
      <p className="dist-line">
        隔離 <b>{fmtM(hz?.isoM)}</b>　下風 <b>{fmtM(hz?.downM, hz?.plus)}</b>
        {hz?.src === 'windline' && <span className="chip G" style={{ marginLeft: 6 }}>風界帶入</span>}
      </p>
      {!hz?.isoM && !hz?.downM && (
        <p className="muted small">物質不明時，ERG 指引 111 的初期建議為隔離至少 100 m，並依現場偵測擴大。</p>
      )}
    </section>
  );
}

/** 風向：風從幾度來 */
function WindInput() {
  const wind = useStore((s) => s.incident.hazmat?.wind);
  const setWind = useStore((s) => s.setHazmatWind);
  const viewOnly = useSync((s) => s.role === 'view') || useStore((s) => !!s.incident.endAt);
  const [from, setFrom] = useState('');
  const [speed, setSpeed] = useState('');
  const apply = () => {
    const f = Number(from);
    if (!(f >= 0 && f <= 360)) return;
    const v = speed.trim() === '' ? undefined : Number(speed);
    setWind(f, v !== undefined && v >= 0 ? v : undefined, '人工輸入');
    setFrom('');
    setSpeed('');
  };
  return (
    <section className="section">
      <h2>風向風速</h2>
      <p style={{ marginTop: 0 }}>
        {wind ? (
          <>
            <b>
              {dirName(wind.from)}風 {Math.round(wind.from)}°
            </b>
            ，吹向{dirName(wind.from + 180)}，{wind.speed == null ? '風速未知' : `${wind.speed} m/s`}
            <span className="muted small">　{wind.src ?? ''}</span>
          </>
        ) : (
          '尚未設定。下風範圍會先以全方向標示。'
        )}
      </p>
      {!viewOnly && (
        <>
          <div className="hz-range">
            <label>
              風從幾度來
              <input type="number" min={0} max={360} inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              風速 m/s
              <input type="number" min={0} step="0.1" inputMode="decimal" value={speed} onChange={(e) => setSpeed(e.target.value)} />
            </label>
          </div>
          <div className="grid g2">
            <button className="btn go" disabled={!(Number(from) >= 0 && Number(from) <= 360) || from.trim() === ''} onClick={apply}>
              套用風向
            </button>
            {wind && (
              <button className="btn sm" onClick={() => setWind(null)}>
                清除風向
              </button>
            )}
          </div>
        </>
      )}
      <p className="muted small">測站風況與現場可能不同，請以現場實測為準。接上風界後可直接帶入氣象署測站資料。</p>
    </section>
  );
}

/** 現場頁用的精簡警示 */
export function HazmatAlert() {
  const incident = useStore((s) => s.incident);
  const setTab = useStore((s) => s.setTab);
  const risks = pointsAtRisk(incident);
  const hz = incident.hazmat;
  if (!incident.types.includes('hazmat')) return null;
  if (!risks.length && !hz?.tih && !hazmatText(hz)) return null;
  return (
    <button className={`alert hz-alert ${risks.length ? 'bad' : ''}`} onClick={() => setTab('hazmat')}>
      {risks.length > 0 ? (
        <>
          ⚠ {risks.map((r) => r.name.replace(/（.*）/, '')).join('、')}落在{ZONE_NAME[risks[0].zone]}內 → 看化災
        </>
      ) : (
        <>
          ☣️ {hazmatText(hz) || '化災'}
          {hz?.tih ? '（TIH 吸入毒性）' : ''} → 看化災
        </>
      )}
    </button>
  );
}
