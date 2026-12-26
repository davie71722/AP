// 指導醫師名冊（回報分頁）：撥打電話、傳簡訊（自動帶入案件與病人摘要）、LINE 傳訊；可選竹縣區／竹縣市全區
import { useMemo, useState } from 'react';
import { areaOf, dialable, directorMessage, fetchRoster, forgetRoster, loadRoster, MSG_KIND_NAME, savedCode, smsUrl, type MsgKind, type RosterCache, type RosterItem, orgRank } from '../roster/roster';
import { fmtClock } from '../engine/actions';
import { audit, useConsent } from '../security/consent';
import { useStore } from '../store/store';
import { copyText, lineShareUrl, Sheet } from './common';

export function DirectorRosterSection() {
  const [open, setOpen] = useState(false);
  return (
    <section className="section">
      <button className="btn full roster-open" onClick={() => setOpen(true)}>
        🩺 指導醫師名冊（撥打／傳訊）
      </button>
      {open && <RosterSheet onClose={() => setOpen(false)} />}
    </section>
  );
}

function RosterSheet({ onClose }: { onClose: () => void }) {
  const [cache, setCache] = useState<RosterCache | null>(() => loadRoster());
  const [code, setCode] = useState(savedCode());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [scope, setScope] = useState<'county' | 'all'>('county');
  const [showAdmin, setShowAdmin] = useState(false);
  const make = useMessage();
  const [kind, setKind] = useState<MsgKind>(lastKind);
  const [pid, setPid] = useState('');
  const [text, setText] = useState(() => make(lastKind, ''));

  const refresh = async (c = code) => {
    if (!c.trim()) return setErr('請輸入名冊密碼');
    setBusy(true);
    setErr('');
    try {
      const v = await fetchRoster(c);
      setCache(v);
      audit('下載指導醫師名冊', `${v.items.length} 人`);
    } catch (e) {
      setErr(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  };

  if (!cache) {
    return (
      <Sheet plain onClose={onClose}>
        <h2>🩺 指導醫師名冊</h2>
        <p className="muted small" style={{ marginTop: 0 }}>名冊含個人電話，第一次使用請輸入名冊密碼（由業務單位提供）；之後會存在這支手機，離線也能用。</p>
        <input className="roster-code" type="password" value={code} placeholder="名冊密碼" autoCapitalize="none" autoComplete="current-password" onChange={(e) => setCode(e.target.value)} />
        {err && <p className="warn-line small-line">{err}</p>}
        <button className="btn go full" style={{ marginTop: 8 }} disabled={busy} onClick={() => void refresh()}>
          {busy ? '下載中…' : '下載名冊'}
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet plain onClose={onClose}>
      <h2>
        🩺 指導醫師名冊 <span className="muted small">更新 {new Date(cache.at).toLocaleDateString('zh-TW')} {fmtClock(cache.at)}</span>
      </h2>
      <div className="seg roster-scope">
        <button className={`btn sm ${scope === 'county' ? 'on' : ''}`} onClick={() => setScope('county')}>
          竹縣區
        </button>
        <button className={`btn sm ${scope === 'all' ? 'on' : ''}`} onClick={() => setScope('all')}>
          竹縣市全區
        </button>
        <button className="btn sm" disabled={busy} onClick={() => void refresh(savedCode() || code)}>
          {busy ? '更新中…' : '🔄 更新'}
        </button>
      </div>
      {err && <p className="warn-line small-line">{err}（先用手機上的名冊）</p>}
      <Composer
        kind={kind}
        pid={pid}
        text={text}
        onText={setText}
        onPick={(k, p) => {
          lastKind = k;
          setKind(k);
          setPid(p);
          setText(make(k, p));
        }}
      />
      <RosterList items={cache.items} scope={scope} cat="指導醫師" text={text} />
      <button className={`btn sm full ${showAdmin ? 'on' : ''}`} style={{ marginTop: 8 }} onClick={() => setShowAdmin(!showAdmin)}>
        行政聯絡 {showAdmin ? '▲' : '▼'}
      </button>
      {showAdmin && <RosterList items={cache.items} scope={scope} cat="行政聯絡" text={text} />}
      <button
        className="btn sm full"
        style={{ marginTop: 12 }}
        onClick={() => {
          forgetRoster();
          setCache(null);
          setCode('');
        }}
      >
        清除手機上的名冊（換密碼或交還手機時）
      </button>
    </Sheet>
  );
}

/** 上次選的範本（同一次使用期間保留） */
let lastKind: MsgKind = 'mci';

function useMessage() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const now = useStore((s) => s.now);
  const operator = useConsent((s) => s.operator?.name ?? '');
  return (kind: MsgKind, pid: string) =>
    directorMessage(kind, incident, patients, vehicles, operator, now, patients.find((p) => p.id === pid));
}

/** 訊息內容：選範本（自動帶入案件、人數、病人代碼與傷勢），可再修改 */
function Composer({ kind, pid, text, onText, onPick }: { kind: MsgKind; pid: string; text: string; onText: (t: string) => void; onPick: (k: MsgKind, pid: string) => void }) {
  const patients = useStore((s) => s.patients);
  const [msg, setMsg] = useState('');
  const apply = onPick;
  const candidates = patients.filter((p) => p.color !== 'K');
  return (
    <div className="roster-composer">
      <div className="tr-sub">傳送內容（簡訊／LINE 會帶入，可修改）</div>
      <div className="seg">
        {(['mci', 'guidance', 'custom'] as const).map((k) => (
          <button key={k} className={`btn sm ${kind === k ? 'on' : ''}`} onClick={() => apply(k, pid)}>
            {MSG_KIND_NAME[k]}
          </button>
        ))}
      </div>
      {kind === 'guidance' && (
        <div className="roster-pts">
          {candidates.length === 0 && <span className="muted small">尚無病人</span>}
          {candidates.map((p) => (
            <button key={p.id} className={`btn sm chip-btn ${p.color} ${pid === p.id ? 'on' : ''}`} onClick={() => apply('guidance', p.id)}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      <textarea
        className="roster-text"
        value={text}
        rows={Math.min(12, text.split('\n').length + 1)}
        onChange={(e) => onText(e.target.value)}
      />
      <div className="grid g2">
        <button
          className="btn sm"
          onClick={async () => {
            await copyText(text);
            setMsg('✔ 已複製');
            setTimeout(() => setMsg(''), 2000);
          }}
        >
          {msg || '📋 複製內容'}
        </button>
        <a className="btn sm line-btn" href={lineShareUrl(text)} target="_blank" rel="noreferrer" onClick={() => audit('LINE 傳訊指導醫師', text.split('\n')[0])}>
          LINE 傳訊（選聯絡人）
        </a>
      </div>
      <p className="share-notice">🔒 內容不含病人姓名、電話；僅限傳給指導醫師，嚴禁轉傳</p>
    </div>
  );
}

function RosterList({ items, scope, cat, text }: { items: RosterItem[]; scope: 'county' | 'all'; cat: string; text: string }) {
  const logNote = useStore((s) => s.logNote);
  const list = useMemo(() => {
    const isCat = (it: RosterItem) => (cat === '指導醫師' ? it.cat.trim() !== '行政聯絡' : it.cat.trim() === '行政聯絡');
    const inScope = (it: RosterItem) => scope === 'all' || areaOf(it) !== '竹市';
    // 依醫院／單位分組；未填醫院排最後
    return items
      .filter((it) => isCat(it) && inScope(it))
      .sort((a, b) => (a.org ? 0 : 1) - (b.org ? 0 : 1) || orgRank(a.org) - orgRank(b.org) || a.org.localeCompare(b.org, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant'));
  }, [items, scope, cat]);
  if (!list.length) return <p className="muted small">此區域沒有{cat}</p>;
  let lastOrg: string | null = null;
  return (
    <div className="roster-list">
      {list.map((it, i) => {
        const org = it.org.trim() || '（未填醫院）';
        const head = org !== lastOrg;
        lastOrg = org;
        const area = areaOf(it);
        const phone = dialable(it.phone);
        return (
          <div key={`${it.name}-${i}`}>
            {head && (
              <div className="roster-org">
                {org} {area && <span className={`chip ${area === '竹縣' ? 'G' : 'dim'}`}>{area}</span>}
              </div>
            )}
            <div className="roster-row">
              <div className="roster-who">
                <b>{it.name}</b> <span className="muted">{it.title}</span>
                {it.note && <div className="small muted">{it.note}</div>}
              </div>
              {phone ? (
                <>
                  <a
                    className="btn sm call-btn"
                    href={`tel:${phone}`}
                    onClick={() => {
                      audit('撥打指導醫師', it.name);
                      logNote(`聯絡指導醫師：${it.name}${it.title}（電話）`);
                    }}
                  >
                    📞 撥打
                  </a>
                  <a
                    className="btn sm"
                    href={smsUrl(phone, text)}
                    onClick={() => {
                      audit('簡訊指導醫師', it.name);
                      logNote(`聯絡指導醫師：${it.name}${it.title}（簡訊）`);
                    }}
                  >
                    💬 簡訊
                  </a>
                </>
              ) : (
                <span className="muted small roster-nophone">未填電話</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
