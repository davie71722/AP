import type { TraumaEntry } from './data/trauma';
import type { Operators } from './sync/operators';
import { narrative } from './data/narrative';
// 核心資料模型（對應規格書「三、資料模型」）

export type Color = 'R' | 'Y' | 'G' | 'K'; // 紅黃綠黑
export type TransportColor = 'R' | 'Y' | 'G';
/** 檢傷系統：START 四色（預設）或十秒檢傷 TST（P1／P2／P3／黑牌） */
export type TriageSystem = 'START' | 'TST';
/** 紅傷 ABCD 分類：A 呼吸道、B 呼吸、C 循環、D 意識（Disability） */
export type RedClass = 'A' | 'B' | 'C' | 'D';
export type Level = 'heavy' | 'medium' | 'general'; // 重度級 / 中度級 / 一般級
export type County = '新竹縣' | '新竹市' | '桃園市' | '苗栗縣';

export type Cap = { R: number; Y: number; G: number };

export interface Hospital {
  id: string;
  name: string;
  short: string;
  county: County;
  level: Level;
  traumaLevel: Level;
  tags: string[]; // 'hazmat' | 'peds' | 'burn' | 'obstetric' ...
  lat: number;
  lng: number;
  capacity: Cap;
  capacityNight?: Cap;
  /** 健保特約醫事機構代碼（10 碼；匯出給一站通／救護紀錄系統用） */
  nhiCode?: string;
  /** 地址 */
  address?: string;
  /** 送醫進度頁優先顯示的順序（未設定者收在「更多醫院」） */
  featured?: number;
}

export interface HospitalRuntime {
  used: Cap;
  selfPresented: Cap;
  bypass: boolean;
  /** 醫院負荷回報（護理人力、情緒）：0 正常、1 吃緊、2 滿載 */
  strain?: 0 | 1 | 2;
  /** 最後一次與醫院聯絡確認收治狀況的時間（D6）；超過 30 分視為過期 */
  confirmedAt?: number;
  travelAdjustMin: number;
  decon: boolean;
  /** 編輯模式調整後的容量（未設定則用靜態資料） */
  capacityOverride?: Cap;
}

export type PatientTag =
  | 'peds'
  | 'minor'
  | 'pregnant'
  | 'burn'
  | 'inhalation'
  | 'crush'
  | 'blast'
  | 'penetrating'
  | 'decontaminated';

export interface Patient {
  id: string;
  color: Color;
  /** 顯示代碼，例：紅3-A、黃2；TST：P1-3-A、P2-2（由 color、num、redClass 與檢傷系統產生） */
  label: string;
  /** 同色流水號 */
  num: number;
  /** 紅傷 ABCD 分類（僅紅傷） */
  redClass?: RedClass;
  /** 再檢傷前的原代碼（可多次） */
  prevLabels: string[];
  seq: number; // 建立順序
  tags: string[];
  /** waiting 待送｜sent 已後送（救護車或勤務車）｜left 自行離開 */
  status: 'waiting' | 'sent' | 'left';
  /** 由其他車輛載走（非救護車） */
  byDuty?: boolean;
  /** 其他車輛種類：勤務車、民間救護車、巴士、群送 */
  byKind?: string;
  hospitalId?: string;
  vehicleId?: string;
  sentAt?: number;
  /** 預估抵院時間（確認出發時計算，用於分散送醫） */
  arriveAt?: number;
  triageTagNo?: string;
  /** 後送官註解 */
  note?: string;
  /** 人形圖傷口 */
  wounds?: Wound[];
  /** 創傷標籤與院前處置 */
  trauma?: TraumaEntry[];
  history: { at: number; action: string }[];
  /** 受困中（脫困前不可派車） */
  trapped?: boolean;
  /** 脫困時間 */
  extricatedAt?: number;
  /** 黑牌：移交時間（未設定＝待移交） */
  policeAt?: number;
  /** 出發時該車的隨車人員數（座位以出發當下計算） */
  crewAtSent?: number;
  /** 出發當下的人力組成（回報用；之後車上換人也不會改到這一趟） */
  crewSent?: CrewMix;
  /** 處置完成、可後送的時間（現場人員回報；未設定＝未回報） */
  readyAt?: number;
  /** 預估抵院時間的來源（R5）：即時路況／離線估算／人工修正 */
  etaSource?: EtaSource;
  /** 受傷時間（D10-2）：已知／估計／未知；用於 Transamin 3 小時條件 */
  injury?: { kind: 'known' | 'estimated' | 'unknown'; at?: number };
  /** 黑牌移交對象：警方（預設）、檢察官、其他（D9） */
  handoverTo?: string;
  /** 黑牌死亡確認：已由權責人員確認（黑牌不等於法定死亡，D9） */
  deathConfirmed?: boolean;
  /** 最後一次再評估時間 */
  reassessedAt?: number;
  /** 這趟已開啟分享的時間（未設定＝未分享）；更正車趟後清除，要重新通報 */
  sharedAt?: number;
  /** 這趟被更正過：更正前的車與醫院、原因 */
  corrected?: { at: number; from: string; reason: string };
  /** 個案備註（皆可空白）：不列入任何分享／回報文字 */
  personal?: Personal;
}

export type PointKind = 'staging' | 'loading' | 'triage' | 'treatment' | 'command' | 'morgue';
export interface ScenePoint {
  lat: number;
  lng: number;
  /** 位置說明，如「收費站南側空地」 */
  note?: string;
  at: number;
}
export const POINT_KINDS: { id: PointKind; name: string; icon: string; hint: string }[] = [
  { id: 'staging', name: '救護車集結區', icon: '🅿️', hint: '到場救護車先到這裡待命' },
  { id: 'triage', name: '檢傷區', icon: '🏷️', hint: '傷患集中檢傷處' },
  { id: 'treatment', name: '治療區', icon: '⛑️', hint: '待送傷患處置與照顧處' },
  { id: 'loading', name: '裝載區（後送出口）', icon: '🚑', hint: '病人在這裡上車' },
  { id: 'command', name: '指揮站（前進指揮所）', icon: '🚩', hint: '指揮官位置，外單位到場先報到' },
  { id: 'morgue', name: '大體安置區（黑牌放置區）', icon: '🏴', hint: '黑牌暫置，需有人看守' },
];

/** 化學物質文字：「氯氣（UN 1017）」 */
/** 風向：風「從」幾度來（氣象慣例） */
export interface HazmatWind {
  from: number;
  /** m/s */
  speed?: number;
  /** 來源：測站名、人工輸入、地圖繪製 */
  src?: string;
  at: number;
}

export interface Hazmat {
  name?: string;
  un?: string;
  cas?: string;
  /** ERG 指引號，如 124 */
  guide?: string;
  /** 吸入毒性（Toxic Inhalation Hazard） */
  tih?: boolean;
  /** 可能劇烈聚合 */
  p?: boolean;
  /** 初始隔離半徑（公尺） */
  isoM?: number;
  /** 下風防護距離（公尺） */
  downM?: number;
  /** 下風距離為「以上」 */
  plus?: boolean;
  /** 距離依據，如「ERG 表 1 · 小洩漏 ≤ 208 L」 */
  basis?: string;
  /** ERG 原文連結 */
  url?: string;
  wind?: HazmatWind;
  /** 來源：windline／人工 */
  src?: string;
  at?: number;
}

export function hazmatText(h?: { name?: string; un?: string }): string {
  const n = h?.name?.trim();
  const un = h?.un?.trim().replace(/^UN\s*/i, '');
  if (!n && !un) return '';
  return `${n ?? ''}${un ? `${n ? '（' : ''}UN ${un}${n ? '）' : ''}` : ''}`;
}

export interface Personal {
  name?: string;
  age?: string;
  sex?: '男' | '女';
  phone?: string;
  /** 拍拍尺號碼 */
  patNo?: string;
  /** 照片二說明：可辨識之細節（如左前臂刺青），會標在合成照片 */
  photo2Note?: string;
}

/** 人形圖傷口（格式同「外傷人形圖傷口紀錄」模組） */
export interface Wound {
  /** 含左右的部位名稱，如「左中指背側」 */
  region: string;
  /** 擦傷、撕裂傷、挫傷、燙傷、截肢、感染 */
  type: string;
  /** 撕裂傷長度（cm，0＝未填） */
  cm: number;
  /** 燙傷度數 I／II／III（可空） */
  deg: string;
  /** 燙傷面積 %（0＝未填） */
  tbsa: number;
  /** 骨折型態：閉鎖性／開放性（可不填） */
  fx?: string;
  /** 標記點位置與分頁 */
  x: number;
  y: number;
  v: 'front' | 'back' | 'face' | 'hand' | 'foot';
}

/** 傷口 → 描述文字 */
export function woundText(w: Wound): string {
  if (w.type === '撕裂傷') return `${w.region} ${w.cm > 0 ? w.cm + 'cm ' : ''}撕裂傷`;
  if (w.type === '疑似骨折/脫臼' && w.fx) return `${w.region} ${w.fx}骨折`;
  if (w.type === '燙傷') return `${w.region} ${w.deg ? w.deg + '度 ' : ''}燙傷${w.tbsa > 0 ? ` (TBSA ${w.tbsa}%)` : ''}`;
  return `${w.region} ${w.type}`;
}

/** 受困／脫困文字：「受困中」「受困，14:32 脫困」 */
export function trapText(p: { trapped?: boolean; extricatedAt?: number }): string {
  if (p.trapped) return '受困中';
  if (p.extricatedAt) {
    const d = new Date(p.extricatedAt);
    return `受困，${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 脫困`;
  }
  return '';
}

/** 病人的交接註解：（受困脫困。）傷勢併評估、人形圖傷口；處置予…。其他註解 */
export function injuryText(p: {
  wounds?: Wound[];
  note?: string;
  trauma?: TraumaEntry[];
  color?: Color;
  trapped?: boolean;
  extricatedAt?: number;
}, withActs = true): string {
  const trap = trapText(p);
  const s = narrative(p.trauma, p.wounds, p.note, p.color, withActs);
  return trap ? `${trap}。${s}` : s;
}

/** 隨車人力種類 */
export type CrewKind = 'emtp' | 'emt2' | 'aux' | 'unk';
export type CrewMix = Partial<Record<CrewKind, number>>;
export const CREW_KINDS: CrewKind[] = ['emtp', 'emt2', 'aux', 'unk'];
export const CREW_NAME: Record<CrewKind, string> = { emtp: 'TP', emt2: 'T2', aux: '義消/役男', unk: '等級未知' };
/** 有沒有登錄過等級（TP、T2、義消／役男任一）；只登錄人數時為 false */
export function crewKnown(c?: CrewMix | null): boolean {
  return ((c?.emtp ?? 0) + (c?.emt2 ?? 0) + (c?.aux ?? 0)) > 0;
}
/** 登錄的隨車總人數（沒登錄＝0） */
export function crewTotal(c?: CrewMix | null): number {
  return CREW_KINDS.reduce((n, k) => n + (c?.[k] ?? 0), 0);
}
/** 畫面用短寫：TP＋T2×2＋義消/役男；等級未知時只寫人數（2人） */
export function crewShort(c: CrewMix): string {
  if (c.unk && !crewKnown(c)) return `${c.unk}人`;
  return CREW_KINDS.filter((k) => c[k]).map((k) => `${CREW_NAME[k]}${c[k]! > 1 ? `×${c[k]}` : ''}`).join('＋') || '—';
}
/** 回報用：每種都寫人數（TP×1、T2×2、義消/役男×1），沒有的不寫 */
export function crewLine(c?: CrewMix | null): string {
  return CREW_KINDS.filter((k) => c?.[k]).map((k) => `${CREW_NAME[k]}×${c![k]}`).join('、');
}

/** 留在現場的人員中，算進救護員照顧人力的人數（義消／役男不算） */
export function emtHelpers(helpers?: { kind: CrewKind }[]): number {
  return (helpers ?? []).filter((h) => h.kind !== 'aux').length;
}

/** 要留 1 人在現場時的預設人選：義消／役男 → T2 → 等級未知 → TP（讓車上盡量保有救護員） */
export function spareCrewKind(c: CrewMix): CrewKind {
  return (c.aux ?? 0) > 0 ? 'aux' : (c.emt2 ?? 0) > 0 ? 'emt2' : (c.unk ?? 0) > 0 ? 'unk' : 'emtp';
}

/** 黑牌暫置區位置說明：以動線「大體安置區」為準（舊案件沿用先前填的文字） */
export function morguePlace(incident: { points?: Partial<Record<PointKind, ScenePoint>>; morgue?: { location?: string } }): string {
  const pt = incident.points?.morgue;
  return (pt?.note ?? incident.morgue?.location ?? '').trim() || (pt ? '已設定（見動線點位）' : '');
}

export type VehicleStatus = 'enroute' | 'standby' | 'transport' | 'decon' | 'offline';

export interface Vehicle {
  id: string;
  name: string;
  unit: string; // 分隊名或支援來源
  source: 'county' | 'support';
  originLat: number;
  originLng: number;
  status: VehicleStatus;
  addedAt: number;
  etaToSceneMin?: number; // 自 addedAt 起算的到場分鐘
  returnAt?: number;
  /** 運送中：目前這一趟的出發時間（用來認出是哪一趟） */
  outAt?: number;
  trips: number;
  /** 人力：EMT-2（中級）與 EMTP（高級）人數 */
  emt2: number;
  emtp: number;
  /** 義消／役男人數：佔座位，但不算救護員照顧人力 */
  aux?: number;
  /** 等級未知的隨車人數（現場難以確認等級時只登錄人數；一車 2 人為基底） */
  unk?: number;
  contaminated?: boolean;
  lastHospitalId?: string;
  /** 第 1 輛到場車：留守現場（指揮／協助檢傷），不列入派遣 */
  held?: boolean;
  /** 曾被指定為第 1 輛到場車（只指定一次） */
  wasHeld?: boolean;
  /** 開始現場待命的時間（到場、返場、除污完成、恢復待命），用於「待命最久者先派」 */
  standbySince?: number;
}

/** 可派車輛排序：待命（非留守）依待命時間由早到晚 → 趕赴中依到場時間 → 留守車最後 */
export function dispatchOrder(vehicles: Vehicle[]): Vehicle[] {
  const rank = (v: Vehicle) => (v.held ? 2 : v.status === 'standby' ? 0 : 1);
  const key = (v: Vehicle) =>
    v.status === 'standby' ? (v.standbySince ?? v.addedAt) : v.addedAt + (v.etaToSceneMin ?? 0) * 60000;
  return vehicles
    .filter((v) => v.status === 'standby' || v.status === 'enroute')
    .sort((a, b) => rank(a) - rank(b) || key(a) - key(b) || a.name.localeCompare(b.name));
}

/** 綠牌可用的其他後送車輛 */
export const OTHER_VEHICLES = ['勤務車', '民間救護車', '巴士'] as const;
/** 其他車輛名稱（舊資料預設勤務車） */
export function otherVehicleName(p: { byKind?: string }): string {
  return p.byKind ?? '勤務車';
}

/** 留守車開放派車的門檻：待送（非黑）剩這麼多位以下 */
export const HOLD_RELEASE_AT = 2;
/** 留守車是否可派（剩最後 2 位傷患才開放） */
export function holdUnlocked(patients: { status: string; color: string }[]): boolean {
  return patients.filter((p) => p.status === 'waiting' && p.color !== 'K').length <= HOLD_RELEASE_AT;
}

/** 已待命分鐘數 */
export function standbyMin(v: Vehicle, now: number): number | null {
  if (v.status !== 'standby') return null;
  return Math.max(0, Math.floor((now - (v.standbySince ?? v.addedAt)) / 60000));
}

export interface IncidentLocation {
  kind: 'township' | 'freeway' | 'pin';
  label: string;
  lat: number;
  lng: number;
  /** 所在（或最近）鄉鎮，用於山區加成 */
  township?: string;
  /** 常送醫院分區（由轄區分隊決定，如「二重」） */
  area?: string;
  /** 轄區分隊 */
  unit?: string;
}

export interface Settings {
  loadMin: number;
  handoverMin: number;
  /** 車程依時段自動調整（尖峰、夜間）；關閉時用 trafficFactor 手動倍率 */
  trafficAuto: boolean;
  trafficFactor: number;
  /** 救護車速度是一般行車的幾倍（車程＝一般行車時間 ÷ 倍數） */
  ambulanceSpeed: number;
  greensPerVehicle: 1 | 2 | 3;
  /** 紅傷可加 1 名綠傷同車（兩人一車效率較高） */
  redPlusGreen: boolean;
  /** 黃傷同車併載一位綠傷 */
  yellowPlusGreen: boolean;
  /** 第 1 輛到場的救護車留在現場協助檢傷與指揮，不先載送（大傷 SOP） */
  firstVehicleHold: boolean;
  /** 綠傷群送（巴士）提示；尚未實施，預設關閉 */
  groupTransport: boolean;
  longHaulMin: number;
  reserveVehicles: number;
  nightMode: boolean;
  /** 啟用醫院收治上限（預設否：只統計已後送牌數，不設上限） */
  useCapacity: boolean;
  /** 化災時救護車每趟返場後需除污（預設否） */
  hazmatVehicleDecon: boolean;
  /** 檢傷系統（預設 START 四色） */
  triageSystem: TriageSystem;
  /** 新增車輛的預設人力 */
  defaultEmt2: number;
  defaultEmtp: number;
  /** 通報縣府災害應變中心（EOC）的傷患人數門檻 */
  noticeEocAt: number;
  /** 照片保存天數：案件結束後超過即自動刪除照片與合成照片（D15） */
  photoKeepDays: number;
  /** 再評估提醒（預設關閉：後送官只負責記錄與分配） */
  reassessOn: boolean;
  /** 待送病人再評估間隔（分） */
  reassessMin: { R: number; Y: number; G: number };
}

export interface LogEntry {
  at: number;
  text: string;
  /** 操作者（同意聲明時填寫的真實姓名） */
  by?: string;
}

export interface Incident {
  types: string[];
  location: IncidentLocation | null;
  startAt: number | null;
  settings: Settings;
  log: LogEntry[];
  /** 進階設定最後一次「確認並存檔」的時間與操作者（還沒確認過＝沒有） */
  settingsSaved?: { at: number; by?: string };
  /** 指揮節點時間（如「大隊抵達」） */
  milestones?: Record<string, number>;
  /** 案件結束時間 */
  endAt?: number | null;
  /** 演練測試；false＝真實事件；未設定＝尚未選擇（開始事件前必選） */
  drill?: boolean;
  /** 案件名稱（開始事件前必填，交接時所有人看到同一場事件） */
  name?: string;
  /** 案件日期 YYYY-MM-DD */
  date?: string;
  /** 黑牌暫置區：位置與看守人員 */
  morgue?: { location?: string; guard?: string };
  /**
   * 大量傷病患成立（緊急醫療救護法施行細則第 2 條：達 15 人以上，或預判可能達 15 人以上）。
   * count＝人數達 15 自動成立；predicted＝預判可能達 15 人以上；special＝特殊重大事件經長官同意。
   * estimate＝還沒檢傷時預估的傷患總數（通報用）。
   */
  mci?: { at: number; by: 'count' | 'predicted' | 'special'; approver?: string; estimate?: number };
  /** 119 指揮中心派遣案號（與一站通、派遣系統對應用；TEMSIS eDispatch.T05） */
  caseNo?: string;
  /** 留在現場協助照顧的救護員（從救護車留下，不隨車離開） */
  helpers?: { id: string; fromId: string; fromName: string; kind: CrewKind; at: number }[];
  /** 動線點位：救護車集結區、檢傷區、治療區、裝載區 */
  points?: Partial<Record<PointKind, ScenePoint>>;
  /** 化災：物質、危害範圍與風向（可人工輸入，或由風界 WindLine 帶入；見 docs/HAZMAT-INTEGRATION.md） */
  hazmat?: Hazmat;
  /** 後送官檢核表：手動勾選的項目與時間 */
  checklist?: Record<string, number>;
  /** 預告：還有傷患將救出（第二波），全部救出後清除 */
  expected?: { n: number; R: number; Y: number; at: number; note?: string } | null;
  /** 共同操作人員（可操作的裝置）：分辨同名者；唯讀者看不到 */
  operators?: Operators;
  /** 通報與啟動：衛生局、EOC 等已通報時間與操作者 */
  notices?: Record<string, { at: number; by?: string }>;
}

export interface TravelEntry {
  go: number; // 現場 → 醫院（分鐘；離線為未含時段係數的基準值，即時為已含路況）
  back: number; // 醫院 → 現場
  source: 'online' | 'offline';
  /** 估計路程（公里），用於時段與走路肩判斷 */
  km?: number;
}

export interface TravelState {
  /** 現場 → 各醫院 */
  byHospital: Record<string, TravelEntry>;
  /** 各分隊／支援來源 → 現場（分鐘，即時查詢結果） */
  unitEta?: Record<string, number>;
  /** 查詢時的現場座標（地點變更即重查） */
  forKey?: string;
  updatedAt: number | null;
  source: 'online' | 'offline';
  error?: string;
  /** 查詢中進度（醫院家數） */
  running?: { done: number; total: number; startedAt: number };
  /** 這次沒查到、改用離線估算的醫院 */
  failed?: string[];
  /** 這次沒查到的分隊／支援來源 */
  failedUnits?: string[];
  /** 連續失敗（含部分失敗）次數與最後一次查詢時間：決定何時補查 */
  tries?: number;
  lastTryAt?: number;
}

export const DEFAULT_SETTINGS: Settings = {
  loadMin: 5,
  handoverMin: 15,
  trafficAuto: true,
  trafficFactor: 1.0,
  ambulanceSpeed: 1.5,
  greensPerVehicle: 3,
  redPlusGreen: true,
  yellowPlusGreen: true,
  firstVehicleHold: true,
  groupTransport: false,
  longHaulMin: 35,
  reserveVehicles: 0,
  nightMode: false,
  useCapacity: false,
  hazmatVehicleDecon: false,
  triageSystem: 'START',
  defaultEmt2: 2,
  defaultEmtp: 0,
  photoKeepDays: 30,
  noticeEocAt: 30,
  reassessOn: false,
  reassessMin: { R: 15, Y: 30, G: 60 },
};

export const COLOR_NAME: Record<Color, string> = { R: '紅', Y: '黃', G: '綠', K: '黑' };

export const TRIAGE_NAMES: Record<TriageSystem, Record<Color, string>> = {
  START: COLOR_NAME,
  // D9：黑牌不等於法定死亡，TST 第四類也稱「黑牌」
  TST: { R: 'P1', Y: 'P2', G: 'P3', K: '黑牌' },
};
/** 按鈕副標 */
export const TRIAGE_SUB: Record<TriageSystem, Record<Color, string>> = {
  START: { R: '', Y: '', G: '', K: '' },
  TST: { R: '緊急', Y: '稍緩', G: '輕傷', K: '' },
};
export const TRIAGE_SYSTEM_NAME: Record<TriageSystem, string> = { START: 'START 四色', TST: '十秒檢傷 TST' };

export const RED_CLASSES: { id: RedClass; name: string; en: string }[] = [
  { id: 'A', name: '呼吸道', en: 'Airway' },
  { id: 'B', name: '呼吸', en: 'Breathing' },
  { id: 'C', name: '循環', en: 'Circulation' },
  { id: 'D', name: '意識', en: 'Disability' },
];
/** 紅傷派遣順序：A → B → C → D → 未分類 */
export const RED_CLASS_ORDER: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };

export function patientLabel(color: Color, num: number, redClass: RedClass | undefined, system: TriageSystem): string {
  const name = TRIAGE_NAMES[system][color];
  const sep = system === 'TST' ? '-' : '';
  return `${name}${sep}${num}${color === 'R' && redClass ? `-${redClass}` : ''}`;
}
export const LEVEL_NAME: Record<Level, string> = { heavy: '重度', medium: '中度', general: '一般' };

export const PATIENT_TAGS: { id: PatientTag; name: string }[] = [
  { id: 'peds', name: '兒童' },
  { id: 'minor', name: '未滿18' },
  { id: 'pregnant', name: '孕婦' },
  { id: 'burn', name: '燒傷' },
  { id: 'inhalation', name: '吸入' },
  { id: 'crush', name: '擠壓' },
  { id: 'blast', name: '爆震' },
  { id: 'penetrating', name: '穿刺' },
  { id: 'decontaminated', name: '已除污' },
];

export const VEHICLE_STATUS_NAME: Record<VehicleStatus, string> = {
  enroute: '趕赴中',
  standby: '現場待命',
  transport: '運送中',
  decon: '待除污',
  offline: '離線',
};

/** 今天日期 YYYY-MM-DD（本地時間） */
export function todayStr(now = Date.now()): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 案件設定是否完成：名稱、日期、真實／演練 */
export function caseMissing(inc: { name?: string; date?: string; drill?: boolean }): string[] {
  return [!inc.name?.trim() && '案件名稱', !inc.date && '日期', inc.drill === undefined && '真實事件／演練'].filter(Boolean) as string[];
}

/** 案件標題：【演練】名稱（日期） */
export function caseTitle(inc: { name?: string; date?: string; drill?: boolean }): string {
  if (!inc.name?.trim()) return '';
  return `${inc.drill ? '【演練】' : ''}${inc.name.trim()}${inc.date ? `（${inc.date.replace(/-/g, '/')}）` : ''}`;
}

/** 可用於 3 小時判斷的受傷時間（已知或估計才有） */
export function injuryAtOf(p: { injury?: { kind: string; at?: number } }): number | null {
  return p.injury && p.injury.kind !== 'unknown' && p.injury.at ? p.injury.at : null;
}

/** 醫院收治資訊逾此分鐘未更新視為過期（D6） */
export const HOSPITAL_STALE_MIN = 30;

/** 醫院收治資訊狀態：未聯絡／已確認／過期 */
/** 醫院狀態：三者只會有一個 */
export type HospitalState = 'normal' | 'full' | 'closed';
export const HOSPITAL_STATE_NAME: Record<HospitalState, string> = { normal: '正常', full: '滿載', closed: '關閉' };
export function hospitalState(rt: { strain?: number; bypass?: boolean } | undefined): HospitalState {
  return rt?.bypass ? 'closed' : (rt?.strain ?? 0) === 2 ? 'full' : 'normal';
}

export function hospitalInfoState(rt: { confirmedAt?: number } | undefined, now: number): 'none' | 'ok' | 'stale' {
  if (!rt?.confirmedAt) return 'none';
  return now - rt.confirmedAt > HOSPITAL_STALE_MIN * 60000 ? 'stale' : 'ok';
}

/**
 * 年齡輸入：只收 0–99 的整數或空白，其他一律不收（回傳 null，欄位維持原值）。
 * 不截斷：105 若截成 10，會被當成兒童而影響用藥警示。全形數字視同半形。
 */
export function parseAge(raw: string): string | null {
  const t = raw.normalize('NFKC').trim();
  if (t === '') return '';
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= 99 ? String(n) : null;
}

/** 拍拍尺號碼重複（R2）：回傳與 p 同號碼的其他病人代碼（不分大小寫、忽略空白） */
export function patNoDuplicates(patients: { id: string; label: string; personal?: { patNo?: string } }[], p: { id: string; personal?: { patNo?: string } }): string[] {
  const n = p.personal?.patNo?.trim().toUpperCase();
  if (!n) return [];
  return patients.filter((x) => x.id !== p.id && x.personal?.patNo?.trim().toUpperCase() === n).map((x) => x.label);
}

export type EtaSource = 'online' | 'offline' | 'manual';
export const ETA_SOURCE_NAME: Record<EtaSource, string> = { online: 'Google 路況', offline: '離線估算', manual: '人工修正' };

/** 某醫院車程的來源：有人工修正＞即時查詢＞離線估算 */
export function etaSourceOf(entry: { source?: string } | undefined, adjustMin = 0): EtaSource {
  if (adjustMin) return 'manual';
  return entry?.source === 'online' ? 'online' : 'offline';
}

/** 大量傷病患法定人數（緊急醫療救護法施行細則第 2 條第 3 款） */
export const MCI_LEGAL_COUNT = 15;
export const MCI_BY_NAME: Record<'count' | 'predicted' | 'special', string> = {
  count: `傷病患達 ${MCI_LEGAL_COUNT} 人`,
  predicted: `預判可能達 ${MCI_LEGAL_COUNT} 人以上`,
  special: '特殊重大事件（長官同意）',
};
