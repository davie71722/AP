// 現場：加救護車、加病人、選病人＋註解＋選車 → 建議醫院 → 出發
import { OfficerChecklist } from './OfficerChecklist';
import { HazmatAlert } from './HazmatTab';
import { DispatchBar } from './DispatchBar';
import { TimeHelp } from './TimeHelp';
import { useEffect, useMemo, useRef, useState } from 'react';
import { HOSPITAL_BY_ID, HOSPITALS } from '../data/hospitals';
import { brigadeOrder, FIRE_UNITS, SUPPORT_SOURCES, unitsOf } from '../data/places';
import { computePlan, effectiveTravel, localFirst, localTest } from '../engine/plan';
import { sourceEtaMin, useStore } from '../store/store';
import { useRules, useTriage } from '../store/usePlan';
import { useSync } from '../sync/client';
import { reassessDue } from '../engine/care';
import { type Color, type RedClass, RED_CLASSES, CREW_NAME, crewShort, crewKnown, crewTotal, dispatchOrder, emtHelpers, HOLD_RELEASE_AT, OTHER_VEHICLES, holdUnlocked, injuryAtOf, injuryText, patNoDuplicates, spareCrewKind, standbyMin, type CrewKind, type Patient, type Vehicle } from '../types';
import { googleMapsUrl } from '../data/geo';
import { lacksPatNo, PatNoLine, ScanButton } from './PatNo';
import { dispatchShareText, etaText, headcountText } from '../report/report';
import { ambulanceSpeed } from '../travel/traffic';
import { keyFlags } from '../data/trauma';
import { KeyFlags, TraumaWarnings } from './TraumaPicker';
import { traumaWarnings } from '../data/traumaRules';
import { DoubleTapButton, PhotoActions, SentCounts, ShareButtons, Sheet } from './common';
import { fmtClock } from '../engine/actions';
import { PatientChip, PatientSheet, TriagePad, VehicleSheet } from './InputTab';
import { MciDeclare, NoticeBar } from './NoticePanel';
import { Stepper } from './common';
import { sceneCapacity, GREEN_ADVICE_TEXT, SOON_MIN } from '../engine/capacity';
import { byPriority, canAddGreen, crewOf, DEFAULT_CREW, loadCaution, loadProblem, seatState, SEAT_HARD_MAX, SEAT_LIMIT } from '../engine/loading';
import { FEATURES } from '../features';
import { useStoredComposites } from './Photos';

export function SceneTab() {
  const started = useStore((s) => !!s.incident.startAt);
  if (!started) return <NotStarted />;
  return <SceneMain />;
}

/** 尚未建立案件：先到事件頁設定案件名稱、日期、真實／演練 */
function NotStarted() {
  const setTab = useStore((s) => s.setTab);
  return (
    <section className="section">
      <h2>尚未建立案件</h2>
      <p>請先到「事件」完成案件設定（案件名稱、日期、真實事件／演練），按「確認事件」後才能開始檢傷與派車。</p>
      <button className="btn go full" onClick={() => setTab('incident')}>
        前往案件設定 ➔
      </button>
    </section>
  );
}

function SceneMain() {
  const ended = useStore((s) => !!s.incident.endAt);
  const setTab = useStore((s) => s.setTab);
  if (ended)
    return (
      <>
        <section className="section ended-lock">
          <h2>🏁 案件已結束，現場已鎖定</h2>
          <p className="small" style={{ marginTop: 0 }}>
            結束後不能再登錄病人或派車，避免總結數字被改動。若還有病人或需要繼續，請到「回報」按「重新開啟」。
          </p>
          <button className="btn primary full" onClick={() => setTab('report')}>
            前往回報（總結／重新開啟）
          </button>
        </section>
        <fieldset disabled className="lockset">
          <SceneBody />
        </fieldset>
      </>
    );
  return <SceneBody />;
}

/** 寬螢幕：量出右欄可用的高度（可見區扣掉分頁列與上方提示），讓出發鈕固定在畫面內 */
function useSceneHeight() {
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('.main');
    if (!main || typeof ResizeObserver === 'undefined') return;
    const set = () => {
      const cols = main.querySelector<HTMLElement>('.scene-cols');
      const bar = document.querySelector<HTMLElement>('.tabbar');
      if (!cols) return;
      const above = cols.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      const h = main.clientHeight - (bar?.offsetHeight ?? 0) - Math.max(0, above) - 8;
      cols.style.setProperty('--scene-h', `${Math.max(260, Math.round(h))}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(main);
    // 上方提示（試辦、衝突、同名）出現或消失時也要重算
    for (const el of Array.from(main.children)) ro.observe(el);
    const mo = new MutationObserver(set);
    mo.observe(main, { childList: true });
    return () => (ro.disconnect(), mo.disconnect());
  }, []);
}

function SceneBody() {
  useSceneHeight();
  const rules = useRules();
  const [selected, setSelected] = useState<string[]>([]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const viewOnly = useSync((s) => s.role === 'view');
  const patients = useStore((s) => s.patients);
  const waiting = byPriority(patients.filter((p) => p.status === 'waiting' && p.color !== 'K'));
  // 黑牌也可被選取派車（現場狀況允許後，由黑牌區按鈕選取）
  const sel = selected.filter((id) => patients.some((p) => p.id === id && p.status === 'waiting'));
  const toggle = (id: string) => setSelected((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  const now = useStore((s) => s.now);
  const blackName = useTriage().names.K;
  // 紅傷待送逾 10 分（自檢傷起算）
  const overdue = waiting
    .filter((p) => p.color === 'R' && !p.trapped)
    .map((p) => ({ p, min: Math.floor((now - (p.history[0]?.at ?? now)) / 60000) }))
    .filter((x) => x.min >= 10);
  const trapped = waiting.filter((p) => p.trapped);
  const [justSent, setJustSent] = useState<string[] | null>(null);
  const settings = useStore((s) => s.incident.settings);
  const markReassessed = useStore((s) => s.markReassessed);
  // 再評估逾時（依牌色間隔）
  const dueList = waiting
    .map((p) => ({ p, due: reassessDue(p, settings, now) }))
    .filter((x): x is { p: Patient; due: number } => x.due !== null && x.due <= 0)
    .sort((a, b) => a.due - b.due);

  // 後送官畫面：記錄（車輛、檢傷）與分配（待送、派車）優先；其他放最後
  // 手機：單欄依 o-1…o-11 順序；平板橫向：左欄（車輛、檢傷、指揮）＋右欄（通報、待送、派車）
  return (
    <div className="scene-cols">
      <div className="scene-col left">
        <div className="o-0">
          <HazmatAlert />
        </div>
        <div className="o-2">
          <VehicleBar />
        </div>
        <div className="o-3">{!viewOnly && <TriagePad />}</div>
        <div className="o-8">
          <MorgueSection onDispatch={(id) => setSelected([id])} />
        </div>
        <div className="o-11">
          <OfficerChecklist />
          {rules.alerts.length > 0 && (
            <button className="alert alert-bottom" onClick={() => setAlertsOpen(!alertsOpen)}>
              事件提醒 {alertsOpen ? '▲' : `▼ ${rules.alerts.length}`}
              {alertsOpen && (
                <ul>
                  {rules.alerts.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              )}
            </button>
          )}
        </div>
      </div>
      <div className="scene-col right">
        <div className="o-1">
          <NoticeBar />
          <div className="top-acts">
            <MciDeclare />
            {FEATURES.secondWave && <ExpectedWave />}
          </div>
        </div>
        <section className="section o-4">
          <h2>
            待送 <span className="muted small">點選病人派車{FEATURES.readyMark && waiting.some((p) => p.readyAt) ? `｜🚑可送 ${waiting.filter((p) => p.readyAt).length}` : ''}</span>
            <span className="spacer" />
            {patients.length > 0 && <span className="muted small headcount">{headcountText(patients, blackName)}</span>}
          </h2>
          <SceneCapacityLine />
          {trapped.length > 0 && <p className="warn-line trap">⛓ 受困中：{trapped.map((p) => p.label).join('、')}</p>}
          {!viewOnly && waiting.some(lacksPatNo) && (
            <p className="muted small no-tag">📷 拍拍尺未掃 {waiting.filter(lacksPatNo).length} 位：點傷患就能掃，出發前要掃完</p>
          )}
          {overdue.length > 0 && (
            <p className="warn-line small-line">⏱ 紅傷待送逾 10 分：{overdue.map((x) => `${x.p.label} ${x.min}′`).join('、')}</p>
          )}
          <div className="ptags">
            {waiting.map((p) => (
              <SelectableChip key={p.id} p={p} on={sel.includes(p.id)} onClick={() => toggle(p.id)} />
            ))}
          </div>
        </section>
        <div className="o-5">
          {sel.length > 0 && !viewOnly && (
            <DispatchPanel
              ids={sel}
              onClear={() => setSelected([])}
              onDone={(sent) => {
                setSelected([]);
                setJustSent(sent);
              }}
            />
          )}
        </div>
        <div className="o-6">{justSent && <JustSent ids={justSent} onClose={() => setJustSent(null)} />}</div>
        <div className="o-7">
          {dueList.length > 0 && (
            <div className="reassess">
              <div className="reassess-title">🩺 待再評估（點一下記錄已評估）</div>
              <div className="reassess-list">
                {dueList.map(({ p, due }) => (
                  <button key={p.id} className={`btn sm chip-btn ${p.color}`} disabled={viewOnly} onClick={() => markReassessed(p.id)}>
                    {p.label} <span className="small">逾 {-due}′</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** 改級：綠轉黃、黃轉紅等，點一下就改（不用進「傷勢」視窗）；黑牌要按兩下 */
function RegradeRow({ p, onDone }: { p: Patient; onDone: () => void }) {
  const retriage = useStore((s) => s.retriage);
  const { names } = useTriage();
  const to = (c: Color, cls?: RedClass) => () => (retriage(p.id, c, cls), onDone());
  const box = useRef<HTMLDivElement>(null);
  // 手機底部有固定派車列：展開後捲到上半部看得見的位置；寬螢幕只在被擋住時才捲
  useEffect(() => {
    // 要用大括號：新版 Chrome 的 scrollIntoView 會回傳 Promise，直接回傳會被 React 當成清理函式而當機
    box.current?.scrollIntoView({ block: window.matchMedia('(min-width: 1000px)').matches ? 'nearest' : 'start' });
  }, []);
  return (
    <div className="regrade span-all" ref={box}>
      <span className="muted small">{p.label} 改成：</span>
      <div className="grid g4">
        {RED_CLASSES.map((rc) => (
          <button key={rc.id} className="btn sm chip R" disabled={p.color === 'R' && p.redClass === rc.id} onClick={to('R', rc.id)}>
            <b>{names.R}{rc.id}</b>
            <span>{rc.name}</span>
          </button>
        ))}
      </div>
      <div className="grid g3">
        {(['Y', 'G'] as Color[]).map((c) => (
          <button key={c} className={`btn sm chip ${c}`} disabled={p.color === c} onClick={to(c)}>
            {names[c]}
          </button>
        ))}
        {p.color !== 'K' && (
          <DoubleTapButton className="sm chip K" armedText={`再按：改${names.K}`} onConfirm={to('K')}>
            {names.K}
          </DoubleTapButton>
        )}
      </div>
    </div>
  );
}

function SelectableChip({ p, on, onClick }: { p: Patient; on: boolean; onClick: () => void }) {
  return (
    <div className={`selwrap ${on ? 'on' : ''}`}>
      <PatientChip p={p} onClick={onClick} />
    </div>
  );
}

/** 預告第二波傷患：還有 N 名將救出（紅、黃幾名）；全部救出後清除 */
function ExpectedWave() {
  const expected = useStore((s) => s.incident.expected);
  const setExpected = useStore((s) => s.setExpected);
  const viewOnly = useSync((s) => s.role === 'view');
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(expected?.n ?? 5);
  const [r, setR] = useState(expected?.R ?? 0);
  const [y, setY] = useState(expected?.Y ?? 0);
  const [note, setNote] = useState(expected?.note ?? '');
  const form = (
    <div className="wave-form">
      <div className="wave-row">
        <span>還有</span>
        <Stepper value={n} min={1} max={200} onChange={setN} format={(v) => `${v} 名`} />
      </div>
      <div className="wave-row">
        <span>其中紅</span>
        <Stepper value={r} min={0} max={n} onChange={setR} format={(v) => `${v}`} />
        <span>黃</span>
        <Stepper value={y} min={0} max={n} onChange={setY} format={(v) => `${v}`} />
      </div>
      <input value={note} placeholder="備註（例：搜救組回報二樓還有受困）" onChange={(e) => setNote(e.target.value.slice(0, 40))} />
      <button
        className="btn go full"
        onClick={() => {
          setExpected({ n, R: Math.min(r, n), Y: Math.min(y, n - Math.min(r, n)), note });
          setOpen(false);
        }}
      >
        ✔ 登錄預告
      </button>
    </div>
  );
  if (expected) {
    return (
      <section className="section wave-box">
        <div className="wave-head">
          📢 預告還有 <b>{expected.n}</b> 名將救出
          {expected.R || expected.Y ? `（紅 ${expected.R}、黃 ${expected.Y}）` : ''}
          <span className="muted small">｜{fmtClock(expected.at)}{expected.note ? `｜${expected.note}` : ''}</span>
        </div>
        <p className="muted small" style={{ margin: '4px 0' }}>輕傷判斷已多保留車輛給這批傷患</p>
        {!viewOnly && (
          <div className="grid g2">
            <button className="btn sm" onClick={() => setOpen(!open)}>
              修改
            </button>
            <DoubleTapButton className="sm" armedText="再按確認全部救出" onConfirm={() => setExpected(null)}>
              已全部救出
            </DoubleTapButton>
          </div>
        )}
        {open && form}
      </section>
    );
  }
  if (viewOnly) return null;
  return (
    <div className={`wave-add ${open ? 'open' : ''}`}>
      <button className={`btn sm full ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>
        📢 還有傷患將救出 {open ? '▲' : '▼'}
      </button>
      {open && form}
    </div>
  );
}

/** 待送區上方：現場能量與救護員照顧量 */
function SceneCapacityLine() {
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const now = useStore((s) => s.now);
  const expected = useStore((s) => s.incident.expected);
  const helpers = useStore((s) => s.incident.helpers ?? []);
  const leaveHelper = useStore((s) => s.leaveHelper);
  const viewOnly = useSync((s) => s.role === 'view');
  const waiting = patients.filter((p) => p.status === 'waiting' && p.color !== 'K');
  if (!waiting.length || !vehicles.length) return null;
  const cap = sceneCapacity(patients, vehicles, now, expected, emtHelpers(helpers));
  // 三人以上的車在現場待命、照顧人力不足：建議留 1 人協助
  const three = cap.staff < cap.staffNeed ? vehicles.filter((v) => v.status === 'standby' && crewOf(v) >= 3) : [];
  const greenWaiting = waiting.some((p) => p.color === 'G');
  return (
    <>
      <p className="cap-line small">
        🚑 可派 {cap.ready}｜{SOON_MIN} 分內到 {cap.soon}｜紅黃待送 {cap.urgent}
        {greenWaiting && (
          <span className={`cap-chip ${cap.greenAdvice}`}>輕傷{cap.greenAdvice === 'good' ? '可送' : cap.greenAdvice === 'tight' ? '偏緊' : '先等'}</span>
        )}
      </p>
      {cap.staff < cap.staffNeed && (
        <p className="warn-line small-line">
          ⚠ 現場救護員 {cap.staff} 名，照顧待送病人需要約 {Math.ceil(cap.staffNeed)} 名（每名可顧紅 1、黃 3、綠 5）：新到場的車建議先留在現場協助照顧
        </p>
      )}
      {!viewOnly && three.length > 0 && (
        <div className="helper-suggest">
          {three.map((v) => (
            <button key={v.id} className="btn sm" onClick={() => leaveHelper(v.id)}>
              {v.name}（{crewOf(v)} 人）留 1 人協助現場
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// ---------- 救護車 ----------
function VehicleBar() {
  const vehicles = useStore((s) => s.vehicles);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const viewOnly = useSync((s) => s.role === 'view');
  const active = vehicles.filter((v) => v.status !== 'offline');
  const tp = active.reduce((n, v) => n + (v.emtp ?? 0), 0);
  const t2 = active.reduce((n, v) => n + (v.emt2 ?? 0), 0);
  const aux = active.reduce((n, v) => n + (v.aux ?? 0), 0);
  const unk = active.reduce((n, v) => n + (v.unk ?? 0), 0);
  const anyKnown = tp + t2 + aux > 0;
  return (
    <section className="section">
      <h2 className="car-head">
        <span className="nb">救護車</span> <span className="muted small">{vehicles.length} 台{anyKnown && <>｜TP {tp}｜T2 {t2}{aux > 0 && <>｜<span className="nb">義消/役男 {aux}</span></>}</>}{unk > 0 && <>｜<span className="nb">{anyKnown ? `等級未知 ${unk}` : `${unk} 人`}</span></>}</span>
        <span className="spacer" />
        {!viewOnly && (
          <button className="btn sm primary" onClick={() => setAdding(true)}>
            ＋救護車
          </button>
        )}
      </h2>
      <div className="vchips">
        {vehicleRowOrder(vehicles).map((v) => (
          <VehicleChip key={v.id} v={v} onClick={() => setOpen(v.id)} />
        ))}
      </div>
      {/* 還沒選傷患也要知道有這些車可用 */}
      <p className="other-cars small">
        🚌 也可以用：<b>{OTHER_VEHICLES.join('、')}</b>（只載綠牌，在「待送」點選綠牌後就能選）
      </p>
      <HelperRow />
      {adding && <AddVehicleSheet onClose={() => setAdding(false)} />}
      {open && <VehicleSheet id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** 留在現場協助的救護員：可歸隊回原車（原車不在現場時回到任一台待命車） */
function HelperRow() {
  const helpers = useStore((s) => s.incident.helpers ?? []);
  const vehicles = useStore((s) => s.vehicles);
  const returnHelper = useStore((s) => s.returnHelper);
  const viewOnly = useSync((s) => s.role === 'view');
  if (!helpers.length) return null;
  return (
    <div className="helper-row">
      <span className="small">🧑‍⚕️ 現場協助 {helpers.length} 名：</span>
      {helpers.map((h) => {
        const home = vehicles.find((v) => v.id === h.fromId && v.status === 'standby');
        const alt = home ?? vehicles.find((v) => v.status === 'standby');
        return (
          <span key={h.id} className="helper-chip">
            {CREW_NAME[h.kind]}（{h.fromName}）
            {!viewOnly && alt && (
              <button className="btn sm" onClick={() => returnHelper(h.id, alt.id)}>
                歸隊{alt.id === h.fromId ? '' : ` ${alt.name}`}
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

/** 車輛列：可派車（待命最久在前）→ 留守 → 運送中（先返場在前）→ 待除污 → 離線 */
function vehicleRowOrder(vehicles: Vehicle[]): Vehicle[] {
  const first = dispatchOrder(vehicles);
  const rest = vehicles
    .filter((v) => !first.includes(v))
    .sort(
      (a, b) =>
        ['transport', 'decon', 'offline'].indexOf(a.status) - ['transport', 'decon', 'offline'].indexOf(b.status) ||
        (a.returnAt ?? 0) - (b.returnAt ?? 0),
    );
  // 留守車（dispatchOrder 已排在可派車之後）
  return [...first, ...rest];
}

/** 人力短寫：換行只斷在「＋」，不把「義消/役男」拆成兩半 */
function CrewText({ v }: { v: Vehicle }) {
  return (
    <>
      {crewShort(v).split('＋').map((x, i) => (
        <span key={x} className="nb">{i ? '＋' : ''}{x}</span>
      ))}
    </>
  );
}

function vehicleState(v: Vehicle, now: number): { text: string; cls: string } {
  if (v.held) return { text: '留守', cls: 'held' };
  if (v.status === 'transport') {
    const left = v.returnAt ? Math.ceil((v.returnAt - now) / 60000) : 0;
    return { text: left > 0 ? `返場 ${left}′` : '應已返場', cls: 'transport' };
  }
  if (v.status === 'enroute') return { text: '趕赴中', cls: 'enroute' };
  if (v.status === 'decon') return { text: '待除污', cls: 'decon' };
  if (v.status === 'offline') return { text: '離線', cls: 'offline' };
  const m = standbyMin(v, now);
  return { text: m !== null && m > 0 ? `待命 ${m}′` : '待命', cls: 'standby' };
}

function VehicleChip({ v, onClick }: { v: Vehicle; onClick: () => void }) {
  const now = useStore((s) => s.now);
  const st = vehicleState(v, now);
  return (
    <button className={`vchip ${st.cls}`} onClick={onClick}>
      <b>{v.name}</b>
      <span><CrewText v={v} /></span>
      <span className="st">{st.text}</span>
    </button>
  );
}

/** 每台車的人力：等級未知只填人數（一車 2 人為基底）；等級已知才分 TP／T2／義消 */
interface CrewDraft { known: boolean; n: number; tp: number; t2: number; aux: number }
const NEW_CREW: CrewDraft = { known: false, n: DEFAULT_CREW, tp: 0, t2: 0, aux: 0 };
const draftTotal = (c: CrewDraft) => (c.known ? c.tp + c.t2 + c.aux : c.n);

function AddVehicleSheet({ onClose }: { onClose: () => void }) {
  const add = useStore((s) => s.addVehicle);
  const vehicles = useStore((s) => s.vehicles);
  const loc = useStore((s) => s.incident.location);
  const travel = useStore((s) => s.travel);
  const factor = useStore((s) => s.incident.settings);
  const [unit, setUnit] = useState<string | null>(null);
  // 同一分隊一次來多台：車號可複選，每台各自設人力
  const [crews, setCrews] = useState<Record<number, CrewDraft>>({});
  /** 還有沒存入的車就點了別的分隊：先提醒，再點一次才放棄 */
  const [switchTo, setSwitchTo] = useState<string | null>(null);

  const isSupport = !!unit && SUPPORT_SOURCES.some((s) => s.name === unit);
  const prefix = unit ? (FIRE_UNITS.find((u) => u.name === unit)?.name ?? SUPPORT_SOURCES.find((s) => s.name === unit)?.prefix ?? '') : '';
  const nums = isSupport ? [1, 2, 3, 4] : [91, 92, 93];
  const taken = (n: number) => vehicles.some((v) => v.name === `${prefix}${n}`);
  const picked = Object.keys(crews).map(Number).sort((a, b) => a - b);
  const ready = picked.filter((n) => draftTotal(crews[n]) > 0);
  /** 選了車號但人力還是 0：不能存，避免漏掉一台 */
  const noCrew = picked.filter((n) => draftTotal(crews[n]) === 0);
  const near = loc
    ? FIRE_UNITS.map((u) => ({ u, eta: sourceEtaMin(u.name, loc, travel, factor)?.min ?? 99 }))
        .sort((a, b) => Number(b.u.name === loc.unit) - Number(a.u.name === loc.unit) || a.eta - b.eta)
        .slice(0, 6)
    : [];

  const pickUnit = (name: string | null) => {
    if (ready.length && name !== unit && switchTo !== (name ?? '')) return setSwitchTo(name ?? '');
    setSwitchTo(null);
    if (name === unit) return;
    // 車號由後送官自己點：人力已有預設值，系統若先選好車號，容易多登錄一台沒到的車
    setUnit(name);
    setCrews({});
  };
  /** 點車號：加入或移除；新加入的沿用上一台的人力設定，連續登錄比較快 */
  const toggleNum = (n: number) => {
    setSwitchTo(null);
    setCrews((c) => {
      if (c[n]) { const { [n]: _drop, ...rest } = c; return rest; }
      const prev = Object.values(c).at(-1);
      return { ...c, [n]: { ...NEW_CREW, ...prev } };
    });
  };
  const setCrew = (n: number, change: Partial<CrewDraft>) => {
    setSwitchTo(null);
    setCrews((c) => ({ ...c, [n]: { ...c[n], ...change } }));
  };

  const save = () => {
    if (!unit || !ready.length || noCrew.length) return;
    for (const n of ready) {
      const c = crews[n];
      if (c.known) add(unit, n, c.tp, c.t2, c.aux);
      else add(unit, n, 0, 0, 0, c.n);
    }
    // 存入後直接回到現場頁（關閉視窗即保留）
    onClose();
  };
  const carNames = (ns: number[]) => ns.map((n) => `${prefix}${n}`).join('、');
  const saveLabel = !unit ? '先選分隊'
    : !picked.length ? '先選車號'
    : noCrew.length ? `先設 ${carNames(noCrew)} 人力`
    : `存入 ${carNames(ready)}${ready.length > 1 ? `（${ready.length} 台）` : ''}`;
  const switchWarn = (
    <p className="warn-line" role="alert">
      ⚠ {carNames(ready)} 還沒存入：先按下方「存入」，或再點一次{switchTo ? `「${switchTo}」` : '「換分隊」'}放棄
    </p>
  );
  const unitBtn = (name: string, extra?: string) => (
    <button key={name} className={`btn sm ${unit === name ? 'on' : ''}`} onClick={() => pickUnit(name)}>
      {name}
      {extra && <span className="muted"> {extra}</span>}
    </button>
  );

  return (
    <Sheet
      onClose={onClose}
      ownAction
      action={{ label: saveLabel, disabled: !unit || !ready.length || noCrew.length > 0, onClick: save }}
      dirty={ready.length ? `${ready.map((n) => `${prefix}${n}`).join('、')} 還沒按「存入」` : ''}
    >
      <div className="arrival">
      <h2>救護車到場</h2>
      {switchTo && switchWarn}
      {near.length > 0 && (
        <>
          <h3>鄰近分隊</h3>
          <div className="grid g3">{near.map(({ u, eta }) => unitBtn(u.name, `${Math.round(eta)}′`))}</div>
        </>
      )}
      {!unit &&
        brigadeOrder(loc?.unit).map((b) => (
          <div key={b}>
            <h3>{b}</h3>
            <div className="grid g4">{unitsOf(b, loc?.unit).map((u) => unitBtn(u.name))}</div>
          </div>
        ))}
      {!unit && (
        <>
          <h3>支援</h3>
          <div className="grid g2">{SUPPORT_SOURCES.map((s) => unitBtn(s.name))}</div>
        </>
      )}
      {unit && (
        <>
          <h3>
            車號 <span className="muted small">可以一次點兩台以上</span>
          </h3>
          <div className="grid g4">
            {nums.map((n) => (
              <button key={n} className={`btn ${crews[n] ? 'on' : ''}`} disabled={taken(n)} onClick={() => toggleNum(n)}>
                {prefix}
                {n}
              </button>
            ))}
          </div>
          {picked.length === 0 && <p className="muted small">點車號就能存入，每台預設 {DEFAULT_CREW} 人</p>}
          {picked.map((n) => (
            <div key={n} className="crew-card">
              <div className="crew-head">
                <b>{prefix}{n}</b>
                <div className="crew-mode" role="group" aria-label={`${prefix}${n} 人員等級`}>
                  <button className={`btn sm ${crews[n].known ? '' : 'on'}`} aria-pressed={!crews[n].known} onClick={() => setCrew(n, { known: false })}>等級未知</button>
                  <button className={`btn sm ${crews[n].known ? 'on' : ''}`} aria-pressed={crews[n].known} onClick={() => setCrew(n, { known: true })}>等級已知</button>
                </div>
              </div>
              {!crews[n].known && (
                <div className="setrow">
                  <span>隨車人數</span>
                  <Stepper min={1} max={6} value={crews[n].n} onChange={(v) => setCrew(n, { n: v })} format={(x) => `${x}人`} />
                </div>
              )}
              {crews[n].known && (
              <>
              {draftTotal(crews[n]) === 0 && <span className="warn-line small-line" style={{ margin: 0 }}>請設人力</span>}
              <div className="setrow">
                <span>TP（高級）</span>
                <Stepper min={0} max={6} value={crews[n].tp} onChange={(v) => setCrew(n, { tp: v })} format={(x) => `${x}人`} />
              </div>
              <div className="setrow">
                <span>T2（中級）</span>
                <Stepper min={0} max={6} value={crews[n].t2} onChange={(v) => setCrew(n, { t2: v })} format={(x) => `${x}人`} />
              </div>
              <div className="setrow">
                <span>義消／役男</span>
                <Stepper min={0} max={6} value={crews[n].aux} onChange={(v) => setCrew(n, { aux: v })} format={(x) => `${x}人`} />
              </div>
              </>
              )}
            </div>
          ))}
          {switchTo === '' && switchWarn}
          <button className="btn sm full" style={{ marginTop: 8 }} onClick={() => pickUnit(null)}>
            換分隊
          </button>
        </>
      )}
      </div>
    </Sheet>
  );
}

// ---------- 派車 ----------
/** 黑牌區（黑牌不等於法定死亡）：獨立計數、移交對象與時間、死亡確認、暫置區位置與看守人員 */
function MorgueSection({ onDispatch }: { onDispatch: (id: string) => void }) {
  const patients = useStore((s) => s.patients);
  const incident = useStore((s) => s.incident);
  const morgue = incident.morgue ?? {};
  const point = incident.points?.morgue;
  const setPointNote = useStore((s) => s.setPointNote);
  const logPointNote = useStore((s) => s.logPointNote);
  const setMorgue = useStore((s) => s.setMorgue);
  const logMorgue = useStore((s) => s.logMorgue);
  const setPolice = useStore((s) => s.setPolice);
  const setDeath = useStore((s) => s.setDeathConfirmed);
  const viewOnly = useSync((s) => s.role === 'view');
  const setTab = useStore((s) => s.setTab);
  const ks = patients.filter((p) => p.color === 'K');
  if (!ks.length) return null;
  // 先在動線設了「大體安置區」才展開黑牌區，平常不佔版面
  if (!point)
    return (
      <section className="section morgue warn">
        <h2>
          黑牌 <span className="muted small">{ks.length} 位</span>
        </h2>
        <p className="warn-line">⚠ 尚未設定大體安置區：設定後才能記錄暫置位置、看守人員與移交警方</p>
        <button className="btn go full" onClick={() => setTab('incident')}>
          前往事件頁設定大體安置區 ➔
        </button>
      </section>
    );
  const handed = ks.filter((p) => p.policeAt).length;
  const noGuard = !morgue.guard?.trim();
  return (
    <section className={`section morgue ${noGuard ? 'warn' : ''}`}>
      <h2>
        黑牌區 <span className="muted small">{ks.length} 位｜待移交 {ks.length - handed}｜已移交 {handed}</span>
      </h2>
      {noGuard && <p className="warn-line">⚠ 尚未指定看守人員，避免成為無人管理的死角</p>}
      <div className="morgue-place">
        <span>✔ 大體安置區已設定</span>
        <a className="btn sm" href={googleMapsUrl(point.lat, point.lng)} target="_blank" rel="noreferrer">
          導航
        </a>
      </div>
      <div className="morgue-inputs">
        <input
          value={point.note ?? morgue.location ?? ''}
          placeholder="位置說明，可不填（例：收費站南側空地）"
          disabled={viewOnly}
          onChange={(e) => setPointNote('morgue', e.target.value)}
          onBlur={() => logPointNote('morgue')}
        />
        <input
          value={morgue.guard ?? ''}
          placeholder="看守人員（例：竹北分隊 王小明）"
          disabled={viewOnly}
          onChange={(e) => setMorgue({ guard: e.target.value.slice(0, 40) })}
          onBlur={logMorgue}
        />
      </div>
      <div className="k-list">
        {ks.map((p) => (
          <div key={p.id} className="k-card">
            <b>{p.label}</b>
            <span className="small">
              {p.policeAt ? `✔ 已移交${p.handoverTo ?? '警方'} ${fmtClock(p.policeAt)}` : '待移交'}
            </span>
            <div className="k-actions">
              {['警方', '檢察官', '其他'].map((to) => {
                const on = !!p.policeAt && (p.handoverTo ?? '警方') === to;
                return (
                  <button key={to} className={`btn sm ${on ? 'on' : ''}`} disabled={viewOnly} onClick={() => setPolice(p.id, !on, to)}>
                    {on ? '✔ ' : ''}移交{to}
                  </button>
                );
              })}
              <button className={`btn sm ${p.deathConfirmed ? 'on' : ''}`} disabled={viewOnly} onClick={() => setDeath(p.id, !p.deathConfirmed)}>
                {p.deathConfirmed ? '✔ 死亡已由權責人員確認' : '死亡確認：未確認'}
              </button>
              {p.status === 'waiting' && !viewOnly && (
                <button className="btn sm" onClick={() => onDispatch(p.id)}>
                  🚑 派車移送（現場允許後）
                </button>
              )}
              {p.status === 'sent' && <span className="small">已移送 ➔ {HOSPITAL_BY_ID[p.hospitalId ?? '']?.short ?? ''} {p.sentAt ? fmtClock(p.sentAt) : ''}</span>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 剛發車：分享檢傷、精簡傷勢與 ETA 到 LINE */
function JustSent({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const now = useStore((s) => s.now);
  const [open, setOpen] = useState(false);
  const markShared = useStore((s) => s.markShared);
  const ps = patients.filter((p) => ids.includes(p.id) && p.status === 'sent');
  const text = dispatchShareText(ps, vehicles, incident, now);
  const { files, previews } = useStoredComposites(ids, (pid) => patients.find((x) => x.id === pid)?.label ?? 'photo');
  if (!ps.length) return null;
  return (
    <section className="section just-sent">
      <h2>
        ✔ 已發車
        <span className="spacer" />
        <button className="btn sm" onClick={onClose}>
          ✕
        </button>
      </h2>
      <p className="sent-line">
        {vehicles.find((v) => v.id === ps[0].vehicleId)?.name ?? ps[0].byKind ?? ''} ➔ {HOSPITAL_BY_ID[ps[0].hospitalId ?? '']?.short ?? '未定醫院'}
        {ps[0].arriveAt ? `｜ETA ${etaText(ps[0].arriveAt, now)}` : ''}
      </p>
      {!open ? (
        <button className="btn sm full" onClick={() => setOpen(true)}>
          📤 要分享再按
        </button>
      ) : (
      <>
      {previews.length > 0 && (
        <>
          <div className="composites">
            {previews.map((u, i) => (
              <img key={i} src={u} alt="合成照片" className="composite" />
            ))}
          </div>
          <PhotoActions files={files} />
        </>
      )}
      <div className="tr-sub" style={{ marginTop: 10 }}>發車文字</div>
      <div className="report">{text}</div>
      <ShareButtons className="mt8" copyLabel="📋 複製" text={text} onShared={() => markShared(ids, true)} />
      </>
      )}
    </section>
  );
}

function DispatchPanel({ ids, onDone, onClear }: { ids: string[]; onDone: (sent: string[]) => void; onClear: () => void }) {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const runtime = useStore((s) => s.runtime);
  const travel = useStore((s) => s.travel.byHospital);
  const settings = useStore((s) => s.incident.settings);
  const loc = useStore((s) => s.incident.location);
  const now = useStore((s) => s.now);
  const setNote = useStore((s) => s.setPatientNote);
  const dispatch = useStore((s) => s.dispatchManual);
  const setReady = useStore((s) => s.setReady);
  const setTrapped = useStore((s) => s.setTrapped);
  const otherTransport = useStore((s) => s.otherTransport);
  const [other, setOther] = useState<string | null>(null);
  const [fitOk, setFitOk] = useState(false);
  // 第 6 人確認：選的病人或車改變就要重新確認
  const [sixthOk, setSixthOk] = useState('');
  const rules = useRules();
  const { names } = useTriage();
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [hospitalId, setHospitalId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [edit, setEdit] = useState<string | null>(null);
  // 拍拍尺：出發前要掃；真的掃不到可確認後先出發，之後在「送醫進度」補掃
  const [tagSkip, setTagSkip] = useState<string[]>([]);
  const [scanMsg, setScanMsg] = useState('');

  const chosen = patients.filter((p) => ids.includes(p.id));
  // 新竹縣市醫院優先出現（轄區在地常送的外縣市醫院視同在地）
  const blackOnly = ids.length > 0 && patients.filter((p) => ids.includes(p.id)).every((p) => p.color === 'K');
  const ranking = useMemo(
    () =>
      blackOnly
        ? // 黑牌：不占收治量能，依車程列出（新竹縣市優先）
          localFirst(
            HOSPITALS.map((h) => {
              const tr = effectiveTravel(travel[h.id], runtime[h.id], settings);
              return { hospitalId: h.id, score: 0, goMin: tr?.go ?? 99, backMin: tr?.back ?? 99, preferred: true, fits: true, reasons: ['黑牌移送'] };
            }).sort((a, b) => a.goMin - b.goMin),
            HOSPITALS,
            loc?.area ?? loc?.township,
          )
        : localFirst(
        computePlan({ now, patients, vehicles, hospitals: HOSPITALS, runtime, travel, settings, rules, area: loc?.area ?? loc?.township, rankFor: ids })
          .ranking ?? [],
        HOSPITALS,
        loc?.area ?? loc?.township,
      ),
    // 時鐘每秒更新不需重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [patients, vehicles, runtime, travel, settings, rules, loc, ids.join(','), blackOnly],
  );
  const best = ranking[0]?.hospitalId ?? null;
  const hid = hospitalId ?? best;
  // 待命最久者先派；留守車排最後、不預設選取
  const ordered = dispatchOrder(vehicles);
  const ready = ordered.filter((v) => !v.held);
  const held = ordered.filter((v) => v.held);
  // 留守車預設不可派，剩最後 2 位傷患才開放
  const holdOpen = holdUnlocked(patients);
  const picked = vehicleId ? vehicles.find((v) => v.id === vehicleId) : undefined;
  // 有紅傷時優先預選有 EMTP 的車（高級處置能力），其餘仍依待命最久
  const needTp = chosen.some((p) => p.color === 'R');
  const auto = (needTp ? ready.find((v) => (v.emtp ?? 0) > 0) : undefined) ?? ready[0];
  const vid = (picked && !(picked.held && !holdUnlocked(patients)) ? vehicleId : null) ?? auto?.id ?? null;
  const trappedSel = chosen.filter((p) => p.trapped);
  // 其他車輛（勤務車、民間救護車、巴士）僅限全部為綠牌
  const allGreen = chosen.length > 0 && chosen.every((p) => p.color === 'G');
  const otherKind = allGreen ? other : null;
  const vSub = (v: Vehicle) => {
    if (v.held) return '留守';
    if (v.status === 'enroute') return '趕赴';
    const m = standbyMin(v, now);
    return m !== null && m > 0 ? `待命 ${m} 分` : '待命';
  };
  /** 這台確定沒有 EMTP（有登錄等級、且沒有等級未知的人）；只填人數的車不判斷 */
  const noTp = (v?: Vehicle) => !!v && needTp && crewKnown(v) && !(v.emtp ?? 0) && !(v.unk ?? 0);
  const cap = sceneCapacity(patients, vehicles, now, incident.expected, emtHelpers(incident.helpers));
  // 上車規則（有紅傷最多再加 1 名；紅＋黃只提示不擋）；座位：隨車人員＋傷患核定 5 人，第 6 人須確認
  const setLeft = useStore((st) => st.setLeft);
  const leaveHelper = useStore((st) => st.leaveHelper);
  const [regrade, setRegrade] = useState<string | null>(null);
  const loadErr = otherKind ? null : loadProblem(chosen);
  const caution = otherKind ? '' : loadCaution(chosen);
  const seatV = otherKind ? undefined : vehicles.find((x) => x.id === vid);
  const seat = seatV ? seatState(chosen.length, crewOf(seatV)) : 'ok';
  const sixthKey = `${vid}|${ids.join(',')}`;
  // 救護員照顧量：派走這台後現場人力不足、且這趟沒有紅傷 → 建議這台先留下協助照顧
  const stayAdvice = (() => {
    if (otherKind || !picked && !vid) return '';
    const v = vehicles.find((x) => x.id === vid);
    if (!v || chosen.some((p) => p.color === 'R')) return '';
    const rest = patients.filter((p) => !ids.includes(p.id));
    const after = sceneCapacity(rest, vehicles.filter((x) => x.id !== v.id), now, incident.expected, emtHelpers(incident.helpers));
    return after.staff < after.staffNeed
      ? `派走 ${v.name} 後，現場救護員剩 ${after.staff} 名、照顧需要約 ${Math.ceil(after.staffNeed)} 名：建議這台先留在現場協助照顧`
      : '';
  })();
  // 能不能出發，以及不能的原因：面板與底部列共用同一組判斷
  const noTag = chosen.filter(lacksPatNo);
  const needTag = noTag.filter((p) => !tagSkip.includes(p.id));
  const blockReason =
    trappedSel.length > 0 ? `受困中不能派：${trappedSel.map((p) => p.label).join('、')}`
    : loadErr ? loadErr
    : seat === 'over' ? `超過 ${SEAT_HARD_MAX} 人，請減少同車病人`
    : !otherKind && !vid ? '尚未選車'
    : otherKind && !fitOk ? '請先勾選：可自行乘坐、無需醫護隨車'
    : !hid ? '尚未選醫院'
    : needTag.length ? `請先掃拍拍尺：${needTag.map((p) => p.label).join('、')}`
    : seat === 'sixth' && sixthOk !== sixthKey ? `已超過核定 ${SEAT_LIMIT} 人，需確認加入第 6 人`
    : '';
  const canGo = !blockReason;
  // 只差「確認第 6 人」：底部列直接給確認鈕，不用回面板找
  const askTag = blockReason.startsWith('請先掃拍拍尺');
  const dupTag = chosen.map((p) => [p, patNoDuplicates(patients, p)] as const).filter(([, d]) => d.length).map(([p, d]) => `${p.label} 和 ${d.join('、')}`);
  const askSixth = seat === 'sixth' && sixthOk !== sixthKey && blockReason.startsWith('已超過核定');
  // 隨車 3 人以上：可留 1 人在現場協助（先留義消／役男，再來 T2，讓車上保有救護員）；留下後可再歸隊
  const spareKind: CrewKind | null = seatV && seatV.status === 'standby' && crewTotal(seatV) >= 3 ? spareCrewKind(seatV) : null;
  const leaveOne = () => {
    if (seatV && spareKind) leaveHelper(seatV.id, spareKind);
  };
  // 軟性警示：不擋，但要看得到
  const softWarn = [
    caution,
    dupTag.length ? `拍拍尺號碼重複，請核對：${dupTag.join('；')}` : '',
    !otherKind && noTp(seatV) ? `${seatV!.name} 沒有 EMTP，這趟有紅傷` : '',
  ].filter(Boolean).join('｜');
  const goTail = hid && (otherKind || vid) ? `：${otherKind ?? vehicles.find((v) => v.id === vid)?.name} ➔ ${HOSPITAL_BY_ID[hid].short}` : '';
  const doDispatch = () => {
    if (otherKind) otherTransport(ids, hid!, otherKind, { noTag: noTag.length > 0 });
    else dispatch(ids, vid!, hid!, { sixth: seat === 'sixth' && sixthOk === sixthKey, noTag: noTag.length > 0 });
    setVehicleId(null);
    setHospitalId(null);
    setOther(null);
    setFitOk(false);
    setSixthOk('');
    setTagSkip([]);
    setScanMsg('');
    onDone(ids);
  };
  // 只差掃拍拍尺：出發鈕的位置直接換成掃描鈕（面板與手機底部列共用）
  const scanAsk = (cls: string) => (
    <div className="scan-ask">
      {scanMsg && <div className="db-msg scan-msg">{scanMsg}</div>}
      <ScanButton key={needTag[0].id} p={needTag[0]} className={`primary full ${cls}`} onMsg={setScanMsg}>
        📷 掃拍拍尺：{needTag[0].label}
        {needTag.length > 1 ? `（還有 ${needTag.length} 位）` : ''}
      </ScanButton>
      <DoubleTapButton
        className="sm skip-tag"
        armedText="再按一次：先出發"
        onConfirm={() => (setTagSkip(chosen.map((p) => p.id)), setScanMsg(''))}
      >
        掃不到？
      </DoubleTapButton>
    </div>
  );
  const travelSrc = useStore((s) => s.travel.source);
  const hosp = hid ? HOSPITAL_BY_ID[hid] : undefined;
  const crossCounty = !!hosp && hosp.county !== '新竹縣' && hosp.county !== '新竹市';
  const top = ranking.slice(0, 3);
  // 其他醫院：新竹縣市在前，各組內依當下預估車程由短至長
  const rest = localFirst(ranking.slice(3).sort((a, b) => a.goMin - b.goMin), HOSPITALS, loc?.area ?? loc?.township);

  const isLocal = localTest(HOSPITALS, loc?.area ?? loc?.township);
  const restIn = rest.filter(isLocal);
  const restOut = rest.filter((r) => !isLocal(r));

  const hospBtn = (r: (typeof ranking)[number]) => {
    const h = HOSPITAL_BY_ID[r.hospitalId];
    const rt = runtime[h.id];
    return (
      <button key={h.id} className={`btn hit ${hid === h.id ? 'on' : ''}`} disabled={!r.fits} onClick={() => setHospitalId(h.id)}>
        <b>
          {h.short} <span className="muted">{Math.round(r.goMin)}′</span>
          {r.hospitalId === best && <span className="chip G" style={{ marginLeft: 6, fontSize: '0.75rem' }}>建議</span>}
        </b>
        <span className="small">
          <SentCounts rt={rt} names={names} />
          {(rt.strain ?? 0) > 0 && <span className="chip R" style={{ marginLeft: 6, fontSize: '0.75rem' }}>{rt.strain === 2 ? '滿載' : '吃緊'}</span>}
        </span>
        {r.reasons.length > 0 && (
          <span className="hosp-reasons">{r.reasons.filter((x) => x !== '滿載' && x !== '吃緊').join('・')}</span>
        )}
      </button>
    );
  };

  return (
    <section className="section dispatch-panel">
      <h2>
        派車 <span className="muted small">已選 {ids.length} 位</span>
        <button className="btn sm clear-sel" onClick={onClear}>
          ✕ 取消選取
        </button>
      </h2>
      {!incident.location && (
        <p className="warn-line">
          ⚠ 尚未設定事發地點，無法計算醫院建議與車程：
          <button className="btn sm" onClick={() => useStore.getState().setTab('incident')}>
            前往設定地點
          </button>
        </p>
      )}
      {allGreen && (
        <p className={`advice-line ${cap.greenAdvice}`}>
          {cap.greenAdvice === 'good' ? '🟢' : cap.greenAdvice === 'tight' ? '🟡' : '🔴'} {GREEN_ADVICE_TEXT[cap.greenAdvice]}
          <span className="small">（可派 {cap.ready} 台＋{SOON_MIN} 分內到 {cap.soon} 台｜紅黃待送 {cap.urgent}）</span>
          {cap.greenAdvice !== 'good' && <span className="small">｜可用勤務車、巴士，或等黃傷順便帶</span>}
        </p>
      )}
      {/* 寬螢幕：左邊病人與車輛、右邊醫院；手機上下排列 */}
      <div className="dp-cols">
      <div className="dp-col">
      {chosen.map((p) => (
        <div key={p.id} className="note-row">
          <span className={`chip ${p.color}`}>{p.label}</span>
          <input
            id={`note-${p.id}`}
            value={p.note ?? ''}
            placeholder="註解"
            onChange={(e) => setNote(p.id, e.target.value)}
          />
          <div className="note-btns">
            <button className={`btn sm trap-btn ${p.trapped ? 'on' : ''}`} onClick={() => setTrapped(p.id, !p.trapped)}>
              {p.trapped ? '⛓受困' : '受困?'}
            </button>
            <button className={`btn sm regrade-btn ${regrade === p.id ? 'on' : ''}`} aria-expanded={regrade === p.id} onClick={() => setRegrade(regrade === p.id ? null : p.id)}>
              改級
            </button>
            <button className="btn sm" onClick={() => setEdit(p.id)}>
              傷勢
            </button>
          </div>
          {regrade === p.id && <RegradeRow p={p} onDone={() => setRegrade(null)} />}
          <PatNoLine p={p} onMsg={setScanMsg} />
          {FEATURES.readyMark && (
          <button className={`btn sm ready-btn span-all ${p.readyAt ? 'on' : ''}`} onClick={() => setReady(p.id, !p.readyAt)}>
            {p.readyAt ? `🚑 處置完成，可後送（${fmtClock(p.readyAt)}）` : '處置中…（點一下：處置完成可後送）'}
          </button>
          )}
          {(p.trauma?.length || p.wounds?.length) ? (
            <div className="wound-text span3">
              <KeyFlags flags={keyFlags(p.trauma)} />
              {injuryText({ trauma: p.trauma, wounds: p.wounds, color: p.color })}
              <TraumaWarnings items={traumaWarnings(p.trauma, p.wounds, { tags: p.tags, age: p.personal?.age, injuryAt: injuryAtOf(p), now })} />
            </div>
          ) : null}
        </div>
      ))}

      <h3>車輛</h3>
      {ready.length === 0 && held.length === 0 && <p className="muted small">尚無可派車輛，先按「＋救護車」</p>}
      <div className="grid g3">
        {[...ready, ...held].map((v) => (
          <button
            key={v.id}
            className={`btn sm vpick ${!otherKind && vid === v.id ? 'on' : ''}`}
            disabled={v.held && !holdOpen}
            onClick={() => (setVehicleId(v.id), setOther(null))}
          >
            {v.name}
            <span className={`vcrew ${noTp(v) ? 'notp' : ''}`}><CrewText v={v} /></span>
            {vSub(v) && <span className="muted"> {vSub(v)}</span>}
          </button>
        ))}
      </div>

      {allGreen && (
        <>
          <h3>其他車輛 <span className="muted small">限綠牌</span></h3>
          <div className="grid g3">
            {OTHER_VEHICLES.map((k) => (
              <button key={k} className={`btn sm ${otherKind === k ? 'on' : ''}`} onClick={() => setOther(otherKind === k ? null : k)}>
                {k}
              </button>
            ))}
          </div>
          {otherKind && (
            <label className="fit-check">
              <input type="checkbox" checked={fitOk} onChange={(e) => setFitOk(e.target.checked)} />
              <span>已確認：可自行乘坐、無需醫護隨車（D8）</span>
            </label>
          )}
          {/* 綠牌不一定要後送：可逕行離開，不佔用救護車 */}
          <DoubleTapButton
            className="sm full"
            armedText={`再按一次確認：${chosen.length} 位自行離開`}
            onConfirm={() => { chosen.forEach((p) => setLeft(p.id, true)); onClear(); }}
          >
            🚶 自行離開（不後送）
          </DoubleTapButton>
        </>
      )}
      {!allGreen && chosen.length > 0 && (
        <p className="muted small" style={{ margin: '6px 0 0' }}>整車都是綠牌時，還可以用勤務車、民間救護車、巴士</p>
      )}
      {held.length > 0 && !holdOpen && (
        <p className="muted small hold-note">🔒 留守車最後才走：剩最後 {HOLD_RELEASE_AT} 位傷患時才開放</p>
      )}

      </div>
      <div className="dp-col">
      <h3>
        醫院 <span className="muted small">{otherKind ? '救護車' : ''}車程：{travelSrc === 'online' ? 'Google 路況' : '離線估算'} ÷ {ambulanceSpeed(settings)}（救護車速度）</span>
      </h3>
      <div className="grid">{top.map(hospBtn)}</div>
      {rest.length > 0 && (
        <>
          <button className="btn sm full" style={{ marginTop: 8 }} onClick={() => setShowAll(!showAll)}>
            其他醫院 {showAll ? '▲' : '▼'}
          </button>
          {showAll && (
            <>
              {restIn.length > 0 && <div className="hosp-group">新竹縣市與轄區常送（依車程）</div>}
              <div className="grid">{restIn.map(hospBtn)}</div>
              {restOut.length > 0 && <div className="hosp-group">其他（依車程）</div>}
              <div className="grid">{restOut.map(hospBtn)}</div>
            </>
          )}
        </>
      )}

      <TimeHelp />
      {crossCounty && (
        <p className="warn-line small-line" style={{ marginTop: 8 }}>
          ↗ 跨縣市後送（{hosp!.county}）：請通報指揮中心
        </p>
      )}
      </div>
      </div>
      {loadErr && <p className="warn-line">🚫 {loadErr}</p>}
      {caution && <p className="warn-line small-line">⚠ {caution}</p>}
      {!otherKind && seatV && noTp(seatV) && (
        <p className="warn-line small-line">
          ⚠ {seatV.name} 隨車沒有 EMTP，這趟有紅傷：確認可行再出發，或改派有 TP 的車
        </p>
      )}
      {!loadErr && seatV && (
        <p className={`seat-line ${seat}`}>
          🚑 {seatV.name}：隨車 {crewOf(seatV)} 人＋傷患 {chosen.length} 人＝<b>{crewOf(seatV) + chosen.length}</b> 人（核定 {SEAT_LIMIT} 人）
        </p>
      )}
      {spareKind && seatV && (
        <div className="spare-line">
          <span>
            🧑‍🚒 {seatV.name} 隨車 {crewOf(seatV)} 人，可留 1 人在現場協助
          </span>
          <button className="btn sm" onClick={leaveOne}>
            留 1 {spareKind === 'unk' ? '人' : `名 ${CREW_NAME[spareKind]}`}
          </button>
        </div>
      )}
      {seatV && canAddGreen(chosen, crewOf(seatV), patients.filter((p) => p.color === 'G' && p.status === 'waiting' && !p.trapped).length) && (
        <p className="muted small add-green">這車還可以再帶 1 名綠傷（可加可不加，直接出發也行）</p>
      )}
      {!loadErr && seat === 'over' && <p className="warn-line">🚫 超過 {SEAT_HARD_MAX} 人，不能派車：請減少同車病人</p>}
      {!loadErr && seat === 'sixth' && (
        <div className="sixth-box">
          <b>⚠ 已超過行照與保險核定 {SEAT_LIMIT} 人</b>
          <span className="small">後送官審核現場狀況後，可加入第 6 人；確認後記入案件經過。</span>
          {sixthOk === sixthKey ? (
            <span className="small sixth-ok">✔ 已確認加入第 6 人</span>
          ) : (
            <button className="btn sm warn" onClick={() => setSixthOk(sixthKey)}>
              確定加入第 6 人
            </button>
          )}
        </div>
      )}
      {!loadErr && stayAdvice && <p className="advice-line tight">🟡 {stayAdvice}</p>}
      {trappedSel.length > 0 && (
        <div className="trap-block">
          <p>⛓ {trappedSel.map((p) => p.label).join('、')} 受困中，脫困後才能派車</p>
          <div className="grid g2">
            {trappedSel.map((p) => (
              <button key={p.id} className="btn sm go" onClick={() => setTrapped(p.id, false)}>
                ✔ {p.label} 已脫困
              </button>
            ))}
          </div>
        </div>
      )}
      {/* 寬螢幕：固定在面板底部，不能出發時寫出原因 */}
      <div className="go-foot">
        {blockReason && <div className="db-msg">{askSixth || askTag ? '⚠' : '🚫'} {blockReason}</div>}
        {!blockReason && softWarn && <div className="db-msg soft">⚠ {softWarn}</div>}
        {askTag ? (
          scanAsk('go-inline')
        ) : askSixth ? (
          <button className="btn warn full go-inline" onClick={() => setSixthOk(sixthKey)}>
            確定加入第 6 人
          </button>
        ) : (
          <button className="btn go full go-inline" disabled={!canGo} onClick={doDispatch}>
            出發{goTail}
          </button>
        )}
      </div>
      {/* 手機：底部固定派車列，捲到哪裡都看得到「選了誰、哪台車、哪間醫院、能不能走」 */}
      <DispatchBar
        labels={chosen.map((p) => p.label)}
        vehicleName={otherKind ?? vehicles.find((v) => v.id === vid)?.name}
        vehicleCrew={!otherKind && seatV ? crewShort(seatV) : undefined}
        hospital={hid ? `${HOSPITAL_BY_ID[hid].short} ${Math.round(ranking.find((r) => r.hospitalId === hid)?.goMin ?? 0)}′` : undefined}
        seatText={!otherKind && seatV ? `座位 ${crewOf(seatV) + chosen.length}/${SEAT_LIMIT}` : undefined}
        block={blockReason}
        warn={softWarn}
        canGo={canGo}
        goTail={goTail}
        onGo={doDispatch}
        onClear={onClear}
        onSixth={askSixth ? () => setSixthOk(sixthKey) : undefined}
        spare={spareKind ? `留 1 ${spareKind === 'unk' ? '人' : `名 ${CREW_NAME[spareKind]}`} 在現場` : undefined}
        onSpare={leaveOne}
        scan={askTag ? scanAsk('db-go') : undefined}
      />
      {edit && <PatientSheet id={edit} onClose={() => setEdit(null)} />}
    </section>
  );
}
