// 交接 QR Code：可操作（編輯）／唯讀（檢視）
import { OperatorNames } from './OperatorName';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { clearConflicts, leave, shareUrl, startShare, syncAvailable, useSync, type Role } from '../sync/client';
import { useStore } from '../store/store';
import { DoubleTapButton } from './common';

export function ShareSection() {
  const room = useSync((s) => s.room);
  const role = useSync((s) => s.role);
  const keys = useSync((s) => s.keys);
  const url = useSync((s) => s.url);
  const error = useSync((s) => s.error);
  const lastOk = useSync((s) => s.lastOk);
  const now = useStore((s) => s.now);
  const [mode, setMode] = useState<Role>('edit');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [img, setImg] = useState('');
  const [copied, setCopied] = useState(false);
  const m: Role = role === 'view' ? 'view' : mode;
  const link = room ? shareUrl(m) : '';

  useEffect(() => {
    if (!show || !link) return setImg('');
    QRCode.toDataURL(link, { width: 520, margin: 2, errorCorrectionLevel: 'M' })
      .then(setImg)
      .catch(() => setImg(''));
  }, [show, link, url, keys]);

  if (!syncAvailable()) {
    return (
      <section className="section">
        <h2>交接 QR Code</h2>
        <p className="muted small">需在 GAS 版（Google Apps Script 網址）開啟才能產生交接 QR Code 與多人同步。</p>
      </section>
    );
  }

  const gen = async () => {
    setBusy(true);
    try {
      if (!room) await startShare();
      setShow(true);
    } catch (e) {
      useSync.setState({ error: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* 忽略 */
    }
  };
  const ago = lastOk ? Math.max(0, Math.round((now - lastOk) / 1000)) : null;

  return (
    <section className="section share">
      <h2>
        交接 QR Code
        {room && (
          <span className={`chip ${error ? 'R' : 'G'}`} style={{ marginLeft: 8, fontSize: '0.8125rem' }}>
            {error ? '同步異常' : `同步中${ago !== null ? `・${ago} 秒前` : ''}`}
          </span>
        )}
      </h2>
      {role !== 'view' && (
        <div className="grid g2">
          <button className={`btn ${mode === 'edit' ? 'on' : ''}`} onClick={() => setMode('edit')}>
            <span className="nb">✎ 可操作</span>
            <small className="muted">後送官、協同人員</small>
          </button>
          <button className={`btn ${mode === 'view' ? 'on' : ''}`} onClick={() => setMode('view')}>
            <span className="nb">👁 唯讀</span>
            <small className="muted">指揮官、醫師、醫院</small>
          </button>
        </div>
      )}
      <button className="btn primary full" style={{ marginTop: 8 }} disabled={busy} onClick={show ? () => setShow(false) : gen}>
        {busy ? '產生中…' : show ? '收起 QR Code' : `產生交接 QR Code（${m === 'edit' ? '可操作' : '唯讀'}）`}
      </button>
      {show && link && (
        <div className="qr-box">
          {img ? <img src={img} alt="交接 QR Code" /> : <div className="empty">產生中…</div>}
          <div className={`qr-mode ${m}`}>{m === 'edit' ? '✎ 可操作：掃描後可一起派車、記錄' : '👁 唯讀：掃描後只能看回報頁（不含病患傷勢與處置）'}</div>
          <button className="btn sm full" onClick={copy}>
            {copied ? '✔ 已複製連結' : '複製連結'}
          </button>
        </div>
      )}
      {error && <p className="small" style={{ color: 'var(--red)' }}>{error}</p>}
      {room && <OperatorNames />}
      {room && (
        <div style={{ marginTop: 10, textAlign: 'right' }}>
          <DoubleTapButton className="sm del-sm" armedText="再按一次離開" onConfirm={() => (leave(), setShow(false))}>
            離開共享
          </DoubleTapButton>
        </div>
      )}
      <p className="muted small" style={{ marginBottom: 0 }}>
        多人同時操作即時同步（約 3 秒）；兩人改同一位病人的不同項目都會保留；改同一項時以較晚者為準。
      </p>
    </section>
  );
}

/** 頁首：同步／唯讀狀態 */
export function SyncBadge() {
  const room = useSync((s) => s.room);
  const role = useSync((s) => s.role);
  const error = useSync((s) => s.error);
  const lastOk = useSync((s) => s.lastOk);
  const pending = useSync((s) => s.pending);
  const now = useStore((s) => s.now);
  if (!room) return null;
  // R4：最後成功同步時間與尚未送出的修改筆數；超過 30 秒沒同步視為異常
  const ago = lastOk ? Math.max(0, Math.round((now - lastOk) / 1000)) : null;
  const stale = ago === null || ago > 30;
  const when = ago === null ? '未同步' : ago < 60 ? `${ago}秒前` : `${Math.floor(ago / 60)}分前`;
  return (
    <span className={`sync-badge ${error || stale ? 'err' : ''} ${role ?? ''}`} title={error ?? `最後同步：${when}`}>
      {role === 'view' ? '👁' : '⇄'} {when}
      {pending > 0 && role !== 'view' ? `・待送 ${pending}` : ''}
    </span>
  );
}

/** 共享中斷：不提醒的話，會以為別人還看得到 */
export function SyncLostBanner() {
  const lost = useSync((s) => s.lost);
  const setTab = useStore((s) => s.setTab);
  if (!lost) return null;
  return (
    <div className="conflict-bar" role="alert">
      <b>⚠ 共享已中斷，其他人看不到你之後的修改</b>
      <div>這支手機的資料都還在。請重新產生交接 QR Code，請夥伴重掃。</div>
      <button className="btn sm" onClick={() => (useSync.setState({ lost: false }), setTab('report'))}>
        前往回報頁
      </button>
    </div>
  );
}

/** 派車衝突提示（D17）：另一台裝置先派出，本機那一趟已撤回 */
export function ConflictBanner() {
  const conflicts = useSync((s) => s.conflicts);
  if (!conflicts.length) return null;
  return (
    <div className="conflict-bar" role="alert">
      <b>⚠ 派車衝突</b>
      {conflicts.map((c, i) => (
        <div key={i}>{c}</div>
      ))}
      <button className="btn sm" onClick={clearConflicts}>
        知道了
      </button>
    </div>
  );
}
