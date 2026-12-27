// 送醫進度：上方醫院處置狀況（含現場到院車程），下方已出發車輛與經過時間
import { NotStartedHint } from './ReportTab';
import { useState } from 'react';
import { HOSPITAL_BY_ID, HOSPITALS } from '../data/hospitals';
import { effectiveTravel } from '../engine/plan';
import { useTriage } from '../store/usePlan';
import { useStore } from '../store/store';
import { crewLine, ETA_SOURCE_NAME, HOSPITAL_STATE_NAME, hospitalInfoState, hospitalState, injuryText, otherVehicleName, type Hospital, type Patient } from '../types';
import { clockAfter, PhotoActions, SentCounts, ShareButtons, Sheet } from './common';
import { useSync } from '../sync/client';
import { TravelButton } from './TravelButton';
import { etaText, hospitalNotice, tripCrew, tripsShareText } from '../report/report';
import { lacksPatNo, ScanButton } from './PatNo';
import { crewOf, seatState } from '../engine/loading';
import { TimeHelp } from './TimeHelp';
import { tourniquets, TQ_NOTE } from '../engine/care';
import { useStoredComposites } from './Photos';
import { trafficLabel } from '../travel/traffic';
import { HospitalSheet } from './HospitalTab';
import { KeyFlags } from './TraumaPicker';
import { keyFlags } from '../data/trauma';
import { VehicleSheet } from './InputTab';

/** 已抵院超過這個趟數就先收合 */
const FOLD_AT = 5;

export function ProgressTab() {
  const [more, setMore] = useState(false);
  const { names } = useTriage();
  const [showLoad, setShowLoad] = useState(false);
  const setState = useStore((s) => s.setHospitalState);
  const [scanMsg, setScanMsg] = useState<Record<string, string>>({});
  const [showDone, setShowDone] = useState(false);
  // 多趟一起分享：null＝沒在選
  const [sel, setSel] = useState<Set<string> | null>(null);
  const confirmHospital = useStore((s) => s.confirmHospital);
  const [openH, setOpenH] = useState<string | null>(null);
  const [openV, setOpenV] = useState<string | null>(null);
  const [fixIds, setFixIds] = useState<string[] | null>(null);
  const viewOnly = useSync((s) => s.role === 'view');
  const started = useStore((s) => !!s.incident.startAt);
  const runtime = useStore((s) => s.runtime);
  const travel = useStore((s) => s.travel);
  const settings = useStore((s) => s.incident.settings);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const now = useStore((s) => s.now);
  const undoStack = useStore((s) => s.undoStack);
  const undo = useStore((s) => s.undo);
  const incident = useStore((s) => s.incident);

  const go = (h: Hospital) => effectiveTravel(travel.byHospital[h.id], runtime[h.id], settings)?.go;
  const byGo = (a: Hospital, b: Hospital) => (go(a) ?? 999) - (go(b) ?? 999);
  // 新竹縣市醫院優先，其次外縣市；各組依車程
  const local = (h: Hospital) => h.county === '新竹縣' || h.county === '新竹市';
  const byLocalGo = (a: Hospital, b: Hospital) => Number(local(b)) - Number(local(a)) || byGo(a, b);
  const featured = HOSPITALS.filter((h) => h.featured).sort(byLocalGo);
  const others = HOSPITALS.filter((h) => !h.featured).sort(byLocalGo);

  // 已出發：依車輛與出發時間分組
  const trips = new Map<string, Patient[]>();
  for (const p of patients) {
    if (p.status !== 'sent' || !p.sentAt) continue;
    const key = `${p.vehicleId ?? otherVehicleName(p)}@${p.sentAt}`;
    trips.set(key, [...(trips.get(key) ?? []), p]);
  }
  const tripList = [...trips.entries()].map(([key, ps]) => ({ key, ps, sentAt: ps[0].sentAt!, arriveAt: ps[0].arriveAt })).sort((a, b) => b.sentAt - a.sentAt);

  // 趟數多時，已抵院的先收合，途中的車才找得到
  const done = tripList.filter((t) => t.arriveAt && now >= t.arriveAt);
  const shown = done.length > FOLD_AT && !showDone && !sel ? tripList.filter((t) => !done.includes(t)) : tripList;
  const lack = (ts: typeof tripList) => {
    const share = ts.filter((t) => !t.ps[0].sharedAt).length;
    const scan = ts.flatMap((t) => t.ps).filter(lacksPatNo).length;
    const x = [share ? `未分享 ${share}` : '', scan ? `未掃拍拍尺 ${scan} 位` : ''].filter(Boolean).join('、');
    return x ? `（${x}）` : '';
  };

  const closedCount = HOSPITALS.filter((h) => runtime[h.id]?.bypass).length;
  // 已關閉的不再重複算進滿載
  const fullCount = HOSPITALS.filter((h) => (runtime[h.id]?.strain ?? 0) === 2 && !runtime[h.id]?.bypass).length;
  /** 縣市內外分組顯示：各組內依車程，避免看起來像排序錯誤 */
  const grouped = (list: Hospital[]) => {
    const inn = list.filter(local);
    const out = list.filter((h) => !local(h));
    return (
      <>
        {inn.length > 0 && <div className="hosp-group">新竹縣市（依車程）</div>}
        <div className="hosp-list">{inn.map(row)}</div>
        {out.length > 0 && <div className="hosp-group">外縣市（依車程）</div>}
        <div className="hosp-list">{out.map(row)}</div>
      </>
    );
  };
  const markShared = useStore((s) => s.markShared);
  const unshared = tripList.filter((t) => !t.ps[0].sharedAt);
  const picked = sel ? tripList.filter((t) => sel.has(t.key)) : [];
  const toggleSel = (key: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (!n.delete(key)) n.add(key);
      return n;
    });
  const row = (h: Hospital) => {
    const rt = runtime[h.id];
    const g = go(h);
    return (
      <div key={h.id} className={`hosp-row ${rt.bypass ? 'closed' : ''} ${(rt.strain ?? 0) === 2 ? 'full' : ''}`}>
        <button className="hn" onClick={() => setOpenH(h.id)}>
          {h.short}
          {rt.bypass && <span className="no-send">不送</span>}
        </button>
        <span className="hgo">{g !== undefined ? `${Math.round(g)}′` : '—'}</span>
        <SentCounts rt={rt} names={names} />
        <span className="hbtns">
          <button
            className={`btn sm info-btn ${hospitalInfoState(rt, now)}`}
            title="已與醫院聯絡、確認收治狀況"
            onClick={() => confirmHospital(h.id)}
          >
            {hospitalInfoState(rt, now) === 'ok'
              ? `✔ ${clockAfter(rt.confirmedAt!, 0)}`
              : hospitalInfoState(rt, now) === 'stale'
                ? '過期'
                : '已聯絡'}
          </button>
          {/* 三選一：按哪個就是哪個狀態，不會動到旁邊的「已聯絡」 */}
          <span className="hstate" role="radiogroup" aria-label={`${h.short} 狀態`}>
            {(['normal', 'full', 'closed'] as const).map((k) => (
              <button
                key={k}
                role="radio"
                aria-checked={hospitalState(rt) === k}
                className={`btn sm ${{ normal: 'ok-btn', full: 'full-btn', closed: 'close-btn' }[k]} ${hospitalState(rt) === k ? 'on' : ''}`}
                onClick={() => setState(h.id, k)}
              >
                {k === 'normal' && rt.strain === 1 ? '吃緊' : HOSPITAL_STATE_NAME[k]}
              </button>
            ))}
          </span>
        </span>
      </div>
    );
  };

  if (!started) return <NotStartedHint what="送醫進度" />;
  return (
    <>
      <button className={`btn full load-btn ${showLoad ? 'on' : ''}`} onClick={() => setShowLoad(!showLoad)}>
        醫院負荷
        <span className="row" style={{ gap: 4 }}>
          {fullCount > 0 && <span className="chip R">滿載 {fullCount}</span>}
          {closedCount > 0 && <span className="chip K">關閉 {closedCount}</span>}
        </span>
        {showLoad ? '▲' : '▼'}
      </button>
      {showLoad && (
        <section className="section" style={{ marginTop: 8 }}>
          <TravelButton compact />
          <div className="muted small" style={{ marginBottom: 6 }}>
            車程（現場出發）{travel.source === 'online' ? `Google 路況 ${travel.updatedAt ? clockAfter(travel.updatedAt, 0) : ''}` : `估算・${trafficLabel(new Date())}`}｜已後送牌數（含自行到院）｜滿載仍可送；關閉＝不送
          </div>
          {grouped(featured)}
          <button className="btn sm full" style={{ marginTop: 8 }} onClick={() => setMore(!more)}>
            更多醫院 {more ? '▲' : '▼'}
          </button>
          {more && grouped(others)}
        </section>
      )}

      <section className="section">
        <h2>
          已出發 <span className="muted small">{tripList.length} 趟{tripList.length > 0 ? `｜未分享 ${unshared.length}` : ''}</span>
          <span className="spacer" />
          {!viewOnly && !sel && tripList.length > 1 && (
            <button className="btn sm" onClick={() => setSel(new Set(unshared.map((t) => t.key)))}>
              📤 多趟分享
            </button>
          )}
        </h2>
        {tripList.length === 0 && <div className="empty">尚未有車出發</div>}
        {tripList.length > 0 && <TimeHelp />}
        {sel && (
          <div className="multi-share">
            <div className="row">
              <b>已選 {picked.length} 趟</b>
              <span className="spacer" />
              <button className="btn sm" onClick={() => setSel(new Set(picked.length === tripList.length ? [] : tripList.map((t) => t.key)))}>
                {picked.length === tripList.length ? '全不選' : '全選'}
              </button>
              <button className="btn sm" onClick={() => setSel(null)}>
                結束
              </button>
            </div>
            {picked.length > 0 ? (
              <ShareButtons
                small
                copyLabel="📋 複製"
                text={tripsShareText([...picked].reverse().map((t) => t.ps), vehicles, incident, now)}
                onShared={() => markShared(picked.flatMap((t) => t.ps.map((p) => p.id)), true)}
              />
            ) : (
              <p className="muted small" style={{ margin: 0 }}>點下面的車趟來選</p>
            )}
          </div>
        )}
        {shown.map((t) => {
          const v = vehicles.find((x) => x.id === t.ps[0].vehicleId);
          const h = t.ps[0].hospitalId ? HOSPITAL_BY_ID[t.ps[0].hospitalId] : undefined;
          const elapsed = Math.max(0, Math.floor((now - t.sentAt) / 60000));
          const arrived = t.arriveAt ? now >= t.arriveAt : false;
          return (
            <div
              key={t.key}
              className={`trip ${sel?.has(t.key) ? 'picked' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => (sel ? toggleSel(t.key) : v && setOpenV(v.id))}
            >
              <div className="trip-top">
                {sel && <span className="pick-box">{sel.has(t.key) ? '☑' : '☐'}</span>}
                <b>{v ? v.name : t.ps[0].byDuty ? otherVehicleName(t.ps[0]) : '—'}</b>
                <span className="arrow">➔</span>
                <b>{h ? h.short : '未定'}</b>
                <span className="spacer" />
                <span className="elapsed">{elapsed}′</span>
              </div>
              {!arrived &&
                t.ps.flatMap((p) => tourniquets(p, now).map((q, i) => (
                  <div key={`${p.id}-${i}`} className={`tq-line ${q.level}`}>
                    ⏱ {p.label} 止血帶{q.side ? ` ${q.side}` : ''} {clockAfter(q.at, 0)}｜已 {q.min} 分
                    <span className="tq-note">（{TQ_NOTE}）</span>
                  </div>
                )))}
              <div className="trip-sub">
                {t.ps.map((p) => (
                  <span key={p.id} className={`chip ${p.color}`}>
                    {p.label}
                  </span>
                ))}
                <span className="muted small">
                  {crewLine(tripCrew(t.ps[0], vehicles)) ? `${crewLine(tripCrew(t.ps[0], vehicles))}｜` : ''}
                  {t.ps[0].crewAtSent ? `隨車 ${t.ps[0].crewAtSent}＋傷患 ${t.ps.length}＝${t.ps[0].crewAtSent + t.ps.length} 人｜` : ''}出發 {clockAfter(t.sentAt, 0)}
                  {t.arriveAt ? `｜${arrived ? '已抵院' : `預估抵院 ${etaText(t.arriveAt, now)}`}` : ''}
                  {t.arriveAt && t.ps[0].etaSource ? `（${ETA_SOURCE_NAME[t.ps[0].etaSource]}）` : ''}
                </span>
              </div>
              {!sel && !viewOnly && t.ps.some(lacksPatNo) && (
                <div className="rescan">
                  {t.ps.filter(lacksPatNo).map((p) => (
                    <ScanButton key={p.id} p={p} className="sm warn" onMsg={(m) => setScanMsg((x) => ({ ...x, [t.key]: m }))}>
                      📷 補掃拍拍尺：{p.label}
                    </ScanButton>
                  ))}
                  {scanMsg[t.key] && <span className="small warn-line">{scanMsg[t.key]}</span>}
                </div>
              )}
              {t.ps[0].corrected && (
                <div className="small corrected">
                  ✎ 已更正 {clockAfter(t.ps[0].corrected.at, 0)}｜原為 {t.ps[0].corrected.from}｜{t.ps[0].corrected.reason}
                </div>
              )}
              {!sel && !viewOnly && (
                <button
                  className={`share-chip ${t.ps[0].sharedAt ? 'yes' : ''}`}
                  title="分享或按 LINE 後自動標記；也可以點一下手動更改"
                  onClick={(e) => {
                    e.stopPropagation();
                    markShared(t.ps.map((p) => p.id), !t.ps[0].sharedAt);
                  }}
                >
                  {t.ps[0].sharedAt ? `✔ 已分享 ${clockAfter(t.ps[0].sharedAt, 0)}` : t.ps[0].corrected ? '未分享更正後內容' : '未分享'}
                </button>
              )}
              {t.ps.some((p) => injuryText(p)) && (
                <div className="small trip-inj">
                  {t.ps
                    .filter((p) => injuryText(p))
                    .map((p) => (
                      <div key={p.id}>
                        <b>{p.label}</b> <KeyFlags flags={keyFlags(p.trauma)} />
                        <span className="muted">{injuryText(p)}</span>
                      </div>
                    ))}
                </div>
              )}
              {!sel && <TripShare ps={t.ps} text={hospitalNotice(t.ps, v, incident, now)} />}
              {!viewOnly && !sel && (
                <button
                  className="btn sm fix-trip"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFixIds(t.ps.map((p) => p.id));
                  }}
                >
                  ✎ 更正這一趟（改醫院或改車）
                </button>
              )}
            </div>
          );
        })}
        {done.length > FOLD_AT && !sel && (
          <button className="btn sm full arrived-fold" style={{ marginTop: 8 }} aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            🏥 已抵院 {done.length} 趟{lack(done)} {showDone ? '▲ 收合' : '▼ 展開'}
          </button>
        )}
        {undoStack.length > 0 && (
          <button className="btn warn full" style={{ marginTop: 8 }} onClick={undo}>
            ↶ 撤銷上一筆（{undoStack[undoStack.length - 1].label}）
          </button>
        )}
      </section>
      {openH && <HospitalSheet id={openH} onClose={() => setOpenH(null)} />}
      {openV && <VehicleSheet id={openV} onClose={() => setOpenV(null)} />}
      {fixIds && <TripFixSheet ids={fixIds} onClose={() => setFixIds(null)} />}
    </>
  );
}

/** 每趟通報醫院：文字＋該趟病人的合成照片 */
function TripShare({ ps, text }: { ps: Patient[]; text: string }) {
  const markShared = useStore((s) => s.markShared);
  const { files } = useStoredComposites(
    ps.map((p) => p.id),
    (pid) => ps.find((x) => x.id === pid)?.label ?? 'photo',
  );
  return (
    <>
      <ShareButtons small className="notice-btn" copyLabel="📋 通報醫院" text={text} onShared={() => markShared(ps.map((p) => p.id), true)} />
      <PhotoActions files={files} small />
    </>
  );
}

const FIX_REASONS = ['登錄錯誤', '醫院拒收', '中途改送', '換車'];

/** 更正車趟（R3）：改送醫院或改車，選原因後確認；原紀錄保留在案件經過 */
function TripFixSheet({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const runtime = useStore((s) => s.runtime);
  const travel = useStore((s) => s.travel);
  const settings = useStore((s) => s.incident.settings);
  const correct = useStore((s) => s.correctTrip);
  const ps = patients.filter((p) => ids.includes(p.id));
  const p0 = ps[0];
  const [hid, setHid] = useState<string | undefined>(p0?.hospitalId);
  const [vid, setVid] = useState<string | undefined>(p0?.vehicleId);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);
  if (!p0) return null;
  const go = (h: Hospital) => effectiveTravel(travel.byHospital[h.id], runtime[h.id], settings)?.go ?? 999;
  const hospitals = [...HOSPITALS].filter((h) => !runtime[h.id]?.bypass).sort((a, b) => go(a) - go(b)).slice(0, 12);
  // 可改用的車：目前這台＋現場待命的車（勤務車等其他車輛不能改車）
  const cars = vehicles.filter((v) => v.id === p0.vehicleId || (v.status === 'standby' && !v.held));
  const changed = hid !== p0.hospitalId || vid !== p0.vehicleId;
  return (
    <Sheet onClose={onClose} ownAction dirty={done ? '' : changed ? '更正還沒套用，這趟仍是原本的車和醫院' : ''}>
      <h2>更正車趟 <span className="muted small">{ps.map((p) => p.label).join('、')}</span></h2>
      <h3>醫院</h3>
      <div className="grid g2">
        {hospitals.map((h) => (
          <button key={h.id} className={`btn sm ${hid === h.id ? 'on' : ''}`} onClick={() => setHid(h.id)}>
            {h.short} <span className="muted">{Math.round(go(h))}′</span>
          </button>
        ))}
      </div>
      {p0.vehicleId && (
        <>
          <h3>車輛</h3>
          <div className="grid g3">
            {cars.map((v) => (
              <button key={v.id} className={`btn sm ${vid === v.id ? 'on' : ''}`} disabled={v.id !== p0.vehicleId && seatState(ps.length, crewOf(v)) === 'over'} onClick={() => setVid(v.id)}>
                {v.name}
                {v.id !== p0.vehicleId && seatState(ps.length, crewOf(v)) === 'over' ? <span className="muted"> 坐不下</span> : null}
                {v.id === p0.vehicleId ? <span className="muted"> 原車</span> : null}
              </button>
            ))}
          </div>
        </>
      )}
      <h3>原因（必選）</h3>
      <div className="grid g2">
        {FIX_REASONS.map((r) => (
          <button key={r} className={`btn sm ${reason === r ? 'on' : ''}`} onClick={() => setReason(r)}>
            {r}
          </button>
        ))}
      </div>
      <button
        className="btn go full"
        style={{ marginTop: 12 }}
        disabled={!changed || !reason}
        onClick={() => {
          correct(ids, { hospitalId: hid, vehicleId: vid }, reason);
          setDone(true);
          onClose();
        }}
      >
        {!changed ? '請選擇要更正的醫院或車輛' : !reason ? '請選原因' : '✔ 確認更正'}
      </button>
      <p className="muted small" style={{ margin: '6px 0 0' }}>原本的派車紀錄會保留在案件經過，不會被覆蓋。</p>
    </Sheet>
  );
}
