// 一站通（緊急救護管理系統／檢傷追蹤系統）匯入匯出。
// 欄位依消防署「緊急救護管理系統資料字典」TEMSIS Data Dictionary Version 1.2（110/8/23 消署護字第1100700203號函）。
// 目前沒有公開的即時介接規格，這裡只做「檔案／貼上」的匯入匯出；介接設計見 docs/ONESTOP-INTEGRATION.md。
// 個資：姓名、電話、身分證一律不匯出也不匯入。
import { HOSPITAL_BY_ID } from '../data/hospitals';
import { FIRE_UNITS, SUPPORT_SOURCES } from '../data/places';
import { patNoFromQr } from '../components/qr';
import { crewLine, injuryText, otherVehicleName, parseAge, type Color, type Incident, type Patient, type Vehicle } from '../types';

export const EXCHANGE_FORMAT = 'hsinchu-mci-exchange';
export const EXCHANGE_VERSION = 1;
export const TEMSIS_VERSION = '1.2';
/** TEMSIS 區域代碼：新竹縣 */
const AREA_HSINCHU = '101008';

const COLOR_TEXT: Record<Color, string> = { R: '紅', Y: '黃', G: '綠', K: '黑' };
const COLOR_RANK: Record<Color, number> = { K: 0, R: 1, Y: 2, G: 3 };

/** TEMSIS 時間格式：2016-07-04T20:36:35+08:00 */
export function temsisTime(t?: number): string {
  if (!t) return '';
  return new Date(t + 8 * 3600000).toISOString().slice(0, 19) + '+08:00';
}

// ---------- 匯出 ----------

interface ExportRow {
  p: Patient;
  vehicle: string;
  crew: string;
  hospital: string;
  nhiCode: string;
  sceneText: string;
}

const statusText = (p: Patient) => (p.status === 'sent' ? '已送出' : p.status === 'left' ? '自行離開' : '待送');

function rowOf(p: Patient, vehicles: Vehicle[]): ExportRow {
  const h = p.status === 'sent' && p.hospitalId ? HOSPITAL_BY_ID[p.hospitalId] : undefined;
  const v = p.status === 'sent' && p.vehicleId ? vehicles.find((x) => x.id === p.vehicleId) : undefined;
  return {
    p,
    vehicle: v?.name ?? (p.status === 'sent' && p.byDuty ? otherVehicleName(p) : ''),
    crew: v ? crewLine(p.crewSent ?? v) : '',
    hospital: h?.name ?? '',
    nhiCode: h?.nhiCode ?? '',
    sceneText: COLOR_TEXT[p.color],
  };
}

/** 依出發時間、再依牌色排序：抄錄時一台車一台車看 */
function ordered(patients: Patient[]): Patient[] {
  return [...patients].sort(
    (a, b) => (a.sentAt ?? Infinity) - (b.sentAt ?? Infinity) || COLOR_RANK[a.color] - COLOR_RANK[b.color] || a.num - b.num,
  );
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 自由輸入的文字若以 = + - @ 開頭，Excel 會當公式執行：前面補一個單引號 */
const plain = (s: string) => (/^[=+\-@]/.test(s) ? `'${s}` : s);

/** 欄名後面附 TEMSIS 項目編碼，廠商對照用；沒有對應項目的（檢傷顏色、拍拍尺）不附 */
export function onestopCsv(incident: Incident, patients: Patient[], vehicles: Vehicle[]): string {
  const head = [
    '拍拍尺號碼', '檢傷顏色', '本系統代碼', '狀態',
    '指派案號 eDispatch.T05', '是否為大傷事件 eScene.T05', '發生地點 eScene.T01',
    '出勤車輛代號 eResponse.T03', '隨車人員', '離開現場時間 eTimes.T06', '預估到院時間',
    '送醫地點 eDisposition.T01', '醫事機構代碼 eDisposition.T02',
    '性別 ePatient.T03', '年齡 ePatient.T04', '傷勢 Narrative.T01',
  ];
  const rows = ordered(patients).map((p) => {
    const r = rowOf(p, vehicles);
    return [
      plain(p.personal?.patNo?.trim() ?? ''), r.sceneText, p.label, statusText(p),
      plain(incident.caseNo?.trim() ?? ''), incident.mci ? '是' : '否', plain(incident.location?.label ?? ''),
      r.vehicle, r.crew, temsisTime(p.status === 'sent' ? p.sentAt : undefined), temsisTime(p.status === 'sent' ? p.arriveAt : undefined),
      // 代碼開頭有 0：用 ="…" 讓 Excel 保留，不會變成 933050018
      r.hospital, r.nhiCode ? `="${r.nhiCode}"` : '',
      p.personal?.sex ?? '', p.personal?.age ?? '', plain(injuryText(p, false)),
    ];
  });
  return '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

export interface ExchangePatient {
  /** 拍拍尺／傷票號碼：兩邊系統對應同一位傷患的依據（TEMSIS 1.2 沒有這個欄位） */
  tagNo: string;
  /** 現場檢傷顏色 R/Y/G/K（TEMSIS 1.2 的現場檢傷分級是五級、尚未定案） */
  sceneColor: Color;
  label?: string;
  status?: 'waiting' | 'sent' | 'left';
  patientGender?: string;
  patientAge?: number;
  patientAgeUnit?: string;
  isPossibleTrauma?: string;
  narrative?: string;
  EMSUnit?: string;
  leaveSceneDateTime?: string;
  estimatedArrivalDateTime?: string;
  destinationLocation?: string;
  destinationId?: string;
  patientDisposition?: string;
}

/** 交換檔（JSON）：欄名用 TEMSIS Tag、值用 TEMSIS 代碼；給廠商介接測試用，也能再匯入 */
export function onestopJson(incident: Incident, patients: Patient[], vehicles: Vehicle[], now = Date.now()) {
  return {
    format: EXCHANGE_FORMAT,
    version: EXCHANGE_VERSION,
    TEMSISVersion: TEMSIS_VERSION,
    exportedAt: temsisTime(now),
    drill: incident.drill !== false,
    incident: {
      dispatchCaseID: incident.caseNo?.trim() || null,
      area: AREA_HSINCHU,
      isMCI: incident.mci ? '108002' : '108001',
      estimatedPatients: incident.mci?.estimate ?? null,
      sceneLocation: incident.location?.label ?? null,
      sceneGPSLocation: incident.location ? `${incident.location.lat},${incident.location.lng}` : null,
    },
    vehicles: vehicles.map((v) => ({ EMSUnit: v.name, status: v.status, crew: { EMTP: v.emtp ?? 0, EMT2: v.emt2 ?? 0, volunteer: v.aux ?? 0, unknown: v.unk ?? 0 } })),
    patients: ordered(patients).map((p): ExchangePatient => {
      const r = rowOf(p, vehicles);
      const sent = p.status === 'sent';
      const age = parseAge(p.personal?.age ?? '');
      return {
        tagNo: p.personal?.patNo?.trim() ?? '',
        sceneColor: p.color,
        label: p.label,
        status: p.status,
        ...(p.personal?.sex ? { patientGender: p.personal.sex === '男' ? '106001' : '106002' } : {}),
        ...(age ? { patientAge: Number(age), patientAgeUnit: '107001' } : {}),
        ...(p.trauma?.length || p.wounds?.length ? { isPossibleTrauma: '109002' } : {}),
        ...(injuryText(p, false) ? { narrative: injuryText(p, false) } : {}),
        ...(sent
          ? {
              EMSUnit: r.vehicle,
              leaveSceneDateTime: temsisTime(p.sentAt),
              // 預估值，不能當作 eTimes.T07 送達醫院時間
              ...(p.arriveAt ? { estimatedArrivalDateTime: temsisTime(p.arriveAt) } : {}),
              destinationLocation: r.hospital,
              destinationId: r.nhiCode,
              patientDisposition: '128001',
            }
          : {}),
      };
    }),
  };
}

/** 抄錄單：一趟一段，填一站通時照著看（不含姓名、電話、年齡性別、處置） */
export function onestopSheet(incident: Incident, patients: Patient[], vehicles: Vehicle[]): string {
  const hm = (t?: number) => temsisTime(t).slice(11, 16);
  const trips = new Map<string, Patient[]>();
  for (const p of ordered(patients.filter((x) => x.status === 'sent'))) {
    const k = `${p.vehicleId ?? p.byKind ?? 'other'}|${p.sentAt}|${p.hospitalId}`;
    trips.set(k, [...(trips.get(k) ?? []), p]);
  }
  const one = (p: Patient) =>
    `• ${p.personal?.patNo?.trim() ? `拍拍尺 ${p.personal.patNo.trim()}` : '⚠ 沒有拍拍尺號碼'}｜${COLOR_TEXT[p.color]}（${p.label}）${injuryText(p, false) ? `｜${injuryText(p, false)}` : ''}`;
  const lines = [
    `${incident.drill === false ? '' : '【演練】'}【一站通抄錄單】${incident.name?.trim() ?? ''}`,
    `119 案號：${incident.caseNo?.trim() || '未填'}｜大傷事件：${incident.mci ? '是' : '否'}`,
    incident.location?.label ? `地點：${incident.location.label}` : '',
    ...[...trips.values()].flatMap((ps) => {
      const r = rowOf(ps[0], vehicles);
      return ['', `${r.vehicle}｜離開現場 ${hm(ps[0].sentAt)}`, `➔ ${r.hospital}（醫事機構代碼 ${r.nhiCode || '無'}）`, ...ps.map(one)];
    }),
  ];
  const wait = ordered(patients.filter((p) => p.status === 'waiting'));
  if (wait.length) lines.push('', `還沒送出 ${wait.length} 位`, ...wait.map(one));
  return lines.filter((l, i) => l !== '' || i > 2).join('\n');
}

// ---------- 匯入 ----------

export interface ImportRow {
  line: number;
  tagNo: string;
  color: Color | null;
  sex?: '男' | '女';
  age?: string;
  note?: string;
}

export interface ParsedImport {
  rows: ImportRow[];
  /** 車輛代號（可辨識的分隊＋車號） */
  vehicles: string[];
  caseNo?: string;
  /** 看不懂或缺資料而略過的列 */
  skipped: { line: number; text: string; reason: string }[];
  /** 有欄位但刻意不匯入（姓名、電話、送醫資料） */
  ignored: string[];
}

const norm = (s: string) => s.normalize('NFKC').replace(/[\s_\-（）()／/：:]/g, '').toLowerCase();

type Field = 'tagNo' | 'color' | 'sex' | 'age' | 'note' | 'vehicle' | 'caseNo' | 'private' | 'trip' | 'skip';
/** 欄名對照：中文常見寫法、TEMSIS Tag、TEMSIS 項目編碼 */
const HEADERS: [Field, RegExp][] = [
  ['private', /姓名|patientname|epatient\.t01|身分證|patientid$|epatient\.t02|電話|手機|phone|生日|出生|住址|birth/],
  ['skip', /本系統代碼|^label$|^狀態$|^status$|隨車人員|時間|datetime|大傷事件|ismci|發生地點|scenelocation|年齡單位|ageunit/],
  ['trip', /送醫|送往|醫院|醫事機構|destination|edisposition/],
  ['tagNo', /拍拍尺|傷票|檢傷卡|檢傷環|手環|腕帶|卡號|^tag|tagno|^qr/],
  ['caseNo', /案號|dispatchcaseid|edispatch\.t05/],
  ['color', /檢傷|顏色|級別|分級|傷勢等級|triage|scenecolor|^color$/],
  ['sex', /性別|gender|epatient\.t03|^sex$/],
  ['age', /年齡|patientage|epatient\.t04|^age$/],
  ['vehicle', /車輛|車號|救護車|emsunit|eresponse\.t03/],
  ['note', /傷勢|傷情|主訴|特徵|備註|補述|narrative|complaint|^note$/],
];
function fieldOf(h: string): Field | null {
  const t = norm(h);
  if (!t) return null;
  return HEADERS.find(([, re]) => re.test(t))?.[0] ?? null;
}

/** 檢傷顏色：只認顏色字樣。數字級數（1、2、3）在五級檢傷和 START 意義不同，不猜 */
export function parseColor(raw: string): Color | null {
  const t = norm(raw);
  if (/^(紅|紅色|紅傷|紅牌|紅單|r|red|immediate)$/.test(t)) return 'R';
  if (/^(黃|黃色|黃傷|黃牌|黃單|y|yellow|delayed)$/.test(t)) return 'Y';
  if (/^(綠|綠色|綠傷|綠牌|綠單|g|green|minor)$/.test(t)) return 'G';
  if (/^(黑|黑色|黑牌|黑單|k|black|deceased)$/.test(t)) return 'K';
  return null;
}
function parseSex(raw: string): '男' | '女' | undefined {
  const t = norm(raw);
  if (/^(男|男性|m|male|106001)$/.test(t)) return '男';
  if (/^(女|女性|f|female|106002)$/.test(t)) return '女';
  return undefined;
}
const ageOf = (raw: string) => parseAge(raw.replace(/歲$/, '')) || undefined;

/** 車輛代號 → 系統內的車名（新工 91、新工91）；認不得回傳 null */
export function parseVehicle(raw: string): string | null {
  const t = raw.normalize('NFKC').replace(/\s|號|車$/g, '');
  const m = /^(.+?)(\d{1,3})$/.exec(t);
  if (!m) return null;
  const unit = m[1].replace(/分隊$/, '');
  const known = FIRE_UNITS.some((u) => u.name === unit) || SUPPORT_SOURCES.some((s) => s.prefix === unit);
  return known ? `${unit}${Number(m[2])}` : null;
}

/** 拆成表格：支援 Excel 直接貼上（Tab）、CSV（含引號、欄內換行） */
function table(text: string): string[][] {
  const first = text.split('\n').find((l) => l.trim()) ?? '';
  const sep = first.includes('\t') ? '\t' : first.includes(',') ? ',' : first.includes('，') ? '，' : first.includes('｜') ? '｜' : first.includes('|') ? '|' : ' ';
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => (row.push(cell.trim()), (cell = ''));
  const endRow = () => {
    endCell();
    out.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') (quoted = true), (cell = '');
    else if (c === '\n') endRow();
    else if (c === sep || (sep === ' ' && /[ \u3000]/.test(c))) endCell();
    else cell += c;
  }
  endRow();
  return out.map((r) => (sep === ' ' ? r.filter(Boolean) : r));
}

const uniq = <T,>(xs: T[]) => [...new Set(xs)];

export function parseImport(raw: string): ParsedImport {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const res: ParsedImport = { rows: [], vehicles: [], skipped: [], ignored: [] };
  if (!text.trim()) return res;
  if (/^\s*[{[]/.test(text)) return parseJson(text, res);

  // 整行都是車輛代號（新工91、湖口 92）：先取出來，留空行讓行號不變
  const body = text.split('\n').map((l) => {
    const cars = l.split(/[、,，;；\t]/).map((x) => x.trim()).filter(Boolean).map(parseVehicle);
    if (!cars.length || !cars.every(Boolean)) return l;
    res.vehicles.push(...(cars as string[]));
    return '';
  }).join('\n');
  const rows = table(body);
  const hi = rows.findIndex((r) => r.some(Boolean));
  if (hi < 0) return { ...res, vehicles: uniq(res.vehicles) };
  const fields = rows[hi].map(fieldOf);
  // 有兩欄以上認得出欄名、而且該列沒有顏色值 → 視為標題列
  const hasHeader = fields.filter(Boolean).length >= 1 && !rows[hi].some((c) => parseColor(c)) && !rows[hi].some((c) => parseVehicle(c));
  if (hasHeader) {
    if (fields.includes('private')) res.ignored.push('姓名、電話等個資');
    if (fields.includes('trip')) res.ignored.push('送醫資料（派車以本系統登錄為準）');
  }
  rows.forEach((r, i) => {
    if (i < hi || (hasHeader && i === hi) || !r.some(Boolean)) return;
    const line = i + 1;
    if (hasHeader) {
      const get = (f: Field) => r.filter((_, k) => fields[k] === f).map((x) => x.replace(/^="?|"?$/g, '').trim()).find(Boolean) ?? '';
      addRow(res, line, r.join(' '), { tagNo: get('tagNo'), color: get('color'), sex: get('sex'), age: get('age'), note: get('note'), vehicle: get('vehicle'), caseNo: get('caseNo') });
      return;
    }
    // 沒有標題列：逐格判斷（A0123 紅 男 45 歲 右手骨折），或整列都是車號
    const cells = r.flatMap((c) => c.split(/[、;；]/)).map((c) => c.trim()).filter(Boolean);
    const cars = cells.map(parseVehicle);
    if (cars.every(Boolean)) return void res.vehicles.push(...(cars as string[]));
    const got = { tagNo: '', color: '', sex: '', age: '', note: '' };
    for (const c of cells) {
      if (!got.color && parseColor(c)) got.color = c;
      else if (!got.sex && parseSex(c)) got.sex = c;
      else if (!got.tagNo && /^[A-Za-z0-9][\w\-:/.?=&%]*$/.test(c) && !(got.tagNo === '' && got.color && /^\d{1,2}$/.test(c))) got.tagNo = c;
      else if (!got.age && ageOf(c)) got.age = c;
      else got.note += `${got.note ? ' ' : ''}${c}`;
    }
    addRow(res, line, r.join(' '), got);
  });
  res.vehicles = uniq(res.vehicles);
  return res;
}

function addRow(res: ParsedImport, line: number, text: string, c: { tagNo: string; color: string; sex?: string; age?: string; note?: string; vehicle?: string; caseNo?: string }) {
  const show = text.trim().slice(0, 40);
  if (c.caseNo && !res.caseNo) res.caseNo = c.caseNo.slice(0, 30);
  if (c.vehicle) {
    const names = c.vehicle.split(/[、,，;；]/).map((x) => x.trim()).filter(Boolean);
    for (const n of names) {
      const v = parseVehicle(n);
      if (v) res.vehicles.push(v);
      else if (!c.tagNo && !c.color) res.skipped.push({ line, text: show, reason: `認不得車輛代號「${n}」` });
    }
  }
  // 純車輛名單：這列沒有傷患資料
  if (!c.tagNo && !c.color) {
    if (!c.vehicle) res.skipped.push({ line, text: show, reason: '找不到拍拍尺號碼和檢傷顏色' });
    return;
  }
  if (!c.tagNo) return void res.skipped.push({ line, text: show, reason: '沒有拍拍尺號碼，無法對應是哪一位' });
  const color = c.color ? parseColor(c.color) : null;
  if (!color) return void res.skipped.push({ line, text: show, reason: c.color ? `看不懂檢傷「${c.color}」（只認紅黃綠黑）` : '沒有檢傷顏色' });
  res.rows.push({ line, tagNo: patNoFromQr(c.tagNo), color, sex: parseSex(c.sex ?? ''), age: ageOf(c.age ?? ''), note: c.note?.trim().slice(0, 80) || undefined });
}

function parseJson(text: string, res: ParsedImport): ParsedImport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    res.skipped.push({ line: 1, text: text.slice(0, 40), reason: 'JSON 檔案不完整或格式錯誤' });
    return res;
  }
  const obj = (Array.isArray(data) ? { patients: data } : data) as { patients?: unknown; vehicles?: unknown; incident?: Record<string, unknown> };
  const flat = (x: unknown): Record<string, string> =>
    x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([, v]) => ['string', 'number'].includes(typeof v)).map(([k, v]) => [k, String(v)])) : {};
  const list = Array.isArray(obj.patients) ? obj.patients : [];
  let priv = false;
  let trip = false;
  list.forEach((x, i) => {
    const got: Partial<Record<Field, string>> = {};
    for (const [k, v] of Object.entries(flat(x))) {
      const f = fieldOf(k);
      if (f && v && !got[f]) got[f] = v;
    }
    priv ||= !!got.private;
    trip ||= !!got.trip;
    addRow(res, i + 1, `第 ${i + 1} 筆 ${got.tagNo ?? ''} ${got.color ?? ''}`, { tagNo: got.tagNo ?? '', color: got.color ?? '', sex: got.sex, age: got.age, note: got.note });
  });
  for (const x of Array.isArray(obj.vehicles) ? obj.vehicles : []) {
    const name = typeof x === 'string' ? x : Object.entries(flat(x)).find(([k]) => fieldOf(k) === 'vehicle')?.[1] ?? '';
    const v = parseVehicle(name);
    if (v) res.vehicles.push(v);
    else if (name) res.skipped.push({ line: 0, text: name, reason: `認不得車輛代號「${name}」` });
  }
  const no = Object.entries(flat(obj.incident)).find(([k]) => fieldOf(k) === 'caseNo')?.[1];
  if (no) res.caseNo = no.slice(0, 30);
  if (priv) res.ignored.push('姓名、電話等個資');
  if (trip) res.ignored.push('送醫資料（派車以本系統登錄為準）');
  if (!list.length && !res.vehicles.length) res.skipped.push({ line: 1, text: '', reason: '檔案裡沒有傷患或車輛名單' });
  res.vehicles = uniq(res.vehicles);
  return res;
}

// ---------- 比對（匯入前先給後送官看） ----------

export type ImportItem =
  | { kind: 'new'; row: ImportRow }
  /** 已有這位但檢傷顏色不同；worse＝名單的傷勢較重（預設套用）。變輕或變黑牌要後送官自己勾 */
  | { kind: 'color'; row: ImportRow; id: string; label: string; from: Color; worse: boolean }
  /** 已有這位，補上本系統空白的性別、年齡、註解 */
  | { kind: 'fill'; row: ImportRow; id: string; label: string }
  | { kind: 'same'; row: ImportRow; label: string }
  /** 已送出或自行離開：顏色不同也不改 */
  | { kind: 'done'; row: ImportRow; label: string };

export interface ImportPlan {
  items: ImportItem[];
  /** 要新增的車 */
  vehicles: string[];
  /** 名單裡重複的號碼（以最後一筆為準） */
  repeated: string[];
  caseNo?: string;
}

const key = (s: string) => s.trim().toUpperCase();

export function planImport(parsed: ParsedImport, patients: Patient[], vehicles: Vehicle[], incident: Incident): ImportPlan {
  const last = new Map<string, ImportRow>();
  const repeated: string[] = [];
  for (const r of parsed.rows) {
    if (last.has(key(r.tagNo))) repeated.push(r.tagNo);
    last.set(key(r.tagNo), r);
  }
  const items = [...last.values()].map((row): ImportItem => {
    const p = patients.find((x) => x.personal?.patNo && key(x.personal.patNo) === key(row.tagNo));
    if (!p) return { kind: 'new', row };
    if (p.status !== 'waiting') return { kind: 'done', row, label: p.label };
    if (p.color !== row.color) return { kind: 'color', row, id: p.id, label: p.label, from: p.color, worse: row.color !== 'K' && COLOR_RANK[row.color!] < COLOR_RANK[p.color] };
    const fills = (!p.personal?.sex && row.sex) || (!p.personal?.age && row.age) || (!p.note?.trim() && row.note);
    return fills ? { kind: 'fill', row, id: p.id, label: p.label } : { kind: 'same', row, label: p.label };
  });
  const have = new Set(vehicles.map((v) => v.name));
  return {
    items,
    vehicles: parsed.vehicles.filter((n) => !have.has(n)),
    repeated: uniq(repeated),
    caseNo: parsed.caseNo && !incident.caseNo?.trim() ? parsed.caseNo : undefined,
  };
}

/** 讀檔：先試 UTF-8，不是的話用 Big5（公務系統匯出的 CSV 常見） */
export async function readTextFile(f: Blob): Promise<string> {
  const buf = await f.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('big5').decode(buf);
  }
}
