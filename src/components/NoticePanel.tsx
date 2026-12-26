// 通報與啟動：達門檻自動出現（衛生局、EOC、外縣市醫院、外縣市救護車），點「已通報」記錄時間
import { useState } from 'react';
import { computeNotices, type Notice } from '../engine/notices';
import { fmtClock } from '../engine/actions';
import { buildReport } from '../report/report';
import { usePlan } from '../store/usePlan';
import { useStore } from '../store/store';
import { useSync } from '../sync/client';
import { DoubleTapButton, ShareButtons } from './common';
import { MCI_BY_NAME, MCI_LEGAL_COUNT } from '../types';

export function useNotices(): Notice[] {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const runtime = useStore((s) => s.runtime);
  const vehicleCount = useStore((s) => s.vehicles.length);
  const plan = usePlan();
  return computeNotices(incident, patients, runtime, plan.needReinforcement, vehicleCount);
}

/** 現場頁上方：有待通報項目時顯示（紅色），全部通報完顯示一行已通報 */
export function NoticeBar() {
  const ns = useNotices();
  const [open, setOpen] = useState(false);
  const pending = ns.filter((n) => n.due && !n.doneAt);
  const done = ns.filter((n) => n.doneAt);
  if (!pending.length && !done.length) return null;
  return (
    <section className={`section notice-box ${pending.length ? 'pending' : ''}`}>
      <button className="notice-head" onClick={() => setOpen(!open)}>
        {pending.length ? `📣 待通報 ${pending.length}：${pending.map((n) => shortName(n)).join('、')}` : `✔ 已通報：${done.map((n) => shortName(n)).join('、')}`}
        <span className="spacer" />
        {open ? '▲' : '▼'}
      </button>
      {(open || pending.length > 0) && <NoticeList ns={open ? ns.filter((n) => n.due || n.doneAt) : pending} />}
      {open && <NoticeCopy />}
    </section>
  );
}

function shortName(n: Notice): string {
  return { health: '衛生局', eoc: 'EOC', outbeds: '外縣市醫院', outambulance: '外縣市救護車' }[n.id];
}

export function NoticeList({ ns }: { ns: Notice[] }) {
  const setNotice = useStore((s) => s.setNotice);
  const viewOnly = useSync((s) => s.role === 'view');
  return (
    <div className="notice-list">
      {ns.map((n) => (
        <div key={n.id} className={`notice-item ${n.doneAt ? 'done' : n.due ? 'due' : ''}`}>
          <div>
            <b>{n.title}</b>
            <div className="small muted">{n.reason}</div>
          </div>
          {n.doneAt ? (
            <button className="btn sm on" disabled={viewOnly} onClick={() => setNotice(n.id, n.title, false)}>
              ✔ {fmtClock(n.doneAt)}
            </button>
          ) : !n.due ? (
            // 未達門檻不給按，避免誤標（達門檻後會自動變成可按）
            <button className="btn sm" disabled title="尚未達通報門檻">
              未達門檻
            </button>
          ) : (
            <DoubleTapButton className="sm" armedText="再按記錄" onConfirm={() => setNotice(n.id, n.title, true)}>
              已通報
            </DoubleTapButton>
          )}
        </div>
      ))}
    </div>
  );
}

/** 通報用文字（與回報文字相同，可複製／分享給衛生局、EOC） */
function NoticeCopy() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const runtime = useStore((s) => s.runtime);
  const now = useStore((s) => s.now);
  return <ShareButtons small className="mt8" copyLabel="📋 複製通報內容" text={buildReport(incident, patients, vehicles, runtime, now)} />;
}

/** 回報頁：完整清單（含尚未達門檻的項目） */
export function NoticeSection() {
  const ns = useNotices();
  const s = useStore((x) => x.incident.settings);
  return (
    <section className="section">
      <h2>
        通報與啟動 <span className="muted small">衛生局：法定 {MCI_LEGAL_COUNT} 人或宣告｜EOC {s.noticeEocAt} 人（可在設定修改）</span>
      </h2>
      <MciDeclare />
      <NoticeList ns={ns} />
    </section>
  );
}

/**
 * 大量傷病患成立狀態與宣告：人數達 15 人自動成立；未達時可依「預判可能達 15 人以上」
 * 或「特殊重大事件經長官同意」宣告（緊急醫療救護法施行細則第 2 條）。
 */
export function MciDeclare() {
  const mci = useStore((s) => s.incident.mci);
  const count = useStore((s) => s.patients.length);
  const expected = useStore((s) => s.incident.expected);
  const declare = useStore((s) => s.declareMci);
  const cancel = useStore((s) => s.cancelMci);
  const viewOnly = useSync((s) => s.role === 'view');
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState<'predicted' | 'special'>('predicted');
  const [approver, setApprover] = useState('');
  if (mci) {
    return (
      <div className="mci-status">
        🚨 大量傷病患成立 {fmtClock(mci.at)}｜{MCI_BY_NAME[mci.by]}
        {mci.approver ? `（同意：${mci.approver}）` : ''}
        {mci.by !== 'count' && count < MCI_LEGAL_COUNT && !viewOnly && (
          <DoubleTapButton className="sm" armedText="再按取消宣告" onConfirm={cancel}>
            取消宣告
          </DoubleTapButton>
        )}
      </div>
    );
  }
  if (viewOnly) return null;
  const ok = by === 'predicted' || approver.trim().length >= 2;
  const projected = count + (expected?.n ?? 0);
  return (
    <div className="mci-declare">
      <button className={`btn sm full ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>
        🚨 宣告大量傷病患（未達 {MCI_LEGAL_COUNT} 人）{open ? '▲' : '▼'}
      </button>
      {expected && projected >= MCI_LEGAL_COUNT && (
        <p className="warn-line small-line">已登錄 {count} 名＋預告 {expected.n} 名＝{projected} 名，達「預判可能 {MCI_LEGAL_COUNT} 人以上」，可宣告</p>
      )}
      {open && (
        <div className="mci-form">
          <div className="grid g2">
            {(['predicted', 'special'] as const).map((k) => (
              <button key={k} className={`btn sm ${by === k ? 'on' : ''}`} onClick={() => setBy(k)}>
                {MCI_BY_NAME[k]}
              </button>
            ))}
          </div>
          <input
            value={approver}
            placeholder={by === 'special' ? '同意長官（職稱＋姓名，必填）' : '同意長官（選填）'}
            onChange={(e) => setApprover(e.target.value.slice(0, 30))}
          />
          <DoubleTapButton
            className={`full ${ok ? 'go' : ''}`}
            armedText="再按一次宣告"
            onConfirm={() => {
              if (!ok) return;
              declare(by, approver);
              setOpen(false);
            }}
          >
            {ok ? '宣告大量傷病患' : '特殊重大事件須填同意長官'}
          </DoubleTapButton>
          <p className="muted small" style={{ margin: 0 }}>
            依緊急醫療救護法施行細則第 2 條：傷病患達 {MCI_LEGAL_COUNT} 人以上，或預判可能達 {MCI_LEGAL_COUNT} 人以上。宣告後提醒通報衛生局，並自動開啟收治上限。
          </p>
        </div>
      )}
    </div>
  );
}
