// 通報指揮官：達門檻自動出現（醫院收治機制、EOC、外縣市醫院、外縣市救護車），點「已通報」記錄時間
import { useState } from 'react';
import { computeNotices, NOTICE_SHORT, type Notice } from '../engine/notices';
import { fmtClock } from '../engine/actions';
import { buildReport } from '../report/report';
import { usePlan } from '../store/usePlan';
import { useStore } from '../store/store';
import { useSync } from '../sync/client';
import { DoubleTapButton, ShareButtons, Stepper } from './common';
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
        {pending.length ? `📣 待通報指揮官 ${pending.length}：${pending.map((n) => NOTICE_SHORT[n.id]).join('、')}` : `✔ 已通報指揮官：${done.map((n) => NOTICE_SHORT[n.id]).join('、')}`}
        <span className="spacer" />
        {open ? '▲' : '▼'}
      </button>
      {(open || pending.length > 0) && <NoticeList ns={open ? ns.filter((n) => n.due || n.doneAt) : pending} />}
      {open && <NoticeCopy />}
    </section>
  );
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

/** 通報用文字（與回報文字相同，可複製／分享給指揮官） */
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
        <span className="nb">通報指揮官</span> <span className="muted small">醫院收治機制：法定 {MCI_LEGAL_COUNT} 人或宣告｜EOC：{s.noticeEocAt} 人（可在設定修改）</span>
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
  const setEstimate = useStore((s) => s.setMciEstimate);
  const cancel = useStore((s) => s.cancelMci);
  const viewOnly = useSync((s) => s.role === 'view');
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState<'predicted' | 'special'>('predicted');
  const [approver, setApprover] = useState('');
  const projected = count + (expected?.n ?? 0);
  const [est, setEst] = useState<number | null>(null);
  // 還沒檢傷也能啟動：預估人數預設 15，已登錄＋預告更多時跟著變
  const min = by === 'predicted' ? MCI_LEGAL_COUNT : 1;
  const estimate = Math.max(min, est ?? Math.max(MCI_LEGAL_COUNT, projected));
  const estPicker = (value: number, lo: number, onPick: (n: number) => void) => (
    <div className="est-pick">
      <div className="grid g4">
        {[15, 20, 30, 50].map((n) => (
          <button key={n} className={`btn sm ${value === n ? 'on' : ''}`} onClick={() => onPick(n)}>
            {n} 人
          </button>
        ))}
      </div>
      <Stepper value={value} min={lo} max={500} onChange={onPick} format={(n) => `預估 ${n} 人`} />
    </div>
  );
  if (mci) {
    return (
      <div className="mci-status">
        <span className="grow">
          🚨 大傷成立 {fmtClock(mci.at)}{mci.estimate ? `｜預估 ${mci.estimate} 人` : `｜${MCI_BY_NAME[mci.by]}`}
        </span>
        {!viewOnly && (
          <button className={`btn sm ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>
            修改 {open ? '▲' : '▼'}
          </button>
        )}
        {(open || viewOnly) && (
          <span className="small full-row">
            {MCI_BY_NAME[mci.by]}{mci.approver ? `（同意：${mci.approver}）` : ''}
          </span>
        )}
        {open && !viewOnly && estPicker(mci.estimate ?? Math.max(MCI_LEGAL_COUNT, projected), 1, setEstimate)}
        {open && mci.by !== 'count' && count < MCI_LEGAL_COUNT && !viewOnly && (
          <DoubleTapButton className="sm" armedText="再按取消宣告" onConfirm={cancel}>
            取消宣告
          </DoubleTapButton>
        )}
      </div>
    );
  }
  if (viewOnly) return null;
  const ok = by === 'predicted' || approver.trim().length >= 2;
  return (
    <div className={`mci-declare ${open ? 'open' : ''}`}>
      <button className={`btn sm full ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>
        🚨 預估啟動大傷 {open ? '▲' : '▼'}
      </button>
      {expected && projected >= MCI_LEGAL_COUNT && (
        <p className="warn-line small-line">已登錄 {count} 名＋預告 {expected.n} 名＝{projected} 名，達「預判可能 {MCI_LEGAL_COUNT} 人以上」，可宣告</p>
      )}
      {open && (
        <div className="mci-form">
          <p className="small" style={{ margin: 0 }}>還沒檢傷也可以先啟動，之後檢傷人數照常登錄</p>
          <div className="grid g2">
            {(['predicted', 'special'] as const).map((k) => (
              <button key={k} className={`btn sm ${by === k ? 'on' : ''}`} onClick={() => setBy(k)}>
                {MCI_BY_NAME[k]}
              </button>
            ))}
          </div>
          {estPicker(estimate, min, setEst)}
          <input
            value={approver}
            placeholder={by === 'special' ? '同意長官（職稱＋姓名，必填）' : '同意長官（選填）'}
            onChange={(e) => setApprover(e.target.value.slice(0, 30))}
          />
          <DoubleTapButton
            className={`full mci-go ${ok ? 'ready' : ''}`}
            armedText="再按一次啟動"
            onConfirm={() => {
              if (!ok) return;
              declare(by, approver, estimate);
              setOpen(false);
            }}
          >
            {ok ? `啟動大量傷病患（預估 ${estimate} 人）` : '特殊重大事件須填同意長官'}
          </DoubleTapButton>
          <p className="muted small" style={{ margin: 0 }}>
            依緊急醫療救護法施行細則第 2 條：傷病患達 {MCI_LEGAL_COUNT} 人以上，或預判可能達 {MCI_LEGAL_COUNT} 人以上。啟動後會提醒通報指揮官，並自動開啟收治上限。
          </p>
        </div>
      )}
    </div>
  );
}
