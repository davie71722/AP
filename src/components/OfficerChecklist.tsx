// 後送官任務檢核表：能自動判斷的自動打勾，其他手動勾選（記入案件經過）
import { useState } from 'react';
import { useStore } from '../store/store';
import { useSync } from '../sync/client';
import { hazmatText, morguePlace } from '../types';
import { hazardZones, pointsAtRisk } from '../engine/hazmatZone';

interface Item {
  id: string;
  label: string;
  /** 自動判斷：true 完成、'na' 不適用、undefined 需手動 */
  auto?: boolean | 'na';
  how?: string;
}

export function OfficerChecklist() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const runtime = useStore((s) => s.runtime);
  const toggle = useStore((s) => s.toggleCheck);
  const viewOnly = useSync((s) => s.role === 'view');
  const room = useSync((s) => s.room);
  const [open, setOpen] = useState(false);
  const pts = incident.points ?? {};
  const blacks = patients.filter((p) => p.color === 'K').length;
  const hazmat = incident.types.includes('hazmat');
  const items: Item[] = [
    { id: 'settings', label: '確認進階設定並存檔', auto: !!incident.settingsSaved, how: '事件頁「進階設定」' },
    { id: 'staging', label: '設定救護車集結區', auto: !!pts.staging, how: '事件頁「救護車動線」' },
    { id: 'loading', label: '指定裝載區（後送出口）', auto: !!pts.loading, how: '事件頁「救護車動線」' },
    ...(hazmat
      ? [
          { id: 'hazmat', label: '記錄化學物質（通報醫院用）', auto: !!hazmatText(incident.hazmat), how: '化災頁' },
          {
            id: 'hzzone',
            label: '確認動線點位不在隔離區、下風區',
            auto: !hazardZones(incident.location, incident.hazmat).iso && !hazardZones(incident.location, incident.hazmat).down ? undefined : pointsAtRisk(incident).length === 0,
            how: '化災頁',
          } as Item,
        ]
      : []),
    { id: 'count', label: '與醫療官核對傷患總數' },
    { id: 'hospital', label: '聯絡收治醫院確認量能', auto: Object.values(runtime).some((r) => r.confirmedAt), how: '送醫進度 → 醫院負荷 → 已聯絡' },
    { id: 'notice', label: '依提示向指揮官通報', how: '現場上方「待通報」' },
    { id: 'morgue', label: '指定黑牌暫置區與看守人員', auto: blacks === 0 ? 'na' : !!(morguePlace(incident) && incident.morgue?.guard?.trim()), how: '事件頁設大體安置區、黑牌區填看守人員' },
    { id: 'handover', label: '多人協作時產生交接 QR', auto: room ? true : undefined, how: '回報 → 交接' },
    { id: 'end', label: '全部後送完成後按「案件結束」', auto: !!incident.endAt, how: '回報' },
  ];
  const isDone = (it: Item) => it.auto === true || it.auto === 'na' || !!incident.checklist?.[it.id];
  const done = items.filter(isDone).length;

  return (
    <section className="section checklist-sec">
      <button className={`btn sm full ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>
        📋 後送官檢核事項 {done}/{items.length} {open ? '▲' : '▼'}
      </button>
      {open && (
        <ul className="checklist">
          {items.map((it) => {
            const ok = isDone(it);
            const manual = it.auto === undefined;
            return (
              <li key={it.id} className={ok ? 'ok' : ''}>
                <button className="ck-btn" disabled={viewOnly || !manual} onClick={() => toggle(it.id, it.label)}>
                  {ok ? '✔' : '☐'}
                </button>
                <span className="ck-text">
                  {it.label}
                  {it.auto === 'na' && <span className="muted small">（目前沒有黑牌）</span>}
                  {!manual && it.auto !== 'na' && <span className="muted small">（自動）</span>}
                  {!ok && it.how && <span className="muted small ck-how">→ {it.how}</span>}
                  {manual && incident.checklist?.[it.id] && (
                    <span className="muted small"> {new Date(incident.checklist[it.id]).toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit' })}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
