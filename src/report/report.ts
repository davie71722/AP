import { googleMapsUrl } from '../data/geo';
import { debriefLines, type TrackSample } from './debrief';
import { hazardText, pointsAtRisk, ZONE_NAME } from '../engine/hazmatZone';
import { computeNotices, noticeLine } from '../engine/notices';
// 回報文字與匯出（規格書 9.5）
import { HOSPITAL_BY_ID, HOSPITALS } from '../data/hospitals';
import { audit } from '../security/consent';
import { entryName, keyFlags } from '../data/trauma';
import { INCIDENT_TYPE_BY_ID } from '../data/incidentTypes';
import { fmtClock } from '../engine/actions';
import { caseTitle, COLOR_NAME, MCI_BY_NAME, CREW_KINDS, CREW_NAME, crewLine, morguePlace, type CrewKind, type CrewMix, injuryText, otherVehicleName, RED_CLASSES, trapText, TRIAGE_NAMES, type HospitalRuntime, type Incident, type Patient, type Vehicle, hazmatText, POINT_KINDS } from '../types';

export function elapsedMin(incident: Incident, now: number): number {
  return incident.startAt ? Math.max(0, Math.floor((now - incident.startAt) / 60000)) : 0;
}

/** 人數核對：總數＝已送＋離開＋待送＋黑（每人只歸一類） */
export function headcount(patients: Patient[]) {
  const black = patients.filter((p) => p.color === 'K').length;
  const live = patients.filter((p) => p.color !== 'K');
  const sent = live.filter((p) => p.status === 'sent').length;
  const left = live.filter((p) => p.status === 'left').length;
  const waiting = live.filter((p) => p.status === 'waiting').length;
  const total = patients.length;
  return { total, sent, left, waiting, black, ok: total === sent + left + waiting + black };
}

/** 人數核對文字：12＝已送 7＋離開 1＋待送 3＋黑 1（沒有的不寫） */
export function headcountText(patients: Patient[], blackName = '黑'): string {
  const h = headcount(patients);
  if (!h.total) return '';
  const parts = [
    h.sent ? `已送 ${h.sent}` : '',
    h.left ? `離開 ${h.left}` : '',
    h.waiting ? `待送 ${h.waiting}` : '',
    h.black ? `${blackName} ${h.black}` : '',
  ].filter(Boolean);
  return `${h.total}＝${parts.join('＋')}${h.ok ? ' ✔' : ' ⚠ 不符'}`;
}

/** 黑牌區：黑 3（待移交 2、已移交 1、死亡確認 1）｜暫置區 X｜看守 Y */
export function morgueText(incident: Incident, patients: Patient[], blackName = '黑'): string {
  const ks = patients.filter((p) => p.color === 'K');
  if (!ks.length) return '';
  const handed = ks.filter((p) => p.policeAt).length;
  const confirmed = ks.filter((p) => p.deathConfirmed).length;
  const wait = ks.length - handed;
  const m = incident.morgue ?? {};
  return [
    `${blackName} ${ks.length}（${[wait ? `待移交 ${wait}` : '', handed ? `已移交 ${handed}` : '', confirmed ? `死亡確認 ${confirmed}` : ''].filter(Boolean).join('、')}）`,
    morguePlace(incident) ? `暫置區 ${morguePlace(incident)}` : '暫置區未指定',
    m.guard?.trim() ? `看守 ${m.guard.trim()}` : '⚠ 無人看守',
  ].join('｜');
}

/** 受困名單：紅1-A 受困中、黃2 14:32 脫困 */
function trappedList(patients: Patient[]): Patient[] {
  return patients.filter((p) => p.trapped || p.extricatedAt);
}

/** 動線點位（回報用）：說明＋Google 地圖連結 */
export function pointItems(incident: Pick<Incident, 'points'>): [string, string][] {
  return POINT_KINDS.filter((k) => incident.points?.[k.id]).map((k) => {
    const pt = incident.points![k.id]!;
    return [k.name, `${pt.note?.trim() ? `${pt.note.trim()} ` : ''}${googleMapsUrl(pt.lat, pt.lng)}`];
  });
}

/** 動線點位分享文字（傳給到場救護車、指揮群組） */
export function pointsShareText(incident: Incident): string {
  const items = pointItems(incident);
  if (!items.length) return '';
  return [
    `${incident.drill ? '【演練】' : ''}【救護車動線】${caseTitle({ ...incident, drill: false })}${incident.location ? `｜${incident.location.label}` : ''}`,
    ...POINT_KINDS.filter((k) => incident.points?.[k.id]).map((k) => {
      const pt = incident.points![k.id]!;
      return `${k.icon} ${k.name}${pt.note?.trim() ? `：${pt.note.trim()}` : ''}\n${googleMapsUrl(pt.lat, pt.lng)}`;
    }),
  ].join('\n');
}

/** 預估抵院時間＋還有幾分鐘；now 為按下分享的當下（沒給就只寫時間） */
export function etaText(arriveAt: number | undefined, now?: number): string {
  if (!arriveAt) return '';
  const left = now === undefined ? null : Math.ceil((arriveAt - now) / 60000);
  return `${fmtClock(arriveAt)}${left === null ? '' : left > 0 ? `（約 ${left} 分後）` : '（應已抵院）'}`;
}

/** 一趟車的「通報醫院」文字（每趟一鍵複製） */
export function hospitalNotice(ps: Patient[], vehicle: Vehicle | undefined, incident: Incident, now?: number): string {
  if (!ps.length) return '';
  const p0 = ps[0];
  const h = p0.hospitalId ? HOSPITAL_BY_ID[p0.hospitalId] : undefined;
  const N = TRIAGE_NAMES[incident.settings.triageSystem ?? 'START'];
  const counts = (['R', 'Y', 'G'] as const)
    .map((c) => [c, ps.filter((p) => p.color === c).length] as const)
    .filter(([, n]) => n > 0)
    .map(([c, n]) => `${N[c]}${/\d$/.test(N[c]) ? ' ' : ''}${n}`)
    .join(' ');
  const types = incident.types.map((t) => INCIDENT_TYPE_BY_ID[t]?.name).filter(Boolean).join('＋');
  const items: [string, string][] = [
    ['案件', caseTitle(incident)],
    ['車號', vehicle?.name ?? (p0.byDuty ? otherVehicleName(p0) : '')],
    ['事件類型', types],
    ['化學物質', hazmatText(incident.hazmat) + (incident.hazmat?.tih ? '（TIH 吸入毒性）' : '')],
    ['危害範圍', hazardText(incident.hazmat)],
    ['地點', incident.location?.label ?? ''],
    ['出發', p0.sentAt ? fmtClock(p0.sentAt) : ''],
    ['預估抵院', etaText(p0.arriveAt, now)],
    ['人數', `${ps.length}（${counts}）`],
  ];
  const lines = [
    `${incident.drill ? '【演練】' : ''}【MCI 後送通報${h ? `｜${h.short}` : ''}】`,
    ...items.filter(([, v]) => v).map(([k, v]) => `• ${k}：${v}`),
    ...ps.map((p) => `• ${p.label}${patTag(p)}${injuryText(p) ? `：${injuryText(p)}` : ''}`),
  ];
  return lines.join('\n');
}

export function buildReport(
  incident: Incident,
  patients: Patient[],
  vehicles: Vehicle[],
  runtime: Record<string, HospitalRuntime>,
  now: number,
): string {
  const N = TRIAGE_NAMES[incident.settings.triageSystem ?? 'START'];
  // TST 名稱以數字結尾（P1），與人數間加空格避免誤讀
  const f = (name: string, n: number) => `${name}${/\d$/.test(name) ? ' ' : ''}${n}`;
  /** 只列出人數 > 0 的顏色 */
  const colors = (pred: (p: Patient) => boolean, cs: readonly ('R' | 'Y' | 'G' | 'K')[] = ['R', 'Y', 'G', 'K']) =>
    cs
      .map((c) => [c, patients.filter((p) => p.color === c && pred(p)).length] as const)
      .filter(([, n]) => n > 0)
      .map(([c, n]) => f(N[c], n))
      .join(' ');
  const join = (xs: (string | number | false | null | undefined)[], sep = '、') => xs.filter(Boolean).join(sep);
  const d = new Date(now);
  const date = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;

  const types = incident.types.map((t) => INCIDENT_TYPE_BY_ID[t]?.name).join('＋');
  const redW = patients.filter((p) => p.color === 'R' && p.status === 'waiting');
  const upgraded = incident.log.filter((l) => l.text.includes('檢傷升級為紅傷')).map((l) => l.text.split('：').pop());
  const vs = (st: Vehicle['status'], name: string) => {
    const n = vehicles.filter((v) => v.status === st && !v.held).length;
    return n ? `${name} ${n}` : '';
  };
  const held = vehicles.filter((v) => v.held).length;
  // 累計到場：所有未離線車輛的隨車人員總和
  const crew = (k: CrewKind) => vehicles.filter((v) => v.status !== 'offline').reduce((n, v) => n + (v[k] ?? 0), 0);
  // 現場現有：只算人還在現場的車（待命、留守），運送中與趕赴中的不算
  const onScene = (k: CrewKind) =>
    vehicles.filter((v) => v.status === 'standby').reduce((n, v) => n + (v[k] ?? 0), 0) + (incident.helpers?.filter((h) => h.kind === k).length ?? 0);

  const crewCount = (count: (k: CrewKind) => number) =>
    join(([['emtp', 'EMTP'], ['emt2', 'EMT-2'], ['aux', CREW_NAME.aux], ['unk', CREW_NAME.unk]] as [CrewKind, string][]).map(([k, n]) => (count(k) ? `${n} ${count(k)}` : '')));

  const perHospital = HOSPITALS.map((h) => {
    const sent = patients.filter((p) => p.status === 'sent' && p.hospitalId === h.id);
    if (!sent.length) return null;
    return `${h.short} ${colors((p) => p.status === 'sent' && p.hospitalId === h.id, ['R', 'Y', 'G'])}`;
  }).filter(Boolean);
  const full = HOSPITALS.filter((h) => (runtime[h.id]?.strain ?? 0) === 2 && !runtime[h.id]?.bypass).map((h) => h.short);
  const closed = HOSPITALS.filter((h) => runtime[h.id]?.bypass).map((h) => h.short);
  const self = HOSPITALS.filter((h) => {
    const s = runtime[h.id]?.selfPresented;
    return s && s.R + s.Y + s.G > 0;
  }).map((h) => {
    const s = runtime[h.id].selfPresented;
    return `${h.short} ${join([s.R && f(N.R, s.R), s.Y && f(N.Y, s.Y), s.G && f(N.G, s.G)], ' ')}`;
  });

  const items: [string, string][] = [
    ['案件', caseTitle(incident)],
    ['119 案號', incident.caseNo?.trim() ?? ''],
    ['回報時間', `${date} ${fmtClock(now)}`],
    ['事件經過', incident.startAt ? `${elapsedMin(incident, now)} 分（${fmtClock(incident.startAt)} 開始）` : ''],
    ['事件類型', types],
    ['化學物質', hazmatText(incident.hazmat) + (incident.hazmat?.tih ? '（TIH 吸入毒性）' : '')],
    ['危害範圍', hazardText(incident.hazmat)],
    ['地點', incident.location?.label ?? ''],
    ...pointItems(incident),
    ...(pointsAtRisk(incident).length ? ([['⚠ 動線點位', pointsAtRisk(incident).map((r) => `${r.name}位於${ZONE_NAME[r.zone]}內`).join('、')]] as [string, string][]) : []),
    ['大隊抵達', incident.milestones?.['大隊抵達'] ? fmtClock(incident.milestones['大隊抵達']) : ''],
    ['傷患總數', patients.length ? `${patients.length}（${colors(() => true)}）` : ''],
    ['人數核對', headcountText(patients, N.K)],
    ['預告傷患', incident.expected ? `還有 ${incident.expected.n} 名將救出${incident.expected.R || incident.expected.Y ? `（紅 ${incident.expected.R}、黃 ${incident.expected.Y}）` : ''}` : ''],
    ['大量傷病患', incident.mci ? `${fmtClock(incident.mci.at)} 成立（${MCI_BY_NAME[incident.mci.by]}${incident.mci.estimate ? `，預估 ${incident.mci.estimate} 人` : ''}）` : ''],
    ['通報指揮官', noticeLine(computeNotices(incident, patients, runtime, false), fmtClock)],
    ['黑牌區', morgueText(incident, patients, N.K)],
    ['受困中', join(patients.filter((p) => p.trapped).map((p) => p.label))],
    ['已後送', colors((p) => p.status === 'sent', ['R', 'Y', 'G'])],
    ['待後送', colors((p) => p.status === 'waiting', ['R', 'Y', 'G'])],
    [`待送${N.R}分類`, join(RED_CLASSES.map((rc) => { const n = redW.filter((p) => p.redClass === rc.id).length; return n ? `${rc.id}${n}` : ''; }), ' ')],
    ['檢傷升級為紅傷', upgraded.length ? `${upgraded.length} 位（${upgraded.join('、')}）` : ''],
    ['其他車輛', String(patients.filter((p) => p.byDuty).length || '')],
    ['自行離開', String(patients.filter((p) => p.status === 'left').length || '')],
    ['車輛', join([vs('standby', '現場待命'), held ? `留守 ${held}` : '', vs('transport', '運送中'), vs('enroute', '趕赴中'), vs('decon', '待除污')])],
    ['現場現有人力', crewCount(onScene) || '0'],
    ['累計到場人力', crewCount(crew)],
    ['各院收治', perHospital.join('；')],
    ['滿載醫院', full.join('、')],
    ['關閉醫院', closed.join('、')],
    ['自行到院', self.join('；')],
  ];
  return [`${incident.drill ? '【演練】' : ''}【新竹縣MCI後送回報】`, ...items.filter(([, v]) => v).map(([k, v]) => `• ${k}：${v}`)].join('\n');
}

/** 拍拍尺號碼（發車分享、通報醫院用；個案備註其他欄位不分享） */
export function patTag(p: Patient): string {
  const n = p.personal?.patNo?.trim();
  return n ? `（拍拍尺 ${n}）` : '';
}

/** 精簡傷勢處置：受困、傷勢名稱；關鍵處置（止血帶時間、插管、藥物…）。註解 */
export function briefInjury(p: Patient): string {
  const parts = [trapText(p), ...(p.trauma ?? []).map(entryName)].filter(Boolean);
  const flags = keyFlags(p.trauma);
  let s = parts.join('、');
  if (flags.length) s += `${s ? '；' : ''}${flags.join('、')}`;
  if (p.note?.trim()) s += `${s ? '。' : ''}${p.note.trim()}`;
  return s;
}

/** 這一趟的隨車人力：以出發當下為準；舊資料或尚未出發時用車上目前的 */
export function tripCrew(p: Patient, vehicles: Vehicle[]): CrewMix | undefined {
  if (!p.vehicleId) return undefined;
  return p.crewSent ?? vehicles.find((v) => v.id === p.vehicleId);
}

/** 各趟隨車人力合計：同一台車跑多趟只算一次（以最後一趟為準） */
export function crewSumLine(ps: Patient[], vehicles: Vehicle[]): string {
  const last = new Map<string, Patient>();
  for (const p of [...ps].sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0))) if (p.vehicleId) last.set(p.vehicleId, p);
  const sum: CrewMix = {};
  for (const p of last.values()) for (const k of CREW_KINDS) sum[k] = (sum[k] ?? 0) + (tripCrew(p, vehicles)?.[k] ?? 0);
  return crewLine(sum);
}

/** 車號後面的人力：（TP×1、T2×1、義消/役男×1）；沒登錄就不寫 */
function crewTag(p: Patient, vehicles: Vehicle[]): string {
  const t = crewLine(tripCrew(p, vehicles));
  return t ? `（${t}）` : '';
}

/** 確認發車後分享（LINE）：車輛、醫院、ETA、每位傷患的檢傷與精簡傷勢 */
export function dispatchShareText(ps: Patient[], vehicles: Vehicle[], incident?: Pick<Incident, 'name' | 'date' | 'drill'> & Partial<Pick<Incident, 'hazmat'>>, now?: number): string {
  if (!ps.length) return '';
  const p0 = ps[0];
  const v = p0.vehicleId ? vehicles.find((x) => x.id === p0.vehicleId)?.name : p0.byDuty ? otherVehicleName(p0) : '';
  const h = p0.hospitalId ? HOSPITAL_BY_ID[p0.hospitalId]?.short : '未定醫院';
  const name = incident?.name?.trim();
  const head = `${incident?.drill ? '【演練】' : ''}【發車】${name ? `${name}｜` : ''}${v ?? ''}${crewTag(p0, vehicles)} ➔ ${h}${p0.arriveAt ? `｜ETA ${etaText(p0.arriveAt, now)}` : ''}${p0.sentAt ? `（${fmtClock(p0.sentAt)} 出發）` : ''}`;
  const hz = hazmatText(incident?.hazmat);
  return [head, ...(hz ? [`• 化學物質：${hz}${incident?.hazmat?.tih ? '（TIH 吸入毒性）' : ''}`] : []), ...ps.map((p) => `• ${p.label}${patTag(p)}${briefInjury(p) ? `：${briefInjury(p)}` : ''}`)].join('\n');
}

/** 多趟一起分享：案件與化災只寫一次，逐趟列出車、醫院、時間、傷患（不含姓名、電話） */
export function tripsShareText(trips: Patient[][], vehicles: Vehicle[], incident: Incident, now?: number): string {
  const list = trips.filter((ps) => ps.length);
  if (!list.length) return '';
  if (list.length === 1) return dispatchShareText(list[0], vehicles, incident, now);
  const N = TRIAGE_NAMES[incident.settings.triageSystem ?? 'START'];
  const all = list.flat();
  const counts = (['R', 'Y', 'G', 'K'] as const)
    .map((c) => [c, all.filter((p) => p.color === c).length] as const)
    .filter(([, n]) => n > 0)
    .map(([c, n]) => `${N[c]}${/\d$/.test(N[c]) ? ' ' : ''}${n}`)
    .join(' ');
  const hz = hazmatText(incident.hazmat);
  const name = incident.name?.trim();
  return [
    `${incident.drill ? '【演練】' : ''}【後送彙整】${name ? `${name}｜` : ''}${list.length} 趟 ${all.length} 人（${counts}）`,
    ...(crewSumLine(all, vehicles) ? [`• 隨車人力合計：${crewSumLine(all, vehicles)}`] : []),
    ...(hz ? [`• 化學物質：${hz}${incident.hazmat?.tih ? '（TIH 吸入毒性）' : ''}`] : []),
    ...list.flatMap((ps, i) => {
      const p0 = ps[0];
      const v = p0.vehicleId ? vehicles.find((x) => x.id === p0.vehicleId)?.name : p0.byDuty ? otherVehicleName(p0) : '';
      const h = p0.hospitalId ? HOSPITAL_BY_ID[p0.hospitalId]?.short : '未定醫院';
      return [
        `${i + 1}. ${v ?? ''}${crewTag(p0, vehicles)} ➔ ${h}${p0.sentAt ? `｜${fmtClock(p0.sentAt)} 出發` : ''}${p0.arriveAt ? `｜ETA ${etaText(p0.arriveAt, now)}` : ''}`,
        ...ps.map((p) => `• ${p.label}${patTag(p)}${briefInjury(p) ? `：${briefInjury(p)}` : ''}`),
      ];
    }),
  ].join('\n');
}

/** 合成照片下方的病人資訊 */
export interface PhotoPanel {
  /** 牌色：R Y G K */
  color: string;
  /** 色塊文字，如「紅牌 紅1-C」 */
  badge: string;
  /** 色塊右側，如「男｜35 歲」 */
  side: string;
  /** 其餘資訊列（標籤、內容） */
  rows: [string, string][];
}

/** 合成照片資訊：牌色、性別、年齡、拍拍尺、醫院、送醫時間、車輛、傷勢（不含姓名、電話） */
export function photoPanel(p: Patient, vehicles: Vehicle[], incident?: Pick<Incident, 'name' | 'date' | 'drill'>): PhotoPanel {
  const per = p.personal ?? {};
  const v = p.vehicleId ? vehicles.find((x) => x.id === p.vehicleId)?.name : p.byDuty ? otherVehicleName(p) : '';
  const h = p.hospitalId ? HOSPITAL_BY_ID[p.hospitalId]?.short : '';
  const sent = p.status === 'sent';
  const time = sent ? [p.sentAt && `出發 ${fmtClock(p.sentAt)}`, p.arriveAt && `ETA ${fmtClock(p.arriveAt)}`].filter(Boolean).join('｜') : '';
  const rows: [string, string][] = [
    ...(incident && caseTitle(incident) ? [['案件', caseTitle(incident)] as [string, string]] : []),
    ['拍拍尺', per.patNo?.trim() || '—'],
    ['醫院', sent ? h || '未定醫院' : '尚未送醫'],
    ['送醫時間', time || '—'],
  ];
  if (sent && v) rows.push(['車輛', v]);
  const inj = briefInjury(p);
  if (inj) rows.push(['傷勢', inj]);
  if (per.photo2Note?.trim()) rows.push(['照片二', per.photo2Note.trim()]);
  return {
    color: p.color,
    badge: `${incident?.drill ? '演練｜' : ''}${COLOR_NAME[p.color]}牌 ${p.label}`,
    side: [per.sex, per.age?.trim() && `${per.age.trim()} 歲`].filter(Boolean).join('｜') || '性別年齡未填',
    rows,
  };
}

/**
 * 後送病患傷情初步報告：每位已後送病人的拍拍尺、醫院、後送時間、由誰後送（含隨車人力）與傷情（依出發時間）。
 * 只寫傷情，不寫處置。唯讀者（view）看不到拍拍尺與傷情，也不提示「未掃」。
 */
export function buildTransportReport(patients: Patient[], vehicles: Vehicle[], view = false): string {
  const sent = patients
    .filter((p) => p.status === 'sent')
    .sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0) || a.seq - b.seq);
  if (!sent.length) return '';
  const lines = sent.map((p) => {
    const h = p.hospitalId ? HOSPITAL_BY_ID[p.hospitalId]?.short : '';
    const v = p.vehicleId ? vehicles.find((x) => x.id === p.vehicleId) : undefined;
    const by = v ? `${v.name}${crewTag(p, vehicles)}` : p.byDuty ? otherVehicleName(p) : '—';
    const inj = injuryText(p, false);
    const no = p.personal?.patNo?.trim();
    // 黑牌不使用拍拍尺，沒有就不提示
    const tag = no ? `｜拍拍尺 ${no}` : view || p.color === 'K' ? '' : '｜拍拍尺未掃';
    return `• ${p.label}${tag}｜${h || '未定醫院'}｜${p.sentAt ? fmtClock(p.sentAt) : '—'} ${by}後送${inj ? `｜${inj}` : ''}`;
  });
  const sum = crewSumLine(sent, vehicles);
  return ['【後送病患傷情初步報告】', ...(sum ? [`隨車人力合計：${sum}`] : []), ...lines].join('\n');
}

/** 案件結束：統整戰況（條列，沒有的不寫），可複製 */
export function buildSummary(
  incident: Incident,
  patients: Patient[],
  vehicles: Vehicle[],
  runtime: Record<string, HospitalRuntime>,
  now: number,
  /** 事後檢討時間軸取樣（有就附數據） */
  track?: TrackSample[],
): string {
  const N = TRIAGE_NAMES[incident.settings.triageSystem ?? 'START'];
  const f = (name: string, n: number) => `${n}${/\d$/.test(name) ? ' ' : ''}${name}`;
  const colors = (ps: Patient[], cs: readonly ('R' | 'Y' | 'G' | 'K')[] = ['R', 'Y', 'G', 'K']) =>
    cs
      .map((c) => [c, ps.filter((p) => p.color === c).length] as const)
      .filter(([, n]) => n > 0)
      .map(([c, n]) => f(N[c], n))
      .join(' ');
  const end = incident.endAt ?? now;
  const d = new Date(end);
  const date = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  const order = (p: Patient) => ({ R: 0, Y: 1, G: 2, K: 3 })[p.color] * 1000 + p.num;
  const sorted = [...patients].sort((a, b) => order(a) - order(b));
  const sent = sorted.filter((p) => p.status === 'sent');
  const byAmb = sent.filter((p) => !p.byDuty);
  const byDuty = sent.filter((p) => p.byDuty);
  const left = sorted.filter((p) => p.status === 'left');
  const waiting = sorted.filter((p) => p.status === 'waiting' && p.color !== 'K');
  const black = sorted.filter((p) => p.color === 'K');
  const departs = [...new Set(byAmb.map((p) => p.sentAt!).filter(Boolean))].sort((a, b) => a - b);
  const mins = incident.startAt ? Math.max(0, Math.round((end - incident.startAt) / 60000)) : 0;
  const upgraded = incident.log.filter((l) => l.text.includes('檢傷升級為紅傷')).map((l) => l.text.split('：').pop());

  const timeline = [
    incident.startAt ? `開始 ${fmtClock(incident.startAt)}` : '',
    incident.milestones?.['大隊抵達'] ? `大隊抵達 ${fmtClock(incident.milestones['大隊抵達'])}` : '',
    departs.length ? `首車出發 ${fmtClock(departs[0])}` : '',
    departs.length > 1 ? `末車出發 ${fmtClock(departs[departs.length - 1])}` : '',
    incident.endAt ? `結束 ${fmtClock(incident.endAt)}` : '',
  ].filter(Boolean);

  const perHospital = HOSPITALS.map((h) => {
    const ps = sent.filter((p) => p.hospitalId === h.id);
    return ps.length ? `${h.short} ${colors(ps, ['R', 'Y', 'G'])}（${ps.map((p) => p.label).join('、')}）` : '';
  }).filter(Boolean);
  const trips = vehicles
    .filter((v) => v.trips > 0)
    .map((v) => `${v.name} ${v.trips}趟`);
  const full = HOSPITALS.filter((h) => (runtime[h.id]?.strain ?? 0) === 2 && !runtime[h.id]?.bypass).map((h) => h.short);
  const closed = HOSPITALS.filter((h) => runtime[h.id]?.bypass).map((h) => h.short);

  const items: [string, string][] = [
    ['案件', caseTitle(incident)],
    [incident.endAt ? '結束時間' : '統計時間', `${date} ${fmtClock(end)}`],
    ['事件類型', incident.types.map((t) => INCIDENT_TYPE_BY_ID[t]?.name).join('＋')],
    ['化學物質', hazmatText(incident.hazmat) + (incident.hazmat?.tih ? '（TIH 吸入毒性）' : '')],
    ['危害範圍', hazardText(incident.hazmat)],
    ['地點', incident.location?.label ?? ''],
    ['時間軸', `${timeline.join('、')}${mins ? `（歷時 ${mins} 分）` : ''}`],
    ['傷患總數', patients.length ? `${patients.length}（${colors(patients)}）` : ''],
    ['人數核對', headcountText(patients, N.K)],
    ['受困', (() => { const t = trappedList(sorted); return t.length ? `${t.length}（${t.map((p) => `${p.label} ${trapText(p).replace(/^受困，/, '')}`).join('、')}）` : ''; })()],
    ['救護車後送', byAmb.length ? `${byAmb.length}（${colors(byAmb, ['R', 'Y', 'G'])}）` : ''],
    ['其他車輛', byDuty.length ? `${byDuty.length}（${byDuty.map((p) => `${p.label} ${otherVehicleName(p)}`).join('、')}）` : ''],
    ['自行離開', left.length ? `${left.length}（${left.map((p) => p.label).join('、')}）` : ''],
    ['未後送', waiting.length ? `${waiting.length}（${waiting.map((p) => p.label).join('、')}）` : ''],
    [N.K, black.length ? `${black.length}（${black.map((p) => `${p.label}${p.policeAt ? ` ${fmtClock(p.policeAt)} 移交${p.handoverTo ?? '警方'}` : ' 待移交'}${p.deathConfirmed ? '・死亡已確認' : ''}`).join('、')}）` : ''],
    ['黑牌暫置區', black.length ? [morguePlace(incident), incident.morgue?.guard?.trim() && `看守 ${incident.morgue.guard.trim()}`].filter(Boolean).join('｜') : ''],
    ['檢傷升級為紅傷', upgraded.length ? `${upgraded.length} 位（${upgraded.join('、')}）` : ''],
    ['各院收治', perHospital.join('；')],
    ['救護車', trips.length ? `${trips.length} 台、共 ${vehicles.reduce((n, v) => n + v.trips, 0)} 趟（${trips.join('、')}）` : ''],
    ['滿載醫院', full.join('、')],
    ['關閉醫院', closed.join('、')],
  ];
  const lines = [`${incident.drill ? '【演練】' : ''}【新竹縣MCI案件總結】`, ...items.filter(([, v]) => v).map(([k, v]) => `• ${k}：${v}`)];

  // 傷患明細：代碼｜車輛 出發時間 ➔ 醫院｜交接註解
  const detail = sorted
    .filter((p) => p.color !== 'K' || injuryText(p))
    .map((p) => {
      const v = p.vehicleId ? vehicles.find((x) => x.id === p.vehicleId)?.name : p.byDuty ? otherVehicleName(p) : '';
      const h = p.hospitalId ? HOSPITAL_BY_ID[p.hospitalId]?.short : '';
      const where =
        p.status === 'sent' ? `${v ?? ''}${p.sentAt ? ` ${fmtClock(p.sentAt)}` : ''} ➔ ${h || '未定'}` : p.status === 'left' ? '自行離開' : '未後送';
      const inj = injuryText(p);
      return `${p.label}｜${where}${inj ? `｜${inj}` : ''}`;
    });
  if (detail.length) lines.push('', '【傷患明細】', ...detail);
  // 事後檢討數據：註明 AI 系統自動產生與計算，僅供參考，只列數據
  lines.push('', ...debriefLines(track ?? [], patients, end));
  return lines.join('\n');
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 案件經過：排除標籤變動、車程查詢等系統內部紀錄 */
export function caseLog(incident: Incident) {
  return incident.log.filter((l) => !/(加|移除)標籤：|^即時車程查詢完成/.test(l.text));
}

export function logToCsv(incident: Incident): string {
  const rows = [['時間', '案件經過', '操作者'], ...caseLog(incident).map((l) => [new Date(l.at).toLocaleString('zh-TW'), l.text, l.by ?? ''])];
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

export function patientsToCsv(patients: Patient[], vehicles: Vehicle[] = []): string {
  const rows = [
    ['代碼', '原代碼', '顏色', '狀態', '醫院', '車輛', '出發時間', '傷勢', '姓名', '年齡', '性別', '電話', '拍拍尺號碼'],
    ...patients.map((p) => [
      p.label,
      p.prevLabels.join('→'),
      p.color,
      p.status === 'sent' ? '已送出' : p.status === 'left' ? '自行離開' : '待送',
      p.hospitalId ? HOSPITAL_BY_ID[p.hospitalId]?.short : '',
      (p.vehicleId && vehicles.find((v) => v.id === p.vehicleId)?.name) || (p.byDuty ? otherVehicleName(p) : ''),
      p.sentAt ? new Date(p.sentAt).toLocaleString('zh-TW') : '',
      injuryText(p),
      p.personal?.name ?? '',
      p.personal?.age ?? '',
      p.personal?.sex ?? '',
      p.personal?.phone ?? '',
      p.personal?.patNo ?? '',
    ]),
  ];
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

export function download(filename: string, content: string, type: string) {
  audit('匯出檔案', filename);
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 紙本後送清冊（R7）：每位病人一列，依紅黃綠黑與流水號排序 */
export function manifestRows(patients: Patient[], vehicles: Vehicle[]): string[][] {
  const order = (p: Patient) => ({ R: 0, Y: 1, G: 2, K: 3 })[p.color] * 1000 + p.num;
  return [...patients]
    .sort((a, b) => order(a) - order(b))
    .map((p) => [
      p.label,
      COLOR_NAME[p.color],
      p.personal?.patNo?.trim() ?? '',
      p.status === 'sent' ? '已送' : p.status === 'left' ? '自行離開' : p.color === 'K' ? (p.policeAt ? `已移交${p.handoverTo ?? '警方'}` : '待移交') : '待送',
      (p.vehicleId && vehicles.find((v) => v.id === p.vehicleId)?.name) || (p.byDuty ? otherVehicleName(p) : ''),
      p.hospitalId ? HOSPITAL_BY_ID[p.hospitalId]?.short ?? '' : '',
      p.sentAt ? fmtClock(p.sentAt) : '',
    ]);
}

/**
 * 事後檢討：紅傷從檢傷到出發的現場等待時間（受困時間不計入，從脫困起算）。
 * 例：平均 6 分、最久 14 分（紅3-C）；仍在現場者算到統計時間。
 */
export function redWaitText(patients: Patient[], end: number): string {
  const reds = patients.filter((p) => p.color === 'R' && p.status !== 'left');
  if (!reds.length) return '';
  const waits = reds.map((p) => {
    const from = p.extricatedAt ?? p.history[0]?.at ?? end;
    const to = p.status === 'sent' && p.sentAt ? p.sentAt : end;
    return { p, min: Math.max(0, Math.round((to - from) / 60000)) };
  });
  const avg = Math.round(waits.reduce((n, w) => n + w.min, 0) / waits.length);
  const max = waits.reduce((a, b) => (b.min > a.min ? b : a));
  const still = waits.filter((w) => w.p.status === 'waiting').length;
  return `平均 ${avg} 分、最久 ${max.min} 分（${max.p.label}）${still ? `｜仍在現場 ${still} 位` : ''}`;
}
