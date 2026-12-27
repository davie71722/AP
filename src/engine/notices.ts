// 通報與啟動：依傷患人數與新竹縣市醫院剩餘量能，提醒後送官通報指揮官，由指揮官聯繫衛生局、EOC、外縣市支援。
// 門檻為預設值（可在設定修改），待局內與衛生局確認。
import { HOSPITALS } from '../data/hospitals';
import { MCI_BY_NAME, MCI_LEGAL_COUNT, type Hospital, type HospitalRuntime, type Incident, type Patient, type Settings } from '../types';
import { capacityOf } from './plan';

export type NoticeId = 'health' | 'eoc' | 'outbeds' | 'outambulance';

export interface Notice {
  id: NoticeId;
  /** 通報對象與內容 */
  title: string;
  /** 為什麼需要通報（觸發條件） */
  reason: string;
  /** 已達通報條件 */
  due: boolean;
  /** 已通報時間 */
  doneAt?: number;
}

const LOCAL = (h: Hospital) => h.county === '新竹縣' || h.county === '新竹市';

/** 新竹縣市醫院剩餘收治量（依參考量能，不論是否啟用收治上限） */
export function localRemaining(runtime: Record<string, HospitalRuntime>, settings: Settings): { R: number; Y: number; G: number } {
  const out = { R: 0, Y: 0, G: 0 };
  for (const h of HOSPITALS.filter(LOCAL)) {
    const rt = runtime[h.id];
    if (rt?.bypass) continue;
    const cap = capacityOf(h, rt, settings.nightMode);
    for (const c of ['R', 'Y', 'G'] as const) out[c] += Math.max(0, cap[c] - (rt?.used[c] ?? 0) - (rt?.selfPresented[c] ?? 0));
  }
  return out;
}

export function computeNotices(
  incident: Incident,
  patients: Patient[],
  runtime: Record<string, HospitalRuntime>,
  needReinforcement: boolean,
  /** 已登錄的車輛數（還沒有車到場時不判斷是否需要外縣市救護車） */
  vehicleCount = 0,
): Notice[] {
  const s = incident.settings;
  const total = patients.length;
  // 還沒檢傷完就啟動大傷時，用預估人數判斷要通報的層級
  const est = incident.mci?.estimate ?? 0;
  const estText = est > total ? `（預估 ${est} 人）` : '';
  const done = incident.notices ?? {};
  const waiting = { R: 0, Y: 0, G: 0 };
  for (const p of patients) if (p.status === 'waiting' && p.color !== 'K') waiting[p.color as 'R' | 'Y' | 'G']++;
  const rem = localRemaining(runtime, s);
  const short = (['R', 'Y', 'G'] as const).filter((c) => waiting[c] > rem[c]);
  const name = { R: '紅傷', Y: '黃傷', G: '綠傷' };
  const list: Notice[] = [
    {
      id: 'health',
      title: '通報指揮官：請衛生局通知責任醫院啟動大量傷病患收治機制',
      reason: incident.mci
        ? `大量傷病患成立：${MCI_BY_NAME[incident.mci.by]}${incident.mci.approver ? `（同意：${incident.mci.approver}）` : ''}${estText}｜緊急醫療救護法施行細則第 2 條`
        : `傷病患 ${total} 人（法定 ${MCI_LEGAL_COUNT} 人以上為大量傷病患）`,
      due: !!incident.mci || total >= MCI_LEGAL_COUNT,
    },
    {
      id: 'eoc',
      title: '通報指揮官：請通報縣府災害應變中心（EOC）',
      reason: `傷病患 ${total} 人${estText}（達 ${s.noticeEocAt} 人通報）`,
      due: Math.max(total, est) >= s.noticeEocAt,
    },
    {
      id: 'outbeds',
      title: '通報指揮官：請衛生局／北區緊急醫療應變中心（REMOC）協調外縣市醫院收治',
      reason: short.length
        ? short.map((c) => `${name[c]}待送 ${waiting[c]}，新竹縣市剩約 ${rem[c]} 床`).join('；')
        : `新竹縣市剩餘：紅 ${rem.R}、黃 ${rem.Y}、綠 ${rem.G}`,
      due: short.length > 0,
    },
    {
      id: 'outambulance',
      title: '通報指揮官：請求外縣市救護車支援（新竹市、桃園、苗栗）',
      reason: needReinforcement ? '已到場與趕赴中的車輛無法在合理時間內送完紅傷' : '車輛足夠',
      // 大量傷病患事件、且已有車輛登錄後才判斷（剛開始還沒登錄車輛時不提醒）
      due: needReinforcement && (!!incident.mci || total >= MCI_LEGAL_COUNT) && vehicleCount > 0,
    },
  ];
  return list.map((n) => ({ ...n, doneAt: done[n.id]?.at }));
}

/** 每一項要請指揮官處理的事（短名） */
export const NOTICE_SHORT: Record<NoticeId, string> = { health: '醫院收治機制', eoc: 'EOC', outbeds: '外縣市醫院', outambulance: '外縣市救護車' };

/** 回報文字用：哪些事已向指揮官通報、哪些還沒 */
export function noticeLine(ns: Notice[], fmt: (t: number) => string): string {
  const relevant = ns.filter((n) => n.due || n.doneAt);
  if (!relevant.length) return '';
  return relevant.map((n) => `${NOTICE_SHORT[n.id]} ${n.doneAt ? `${fmt(n.doneAt)} 已通報` : '未通報'}`).join('、');
}
