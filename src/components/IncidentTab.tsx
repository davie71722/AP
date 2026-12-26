import { LocationMap } from './LocationMap';
import { ScenePoints } from './ScenePoints';
import { useSync } from '../sync/client';
import { useEffect, useState, type ReactNode } from 'react';
import { TravelButton } from './TravelButton';
import { leave } from '../sync/client';
import { INCIDENT_TYPES } from '../data/incidentTypes';
import { googleMapsUrl, mapsShortLink, parseCoords, pinLocation, shareName } from '../data/geo';
import { FREEWAY_SEGMENTS, TOWNSHIPS } from '../data/places';
import { mapServiceConfigured, resolveShortLink, searchPlaces, type PlaceHit } from '../travel/routes';
import { caseMissing, type IncidentLocation, hazmatText } from '../types';
import { useStore } from '../store/store';
import { CaseComposites, DoubleTapButton, ShareButtons, Stepper } from './common';
import { useStoredComposites } from './Photos';
import { deleteArchive, isDrillArchive, listArchives, type ArchiveRow } from '../store/db';
import type { Persisted } from '../store/store';
import { buildSummary, download } from '../report/report';
import { fmtClock } from '../engine/actions';

/** 化災物質：品名、UN、CAS 與 ERG 指引（接上風界後由它帶入；見 docs/HAZMAT-INTEGRATION.md） */
export function HazmatSubstance() {
  const hz = useStore((s) => s.incident.hazmat);
  const setHazmat = useStore((s) => s.setHazmat);
  const logHazmat = useStore((s) => s.logHazmat);
  const viewOnly = useSync((s) => s.role === 'view') || useStore((s) => !!s.incident.endAt);
  return (
    <div className="hazmat-input">
      <div className="tr-sub">會帶入通報醫院與發車分享，讓醫院先準備除污與解毒</div>
      <div className="hazmat-row">
        <input
          value={hz?.name ?? ''}
          placeholder="名稱（例：氯氣、氨）"
          disabled={viewOnly}
          onChange={(e) => setHazmat({ name: e.target.value.slice(0, 40) })}
          onBlur={logHazmat}
        />
        <input
          value={hz?.un ?? ''}
          placeholder="UN 編號"
          inputMode="numeric"
          disabled={viewOnly}
          onChange={(e) => setHazmat({ un: e.target.value.replace(/[^\dA-Za-z ]/g, '').slice(0, 8) })}
          onBlur={logHazmat}
        />
      </div>
      {(hz?.cas || hz?.guide || hz?.tih || hz?.p) && (
        <p className="row" style={{ marginTop: 6, gap: 6, flexWrap: 'wrap' }}>
          {hz.cas && <span className="chip">CAS {hz.cas}</span>}
          {hz.guide && <span className="chip">ERG 指引 {hz.guide}</span>}
          {hz.tih && <span className="chip R">TIH 吸入毒性</span>}
          {hz.p && <span className="chip R">P 可能劇烈聚合</span>}
          {hz.url && (
            <a className="btn sm" href={hz.url} target="_blank" rel="noreferrer">
              原文
            </a>
          )}
        </p>
      )}
      {!hazmatText(hz) && <p className="warn-line small-line">⚠ 尚未填寫：醫院需要知道物質才能準備除污與解毒劑</p>}
    </div>
  );
}

/** 第一次使用：四步驟說明（案件開始前顯示，可永久隱藏） */
function FirstUseGuide() {
  const KEY = 'zhuxian-mci-guide-hidden';
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  return (
    <section className="section guide">
      <h2>第一次使用？四個步驟</h2>
      <ol className="guide-steps">
        <li>
          <b>事件</b>：填案件名稱、選真實事件／演練、選事發地點，按「確認事件」。
        </li>
        <li>
          <b>現場</b>：救護車到場按「＋救護車」；每檢傷一位按一下紅（A／B／C／D）黃綠黑，按錯用「−1 撤銷」。
        </li>
        <li>
          <b>派車</b>：點待送病人 → 選車 → 選醫院（系統會建議）→ 按「出發」。第一輛車留守，最後才走。
        </li>
        <li>
          <b>回報</b>：回報文字、通報、交接 QR Code；結束時按「案件結束」。
        </li>
      </ol>
      <p className="small muted" style={{ margin: '4px 0 8px' }}>
        重要按鈕（清除、結束、刪除）都要按兩次才會執行；按錯可在「送醫進度」更正車趟。
      </p>
      <button
        className="btn sm full"
        onClick={() => {
          try {
            localStorage.setItem(KEY, '1');
          } catch {
            // 忽略
          }
          setHidden(true);
        }}
      >
        我知道了，不再顯示
      </button>
    </section>
  );
}

export function IncidentTab() {
  const incident = useStore((s) => s.incident);
  const toggleType = useStore((s) => s.toggleType);
  const setLocation = useStore((s) => s.setLocation);
  const start = useStore((s) => s.startIncident);
  const clear = useStore((s) => s.clearIncident);
  const [showFreeway, setShowFreeway] = useState(false);
  const loc = incident.location;

  // 事發地點：醫院建議與車程都依地點計算，沒有地點無法派車
  const missing = [...caseMissing(incident), ...(incident.location ? [] : ['事發地點'])];
  return (
    <>
      {!incident.startAt && <FirstUseGuide />}
      <CaseSetup />
      <section className="section">
        <h2>事發地點</h2>
        {loc && (
          <div className="loc-now">
            <span>
              <b>{loc.label}</b>
              {loc.unit && <span className="chip dim" style={{ marginLeft: 8 }}>{loc.unit}分隊轄區</span>}
            </span>
            <a className="btn sm" href={googleMapsUrl(loc.lat, loc.lng)} target="_blank" rel="noreferrer">
              🗺
            </a>
          </div>
        )}
        <TravelButton />
        <LocationInput onPick={setLocation} />
        <LocationMap />
        <button className={`btn sm full ${showFreeway ? 'on' : ''}`} style={{ marginTop: 8 }} onClick={() => setShowFreeway(!showFreeway)}>
          鄉鎮／國道 {showFreeway ? '▲' : '▼'}
        </button>
        {showFreeway && (
          <>
            <div className="grid g3" style={{ marginTop: 8 }}>
              {Object.entries(TOWNSHIPS).map(([name, [lat, lng]]) => (
                <button
                  key={name}
                  className={`btn sm ${loc?.kind === 'township' && loc.label === name ? 'on' : ''}`}
                  onClick={() => setLocation({ kind: 'township', label: name, lat, lng, township: name })}
                >
                  {name}
                </button>
              ))}
            </div>
            <div className="grid g2" style={{ marginTop: 8 }}>
              {FREEWAY_SEGMENTS.map((f) => (
                <button
                  key={f.id}
                  className={`btn sm ${loc?.kind === 'freeway' && loc.label === f.label ? 'on' : ''}`}
                  onClick={() => setLocation({ kind: 'freeway', label: f.label, lat: f.lat, lng: f.lng, township: f.township })}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="section">
        <h2>事件類型 <span className="muted small">選填</span></h2>
        <div className="grid g2">
          {INCIDENT_TYPES.map((t) => (
            <button key={t.id} className={`btn ${incident.types.includes(t.id) ? 'on' : ''}`} onClick={() => toggleType(t.id)}>
              {t.name}
            </button>
          ))}
        </div>
        {incident.types.includes('hazmat') && (
          <button className="btn full mt8" onClick={() => useStore.getState().setTab('hazmat')}>
            ☣️ 化災分頁：物質、危害範圍、風向 ➔
          </button>
        )}
      </section>

      <section className="section">
        {incident.startAt ? (
          <p style={{ margin: 0 }}>
            開始 <b>{new Date(incident.startAt).toLocaleTimeString('zh-TW', { hour12: false })}</b>
          </p>
        ) : (
          <>
            {missing.length > 0 && <p className="warn-line">請先完成案件設定：{missing.join('、')}</p>}
            <button className="btn go full" style={{ minHeight: '4.5rem', fontSize: '1.375rem' }} disabled={missing.length > 0} onClick={() => start()}>
              確認事件 ➔
            </button>
          </>
        )}
      </section>

      {loc && <ScenePoints />}

      <section className="section">
        <DoubleTapButton className="full" onConfirm={() => (leave(), clear())} armedText="⚠ 再按一次確認清除（會先自動存檔）">
          清除事件
        </DoubleTapButton>
      </section>

    </>
  );
}

function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${fmtClock(ts)}`;
}

/** 歷史案件：看總結（可複製）、匯出 JSON、刪除、載入為目前案件 */
export function ArchiveList() {
  const rev = useStore((s) => s.archiveRev);
  const bump = useStore((s) => s.bumpArchives);
  const load = useStore((s) => s.loadArchive);
  const currentStart = useStore((s) => s.incident.startAt);
  const currentDrill = useStore((s) => !!s.incident.drill && !!s.incident.startAt);
  const deleteAllDrills = useStore((s) => s.deleteAllDrills);
  const [rows, setRows] = useState<ArchiveRow[]>([]);
  const [open, setOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let alive = true;
    void listArchives().then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, [rev]);
  const drills = rows.filter(isDrillArchive).length;

  return (
    <section className="section">
      <button className={`btn sm full ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>
        歷史案件（{rows.length}）{open ? '▲' : '▼'}
      </button>
      {msg && <p className="small" style={{ color: 'var(--orange)', margin: '6px 0 0' }}>{msg}</p>}
      {open && rows.length === 0 && <div className="empty">尚無存檔；案件結束或清除事件時會自動存檔</div>}
      {open && (drills > 0 || currentDrill) && (
        <DoubleTapButton
          className="full mt8"
          armedText={`再按一次：刪除 ${drills + (currentDrill && !rows.some((r) => r.startAt === currentStart && isDrillArchive(r)) ? 1 : 0)} 件演練案件（含照片，無法復原）`}
          onConfirm={async () => {
            leave();
            const n = await deleteAllDrills();
            setMsg(`已刪除 ${n} 件演練案件`);
          }}
        >
          🗑 刪除所有演練案件
        </DoubleTapButton>
      )}
      {open &&
        rows.map((r) => {
          const d = r.data as Persisted;
          const expanded = openId === r.id;
          const summary = expanded ? buildSummary(d.incident, d.patients, d.vehicles, d.runtime, r.endAt ?? r.savedAt, d.track) : '';
          return (
            <div key={r.id} className="archive">
              <button className="archive-head" onClick={() => setOpenId(expanded ? null : r.id)}>
                <b>{fmtDate(r.startAt)}</b>
                {r.startAt === currentStart && <span className="chip G" style={{ fontSize: '0.75rem' }}>目前</span>}
                {!r.endAt && <span className="chip dim" style={{ fontSize: '0.75rem' }}>未結束</span>}
                {isDrillArchive(r) && <span className="chip Y" style={{ fontSize: '0.75rem' }}>演練</span>}
                <span className="spacer" />
                <span className="muted small">{r.total} 人 {expanded ? '▲' : '▼'}</span>
                <span className="muted small archive-title">{r.title}</span>
              </button>
              {expanded && (
                <>
                  <div className="report">{summary}</div>
                  <ShareButtons small className="mt8" copyLabel="📋 複製總結" text={summary} />
                  <ArchiveComposites patients={d.patients} />
                  <div className="grid g2" style={{ marginTop: 8 }}>
                    <button
                      className="btn sm"
                      onClick={() =>
                        download(
                          `mci-${new Date(r.startAt).toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`,
                          JSON.stringify({ exportedAt: Date.now(), ...d }, null, 2),
                          'application/json',
                        )
                      }
                    >
                      匯出 JSON
                    </button>
                    <DoubleTapButton
                      className="sm"
                      armedText="再按一次刪除"
                      onConfirm={async () => {
                        await deleteArchive(r.id);
                        setOpenId(null);
                        bump();
                      }}
                    >
                      刪除
                    </DoubleTapButton>
                    <DoubleTapButton
                      className="sm"
                      armedText="再按一次（取代本機資料）"
                      onConfirm={async () => {
                        leave();
                        const ok = await load(r.id);
                        setMsg(ok ? '' : '載入失敗');
                      }}
                    >
                      載入為目前案件
                    </DoubleTapButton>
                  </div>
                </>
              )}
            </div>
          );
        })}
    </section>
  );
}

export function ThemeToggle() {
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  return (
    <div className="seg">
      <button className={`btn sm ${theme === 'day' ? 'on' : ''}`} onClick={() => setTheme('day')}>
        ☀ 日間
      </button>
      <button className={`btn sm ${theme === 'night' ? 'on' : ''}`} onClick={() => setTheme('night')}>
        ☾ 夜間
      </button>
    </div>
  );
}

// 嵌在其他頁面（如分享連結）時瀏覽器不提供定位
const EMBEDDED = (() => {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
})();

/** 地址／座標／Google 地圖連結／GPS */
function LocationInput({ onPick }: { onPick: (l: IncidentLocation) => void }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const canGps = !EMBEDDED && 'geolocation' in navigator;
  const online = useStore((s) => s.online);

  const done = (l: IncidentLocation) => {
    onPick(l);
    setText('');
    setMsg('');
    setHits([]);
  };

  const submit = async () => {
    const t = text.trim();
    if (!t) return;
    setHits([]);
    const name = shareName(t);
    const c = parseCoords(t);
    if (c) return done(pinLocation(c.lat, c.lng, name && !parseCoords(name) ? name : undefined));
    if (!mapServiceConfigured()) return setMsg('地標搜尋未啟用：請貼座標（Google 地圖長按取得）');
    if (!online) return setMsg('離線：請貼座標');
    setBusy(true);
    try {
      const short = mapsShortLink(t);
      if (short) {
        const c2 = parseCoords(await resolveShortLink(short));
        if (c2) return done(pinLocation(c2.lat, c2.lng, name || undefined));
        if (!name) return setMsg('連結中找不到座標');
      }
      const q = short ? name : t;
      const found = await searchPlaces(q);
      if (found.length === 1 && !found[0].approximate) return done(pinLocation(found[0].lat, found[0].lng, found[0].name));
      if (found.length === 0) return setMsg('找不到地點');
      setHits(found);
    } catch {
      setMsg('查詢失敗');
    } finally {
      setBusy(false);
    }
  };

  const gps = () => {
    if (!navigator.geolocation) return setMsg('無法定位');
    setMsg('定位中…');
    navigator.geolocation.getCurrentPosition(
      (pos) => done(pinLocation(pos.coords.latitude, pos.coords.longitude, 'GPS')),
      (err) => setMsg(`定位失敗：${err.message}`),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  return (
    <>
      <form
        className="loc-input"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="座標・地標・地圖連結"
          inputMode="text"
          enterKeyHint="go"
        />
        <button className="btn primary" disabled={busy || !text.trim()}>
          {busy ? '…' : '定位'}
        </button>
      </form>
      <div className={`grid ${canGps ? 'g2' : ''}`} style={{ marginTop: 8 }}>
        {canGps && (
          <button className="btn sm" onClick={gps}>
            📍 GPS
          </button>
        )}
        <a className="btn sm" href={googleMapsUrl()} target="_blank" rel="noreferrer">
          🗺 Google 地圖
        </a>
      </div>
      {hits.length > 0 && (
        <div className="grid" style={{ marginTop: 8 }}>
          {hits.map((h) => (
            <button key={`${h.lat},${h.lng}`} className="btn sm hit" onClick={() => done(pinLocation(h.lat, h.lng, h.name))}>
              <b>{h.name}</b>
              <span className="muted small">{h.address.replace(/^\d{3,6}/, '').replace(/^台灣/, '')}</span>
              {h.approximate && <span className="small" style={{ color: 'var(--orange)' }}>概略位置：建議在 Google 地圖長按取座標</span>}
            </button>
          ))}
        </div>
      )}
      {msg && <p className="small" style={{ color: 'var(--orange)', margin: '6px 0 0' }}>{msg}</p>}
    </>
  );
}

function SetRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="setrow">
      <span>{label}</span>
      {children}
    </div>
  );
}

function ArchiveComposites({ patients }: { patients: { id: string; label: string }[] }) {
  const { previews, files } = useStoredComposites(
    patients.map((p) => p.id),
    (pid) => patients.find((p) => p.id === pid)?.label ?? 'photo',
  );
  return <CaseComposites previews={previews} files={files} />;
}

/** 案件設定：名稱、日期、真實事件／演練（開始前必填；交接 QR Code 加入者看到同一場事件） */
function CaseSetup() {
  const incident = useStore((s) => s.incident);
  const setCase = useStore((s) => s.setCaseInfo);
  const started = !!incident.startAt;
  const mode = incident.drill;
  return (
    <section className={`section case-setup ${mode === true ? 'drill' : mode === false ? 'real' : ''}`}>
      <h2>
        案件設定 <span className="muted small">{started ? '交接加入者皆看到此案件' : '開始前必填'}</span>
      </h2>
      <div className="case-mode">
        <button
          className={`btn ${mode === false ? 'on real' : ''}`}
          disabled={started}
          onClick={() => setCase({ drill: false })}
        >
          🚨 真實事件
        </button>
        <button
          className={`btn ${mode === true ? 'on drill' : ''}`}
          disabled={started}
          onClick={() => setCase({ drill: true })}
        >
          🧪 演練
        </button>
      </div>
      {started && <p className="muted small" style={{ margin: '4px 0 0' }}>事件開始後如需更正，連按兩下右上角「正式／演練」標籤</p>}
      <label className="pf" style={{ marginTop: 8 }}>
        <span>案件名稱</span>
        <input
          value={incident.name ?? ''}
          placeholder="例：國1竹北段多車追撞"
          maxLength={40}
          onChange={(e) => setCase({ name: e.target.value })}
        />
      </label>
      <label className="pf" style={{ marginTop: 8 }}>
        <span>日期</span>
        <input type="date" value={incident.date ?? ''} onChange={(e) => setCase({ date: e.target.value })} />
      </label>
    </section>
  );
}

/** 進階設定（放在「回報」最下方，避免干擾操作） */
export function SettingsSection() {
  const incident = useStore((s) => s.incident);
  const update = useStore((s) => s.updateSettings);
  const [showSettings, setShowSettings] = useState(false);
  const st = incident.settings;
  return (
      <section className="section">
        <button className={`btn sm full ${showSettings ? 'on' : ''}`} onClick={() => setShowSettings(!showSettings)}>
          進階設定 {showSettings ? '▲' : '▼'}
        </button>
        {showSettings && (
        <div style={{ marginTop: 8 }}>
        <SetRow label="綠傷群送（巴士）">
          <div className="seg">
            <button className={`btn sm ${!st.groupTransport ? 'on' : ''}`} onClick={() => update({ groupTransport: false })}>
              關
            </button>
            <button className={`btn sm ${st.groupTransport ? 'on' : ''}`} onClick={() => update({ groupTransport: true })}>
              開
            </button>
          </div>
        </SetRow>
        <SetRow label="第 1 輛到場車留守">
          <div className="seg">
            <button className={`btn sm ${!st.firstVehicleHold ? 'on' : ''}`} onClick={() => update({ firstVehicleHold: false })}>
              否
            </button>
            <button className={`btn sm ${st.firstVehicleHold ? 'on' : ''}`} onClick={() => update({ firstVehicleHold: true })}>
              是
            </button>
          </div>
        </SetRow>
        <SetRow label="檢傷系統">
          <div className="seg">
            <button className={`btn sm ${st.triageSystem === 'START' ? 'on' : ''}`} onClick={() => update({ triageSystem: 'START' })}>
              START
            </button>
            <button className={`btn sm ${st.triageSystem === 'TST' ? 'on' : ''}`} onClick={() => update({ triageSystem: 'TST' })}>
              TST
            </button>
          </div>
        </SetRow>
        <SetRow label="裝載時間">
          <Stepper value={st.loadMin} min={0} onChange={(v) => update({ loadMin: v })} format={(v) => `${v}分`} />
        </SetRow>
        <SetRow label="交接時間">
          <Stepper value={st.handoverMin} min={0} step={5} onChange={(v) => update({ handoverMin: v })} format={(v) => `${v}分`} />
        </SetRow>
        <SetRow label="長程門檻">
          <Stepper value={st.longHaulMin} min={10} step={5} onChange={(v) => update({ longHaulMin: v })} format={(v) => `${v}分`} />
        </SetRow>
        <SetRow label="縣內保留車">
          <Stepper value={st.reserveVehicles} min={0} onChange={(v) => update({ reserveVehicles: v })} format={(v) => `${v}台`} />
        </SetRow>
        <SetRow label="綠傷每車">
          <div className="seg">
            {([1, 2, 3] as const).map((n) => (
              <button key={n} className={`btn sm ${st.greensPerVehicle === n ? 'on' : ''}`} onClick={() => update({ greensPerVehicle: n })}>
                {n}人
              </button>
            ))}
          </div>
        </SetRow>
        <SetRow label="紅傷併載綠傷">
          <div className="seg">
            <button className={`btn sm ${!st.redPlusGreen ? 'on' : ''}`} onClick={() => update({ redPlusGreen: false })}>
              否
            </button>
            <button className={`btn sm ${st.redPlusGreen ? 'on' : ''}`} onClick={() => update({ redPlusGreen: true })}>
              是
            </button>
          </div>
        </SetRow>
        <SetRow label="黃傷併載綠傷">
          <div className="seg">
            <button className={`btn sm ${!st.yellowPlusGreen ? 'on' : ''}`} onClick={() => update({ yellowPlusGreen: false })}>
              否
            </button>
            <button className={`btn sm ${st.yellowPlusGreen ? 'on' : ''}`} onClick={() => update({ yellowPlusGreen: true })}>
              是
            </button>
          </div>
        </SetRow>
        <SetRow label="車程時段">
          <div className="seg">
            <button className={`btn sm ${st.trafficAuto ? 'on' : ''}`} onClick={() => update({ trafficAuto: true })}>
              自動
            </button>
            {[1.0, 1.3, 1.6].map((f) => (
              <button key={f} className={`btn sm ${!st.trafficAuto && st.trafficFactor === f ? 'on' : ''}`} onClick={() => update({ trafficAuto: false, trafficFactor: f })}>
                ×{f.toFixed(1)}
              </button>
            ))}
          </div>
        </SetRow>
        <SetRow label="新車預設 EMTP">
          <Stepper value={st.defaultEmtp} min={0} max={4} onChange={(v) => update({ defaultEmtp: v })} format={(v) => `${v}人`} />
        </SetRow>
        <SetRow label="新車預設 EMT-2">
          <Stepper value={st.defaultEmt2} min={0} max={4} onChange={(v) => update({ defaultEmt2: v })} format={(v) => `${v}人`} />
        </SetRow>
        <SetRow label="化災：車輛每趟需除污">
          <div className="seg">
            <button className={`btn sm ${!st.hazmatVehicleDecon ? 'on' : ''}`} onClick={() => update({ hazmatVehicleDecon: false })}>
              否
            </button>
            <button className={`btn sm ${st.hazmatVehicleDecon ? 'on' : ''}`} onClick={() => update({ hazmatVehicleDecon: true })}>
              是
            </button>
          </div>
        </SetRow>
        <SetRow label="提醒請指揮官通報 EOC（人數達）">
          <Stepper value={st.noticeEocAt} min={10} max={200} step={5} onChange={(v) => update({ noticeEocAt: v })} format={(v) => `${v}人`} />
        </SetRow>
        <SetRow label="照片保存天數（結束後）">
          <Stepper value={st.photoKeepDays} min={1} max={365} step={1} onChange={(v) => update({ photoKeepDays: v })} format={(v) => `${v}天`} />
        </SetRow>
        <SetRow label="再評估提醒">
          <div className="seg">
            <button className={`btn sm ${!st.reassessOn ? 'on' : ''}`} onClick={() => update({ reassessOn: false })}>
              關
            </button>
            <button className={`btn sm ${st.reassessOn ? 'on' : ''}`} onClick={() => update({ reassessOn: true })}>
              開
            </button>
          </div>
        </SetRow>
        {st.reassessOn && (['R', 'Y', 'G'] as const).map((c) => (
          <SetRow key={c} label={`再評估間隔：${{ R: '紅', Y: '黃', G: '綠' }[c]}傷`}>
            <Stepper
              value={st.reassessMin[c]}
              min={5}
              max={120}
              step={5}
              onChange={(v) => update({ reassessMin: { ...st.reassessMin, [c]: v } })}
              format={(v) => `${v}分`}
            />
          </SetRow>
        ))}
        <SetRow label="出發時直接開分享">
          <div className="seg">
            <button className={`btn sm ${!st.autoShare ? 'on' : ''}`} onClick={() => update({ autoShare: false })}>
              否
            </button>
            <button className={`btn sm ${st.autoShare ? 'on' : ''}`} onClick={() => update({ autoShare: true })}>
              是
            </button>
          </div>
        </SetRow>
        <SetRow label="畫面">
          <ThemeToggle />
        </SetRow>
        </div>
        )}
      </section>
  );
}
