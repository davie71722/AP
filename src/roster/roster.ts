// 指導醫師名冊：由後端（擁有者的 Google 試算表）以名冊密碼取得，存一份在本機供離線使用。
// 名冊含個人電話，不放在程式碼裡（程式碼與網頁皆公開）。
import { HOSPITALS } from '../data/hospitals';
import { callMapService } from '../travel/routes';
import { injuryText, caseTitle, TRIAGE_NAMES, type Incident, type Patient, type Vehicle } from '../types';
import { HOSPITAL_BY_ID } from '../data/hospitals';
import { fmtClock } from '../engine/actions';

export interface RosterItem {
  cat: string; // 指導醫師／行政聯絡
  name: string;
  title: string;
  org: string; // 醫院或單位
  area: string; // 竹縣／竹市（可空白，依醫院判斷）
  phone: string;
  note: string;
}
export interface RosterCache {
  items: RosterItem[];
  at: number;
}

const KEY = 'zhuxian-mci-roster';
const CODE_KEY = 'zhuxian-mci-roster-code';

export function loadRoster(): RosterCache | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v && Array.isArray(v.items) ? v : null;
  } catch {
    return null;
  }
}
export function savedCode(): string {
  try {
    return localStorage.getItem(CODE_KEY) ?? '';
  } catch {
    return '';
  }
}
export function forgetRoster() {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(CODE_KEY);
  } catch {
    /* 忽略 */
  }
}

const ERR: Record<string, string> = {
  bad_code: '名冊密碼不正確',
  locked: '密碼錯誤次數過多，請 10 分鐘後再試',
  roster_unavailable: '伺服器讀不到名冊試算表',
};

/** 從後端取得名冊（成功即存本機） */
export async function fetchRoster(code: string): Promise<RosterCache> {
  const r = await callMapService<{ items?: RosterItem[]; at?: number }>({ roster: code.trim() }).catch((e: unknown) => {
    const m = String((e as Error)?.message ?? e);
    throw new Error(ERR[m] ?? m);
  });
  if (!r.items) throw new Error('取得名冊失敗');
  const v = { items: r.items, at: r.at ?? Date.now() };
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
    localStorage.setItem(CODE_KEY, code.trim());
  } catch {
    /* 忽略 */
  }
  return v;
}

/** 區域：試算表有填用填的；沒填依醫院所在縣市；新竹縣政府單位歸竹縣 */
/** 名冊醫院簡稱（業務單位指定）：順序即名冊顯示順序 */
export const ROSTER_ORGS: { name: string; area: '竹縣' | '竹市' }[] = [
  ...['竹北東元', '生醫台大', '新竹中國', '竹東台大', '新竹北榮', '湖口仁慈'].map((name) => ({ name, area: '竹縣' as const })),
  ...['新竹台大', '新竹馬偕', '新竹兒醫', '新竹國泰', '新竹國軍', '新竹南門'].map((name) => ({ name, area: '竹市' as const })),
];

/** 名冊顯示順序：指定簡稱依清單順序，其他單位排在後面 */
export function orgRank(org: string): number {
  const i = ROSTER_ORGS.findIndex((x) => x.name === org.trim());
  return i < 0 ? ROSTER_ORGS.length : i;
}

/** 醫院名稱比對用：臺→台，去掉「國立、醫學院附設、新竹、醫院、分院、院區」等字 */
function normOrg(s: string): string {
  return s.replace(/臺/g, '台').replace(/國立|台灣大學|醫學院附設|新竹|醫院|分院|院區|財團法人|醫療財團法人|紀念/g, '').replace(/\s/g, '');
}

/** 名冊的醫院／單位名稱 → 醫院（容許台／臺、簡稱與全名；完全相符優先，其次取最長的簡稱） */
export function hospitalOfOrg(org: string) {
  const o = normOrg(org);
  if (!o) return undefined;
  const exact = HOSPITALS.find((x) => normOrg(x.short) === o || x.short === org || x.name === org);
  if (exact) return exact;
  return HOSPITALS.filter((x) => {
    const sh = normOrg(x.short);
    return (sh && o.includes(sh)) || normOrg(x.name).includes(o);
  }).sort((a, b) => normOrg(b.short).length - normOrg(a.short).length)[0];
}

export function areaOf(it: RosterItem): '竹縣' | '竹市' | '' {
  const a = it.area.trim();
  if (a.includes('竹市') || a.includes('新竹市')) return '竹市';
  if (a.includes('竹縣') || a.includes('新竹縣')) return '竹縣';
  const org = it.org.trim();
  if (!org) return '';
  const fixed = ROSTER_ORGS.find((x) => x.name === org);
  if (fixed) return fixed.area;
  if (org.includes('新竹縣')) return '竹縣';
  if (org.includes('新竹市')) return '竹市';
  const h = hospitalOfOrg(org);
  if (h?.county === '新竹縣') return '竹縣';
  if (h?.county === '新竹市') return '竹市';
  return '';
}

/** 手機號碼：只留數字與 +（tel:/sms: 用） */
export function dialable(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

/** 簡訊連結：iOS 與 Android 都可用的寫法 */
export function smsUrl(phone: string, body: string): string {
  return `sms:${dialable(phone)}?&body=${encodeURIComponent(body)}`;
}

export type MsgKind = 'guidance' | 'mci' | 'custom';
export const MSG_KIND_NAME: Record<MsgKind, string> = { guidance: '請求線上醫療指導', mci: '大量傷病患通報', custom: '自訂' };

/**
 * 傳給指導醫師的訊息（不含病人姓名、電話等個資；只有代碼、檢傷級數、傷勢摘要）
 */
export function directorMessage(
  kind: MsgKind,
  incident: Incident,
  patients: Patient[],
  vehicles: Vehicle[],
  operator: string,
  now: number,
  patient?: Patient,
): string {
  const N = TRIAGE_NAMES[incident.settings.triageSystem ?? 'START'];
  const head = `【新竹縣消防局｜${MSG_KIND_NAME[kind]}】`;
  const base = [
    `案件：${caseTitle(incident) || '—'}`,
    `地點：${incident.location?.label ?? '—'}`,
    `時間：${fmtClock(now)}`,
  ];
  const sign = `後送官：${operator || '—'}（請回電或回覆）`;
  if (kind === 'custom') return [head, ...base, '', '內容：', '', sign].join('\n');
  if (kind === 'guidance') {
    const p = patient;
    const lines = p
      ? [
          `病人：${p.label}（${N[p.color]}）${p.status === 'sent' && p.hospitalId ? `｜已送 ${HOSPITAL_BY_ID[p.hospitalId]?.short ?? ''}` : '｜現場待送'}`,
          `傷勢：${injuryText(p) || '（未記錄）'}`,
          p.personal?.age ? `年齡：${p.personal.age}` : '',
        ].filter(Boolean)
      : ['病人：（請選擇病人代碼）'];
    return [head, ...base, ...lines, '請示事項：', '', sign].join('\n');
  }
  // 大量傷病患通報
  const cnt = (c: 'R' | 'Y' | 'G' | 'K') => patients.filter((p) => p.color === c).length;
  const sent = patients.filter((p) => p.status === 'sent').length;
  const waiting = patients.filter((p) => p.status === 'waiting' && p.color !== 'K').length;
  const hosp = [...new Set(patients.filter((p) => p.status === 'sent' && p.hospitalId).map((p) => HOSPITAL_BY_ID[p.hospitalId!]?.short))].filter(Boolean);
  return [
    head,
    ...base,
    `傷患：${patients.length} 人（${N.R} ${cnt('R')}、${N.Y} ${cnt('Y')}、${N.G} ${cnt('G')}、${N.K} ${cnt('K')}）`,
    `已送 ${sent}、待送 ${waiting}｜救護車 ${vehicles.length} 台`,
    hosp.length ? `已送醫院：${hosp.join('、')}` : '',
    incident.mci ? '大量傷病患已成立' : '',
    '請求醫療指導：',
    '',
    sign,
  ]
    .filter((x) => x !== '')
    .join('\n')
    .replace('請求醫療指導：\n', '請求醫療指導：\n\n');
}
