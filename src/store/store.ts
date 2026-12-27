import type { ImportItem } from '../exchange/onestop';
import { INCIDENT_FIELDS } from '../sync/wire';
import { crewOf, DEFAULT_CREW, loadCaution, loadProblem, seatState, SEAT_LIMIT } from '../engine/loading';
import type { TrackSample } from '../report/debrief';
import { create } from 'zustand';
import { HOSPITAL_BY_ID, HOSPITALS, initialRuntimes } from '../data/hospitals';
import { FIRE_UNITS, locate, SUPPORT_SOURCES, unitCoord } from '../data/places';
import { INCIDENT_TYPE_BY_ID } from '../data/incidentTypes';
import {
  confirmDispatch,
  dutyTransport as dutyTransportDomain,
  hazmatNotifyList,
  setLeft as setLeftDomain,
  setTrapped as setTrappedDomain,
  setPolice as setPoliceDomain,
  setDeathConfirmed as setDeathConfirmedDomain,
  markReassessed as markReassessedDomain,
  correctTrip as correctTripDomain,
  setVehicleStatus,
  fmtClock,
  hasTrips,
  undoTrip,
  type DomainState,
  type UndoTrip,
} from '../engine/actions';
import { effectiveCap, effectiveTravel } from '../engine/plan';
import { missingRequirements } from '../engine/rules';
import type { Suggestion } from '../engine/plan';
import { combineRules } from '../engine/rules';
import { etaFromPoint, etaFromUnit, offlineTravelState } from '../travel';
import { dirName, hazardText } from '../engine/hazmatZone';
import { fetchOnlineTravel, routesEnabled } from '../travel/routes';
import { travelPlan } from '../travel/schedule';
import { ambulanceSpeed, timeFactor } from '../travel/traffic';
import { settingDiff } from '../engine/settingRows';
import {
  TRIAGE_NAMES,
  MCI_BY_NAME,
  MCI_LEGAL_COUNT,
  etaSourceOf,
  caseMissing,
  caseTitle,
  todayStr,
  hospitalState,
  CREW_NAME,
  crewKnown,
  crewTotal,
  morguePlace,
  spareCrewKind,
  type CrewKind,
  HOSPITAL_STATE_NAME,
  type HospitalState,
  holdUnlocked,
  patientLabel,
  type RedClass,
  type TriageSystem,
  DEFAULT_SETTINGS,
  PATIENT_TAGS,
  type Color,
  type HospitalRuntime,
  type Incident,
  type IncidentLocation,
  type LogEntry,
  type Patient,
  type Personal,
  type Settings,
  type TransportColor,
  type TravelState,
  type Vehicle,
  type VehicleStatus,
  type Wound, POINT_KINDS, hazmatText, type PointKind, type ScenePoint, type Hazmat } from '../types';
import { keepForColor, type TraumaEntry } from '../data/trauma';
import { audit, deviceId, operatorName } from '../security/consent';
import { operatorLabel } from '../sync/operators';
import { deleteDrillArchives, deletePatientMedia, getArchive, loadLatestSnapshot, loadSettingsPref, putArchive, saveSettingsPref, saveSnapshot, saveSnapshotBackup, type ArchiveRow } from './db';

export type Tab = 'incident' | 'hazmat' | 'scene' | 'progress' | 'report';
export type Theme = 'day' | 'night';

const THEME_KEY = 'zhuxian-mci-theme';
const SIZE_KEY = 'zhuxian-mci-textsize';
/** 文字大小：標準、大（125%）、特大（145%）——老花眼放大模式 */
export type TextSize = 'normal' | 'large' | 'xl';
export const TEXT_SIZE_NAME: Record<TextSize, string> = { normal: '標準', large: '大字', xl: '特大' };
function loadTextSize(): TextSize {
  try {
    const t = localStorage.getItem(SIZE_KEY);
    if (t === 'large' || t === 'xl') return t;
  } catch {
    /* 忽略 */
  }
  return 'normal';
}
/** 套用到整頁（html data-size），所有以 rem 設定的文字與按鈕一起放大 */
export function applyTextSize(size: TextSize) {
  if (typeof document !== 'undefined') document.documentElement.dataset.size = size;
}
function loadTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === 'day' || t === 'night') return t;
  } catch {
    /* 忽略 */
  }
  return 'night';
}

export interface Persisted {
  incident: Incident;
  patients: Patient[];
  vehicles: Vehicle[];
  runtime: Record<string, HospitalRuntime>;
  travel: TravelState;
  counters: Record<Color, number>;
  seq: number;
  /** 可撤銷的派車（新的在後）；只記是哪一趟，不存整個現場 */
  undoStack: UndoTrip[];
  /** 事後檢討時間軸取樣（只存本機，不同步） */
  track?: TrackSample[];
}

interface Store extends Persisted {
  hydrated: boolean;
  theme: Theme;
  setTheme(t: Theme): void;
  textSize: TextSize;
  setTextSize(t: TextSize): void;
  adjustCrew(id: string, kind: CrewKind, delta: number): void;
  /** 改回「等級未知」：保留總人數，不再分 TP／T2／義消 */
  crewToUnknown(id: string): void;
  /** 救護車留 1 人在現場協助照顧（該車隨車人數減 1） */
  leaveHelper(vehicleId: string, kind?: CrewKind): void;
  /** 現場協助人員歸隊（回到原車；原車不在現場時可指定其他車） */
  returnHelper(helperId: string, vehicleId?: string): void;
  tab: Tab;
  now: number;
  online: boolean;
  setTab(t: Tab): void;
  /** 指揮節點：大隊抵達等時間戳記 */
  markMilestone(name: string): void;
  /** 修改指揮節點時間（HH:MM，記入案件經過） */
  setMilestoneTime(name: string, hhmm: string): void;
  /** 案件結束／重新開啟 */
  endIncident(): void;
  reopenIncident(): void;
  tick(): void;
  hydrate(): Promise<void>;

  toggleType(id: string): void;
  setLocation(loc: IncidentLocation): void;
  /** 開始事件（案件名稱、日期、真實／演練未設定時不開始，回傳 false） */
  startIncident(goToInput?: boolean): boolean;
  /** 案件名稱、日期、真實／演練 */
  setCaseInfo(p: { name?: string; date?: string; drill?: boolean }): void;
  updateSettings(p: Partial<Settings>): void;
  /** 進階設定「確認並存檔」：只套用有改的項目，記下時間與操作者 */
  saveSettings(p: Partial<Settings>): void;
  clearIncident(): void;
  /** 存檔目前案件到歷史案件（同一案件覆寫）；回傳是否成功 */
  archiveCurrent(): Promise<boolean>;
  /** 最後存檔時間（本次開啟期間） */
  archivedAt: number | null;
  /** 歷史案件清單版本（存檔／刪除後遞增，讓清單重新讀取） */
  archiveRev: number;
  bumpArchives(): void;
  /** 刪除所有演練案件：歷史中的演練案件，及目前案件若為演練則一併清除（不存檔）；回傳刪除件數 */
  deleteAllDrills(): Promise<number>;
  /** 載入歷史案件為目前案件（先存檔目前案件） */
  loadArchive(id: string): Promise<boolean>;

  addPatient(c: Color, redClass?: RedClass): void;
  removeLastPatient(c: Color): void;
  toggleTag(id: string, tag: string): void;
  retriage(id: string, c: Color, redClass?: RedClass): void;
  setRedClass(id: string, cls: RedClass): void;
  setTriageTagNo(id: string, no: string): void;
  /** 個案備註（姓名、年齡、性別、電話、拍拍尺號碼） */
  setPersonal(id: string, p: Partial<Personal>): void;
  /** 照片變動版本（重新讀取縮圖） */
  photoRev: number;
  bumpPhotos(): void;
  /** 合成照片版本（背景重新合成後遞增） */
  compositeRev: number;
  bumpComposites(): void;
  setPatientNote(id: string, note: string): void;
  setWounds(id: string, wounds: Wound[]): void;
  setTrauma(id: string, trauma: TraumaEntry[]): void;
  /** 加入已到場的救護車：分隊、車號、TP／T2 人數 */
  addVehicle(unit: string, num: number, tp: number, t2: number, aux?: number, unk?: number): void;
  /** 後送官自選：病人、車輛、醫院 → 出發 */
  /** sixth：後送官已確認加入第 6 人（超過核定 5 人） */
  dispatchManual(patientIds: string[], vehicleId: string, hospitalId: string, opts?: { sixth?: boolean; noTag?: boolean }): void;
  deletePatient(id: string): void;
  /** 匯入一站通名單（已比對、後送官確認過的項目） */
  importList(plan: { items: ImportItem[]; vehicles: string[]; caseNo?: string }): void;

  addUnitVehicle(unit: string): void;
  addSupportVehicle(name: string): void;
  setVehicleStatus(id: string, s: VehicleStatus): void;
  releaseHold(id: string): void;
  /** 宣告大量傷病患（預判達 15 人以上，或特殊重大事件經長官同意） */
  declareMci(by: 'predicted' | 'special', approver: string, estimate?: number): void;
  /** 修改預估傷患人數（宣告後） */
  setMciEstimate(n: number): void;
  /** 119 指揮中心派遣案號 */
  setCaseNo(no: string): void;
  /** 取消宣告（人數未達 15 人時） */
  cancelMci(): void;
  /** 通報與啟動：標記已通報／取消 */
  setNotice(id: string, title: string, done: boolean): void;
  /** 預告第二波傷患（null＝全部救出／清除） */
  setExpected(e: { n: number; R: number; Y: number; note?: string } | null): void;
  /** 處置完成、可後送（現場人員回報） */
  setReady(id: string, ready: boolean): void;
  /** 已與醫院聯絡確認收治狀況（D6） */
  confirmHospital(hid: string): void;
  /** 受傷時間（已知／估計／未知） */
  setInjury(id: string, injury: Patient['injury']): void;
  /** 更正車趟（R3）：改醫院或改車，須有原因 */
  correctTrip(patientIds: string[], change: { hospitalId?: string; vehicleId?: string }, reason: string): void;
  /** 標記車趟已分享／未分享（系統只知道已開啟分享，是否送達以 LINE 為準） */
  markShared(patientIds: string[], on: boolean): void;
  /** 寫入一筆案件經過（同步衝突等系統訊息） */
  logNote(text: string): void;
  /** 留守車強制解鎖（D2）：未到最後 2 位也可，須記錄原因 */
  setHold(id: string, on: boolean): void;
  arriveAndConfirm(s: Suggestion): void;
  groupTransport(hid: string): void;
  adjustEta(id: string, delta: number): void;
  deleteVehicle(id: string): void;

  adjustSelfPresented(hid: string, c: TransportColor, delta: number): void;
  toggleBypass(hid: string): void;
  /** 醫院狀態三選一：正常、滿載（仍可送）、關閉（不送）；不影響「已聯絡」 */
  setHospitalState(hid: string, state: HospitalState): void;
  setStrain(hid: string, level: 0 | 1 | 2): void;
  setLeft(id: string, left: boolean): void;
  /** 受困中／已脫困 */
  setTrapped(id: string, trapped: boolean): void;
  /** 正式勤務／演練測試 */
  setDrill(drill: boolean): void;
  /** 待送病人再評估（記錄時間） */
  markReassessed(id: string): void;
  /** 黑牌：移交（對象，預設警方）／改回待移交 */
  setPolice(id: string, handed: boolean, to?: string): void;
  /** 黑牌死亡確認 */
  setDeathConfirmed(id: string, confirmed: boolean): void;
  /** 黑牌暫置區位置、看守人員（輸入中不記錄） */
  setMorgue(p: { location?: string; guard?: string }): void;
  /** 設定動線點位（GPS、地圖點選或同事發地點） */
  setPoint(kind: PointKind, p: { lat: number; lng: number; note?: string }, how: string): void;
  /** 修改點位說明（不記入案件經過，離開輸入框時再記） */
  setPointNote(kind: PointKind, note: string): void;
  logPointNote(kind: PointKind): void;
  clearPoint(kind: PointKind): void;
  setHazmat(p: Partial<Hazmat>): void;
  /** 風向（風從幾度來）；from 為 null 表示清除 */
  setHazmatWind(from: number | null, speed?: number, src?: string): void;
  logHazmat(): void;
  /** 後送官檢核表：手動勾選／取消 */
  toggleCheck(id: string, label: string): void;
  /** 黑牌暫置區資料寫入案件經過（輸入完成時） */
  logMorgue(): void;
  dutyTransport(id: string, hid: string | undefined): void;
  /** 綠牌由其他車輛（勤務車、民間救護車、巴士）後送；一筆撤銷 */
  otherTransport(ids: string[], hid: string | undefined, kind: string, opts?: { noTag?: boolean }): void;
  adjustTravel(hid: string, delta: number): void;
  toggleDecon(hid: string): void;
  adjustCapacity(hid: string, c: TransportColor, delta: number): void;

  confirm(s: Suggestion): void;
  undo(): void;
  /** 查車程：同一地點只查一次、逾 8 小時才更新。fresh 略過暫存重查；user 使用者按下按鈕，不等失敗間隔；retryNow 恢復連線時立即補查 */
  refreshTravel(opt?: { fresh?: boolean; user?: boolean; retryNow?: boolean }): Promise<void>;
}

/** 依目前檢傷系統重新產生所有代碼 */
function relabel(patients: Patient[], system: TriageSystem): Patient[] {
  return patients.map((p) => ({ ...p, label: patientLabel(p.color, p.num, p.redClass, system) }));
}

function freshIncident(): Incident {
  return {
    types: [],
    location: null,
    startAt: null,
    settings: { ...DEFAULT_SETTINGS, ...loadSettingsPref<Settings>() },
    log: [],
    date: todayStr(),
  };
}

function freshPersisted(): Persisted {
  return {
    incident: freshIncident(),
    patients: [],
    vehicles: [],
    runtime: initialRuntimes(),
    travel: { byHospital: {}, updatedAt: null, source: 'offline' },
    counters: { R: 0, Y: 0, G: 0, K: 0 },
    seq: 0,
    undoStack: [],
    track: [],
  };
}


/** 現場座標鍵（地點變更即重查車程） */
export function locKey(loc: IncidentLocation): string {
  return `${loc.lat.toFixed(5)},${loc.lng.toFixed(5)}`;
}

/** 救護車從分隊或支援來源到現場的分鐘數：一般行車時間（已查到即時車程用即時，否則離線估算 × 時段係數）÷ 救護車速度倍數 */
export function sourceEtaMin(
  name: string,
  loc: IncidentLocation | null,
  travel: TravelState,
  settings: Settings,
): { min: number; online: boolean } | null {
  if (!loc) return null;
  const speed = ambulanceSpeed(settings);
  if (travel.forKey === locKey(loc) && travel.unitEta?.[name] !== undefined) return { min: travel.unitEta[name] / speed, online: true };
  const u = FIRE_UNITS.find((x) => x.name === name);
  const f = timeFactor(new Date(), settings.trafficAuto ? 0 : settings.trafficFactor) / speed;
  if (u) return { min: etaFromUnit(u, loc) * f, online: false };
  const src = SUPPORT_SOURCES.find((x) => x.name === name);
  if (src?.lat !== undefined && src.lng !== undefined) return { min: etaFromPoint(src.lat, src.lng, loc) * f, online: false };
  return null;
}

/** 目前案件的存檔資料 */
function persistedOf(st: Persisted): Persisted {
  return {
    incident: st.incident,
    patients: st.patients,
    vehicles: st.vehicles,
    runtime: st.runtime,
    travel: st.travel,
    counters: st.counters,
    seq: st.seq,
    undoStack: [],
    track: st.track ?? [],
  };
}

/** 案件存檔列 */
export function archiveRowOf(st: Persisted, now: number): ArchiveRow | null {
  const startAt = st.incident.startAt;
  if (!startAt) return null;
  const types = st.incident.types.map((t) => INCIDENT_TYPE_BY_ID[t]?.name).filter(Boolean).join('＋');
  return {
    id: `case-${startAt}`,
    savedAt: now,
    startAt,
    endAt: st.incident.endAt ?? null,
    title: [caseTitle(st.incident), st.incident.location?.label ?? '未指定地點', types].filter(Boolean).join('｜'),
    total: st.patients.length,
    drill: !!st.incident.drill,
    data: persistedOf(st),
  };
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export const useStore = create<Store>((set, get) => {
  /** 新紀錄標上操作者並寫入稽核軌跡 */
  const stamp = (entries: LogEntry[]): LogEntry[] =>
    entries.map((e) => {
      if (e.by !== undefined) return e;
      // 同一案件有同名的人在操作時，以「王大維(2)」分辨
      const by = operatorLabel(get().incident.operators, deviceId(), operatorName());
      audit('異動', e.text);
      return { ...e, by };
    });
  const log = (text: string) =>
    set((s) => ({ incident: { ...s.incident, log: [...s.incident.log, ...stamp([{ at: Date.now(), text }])] } }));

  const domain = (): DomainState => {
    const s = get();
    return { patients: s.patients, vehicles: s.vehicles, runtime: s.runtime, log: s.incident.log };
  };
  const applyDomain = (d: DomainState) =>
    set((s) => ({
      patients: d.patients,
      vehicles: d.vehicles,
      runtime: d.runtime,
      incident: { ...s.incident, log: d.log.length > s.incident.log.length ? [...d.log.slice(0, s.incident.log.length), ...stamp(d.log.slice(s.incident.log.length))] : d.log },
    }));

  /** 大量傷病患成立：自動開啟收治上限（依醫院參考量能，避免集中送同一家），後送官可再關閉 */
  const mciActivated = () => {
    if (get().incident.settings.useCapacity) return;
    set((s) => ({ incident: { ...s.incident, settings: { ...s.incident.settings, useCapacity: true } } }));
    log('大量傷病患：自動開啟收治上限（可在事件設定關閉）');
  };

  /** 達法定人數：大量傷病患成立 */
  const mciByCount = () => {
    if (get().incident.mci || get().patients.length < MCI_LEGAL_COUNT) return;
    set((st) => ({ incident: { ...st.incident, mci: { at: Date.now(), by: 'count' } } }));
    log(`大量傷病患成立：${MCI_BY_NAME.count}（緊急醫療救護法施行細則第 2 條）`);
    mciActivated();
  };

  /** 由車輛代號（新工91）建立趕赴中的車：人員等級未知、一車 2 人 */
  const enrouteVehicle = (name: string, now: number): Vehicle | null => {
    const base = name.replace(/\d+$/, '');
    const unit = FIRE_UNITS.find((u) => u.name === base);
    const src = SUPPORT_SOURCES.find((x) => x.prefix === base);
    if (!unit && !src) return null;
    const s = get();
    const [lat, lng] = unit ? unitCoord(unit) : [src!.lat ?? 0, src!.lng ?? 0];
    return {
      id: uid(), name, unit: unit ? unit.name : src!.name, source: unit ? 'county' : 'support', originLat: lat, originLng: lng,
      status: 'enroute', addedAt: now, trips: 0, emt2: 0, emtp: 0, unk: DEFAULT_CREW,
      etaToSceneMin: sourceEtaMin(unit ? unit.name : src!.name, s.incident.location, s.travel, s.incident.settings)?.min ?? src?.defaultEtaMin ?? 15,
    };
  };

  /** R5：記下剛出發病人的預估抵院時間來源 */
  const markEtaSource = (ids: string[], hid: string) => {
    const s = get();
    const src = etaSourceOf(s.travel.byHospital[hid], s.runtime[hid]?.travelAdjustMin ?? 0);
    set((st) => ({ patients: st.patients.map((p) => (ids.includes(p.id) && p.status === 'sent' ? { ...p, etaSource: src } : p)) }));
  };

  /**
   * 重算還在路上的救護車預估抵院（車速設定、車程查詢結果、人工修正改變時）。
   * 已過預估抵院時間的不動，保留當時的紀錄；其他車輛出發時已定，不重算。
   */
  const refreshEtas = () => {
    const s = get();
    const now = Date.now();
    let changed = false;
    const patients = s.patients.map((p) => {
      if (p.status !== 'sent' || !p.vehicleId || !p.sentAt || !p.hospitalId || !p.arriveAt || p.arriveAt <= now) return p;
      const rt = s.runtime[p.hospitalId];
      const tr = effectiveTravel(s.travel.byHospital[p.hospitalId], rt, s.incident.settings);
      if (!tr) return p;
      const arriveAt = p.sentAt + (s.incident.settings.loadMin + tr.go) * 60000;
      if (Math.abs(arriveAt - p.arriveAt) < 30000) return p;
      changed = true;
      return { ...p, arriveAt, etaSource: etaSourceOf(s.travel.byHospital[p.hospitalId], rt?.travelAdjustMin ?? 0) };
    });
    if (changed) set({ patients });
  };

  /** 後送官確認「掃不到，先出發」：記下還沒掃拍拍尺的人 */
  const logNoTag = (ps: Patient[]) => {
    const left = ps.filter((p) => !p.personal?.patNo?.trim());
    if (left.length) log(`⚠ ${left.map((p) => p.label).join('、')} 未掃拍拍尺，後送官確認先出發，待補掃`);
  };

  const patchRuntime = (hid: string, f: (r: HospitalRuntime) => HospitalRuntime) =>
    set((s) => ({ runtime: { ...s.runtime, [hid]: f(s.runtime[hid]) } }));

  const nextVehicleName = (prefix: string, start: number) => {
    const names = new Set(get().vehicles.map((v) => v.name));
    let n = start;
    while (names.has(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  };

  return {
    ...freshPersisted(),
    hydrated: false,
    theme: typeof localStorage === 'undefined' ? 'night' : loadTheme(),
    textSize: typeof localStorage === 'undefined' ? 'normal' : loadTextSize(),
    setTextSize: (textSize) => {
      try {
        localStorage.setItem(SIZE_KEY, textSize);
      } catch {
        /* 忽略 */
      }
      applyTextSize(textSize);
      set({ textSize });
    },
    setTheme: (theme) => {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch {
        /* 忽略 */
      }
      set({ theme });
    },
    adjustCrew: (id, kind, delta) => {
      const v = get().vehicles.find((x) => x.id === id);
      if (!v) return;
      const val = Math.max(0, (v[kind] ?? 0) + delta);
      // 補登等級：先從「等級未知」的人裡認出來，總人數不變；未知的都認完了才是多來的人
      const known = kind !== 'unk' && delta > 0 ? Math.min(delta, v.unk ?? 0) : 0;
      set((s) => ({ vehicles: s.vehicles.map((x) => (x.id === id ? { ...x, [kind]: val, ...(known ? { unk: (x.unk ?? 0) - known } : {}) } : x)) }));
      log(`${v.name} ${CREW_NAME[kind]} → ${val} 人${known ? '（由等級未知認定）' : ''}`);
    },
    crewToUnknown: (id) => {
      const v = get().vehicles.find((x) => x.id === id);
      if (!v || !crewKnown(v)) return;
      const n = crewTotal(v);
      set((s) => ({ vehicles: s.vehicles.map((x) => (x.id === id ? { ...x, emtp: 0, emt2: 0, aux: 0, unk: n } : x)) }));
      log(`${v.name} 人力改為等級未知 ${n} 人`);
    },
    leaveHelper: (vehicleId, kind) => {
      const v = get().vehicles.find((x) => x.id === vehicleId);
      if (!v) return;
      const k: CrewKind = kind ?? spareCrewKind(v);
      if ((v[k] ?? 0) <= 0) return;
      const h = { id: uid(), fromId: v.id, fromName: v.name, kind: k, at: Date.now() };
      set((s) => ({
        vehicles: s.vehicles.map((x) => (x.id === v.id ? { ...x, [k]: (x[k] ?? 0) - 1 } : x)),
        incident: { ...s.incident, helpers: [...(s.incident.helpers ?? []), h] },
      }));
      log(`${v.name} 留 1 名 ${CREW_NAME[k]} 在現場協助（車上剩 ${crewTotal(v) - 1} 人）`);
    },
    returnHelper: (helperId, vehicleId) => {
      const h = (get().incident.helpers ?? []).find((x) => x.id === helperId);
      if (!h) return;
      const v = get().vehicles.find((x) => x.id === (vehicleId ?? h.fromId));
      set((s) => ({
        vehicles: v ? s.vehicles.map((x) => (x.id === v.id ? { ...x, [h.kind]: (x[h.kind] ?? 0) + 1 } : x)) : s.vehicles,
        incident: { ...s.incident, helpers: (s.incident.helpers ?? []).filter((x) => x.id !== helperId) },
      }));
      log(`現場協助的 ${CREW_NAME[h.kind]}（原 ${h.fromName}）${v ? `歸隊回 ${v.name}` : '離開現場'}`);
    },
    tab: 'incident',
    now: Date.now(),
    online: typeof navigator === 'undefined' ? true : navigator.onLine,

    setTab: (tab) => {
      if (tab !== get().tab) audit('查閱', { incident: '事件', hazmat: '化災', scene: '現場', progress: '送醫進度', report: '回報' }[tab]);
      set({ tab });
    },
    endIncident: () => {
      const s = get();
      if (!s.incident.startAt || s.incident.endAt) return;
      const at = Date.now();
      set({ incident: { ...s.incident, endAt: at } });
      log(`案件結束 ${fmtClock(at)}`);
      // 案件結束自動存檔
      void get().archiveCurrent();
    },
    archivedAt: null,
    archiveRev: 0,
    bumpArchives: () => set((s) => ({ archiveRev: s.archiveRev + 1 })),
    archiveCurrent: async () => {
      const row = archiveRowOf(get(), Date.now());
      if (!row) return false;
      const ok = await putArchive(row);
      if (ok) set((s) => ({ archivedAt: row.savedAt, archiveRev: s.archiveRev + 1 }));
      return ok;
    },
    deleteAllDrills: async () => {
      const s = get();
      const current = s.incident.drill && s.incident.startAt ? `case-${s.incident.startAt}` : null;
      if (current) {
        // 目前的演練案件直接清除，不存檔
        await deletePatientMedia(s.patients.map((p) => p.id));
        set({ ...freshPersisted(), tab: 'incident', archivedAt: null });
      }
      const ids = await deleteDrillArchives();
      const n = ids.length + (current && !ids.includes(current) ? 1 : 0);
      audit('刪除所有演練案件', `${n} 件`);
      set((st) => ({ archiveRev: st.archiveRev + 1, photoRev: st.photoRev + 1 }));
      return n;
    },
    loadArchive: async (id) => {
      const row = await getArchive(id);
      const snap = row?.data as Persisted | undefined;
      if (!snap?.incident) return false;
      // 先保存目前案件，避免覆蓋遺失
      await get().archiveCurrent();
      await saveSnapshot({ ...snap, undoStack: [] });
      set({ hydrated: false });
      await get().hydrate();
      set({ archivedAt: row!.savedAt });
      return true;
    },
    reopenIncident: () => {
      const s = get();
      if (!s.incident.endAt) return;
      set({ incident: { ...s.incident, endAt: null } });
      log(`案件重新開啟 ${fmtClock(Date.now())}`);
    },
    markMilestone: (name) => {
      if (!get().incident.startAt && !get().startIncident(false)) return;
      const at = Date.now();
      set((s) => ({ incident: { ...s.incident, milestones: { ...(s.incident.milestones ?? {}), [name]: at } } }));
      log(`${name} ${fmtClock(at)}`);
    },
    setMilestoneTime: (name, hhmm) => {
      const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
      const old = get().incident.milestones?.[name];
      if (!m || !old) return;
      const d = new Date(old);
      d.setHours(Number(m[1]), Number(m[2]), 0, 0);
      let at = d.getTime();
      // 跨午夜：改成比現在晚很多的時間時視為前一天
      if (at > Date.now() + 5 * 60000) at -= 24 * 3600000;
      if (at === old) return;
      set((s) => ({ incident: { ...s.incident, milestones: { ...(s.incident.milestones ?? {}), [name]: at } } }));
      log(`${name} 時間修改：${fmtClock(old)} → ${fmtClock(at)}`);
    },
    tick: () => set({ now: Date.now(), online: typeof navigator === 'undefined' ? true : navigator.onLine }),

    hydrate: async () => {
      const snap = await loadLatestSnapshot<Persisted>();
      if (snap && snap.incident) {
        // 新增醫院時補上預設 runtime
        const runtime = { ...initialRuntimes(), ...snap.runtime };
        const incident = { ...snap.incident, settings: { ...DEFAULT_SETTINGS, ...snap.incident.settings } };
        const vehicles = (snap.vehicles ?? []).map((v) => ({ ...v, emt2: v.emt2 ?? 2, emtp: v.emtp ?? 0 }));
        const counters = { ...snap.counters };
        const patients = relabel(
          (snap.patients ?? []).map((p) => (p.num ? p : { ...p, num: (counters[p.color] = (counters[p.color] ?? 0) + 1) })),
          incident.settings.triageSystem,
        );
        // 舊版的撤銷紀錄是整個現場的備份，還原會蓋掉之後的資料：不再沿用
        const undoStack = (snap.undoStack ?? []).filter((u) => Array.isArray(u.ids));
        set({ ...freshPersisted(), ...snap, incident, vehicles, patients, counters, runtime, undoStack, hydrated: true, tab: snap.incident.startAt ? 'scene' : 'incident' });
      } else set({ hydrated: true });
    },

    // ---------- 事件 ----------
    toggleType: (id) => {
      const s = get();
      const had = s.incident.types.includes(id);
      const types = had ? s.incident.types.filter((t) => t !== id) : [...s.incident.types, id];
      set({ incident: { ...s.incident, types } });
      if (s.incident.startAt) {
        log(`事件類型${had ? '移除' : '新增'}：${INCIDENT_TYPE_BY_ID[id]?.name}（已重算）`);
        if (!had && id === 'hazmat') {
          const list = hazmatNotifyList(s.patients, s.runtime);
          for (const x of list) {
            log(`⚠ 請通知 ${HOSPITAL_BY_ID[x.hospitalId]?.short}：${x.labels.join('、')} 未除污即送達`);
          }
        }
      }
    },

    setLocation: (loc) => {
      const j = locate(loc.lat, loc.lng);
      loc = { ...loc, township: loc.township ?? j.township, area: j.area, unit: j.unit };
      const s = get();
      const now = Date.now();
      // 趕赴中車輛依新地點重估 ETA（自加入起算；即時車程查到後再更新）
      // 地點沒變（重複點選同一地點）：沿用已查到的車程
      const same = !!s.incident.location && locKey(s.incident.location) === locKey(loc);
      const travel = same ? s.travel : offlineTravelState(loc, now);
      const vehicles = s.vehicles.map((v) => {
        if (v.status !== 'enroute') return v;
        const eta = sourceEtaMin(v.unit, loc, travel, s.incident.settings);
        return eta ? { ...v, etaToSceneMin: (now - v.addedAt) / 60000 + eta.min } : v;
      });
      set({ incident: { ...s.incident, location: loc }, travel, vehicles });
      if (s.incident.startAt) log(`事發地點變更：${loc.label}`);
      void get().refreshTravel();
    },

    setCaseInfo: (p) =>
      set((s) => ({
        incident: {
          ...s.incident,
          ...(p.name !== undefined ? { name: p.name.slice(0, 40) } : {}),
          ...(p.date !== undefined ? { date: p.date } : {}),
          ...(p.drill !== undefined ? { drill: p.drill } : {}),
        },
      })),

    startIncident: (goToInput = true) => {
      const s = get();
      if (s.incident.startAt) return true;
      if (caseMissing(s.incident).length) return false;
      const now = Date.now();
      // 事件發生當下估算車程（時段、路況）
      if (s.incident.location) {
        const loc = s.incident.location;
        // 選地點時已開始查詢：只更新離線估算，不重複查
        if (s.travel.source !== 'online') set({ travel: { ...s.travel, ...offlineTravelState(loc, now) } });
        setTimeout(() => void get().refreshTravel(), 0);
      }
      set({ incident: { ...s.incident, startAt: now }, now, ...(goToInput ? { tab: 'scene' as Tab } : {}) });
      const names = s.incident.types.map((t) => INCIDENT_TYPE_BY_ID[t]?.name).join('＋') || '未指定';
      log(`事件開始：${caseTitle(s.incident)}｜${s.incident.drill ? '演練' : '真實事件'}｜${names}｜地點：${s.incident.location?.label ?? '未指定'}`);
      return true;
    },

    updateSettings: (p) => {
      const s = get();
      const settings = { ...s.incident.settings, ...p };
      saveSettingsPref(settings);
      const changedSystem = p.triageSystem && p.triageSystem !== s.incident.settings.triageSystem;
      set({
        incident: { ...s.incident, settings },
        patients: changedSystem ? relabel(s.patients, settings.triageSystem) : s.patients,
      });
      if (p.ambulanceSpeed || p.loadMin !== undefined || p.trafficAuto !== undefined || p.trafficFactor) refreshEtas();
    },

    saveSettings: (p) => {
      const old = get().incident.settings;
      const diff = settingDiff(old, { ...old, ...p });
      if (Object.keys(p).length) get().updateSettings(p);
      const by = operatorLabel(get().incident.operators, deviceId(), operatorName());
      set((s) => ({ incident: { ...s.incident, settingsSaved: { at: Date.now(), by } } }));
      if (get().incident.startAt) log(diff.length ? `進階設定存檔：${diff.join('、')}` : '進階設定已確認（沒有修改）');
    },

    clearIncident: () => {
      // 清除前若有案件則先存檔（同一案件覆寫，不會重複）
      const row = archiveRowOf(get(), Date.now());
      if (row) void putArchive(row).then((ok) => ok && get().bumpArchives());
      set({ ...freshPersisted(), tab: 'incident', archivedAt: null });
    },

    // ---------- 傷患 ----------
    addPatient: (c, redClass) => {
      if (!get().incident.startAt && !get().startIncident(false)) return;
      const s = get();
      const now = Date.now();
      const num = s.counters[c] + 1;
      const cls = c === 'R' ? redClass : undefined;
      const label = patientLabel(c, num, cls, s.incident.settings.triageSystem);
      const p: Patient = {
        id: uid(),
        color: c,
        label,
        num,
        redClass: cls,
        prevLabels: [],
        seq: s.seq + 1,
        tags: [],
        status: 'waiting',
        history: [{ at: now, action: `新增 ${label}` }],
      };
      set({ patients: [...s.patients, p], counters: { ...s.counters, [c]: s.counters[c] + 1 }, seq: s.seq + 1 });
      log(`新增傷患 ${label}`);
      mciByCount();
    },

    importList: ({ items, vehicles, caseNo }) => {
      if (get().incident.endAt) return;
      if (!get().incident.startAt && !get().startIncident(false)) return;
      const s = get();
      const now = Date.now();
      const counters = { ...s.counters };
      let seq = s.seq;
      const added = items
        .filter((x) => x.kind === 'new')
        .map(({ row }): Patient => {
          const c = row.color!;
          const num = ++counters[c];
          const label = patientLabel(c, num, undefined, s.incident.settings.triageSystem);
          return {
            id: uid(), color: c, label, num, prevLabels: [], seq: ++seq, tags: [], status: 'waiting',
            history: [{ at: now, action: `匯入 ${label}` }],
            personal: { patNo: row.tagNo, ...(row.sex ? { sex: row.sex } : {}), ...(row.age ? { age: row.age } : {}) },
            ...(row.note ? { note: row.note } : {}),
          };
        });
      const cars = vehicles.filter((n) => !s.vehicles.some((v) => v.name === n)).map((name) => enrouteVehicle(name, now)).filter((v): v is Vehicle => !!v);
      set({ patients: [...s.patients, ...added], counters, seq, vehicles: [...s.vehicles, ...cars] });
      // 已有的傷患：改級，並補上本系統還空白的欄位（不蓋掉現場已填的）
      const regraded = items.filter((x) => x.kind === 'color');
      for (const x of regraded) get().retriage(x.id, x.row.color!);
      for (const x of items) {
        if (x.kind !== 'color' && x.kind !== 'fill') continue;
        const p = get().patients.find((y) => y.id === x.id);
        if (!p) continue;
        const { sex, age, note } = x.row;
        if ((sex && !p.personal?.sex) || (age && !p.personal?.age))
          get().setPersonal(p.id, { ...(sex && !p.personal?.sex ? { sex } : {}), ...(age && !p.personal?.age ? { age } : {}) });
        if (note && !p.note?.trim()) get().setPatientNote(p.id, note);
      }
      if (caseNo && !get().incident.caseNo?.trim()) get().setCaseNo(caseNo);
      const by = (['R', 'Y', 'G', 'K'] as const).map((c) => [c, added.filter((p) => p.color === c).length] as const).filter(([, n]) => n);
      const parts = [
        added.length ? `新增 ${added.length} 位（${by.map(([c, n]) => `${{ R: '紅', Y: '黃', G: '綠', K: '黑' }[c]}${n}`).join(' ')}）` : '',
        regraded.length ? `改級 ${regraded.length} 位` : '',
        items.some((x) => x.kind === 'fill') ? `補資料 ${items.filter((x) => x.kind === 'fill').length} 位` : '',
        cars.length ? `趕赴中車輛 ${cars.map((v) => v.name).join('、')}` : '',
      ].filter(Boolean);
      if (parts.length) log(`匯入一站通名單：${parts.join('、')}`);
      mciByCount();
    },

    removeLastPatient: (c) => {
      const s = get();
      const last = [...s.patients].reverse().find((p) => p.color === c && p.status === 'waiting');
      if (!last) return;
      set({ patients: s.patients.filter((p) => p.id !== last.id) });
      log(`撤銷傷患 ${last.label}`);
    },

    toggleTag: (id, tag) => {
      const now = Date.now();
      const name = PATIENT_TAGS.find((t) => t.id === tag)?.name ?? tag;
      let label = '';
      let on = false;
      set((s) => ({
        patients: s.patients.map((p) => {
          if (p.id !== id) return p;
          label = p.label;
          on = !p.tags.includes(tag);
          const tags = on ? [...p.tags, tag] : p.tags.filter((t) => t !== tag);
          return { ...p, tags, history: [...p.history, { at: now, action: `${on ? '加' : '移除'}標籤：${name}` }] };
        }),
      }));
      // 標籤變動只記在病人紀錄，不列入案件經過
      void label;
    },

    retriage: (id, c, redClass) => {
      const s = get();
      const p = s.patients.find((x) => x.id === id);
      if (!p) return;
      if (p.color === c) {
        if (c === 'R' && redClass) get().setRedClass(id, redClass);
        return;
      }
      const now = Date.now();
      const num = s.counters[c] + 1;
      const cls = c === 'R' ? redClass : undefined;
      const label = patientLabel(c, num, cls, s.incident.settings.triageSystem);
      const upgrade = c === 'R' && (p.color === 'Y' || p.color === 'G');
      set({
        counters: { ...s.counters, [c]: num },
        patients: s.patients.map((x) =>
          x.id === id
            ? {
                ...x,
                color: c,
                num,
                redClass: cls,
                label,
                prevLabels: [...x.prevLabels, x.label],
                // 降級（如紅→黃）移除較高等級的傷勢
                trauma: keepForColor(x.trauma, c),
                history: [...x.history, { at: now, action: `${upgrade ? '升級紅傷' : '再檢傷'}：${x.label} → ${label}` }],
              }
            : x,
        ),
      });
      log(upgrade ? `⚠ 特殊事件｜檢傷升級為紅傷：${p.label} → ${label}` : `再檢傷：${p.label} → ${label}`);
    },

    setRedClass: (id, cls) => {
      const s = get();
      const p = s.patients.find((x) => x.id === id);
      if (!p || p.color !== 'R' || p.redClass === cls) return;
      const now = Date.now();
      const label = patientLabel('R', p.num, cls, s.incident.settings.triageSystem);
      set({
        patients: s.patients.map((x) =>
          x.id === id
            ? { ...x, redClass: cls, label, history: [...x.history, { at: now, action: `紅傷分類：${x.label} → ${label}` }] }
            : x,
        ),
      });
      log(`紅傷分類：${p.label} → ${label}`);
    },

    setTrauma: (id, trauma) =>
      set((s) => ({ patients: s.patients.map((p) => (p.id === id ? { ...p, trauma } : p)) })),
    setWounds: (id, wounds) =>
      set((s) => ({ patients: s.patients.map((p) => (p.id === id ? { ...p, wounds } : p)) })),

    setPatientNote: (id, note) =>
      set((s) => ({ patients: s.patients.map((p) => (p.id === id ? { ...p, note: note.slice(0, 200) } : p)) })),

    addVehicle: (unitName, num, tp, t2, aux = 0, unk = 0) => {
      if (!get().incident.startAt && !get().startIncident(false)) return;
      const s = get();
      const unit = FIRE_UNITS.find((u) => u.name === unitName);
      const src = SUPPORT_SOURCES.find((x) => x.name === unitName);
      if (!unit && !src) return;
      const name = `${unit ? unit.name : src!.prefix}${num}`;
      if (s.vehicles.some((v) => v.name === name)) return;
      const now = Date.now();
      // 第 1 輛到場車留守（大傷 SOP）
      const hold = s.incident.settings.firstVehicleHold && !s.vehicles.some((v) => v.wasHeld);
      const [lat, lng] = unit ? unitCoord(unit) : [src!.lat ?? 0, src!.lng ?? 0];
      const v: Vehicle = {
        id: uid(),
        name,
        unit: unit ? unit.name : src!.name,
        source: unit ? 'county' : 'support',
        originLat: lat,
        originLng: lng,
        status: 'standby',
        addedAt: now,
        etaToSceneMin: 0,
        trips: 0,
        emt2: t2,
        emtp: tp,
        aux,
        ...(unk ? { unk } : {}),
        standbySince: now,
        ...(hold ? { held: true, wasHeld: true } : {}),
      };
      set({ vehicles: [...s.vehicles, v] });
      const crewTxt = tp + t2 + aux > 0 ? `TP ${tp}、T2 ${t2}${aux ? `、${CREW_NAME.aux} ${aux}` : ''}${unk ? `、${CREW_NAME.unk} ${unk}` : ''}` : `${unk} 人，等級未知`;
      log(`${name} 到場（${crewTxt}）${hold ? '｜第 1 輛到場：留守現場' : ''}`);
    },

    dispatchManual: (patientIds, vehicleId, hospitalId, opts) => {
      const s = get();
      // 受困中不可派車（防呆）
      const ps = s.patients.filter((p) => patientIds.includes(p.id) && p.status === 'waiting' && !p.trapped);
      const v = s.vehicles.find((x) => x.id === vehicleId);
      if (!ps.length || !v) return;
      // 上車規則：有紅傷的車最多再加 1 名傷患（紅黃同車只提示）；連同隨車人員核定 5 人，第 6 人須確認
      if (loadProblem(ps)) return;
      const seat = seatState(ps.length, crewOf(v));
      if (seat === 'over' || (seat === 'sixth' && !opts?.sixth)) return;
      const tr = effectiveTravel(s.travel.byHospital[hospitalId], s.runtime[hospitalId], s.incident.settings);
      const color = (['R', 'Y', 'G'] as const).find((c) => ps.some((p) => p.color === c)) ?? 'G';
      const sug: Suggestion = {
        key: `manual-${Date.now()}`,
        color,
        patientIds: ps.map((p) => p.id),
        vehicleId,
        tripNo: v.trips + 1,
        hospitalId,
        idealHospitalId: hospitalId,
        availableMin: 0,
        departMin: 0,
        arriveMin: tr?.go ?? 0,
        returnMin: (tr?.go ?? 0) + s.incident.settings.handoverMin + (tr?.back ?? 0),
        goMin: tr?.go ?? 20,
        backMin: tr?.back ?? 20,
        score: 0,
        confirmable: true,
        needsArrivalMark: false,
        warnings: [],
      };
      // 留守車：剩最後 2 位傷患才可派；選定出發時視為解除留守
      if (v.held && !holdUnlocked(s.patients)) return;
      if (v.status === 'enroute') applyDomain(setVehicleStatus(domain(), v.id, 'standby', Date.now(), false));
      get().confirm(sug);
      markEtaSource(sug.patientIds, hospitalId);
      if (opts?.noTag) logNoTag(ps);
      if (loadCaution(ps)) log(`${v.name} 紅傷與黃傷同車：${ps.map((p) => p.label).join('、')}`);
      if (seat === 'sixth') log(`⚠ ${v.name} 載運 ${crewOf(v) + ps.length} 人（超過核定 ${SEAT_LIMIT} 人），後送官確認加入第 6 人`);
    },

    setPersonal: (id, p) =>
      set((s) => ({ patients: s.patients.map((x) => (x.id === id ? { ...x, personal: { ...(x.personal ?? {}), ...p } } : x)) })),
    photoRev: 0,
    bumpPhotos: () => set((s) => ({ photoRev: s.photoRev + 1 })),
    compositeRev: 0,
    bumpComposites: () => set((s) => ({ compositeRev: s.compositeRev + 1 })),
    setTriageTagNo: (id, no) =>
      set((s) => ({ patients: s.patients.map((p) => (p.id === id ? { ...p, triageTagNo: no } : p)) })),

    deletePatient: (id) => {
      const s = get();
      const p = s.patients.find((x) => x.id === id);
      // 已送出的不能直接刪：車趟與醫院人數會對不上，請先撤銷派車
      if (!p || p.status === 'sent') return;
      set({ patients: s.patients.filter((x) => x.id !== id) });
      log(`刪除傷患 ${p.label}`);
    },

    // ---------- 車輛 ----------
    addUnitVehicle: (unitName) => {
      if (!get().incident.startAt && !get().startIncident(false)) return;
      const s = get();
      const unit = FIRE_UNITS.find((u) => u.name === unitName);
      if (!unit) return;
      const name = nextVehicleName(unit.name, 91);
      const loc = s.incident.location;
      const now = Date.now();
      const [lat, lng] = unitCoord(unit);
      const v: Vehicle = {
        id: uid(),
        name,
        unit: unit.name,
        source: 'county',
        originLat: lat,
        originLng: lng,
        status: 'enroute',
        addedAt: now,
        etaToSceneMin: sourceEtaMin(unit.name, loc, s.travel, s.incident.settings)?.min ?? 15,
        trips: 0,
        emt2: s.incident.settings.defaultEmt2,
        emtp: s.incident.settings.defaultEmtp,
      };
      set({ vehicles: [...s.vehicles, v] });
      log(`新增車輛 ${name}（趕赴中，ETA ${Math.round(v.etaToSceneMin ?? 0)} 分）`);
    },

    addSupportVehicle: (srcName) => {
      if (!get().incident.startAt && !get().startIncident(false)) return;
      const s = get();
      const src = SUPPORT_SOURCES.find((x) => x.name === srcName);
      if (!src) return;
      const name = nextVehicleName(src.prefix, 1);
      const loc = s.incident.location;
      const now = Date.now();
      const eta = sourceEtaMin(src.name, loc, s.travel, s.incident.settings)?.min ?? src.defaultEtaMin ?? 20;
      const v: Vehicle = {
        id: uid(),
        name,
        unit: src.name,
        source: 'support',
        originLat: src.lat ?? 0,
        originLng: src.lng ?? 0,
        status: 'enroute',
        addedAt: now,
        etaToSceneMin: eta,
        trips: 0,
        emt2: s.incident.settings.defaultEmt2,
        emtp: s.incident.settings.defaultEmtp,
      };
      set({ vehicles: [...s.vehicles, v] });
      log(`新增支援車輛 ${name}（趕赴中，ETA ${Math.round(eta)} 分）`);
    },

    setVehicleStatus: (id, status) =>
      applyDomain(setVehicleStatus(domain(), id, status, Date.now(), get().incident.settings.firstVehicleHold)),
    releaseHold: (id) => {
      const v = get().vehicles.find((x) => x.id === id);
      if (!v?.held || !holdUnlocked(get().patients)) return;
      set((st) => ({ vehicles: st.vehicles.map((x) => (x.id === id ? { ...x, held: false } : x)) }));
      log(`${v.name} 解除留守，可重新派車`);
    },
    logNote: (text) => log(text),
    declareMci: (by, approver, estimate) => {
      if (get().incident.mci) return;
      const name = approver.trim();
      if (by === 'special' && !name) return;
      set((s) => ({ incident: { ...s.incident, mci: { at: Date.now(), by, approver: name || undefined, ...(estimate ? { estimate } : {}) } } }));
      log(`大量傷病患成立：${MCI_BY_NAME[by]}${estimate ? `，預估 ${estimate} 人` : ''}${name ? `（同意：${name}）` : ''}`);
      mciActivated();
    },
    setMciEstimate: (n) => {
      const m = get().incident.mci;
      if (!m || m.estimate === n) return;
      set((s) => ({ incident: { ...s.incident, mci: { ...m, estimate: n } } }));
      log(`預估傷患人數改為 ${n} 人`);
    },
    setCaseNo: (no) => set((s) => ({ incident: { ...s.incident, caseNo: no.slice(0, 30) } })),
    cancelMci: () => {
      const m = get().incident.mci;
      if (!m || m.by === 'count') return;
      set((s) => ({ incident: { ...s.incident, mci: undefined } }));
      log('取消大量傷病患宣告');
    },
    setNotice: (id, title, done) => {
      const cur = get().incident.notices ?? {};
      if (!!cur[id] === done) return;
      const next = { ...cur };
      if (done) next[id] = { at: Date.now() };
      else delete next[id];
      set((s) => ({ incident: { ...s.incident, notices: next } }));
      log(done ? `已通報：${title}` : `取消通報紀錄：${title}`);
    },
    setExpected: (e) => {
      const cur = get().incident.expected;
      if (!e) {
        if (!cur) return;
        set((s) => ({ incident: { ...s.incident, expected: null } }));
        log('預告傷患：已全部救出（清除預告）');
        return;
      }
      const n = Math.max(1, Math.round(e.n));
      const v = { n, R: Math.min(n, Math.max(0, e.R)), Y: Math.min(n, Math.max(0, e.Y)), at: Date.now(), note: e.note?.trim() || undefined };
      set((s) => ({ incident: { ...s.incident, expected: v } }));
      log(`預告傷患：還有 ${n} 名將救出${v.R || v.Y ? `（紅 ${v.R}、黃 ${v.Y}）` : ''}${v.note ? `｜${v.note}` : ''}`);
    },
    setReady: (id, ready) => {
      const p = get().patients.find((x) => x.id === id);
      if (!p || !!p.readyAt === ready || p.status !== 'waiting') return;
      const now = Date.now();
      const text = ready ? '處置完成，可後送' : '改回處置中';
      set((s) => ({
        patients: s.patients.map((x) => (x.id === id ? { ...x, readyAt: ready ? now : undefined, history: [...x.history, { at: now, action: text }] } : x)),
      }));
      log(`${p.label} ${text}`);
    },
    confirmHospital: (hid) => {
      patchRuntime(hid, (r) => ({ ...r, confirmedAt: Date.now() }));
      log(`${HOSPITAL_BY_ID[hid].short} 已聯絡確認收治狀況`);
    },
    setInjury: (id, injury) =>
      set((s) => ({ patients: s.patients.map((p) => (p.id === id ? { ...p, injury } : p)) })),
    correctTrip: (patientIds, change, reason) => {
      const s = get();
      const p0 = s.patients.find((p) => patientIds.includes(p.id));
      // 改送醫院時依新醫院車程重估抵院時間
      let arriveAt: number | undefined;
      let returnAt: number | undefined;
      const newHid = change.hospitalId ?? p0?.hospitalId;
      const hospChanged = newHid !== p0?.hospitalId;
      const carChanged = !!change.vehicleId && change.vehicleId !== p0?.vehicleId;
      if (p0?.sentAt && newHid && (hospChanged || carChanged)) {
        const tr = effectiveTravel(s.travel.byHospital[newHid], s.runtime[newHid], s.incident.settings, p0.byDuty ? 1 : undefined);
        if (tr) {
          const eta = p0.sentAt + (s.incident.settings.loadMin + tr.go) * 60000;
          if (hospChanged) arriveAt = eta;
          returnAt = eta + (s.incident.settings.handoverMin + tr.back) * 60000;
        }
      }
      applyDomain(correctTripDomain(domain(), patientIds, { ...change, arriveAt, returnAt }, reason, Date.now()));
    },
    markShared: (patientIds, on) => {
      const ids = new Set(patientIds);
      const at = on ? Date.now() : undefined;
      set((s) => ({ patients: s.patients.map((p) => (ids.has(p.id) && p.status === 'sent' ? { ...p, sharedAt: at } : p)) }));
    },
    setHold: (id, on) => {
      const v = get().vehicles.find((x) => x.id === id);
      if (!v || !!v.held === on) return;
      if (!on) return get().releaseHold(id);
      set((st) => ({ vehicles: st.vehicles.map((x) => (x.id === id ? { ...x, held: true, wasHeld: true } : x)) }));
      log(`${v.name} 設為留守`);
    },
    arriveAndConfirm: (sug) => {
      // 這台車是派遣建議選定的，直接到場出發（不指定為留守車）
      applyDomain(setVehicleStatus(domain(), sug.vehicleId, 'standby', Date.now(), false));
      get().confirm(sug);
    },
    groupTransport: (hid) => {
      const s = get();
      const h = HOSPITAL_BY_ID[hid];
      const rt = s.runtime[hid];
      const cap = effectiveCap(h, rt, s.incident.settings).G - rt.used.G - rt.selfPresented.G;
      const rules = combineRules(s.incident.types);
      const greens = s.patients
        .filter((p) => p.color === 'G' && p.status === 'waiting' && missingRequirements(p, rules).length === 0)
        .slice(0, Math.max(0, cap));
      if (!greens.length) return;
      const before = domain();
      const tr = effectiveTravel(s.travel.byHospital[hid], rt, s.incident.settings, 1);
      let d = before;
      const at = Date.now();
      for (const p of greens) d = dutyTransportDomain(d, p.id, hid, tr?.go ?? 0, at, '群送');
      set({ undoStack: [...s.undoStack.slice(-19), { label: `綠傷群送 ${greens.length} 位`, ids: greens.map((p) => p.id), sentAt: at }] });
      applyDomain(d);
    },

    adjustEta: (id, delta) =>
      set((s) => ({
        vehicles: s.vehicles.map((v) => {
          if (v.id !== id) return v;
          if (v.status === 'transport' && v.returnAt) return { ...v, returnAt: v.returnAt + delta * 60000 };
          return { ...v, etaToSceneMin: Math.max(0, (v.etaToSceneMin ?? 0) + delta) };
        }),
      })),

    deleteVehicle: (id) => {
      const s = get();
      const v = s.vehicles.find((x) => x.id === id);
      // 出過車的不能刪：報告與車趟會找不到車號，請改用「離線」
      if (!v || hasTrips(s.patients, id)) return;
      set({ vehicles: s.vehicles.filter((x) => x.id !== id) });
      log(`刪除車輛 ${v.name}`);
    },

    // ---------- 醫院 ----------
    adjustSelfPresented: (hid, c, delta) => {
      const r = get().runtime[hid];
      const val = Math.max(0, r.selfPresented[c] + delta);
      if (val === r.selfPresented[c]) return;
      patchRuntime(hid, (r) => ({ ...r, selfPresented: { ...r.selfPresented, [c]: val } }));
      log(`${HOSPITAL_BY_ID[hid].short} 自行到院 ${TRIAGE_NAMES[get().incident.settings.triageSystem][c]} → ${val}`);
    },
    setStrain: (hid, level) => {
      // 只改負荷，不動「已聯絡」：兩件事分開記錄（演練回饋：按滿載時已聯絡被改掉）
      patchRuntime(hid, (r) => ({ ...r, strain: level }));
      log(`${HOSPITAL_BY_ID[hid].short} 負荷：${['正常', '吃緊', '滿載'][level]}`);
    },
    setLeft: (id, left) => applyDomain(setLeftDomain(domain(), id, left, Date.now())),
    setTrapped: (id, trapped) => applyDomain(setTrappedDomain(domain(), id, trapped, Date.now())),
    setDrill: (drill) => {
      if (get().incident.drill === drill) return;
      set((s) => ({ incident: { ...s.incident, drill } }));
      log(`環境切換為${drill ? '演練測試' : '正式勤務'}`);
    },
    markReassessed: (id) => applyDomain(markReassessedDomain(domain(), id, Date.now())),
    setPolice: (id, handed, to) => applyDomain(setPoliceDomain(domain(), id, handed, Date.now(), to)),
    setDeathConfirmed: (id, confirmed) => applyDomain(setDeathConfirmedDomain(domain(), id, confirmed, Date.now())),
    setPoint: (kind, p, how) => {
      const name = POINT_KINDS.find((k) => k.id === kind)?.name ?? kind;
      const old = get().incident.points?.[kind];
      const pt: ScenePoint = { lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), note: p.note ?? old?.note, at: Date.now() };
      set((s) => ({ incident: { ...s.incident, points: { ...(s.incident.points ?? {}), [kind]: pt } } }));
      log(`${name}：${old ? '改設' : '設定'}（${how}）${pt.note ? `｜${pt.note}` : ''}`);
    },
    setPointNote: (kind, note) => {
      const old = get().incident.points?.[kind];
      if (!old) return;
      set((s) => ({ incident: { ...s.incident, points: { ...(s.incident.points ?? {}), [kind]: { ...old, note: note.slice(0, 40) } } } }));
    },
    logPointNote: (kind) => {
      const pt = get().incident.points?.[kind];
      const name = POINT_KINDS.find((k) => k.id === kind)?.name ?? kind;
      const text = `${name}說明：${pt?.note?.trim() ?? ''}`;
      const last = [...get().incident.log].reverse().find((l) => l.text.startsWith(`${name}說明：`));
      if (pt?.note?.trim() && last?.text !== text) log(text);
    },
    clearPoint: (kind) => {
      const name = POINT_KINDS.find((k) => k.id === kind)?.name ?? kind;
      if (!get().incident.points?.[kind]) return;
      set((s) => {
        const points = { ...(s.incident.points ?? {}) };
        delete points[kind];
        return { incident: { ...s.incident, points } };
      });
      log(`${name}：清除`);
    },
    setHazmat: (p) => {
      set((s) => ({ incident: { ...s.incident, hazmat: { ...(s.incident.hazmat ?? {}), ...p, at: Date.now() } } }));
      // 距離變動影響隔離與下風範圍，直接記錄；品名由 logHazmat 在輸入完成時記錄
      const t = hazardText(get().incident.hazmat);
      if ((p.isoM !== undefined || p.downM !== undefined || p.basis !== undefined) && t) {
        const last = [...get().incident.log].reverse().find((l) => l.text.startsWith('危害範圍：'));
        if (last?.text !== `危害範圍：${t}`) log(`危害範圍：${t}`);
      }
    },
    setHazmatWind: (from, speed, src) => {
      if (from === null) {
        if (!get().incident.hazmat?.wind) return;
        set((s) => ({ incident: { ...s.incident, hazmat: { ...(s.incident.hazmat ?? {}), wind: undefined } } }));
        log('風向：清除');
        return;
      }
      const f = ((from % 360) + 360) % 360;
      const wind = { from: f, speed: Number.isFinite(speed) ? speed : undefined, src, at: Date.now() };
      set((s) => ({ incident: { ...s.incident, hazmat: { ...(s.incident.hazmat ?? {}), wind } } }));
      log(`風向：${dirName(f)}風 ${Math.round(f)}°${wind.speed != null ? `，${wind.speed} m/s` : '，風速未知'}${src ? `（${src}）` : ''}`);
    },
    logHazmat: () => {
      const t = hazmatText(get().incident.hazmat);
      const last = [...get().incident.log].reverse().find((l) => l.text.startsWith('化學物質：'));
      if (t && last?.text !== `化學物質：${t}`) log(`化學物質：${t}`);
    },
    toggleCheck: (id, label) => {
      const on = !get().incident.checklist?.[id];
      set((s) => {
        const checklist = { ...(s.incident.checklist ?? {}) };
        if (on) checklist[id] = Date.now();
        else delete checklist[id];
        return { incident: { ...s.incident, checklist } };
      });
      log(`${on ? '✔ 完成' : '↶ 取消'}：${label}`);
    },
    setMorgue: (p) =>
      set((s) => ({ incident: { ...s.incident, morgue: { ...(s.incident.morgue ?? {}), ...p } } })),
    logMorgue: () => {
      const m = get().incident.morgue ?? {};
      const place = morguePlace(get().incident);
      const text = [place && `位置 ${place}`, m.guard?.trim() && `看守 ${m.guard.trim()}`].filter(Boolean).join('｜');
      const last = [...get().incident.log].reverse().find((l) => l.text.startsWith('黑牌暫置區：'));
      if (text && last?.text !== `黑牌暫置區：${text}`) log(`黑牌暫置區：${text}`);
    },
    dutyTransport: (id, hid) => {
      const s = get();
      const before = domain();
      // 勤務車、巴士等照一般車速
      const tr = hid ? effectiveTravel(s.travel.byHospital[hid], s.runtime[hid], s.incident.settings, 1) : null;
      const at = Date.now();
      const after = dutyTransportDomain(before, id, hid, tr?.go ?? 0, at);
      const p = s.patients.find((x) => x.id === id);
      set({ undoStack: [...s.undoStack.slice(-19), { label: `${p?.label ?? ''} 勤務車`, ids: [id], sentAt: at }] });
      applyDomain(after);
    },
    otherTransport: (ids, hid, kind, opts) => {
      const s = get();
      const ps = s.patients.filter((p) => ids.includes(p.id) && p.status === 'waiting' && p.color === 'G' && !p.trapped);
      if (!ps.length) return;
      const before = domain();
      // 勤務車、巴士等照一般車速
      const tr = hid ? effectiveTravel(s.travel.byHospital[hid], s.runtime[hid], s.incident.settings, 1) : null;
      const now = Date.now();
      let d = before;
      for (const p of ps) d = dutyTransportDomain(d, p.id, hid, (tr?.go ?? 0) + s.incident.settings.loadMin, now, kind);
      set({ undoStack: [...s.undoStack.slice(-19), { label: `${ps.map((p) => p.label).join('、')} ${kind}`, ids: ps.map((p) => p.id), sentAt: now }] });
      applyDomain(d);
      if (hid) markEtaSource(ps.map((p) => p.id), hid);
      if (opts?.noTag) logNoTag(ps);
    },
    setHospitalState: (hid, state) => {
      const r = get().runtime[hid];
      if (hospitalState(r) === state) return;
      patchRuntime(hid, (x) => ({ ...x, bypass: state === 'closed', strain: state === 'full' ? 2 : 0 }));
      log(`${HOSPITAL_BY_ID[hid].short} 狀態：${HOSPITAL_STATE_NAME[state]}`);
    },
    toggleBypass: (hid) => {
      const on = !get().runtime[hid].bypass;
      patchRuntime(hid, (r) => ({ ...r, bypass: on }));
      log(`${HOSPITAL_BY_ID[hid].short} ${on ? '關閉（Bypass）' : '重新開啟'}`);
    },
    adjustTravel: (hid, delta) => {
      patchRuntime(hid, (r) => ({ ...r, travelAdjustMin: r.travelAdjustMin + delta }));
      log(`${HOSPITAL_BY_ID[hid].short} 車程修正 ${get().runtime[hid].travelAdjustMin >= 0 ? '+' : ''}${get().runtime[hid].travelAdjustMin} 分`);
      refreshEtas();
    },
    toggleDecon: (hid) => {
      patchRuntime(hid, (r) => ({ ...r, decon: !r.decon }));
      log(`${HOSPITAL_BY_ID[hid].short} 除污能力：${get().runtime[hid].decon ? '有' : '無'}`);
    },
    adjustCapacity: (hid, c, delta) => {
      const s = get();
      const h = HOSPITAL_BY_ID[hid];
      const r = s.runtime[hid];
      const base = r.capacityOverride ?? (s.incident.settings.nightMode && h.capacityNight ? h.capacityNight : h.capacity);
      const next = { ...base, [c]: Math.max(0, base[c] + delta) };
      patchRuntime(hid, (r) => ({ ...r, capacityOverride: next }));
      log(`${h.short} ${TRIAGE_NAMES[get().incident.settings.triageSystem][c]}傷容量 → ${next[c]}`);
    },

    // ---------- 派遣 ----------
    confirm: (sug) => {
      const s = get();
      const before = domain();
      const rules = combineRules(s.incident.types);
      const after = confirmDispatch(before, sug, Date.now(), s.incident.settings, rules);
      const labels = s.patients.filter((p) => sug.patientIds.includes(p.id)).map((p) => p.label).join('、');
      const v = s.vehicles.find((x) => x.id === sug.vehicleId);
      const sentAt = after.patients.find((p) => p.id === sug.patientIds[0])?.sentAt;
      if (after === before || !v || !sentAt) return;
      const { id, held, standbySince, contaminated, lastHospitalId } = v;
      set({ undoStack: [...s.undoStack.slice(-19), { label: labels, ids: sug.patientIds, sentAt, car: { id, held, standbySince, contaminated, lastHospitalId } }] });
      applyDomain(after);
    },

    undo: () => {
      const s = get();
      const last = s.undoStack[s.undoStack.length - 1];
      if (!last) return;
      set({ undoStack: s.undoStack.slice(0, -1) });
      applyDomain(undoTrip(domain(), last, Date.now()));
    },

    refreshTravel: async ({ fresh = false, user = false, retryNow = false } = {}) => {
      const s = get();
      const loc = s.incident.location;
      // 唯讀觀看者看不到車程；結束的案件不再更新
      if (!loc || !routesEnabled() || readOnly || (s.incident.endAt && !fresh && !user)) return;
      if (s.travel.running && Date.now() - s.travel.running.startedAt < 120000) return; // 查詢中不重複送出
      const key = locKey(loc);
      const startedAt = Date.now();
      const plan = fresh ? 'full' : travelPlan(user ? { ...s.travel, lastTryAt: undefined } : s.travel, key, startedAt, retryNow);
      if (plan === 'none') return;
      const partial = plan === 'partial';
      const units = [
        ...FIRE_UNITS.map((u) => ({ id: u.name, lat: u.lat, lng: u.lng })),
        ...SUPPORT_SOURCES.filter((x) => x.lat !== undefined && x.lng !== undefined).map((x) => ({ id: x.name, lat: x.lat!, lng: x.lng! })),
      ].filter((u) => !partial || s.travel.failedUnits?.includes(u.id));
      const hospitals = HOSPITALS.filter((h) => !partial || s.travel.failed?.includes(h.id)).map((h) => ({ id: h.id, lat: h.lat, lng: h.lng }));
      const sameLoc = () => {
        const l = get().incident.location;
        return !!l && locKey(l) === key;
      };
      set((st) => ({ travel: { ...st.travel, error: undefined, running: { done: 0, total: hospitals.length, startedAt } } }));
      try {
        const fallback = offlineTravelState(loc, startedAt).byHospital;
        const res = await fetchOnlineTravel(
          { lat: loc.lat, lng: loc.lng },
          hospitals,
          units,
          fallback,
          (p) => {
            if (sameLoc()) set((st) => ({ travel: { ...st.travel, running: { ...p, startedAt } } }));
          },
          fresh,
        );
        // 地點在查詢期間被變更 → 丟棄結果
        if (!sameLoc()) return;
        const missing = res.failed.length + res.failedUnits.length > 0;
        set((st) => ({
          travel: {
            byHospital: partial ? { ...st.travel.byHospital, ...res.byHospital } : res.byHospital,
            unitEta: partial ? { ...st.travel.unitEta, ...res.unitEta } : res.unitEta,
            forKey: key,
            // 補查不改變查詢時間：8 小時從第一次查詢起算
            updatedAt: partial ? st.travel.updatedAt : res.queriedAt,
            source: 'online',
            failed: res.failed,
            failedUnits: res.failedUnits,
            tries: missing ? (partial ? (s.travel.tries ?? 0) : 0) + 1 : 0,
            lastTryAt: Date.now(),
            error: res.error,
          },
          // 趕赴中車輛改用即時到場時間（自出發起算）
          vehicles: st.vehicles.map((v) =>
            v.status === 'enroute' && res.unitEta[v.unit] !== undefined ? { ...v, etaToSceneMin: res.unitEta[v.unit] / ambulanceSpeed(st.incident.settings) } : v,
          ),
        }));
        refreshEtas();
        if (!partial) log(`車程已計算（Google 路況 ${HOSPITALS.length - res.failed.length}/${HOSPITALS.length} 家）`);
      } catch (e) {
        if (!sameLoc()) return;
        const msg = String((e as Error).message ?? e);
        // 失敗：先用離線估算（或沿用上次結果），由 App 每分鐘檢查 travelPlan 決定何時再試
        set((st) => ({ travel: { ...st.travel, running: undefined, error: msg, tries: (st.travel.tries ?? 0) + 1, lastTryAt: Date.now() } }));
      }
    },
  };
});

// ---------- 持久化 ----------
let timer: ReturnType<typeof setTimeout> | null = null;
useStore.subscribe((s, prev) => {
  if (!s.hydrated) return;
  if (
    s.incident === prev.incident &&
    s.patients === prev.patients &&
    s.vehicles === prev.vehicles &&
    s.runtime === prev.runtime &&
    s.travel === prev.travel &&
    s.undoStack === prev.undoStack &&
    s.track === prev.track
  )
    return;
  // 同步備份立刻寫入（瀏覽器當機也不會少最後一筆）；IndexedDB 稍後寫入
  saveSnapshotBackup({ ...persistedOf(s), undoStack: s.undoStack });
  if (timer) clearTimeout(timer);
  timer = setTimeout(flushSave, 150);
});

/** 立刻存檔（切到其他 App、鎖螢幕、關閉或重新整理時，不等待） */
export function flushSave() {
  if (timer) clearTimeout(timer);
  timer = null;
  const st = useStore.getState();
  if (!st.hydrated) return;
  const data: Persisted = { ...persistedOf(st), undoStack: st.undoStack };
  void saveSnapshot(data);
  // 同步備份：關閉或重新整理時 IndexedDB 可能來不及寫完
  saveSnapshotBackup(data);
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
}

// ---------- 唯讀（交接檢視模式） ----------
const READ_SAFE = new Set(['setTheme', 'setTextSize', 'setTab', 'tick', 'hydrate', 'refreshTravel', 'archiveCurrent', 'bumpArchives', 'bumpPhotos', 'bumpComposites']);
let readOnly = false;
export function setReadOnly(v: boolean) {
  readOnly = v;
}
export function isReadOnly() {
  return readOnly;
}
{
  const st = useStore.getState() as unknown as Record<string, unknown>;
  const wrapped: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(st)) {
    if (typeof f !== 'function' || READ_SAFE.has(k)) continue;
    wrapped[k] = (...a: unknown[]) => (readOnly ? undefined : (f as (...x: unknown[]) => unknown)(...a));
  }
  useStore.setState(wrapped as Partial<ReturnType<typeof useStore.getState>>);
}

// ---------- 視窗編輯：確認／返回（不存檔） ----------
type EditSnap = Pick<Persisted, 'incident' | 'patients' | 'vehicles' | 'runtime' | 'counters' | 'seq' | 'undoStack'>;
const editSnaps = new Map<number, EditSnap>();
let editSeq = 0;
/** 開啟視窗：記下目前資料 */
export function beginEdit(): number {
  const s = useStore.getState();
  const id = ++editSeq;
  editSnaps.set(id, { incident: s.incident, patients: s.patients, vehicles: s.vehicles, runtime: s.runtime, counters: s.counters, seq: s.seq, undoStack: s.undoStack });
  return id;
}
/** 確認：保留修改 */
export function commitEdit(id: number) {
  editSnaps.delete(id);
}
/** 返回：還原為開啟視窗時的資料 */
export function cancelEdit(id: number) {
  const snap = editSnaps.get(id);
  editSnaps.delete(id);
  if (!snap || readOnly) return;
  useStore.setState({ ...snap });
}
/** 是否有視窗正在編輯（同步時暫不送出） */
export function isEditing(): boolean {
  return editSnaps.size > 0;
}
/** 視窗開啟期間收到他人的修改：一併記入，返回時不會蓋掉他人的修改 */
export function noteRemote(
  prev: Pick<EditSnap, 'incident' | 'patients' | 'vehicles' | 'runtime'>,
  next: Pick<EditSnap, 'incident' | 'patients' | 'vehicles' | 'runtime' | 'counters' | 'seq'>,
) {
  if (!editSnaps.size) return;
  const changedIds = <T extends { id: string }>(a: T[], b: T[]) => {
    const pm = new Map(a.map((x) => [x.id, x]));
    const nm = new Map(b.map((x) => [x.id, x]));
    const ids = new Set([...pm.keys(), ...nm.keys()]);
    return [...ids].filter((id) => pm.get(id) !== nm.get(id)).map((id) => ({ id, v: nm.get(id) }));
  };
  const rebase = <T extends { id: string }>(snap: T[], ch: { id: string; v: T | undefined }[]) => {
    let out = snap;
    for (const { id, v } of ch) {
      const i = out.findIndex((x) => x.id === id);
      if (v && i >= 0) out = out.map((x, j) => (j === i ? v : x));
      else if (v) out = [...out, v];
      else if (i >= 0) out = out.filter((x) => x.id !== id);
    }
    return out;
  };
  const pc = changedIds(prev.patients, next.patients);
  const vc = changedIds(prev.vehicles, next.vehicles);
  const prevLog = new Set(prev.incident.log.map((l) => `${l.at}|${l.text}`));
  const newLog = next.incident.log.filter((l) => !prevLog.has(`${l.at}|${l.text}`));
  for (const [id, snap] of editSnaps) {
    const runtime = { ...snap.runtime };
    for (const hid of Object.keys(next.runtime)) if (prev.runtime[hid] !== next.runtime[hid]) runtime[hid] = next.runtime[hid];
    const incident = { ...snap.incident };
    for (const f of INCIDENT_FIELDS) {
      if (prev.incident[f] !== next.incident[f]) (incident as unknown as Record<string, unknown>)[f] = next.incident[f];
    }
    incident.log = [...snap.incident.log, ...newLog].sort((a, b) => a.at - b.at);
    editSnaps.set(id, {
      ...snap,
      incident,
      patients: rebase(snap.patients, pc),
      vehicles: rebase(snap.vehicles, vc),
      runtime,
      counters: { R: Math.max(snap.counters.R, next.counters.R), Y: Math.max(snap.counters.Y, next.counters.Y), G: Math.max(snap.counters.G, next.counters.G), K: Math.max(snap.counters.K, next.counters.K) },
      seq: Math.max(snap.seq, next.seq),
    });
  }
}

// 開啟時就套用文字大小（同意聲明畫面也一樣大）
if (typeof localStorage !== 'undefined') applyTextSize(loadTextSize());

// ---------- 事後檢討時間軸取樣 ----------
// 案件進行中：狀態改變或每 60 秒記一筆（可派車、留守車、待送紅黃綠）；案件結束時補最後一筆
useStore.subscribe((s, prev) => {
  if (!s.hydrated || !s.incident.startAt) return;
  const ending = !!s.incident.endAt && !prev.incident.endAt;
  if (s.incident.endAt && !ending) return;
  const at = ending ? s.incident.endAt! : Date.now();
  const w = (c: string) => s.patients.filter((p) => p.status === 'waiting' && p.color === c).length;
  const sample: TrackSample = [
    at,
    s.vehicles.filter((v) => v.status === 'standby' && !v.held).length,
    s.vehicles.filter((v) => v.held).length,
    w('R'),
    w('Y'),
    w('G'),
  ];
  const track = s.track ?? [];
  const last = track[track.length - 1];
  const same = last && last.slice(1).every((x, i) => x === sample[i + 1]);
  if (!ending && last && same && at - last[0] < 60000) return;
  // 5 秒內連續變動：更新最後一筆（保留原時間），避免紀錄過密又不漏掉狀態
  if (!ending && last && !same && at - last[0] < 5000) {
    useStore.setState({ track: [...track.slice(0, -1), [last[0], ...sample.slice(1)] as TrackSample] });
    return;
  }
  useStore.setState({ track: [...track, sample].slice(-2000) });
});
