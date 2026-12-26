import { onBack } from './backGuard';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { HospitalRuntime } from '../types';
import { beginEdit, cancelEdit, commitEdit, useStore } from '../store/store';
import { audit } from '../security/consent';

/** 連按兩次確認（不使用瀏覽器 confirm） */
/** 二次確認的等候時間 */
const ARM_MS = 6000;

export function DoubleTapButton({
  children,
  armedText = '再按一次確認',
  onConfirm,
  className = '',
}: {
  children: ReactNode;
  armedText?: string;
  onConfirm: () => void;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(t.current), []);
  return (
    <button
      className={`btn danger ${armed ? 'armed' : ''} ${className}`}
      onClick={() => {
        if (armed) {
          clearTimeout(t.current);
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
          // 3 秒對戴手套或看著對講機的人太短：超過就要重按，看起來像按鈕卡住
          t.current = setTimeout(() => setArmed(false), ARM_MS);
        }
      }}
    >
      {armed ? armedText : children}
    </button>
  );
}

export function Stepper({
  value,
  onChange,
  step = 1,
  min = -Infinity,
  max = Infinity,
  format = (v: number) => String(v),
  small = false,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  format?: (v: number) => string;
  small?: boolean;
}) {
  const cls = `btn ${small ? 'sm' : ''}`;
  return (
    <span className="stepper">
      <button className={cls} disabled={value - step < min - 1e-9} onClick={() => onChange(+(value - step).toFixed(2))}>
        −
      </button>
      <span className="val">{format(value)}</span>
      <button className={cls} disabled={value + step > max + 1e-9} onClick={() => onChange(+(value + step).toFixed(2))}>
        ＋
      </button>
    </span>
  );
}

/**
 * 彈出視窗：左「返回（不存檔）」還原開啟前的資料，右「確認」保留；點視窗外等同確認。
 * 視窗內直接完成的動作（如出發、刪除）呼叫 onClose 視同確認。
 */
export function Sheet({ onClose, children, plain = false, ownAction = false, action, dirty = '' }: {
  onClose: () => void; children: ReactNode; plain?: boolean;
  /** 視窗內已有自己的存檔鈕時設 true：底部只留一顆按鈕，避免兩個「確認」互相矛盾 */
  ownAction?: boolean;
  /** 視窗自己的存檔鈕，固定在底部、放在「返回」旁邊；按下後由視窗自己關閉 */
  action?: { label: string; disabled?: boolean; onClick: () => void };
  /** 有選了但還沒套用的內容時填提醒文字：離開前先問，不會默默丟掉 */
  dirty?: string;
}) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!dirty) setAsking(false);
  }, [dirty]);
  const token = useRef<number | null>(null);
  useEffect(() => {
    // plain：查閱用（如名冊），不是編輯表單，不需要「返回不存檔」
    if (plain) return;
    token.current = beginEdit();
    return () => {
      // 未明確返回者一律視為確認
      if (token.current !== null) commitEdit(token.current);
      token.current = null;
    };
  }, []);
  const confirm = () => {
    if (token.current !== null) commitEdit(token.current);
    token.current = null;
    onClose();
  };
  const cancel = () => {
    if (token.current !== null) cancelEdit(token.current);
    token.current = null;
    onClose();
  };
  /** 離開：有未套用的內容先問一次；回傳是否已關閉 */
  const leave = (fn: () => void) => {
    if (dirty) {
      setAsking(true);
      return false;
    }
    fn();
    return true;
  };
  // 手機返回鍵＝返回（不存檔）；查閱面板＝關閉
  const backRef = useRef<() => boolean>(() => true);
  backRef.current = () => (plain ? (onClose(), true) : leave(cancel));
  useEffect(() => {
    let off = () => {};
    // 返回鍵只觸發一次登記；沒有真的關閉時要重新登記
    const reg = () => {
      off = onBack(() => {
        if (!backRef.current()) reg();
      });
    };
    reg();
    return () => off();
  }, []);
  // 掛在 body 最外層：iPhone 上捲動區內的浮動面板會被裁切、被底部分頁蓋住
  return createPortal(
    <div className="sheet-bg" onClick={() => (plain ? onClose() : ownAction ? leave(cancel) : confirm())}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        {children}
        {plain ? (
          <div className="sheet-actions single">
            <button className="btn primary" onClick={onClose}>
              關閉
            </button>
          </div>
        ) : asking ? (
          <div className="sheet-actions ask-leave" role="alertdialog">
            <p className="warn-line">⚠ {dirty}</p>
            <button className="btn primary" onClick={() => setAsking(false)}>
              繼續編輯
            </button>
            <button className="btn danger" onClick={cancel}>
              放棄並離開
            </button>
          </div>
        ) : ownAction ? (
          <div className={`sheet-actions ${action ? 'with-save' : 'single'}`}>
            <button className="btn" onClick={() => leave(cancel)}>
              {action ? '← 返回' : '← 返回（不存檔）'}
            </button>
            {action && (
              <button className="btn go save-btn" disabled={action.disabled} onClick={action.onClick}>
                {action.label}
              </button>
            )}
          </div>
        ) : (
          <div className="sheet-actions">
            <button className="btn" onClick={cancel}>
              ← 返回（不存檔）
            </button>
            <button className="btn primary" onClick={confirm}>
              ✔ 確認
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function fmtMin(m: number): string {
  return `${Math.round(m)}′`;
}

export function clockAfter(now: number, min: number): string {
  const d = new Date(now + min * 60000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 即時已後送牌數：2紅 1黃 2綠（含自行到院） */
export function SentCounts({ rt, names }: { rt: HospitalRuntime; names: Record<'R' | 'Y' | 'G', string> }) {
  return (
    <span className="sent-counts">
      {(['R', 'Y', 'G'] as const).map((c) => {
        const n = rt.used[c] + rt.selfPresented[c];
        return (
          <b key={c} className={`sc ${c} ${n === 0 ? 'zero' : ''}`}>
            {n}
            {/\d$/.test(names[c]) ? ' ' : ''}
            {names[c]}
          </b>
        );
      })}
    </span>
  );
}

/** 複製文字（舊瀏覽器退回 execCommand） */
export async function copyText(text: string) {
  audit('複製', text.split('\n')[0]);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** LINE 分享連結（手機有 LINE 時直接開啟選擇聊天室） */
export function lineShareUrl(text: string): string {
  return `https://line.me/R/share?text=${encodeURIComponent(text)}`;
}

/** 系統分享（iOS／Android 分享面板）；有照片且支援時一併分享。不支援或被嵌入頁擋下時回傳 false */
/** opened＝已開啟並送出、cancelled＝使用者取消、false＝這台裝置不支援 */
export async function systemShare(text: string, files: File[] = []): Promise<'opened' | 'cancelled' | false> {
  if (typeof navigator === 'undefined' || !navigator.share) return false;
  audit('分享（系統分享選單）', `${text.split('\n')[0]}${files.length ? `｜照片 ${files.map((f) => f.name).join('、')}` : ''}`);
  try {
    const withFiles = files.length > 0 && !!navigator.canShare?.({ text, files });
    await navigator.share(withFiles ? { text, files } : { text });
    return 'opened';
  } catch (e) {
    return (e as Error)?.name === 'AbortError' ? 'cancelled' : false;
  }
}

/** 複製／分享（系統分享面板，不支援時改為複製）／LINE */
export function ShareButtons({
  text,
  copyLabel = '📋 複製',
  small = false,
  className = '',
  files = [],
  onShared,
}: {
  text: string;
  /** 已開啟分享（系統分享或 LINE）後呼叫；取消不算 */
  onShared?: () => void;
  copyLabel?: string;
  small?: boolean;
  className?: string;
  /** 照片（預先讀好，按下分享時立即送出） */
  files?: File[];
}) {
  const [msg, setMsg] = useState('');
  const t = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(t.current), []);
  const flash = (m: string) => {
    setMsg(m);
    clearTimeout(t.current);
    t.current = setTimeout(() => setMsg(''), 2500);
  };
  const sz = small ? 'sm' : '';
  return (
    <>
    <div className={`share-row ${className}`} onClick={(e) => e.stopPropagation()}>
      <button
        className={`btn ${sz} primary`}
        onClick={async () => {
          await copyText(text);
          flash('✔ 已複製');
        }}
      >
        {msg === '✔ 已複製' ? msg : copyLabel}
      </button>
      <button
        className={`btn ${sz}`}
        onClick={async () => {
          // R6：只能確認「已開啟分享」，是否送達以 LINE 為準
          const r = await systemShare(text, files);
          if (r === 'opened') onShared?.();
          if (r) return r === 'opened' ? flash(SHARE_OPENED) : undefined;
          await copyText(text);
          flash('已複製，可貼到 LINE');
        }}
      >
        {msg === '已複製，可貼到 LINE' ? msg : `📤 分享${files.length ? `＋${files.length}📷` : ''}`}
      </button>
      <a className={`btn ${sz} line-btn`} href={lineShareUrl(text)} target="_blank" rel="noreferrer" onClick={() => (audit('LINE 分享文字', text.split('\n')[0]), onShared?.())}>
        LINE
      </a>
    </div>
    {msg === SHARE_OPENED && <p className="share-notice">{SHARE_OPENED}</p>}
    <ShareNotice />
    </>
  );
}

/** R6：系統只知道「已開啟分享」，不代表醫院已收到 */
export const SHARE_OPENED = '已開啟分享；是否送達請以 LINE 畫面為準';

/** 分享提醒：經核准之通報管道，僅限指定醫院或指揮群組 */
export function ShareNotice() {
  return <p className="share-notice">🔒 僅限傳送指定醫院或指揮群組，嚴禁轉傳</p>;
}

/** 存檔到手機（分享面板被擋時的備援） */
export function saveFile(file: File) {
  audit('存到手機', file.name);
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** 合成照片分享到 LINE：開手機分享面板（選 LINE）；被擋時存到手機再從 LINE 傳 */
export function LinePhotoButton({ files, className = '' }: { files: File[]; className?: string }) {
  const [msg, setMsg] = useState('');
  // 真實事件：病患照片分享須再按一次確認（D11）
  const real = useStore((s) => s.incident.drill === false);
  const [armed, setArmed] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>();
  const ta = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => (clearTimeout(t.current), clearTimeout(ta.current)), []);
  if (!files.length) return null;
  return (
    <>
      <button
        className={`btn line-btn ${className} ${armed ? 'armed' : ''}`}
        onClick={async (e) => {
          e.stopPropagation();
          if (real && !armed) {
            setArmed(true);
            clearTimeout(ta.current);
            ta.current = setTimeout(() => setArmed(false), 4000);
            return;
          }
          setArmed(false);
          let ok = false;
          if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files })) {
            try {
              audit('LINE 分享照片', files.map((f) => f.name).join('、'));
              await navigator.share({ files });
              ok = true;
              setMsg(SHARE_OPENED);
              clearTimeout(t.current);
              t.current = setTimeout(() => setMsg(''), 4000);
            } catch (err) {
              ok = (err as Error)?.name === 'AbortError';
            }
          }
          if (!ok) {
            files.forEach(saveFile);
            setMsg('已存到手機，請在 LINE 選照片傳送');
            clearTimeout(t.current);
            t.current = setTimeout(() => setMsg(''), 4000);
          }
        }}
      >
        {armed ? '再按一次：分享病患照片（真實事件）' : `LINE 分享照片${files.length > 1 ? `（${files.length} 張）` : ''}`}
      </button>
      {msg && <p className="small" style={{ margin: '4px 0 0', color: 'var(--orange)' }}>{msg}</p>}
    </>
  );
}

/** 合成照片動作：LINE 分享照片＋存到手機 */
export function PhotoActions({ files, small = false }: { files: File[]; small?: boolean }) {
  const [saved, setSaved] = useState(false);
  if (!files.length) return null;
  return (
    <>
    <div className="photo-actions mt8">
      <LinePhotoButton files={files} className={small ? 'sm' : ''} />
      <button
        className={`btn ${small ? 'sm' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          files.forEach(saveFile);
          setSaved(true);
          setTimeout(() => setSaved(false), 2500);
        }}
      >
        {saved ? '✔ 已存' : `💾 存到手機${files.length > 1 ? `（${files.length}）` : ''}`}
      </button>
    </div>
    <ShareNotice />
    </>
  );
}

/** 案件的合成照片：縮圖＋全部 LINE 分享／存到手機 */
export function CaseComposites({ previews, files, title = '合成照片' }: { previews: string[]; files: File[]; title?: string }) {
  if (!previews.length) return null;
  return (
    <>
      <div className="tr-sub" style={{ marginTop: 10 }}>
        {title}（{previews.length} 張，已存在案件中）
      </div>
      <div className="thumbs">
        {previews.map((u, i) => (
          <img key={i} src={u} alt="合成照片" />
        ))}
      </div>
      <PhotoActions files={files} />
    </>
  );
}
