import { useState } from 'react';
import { buildReport, buildSummary, buildTransportReport, caseLog, download, logToCsv, manifestRows, patientsToCsv } from '../report/report';
import { audit, useConsent } from '../security/consent';
import { caseTitle } from '../types';
import { CaseComposites, DoubleTapButton, ShareButtons } from './common';
import { useStoredComposites } from './Photos';
import { fmtClock } from '../engine/actions';
import { useStore } from '../store/store';
import { useSync } from '../sync/client';
import { ShareSection } from './ShareSection';
import { ArchiveList, SettingsSection } from './IncidentTab';
import { TimelineChart } from './TimelineChart';
import { NoticeSection } from './NoticePanel';
import { DirectorRosterSection } from './DirectorRoster';

export function ReportTab() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const runtime = useStore((s) => s.runtime);
  const now = useStore((s) => s.now);
  const text = buildReport(incident, patients, vehicles, runtime, now);
  const stamp = new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, '');
  const entries = caseLog(incident);
  const viewOnly = useSync((s) => s.role === 'view');

  // 唯讀觀看者：只看回報文字、通報狀態、後送去向與案件經過；不能複製分享、匯出
  if (viewOnly)
    return (
      <>
        <section className="section">
          <h2>回報文字</h2>
          <div className="report">{text}</div>
        </section>
        <NoticeSection />
        <TransportReport viewOnly />
        <section className="section">
          <h2>案件經過（{entries.length}）</h2>
          <div className="log">
            {[...entries].reverse().map((l, i) => (
              <div key={i}>
                <time>{fmtClock(l.at)}</time>
                {l.text}
              </div>
            ))}
          </div>
        </section>
      </>
    );

  // 還沒建立案件：不顯示空白回報與分享鈕，只留名冊、設定與歷史案件
  if (!incident.startAt)
    return (
      <>
        <NotStartedHint />
        <DirectorRosterSection />
        <SettingsSection />
        <ArchiveList />
      </>
    );

  return (
    <>
      <section className="section">
        <h2>回報文字</h2>
        <div className="report">{text}</div>
        <ShareButtons className="mt8" copyLabel="📋 複製回報" text={text} />
      </section>
      <NoticeSection />
      <DirectorRosterSection />
      <TransportReport />
      <ShareSection />
      <EndSection />
      <section className="section">
        <h2>案件經過（{entries.length}）</h2>
        <div className="log">
          {[...entries].reverse().map((l, i) => (
            <div key={i}>
              <time>{fmtClock(l.at)}</time>
              {l.text}
              {l.by && <span className="log-by"> — {l.by}</span>}
            </div>
          ))}
        </div>
      </section>
      <section className="section">
        <h2>匯出（事後檢討）</h2>
        <div className="grid">
          <button className="btn primary" onClick={() => (audit('列印後送清冊', ''), window.print())}>
            🖨 列印後送清冊（紙本備援）
          </button>
          <ArchiveButton />
          <button className="btn" onClick={() => download(`案件經過-${stamp}.csv`, logToCsv(incident), 'text/csv')}>
            案件經過 CSV
          </button>
          <button className="btn" onClick={() => download(`傷患清單-${stamp}.csv`, patientsToCsv(patients, vehicles), 'text/csv')}>
            傷患清單 CSV
          </button>
          <button
            className="btn"
            onClick={() =>
              download(
                `mci-${stamp}.json`,
                JSON.stringify({ exportedAt: now, incident, patients, vehicles, runtime }, null, 2),
                'application/json',
              )
            }
          >
            完整資料 JSON
          </button>
        </div>
      </section>
      {/* 設定與歷史資料放最下方，避免干擾操作 */}
      <SettingsSection />
      <ArchiveList />
    </>
  );
}

/** 尚未建立案件的提示（回報、送醫進度共用） */
export function NotStartedHint({ what = '回報內容' }: { what?: string }) {
  const setTab = useStore((s) => s.setTab);
  return (
    <section className="section">
      <h2>尚未建立案件</h2>
      <p className="small" style={{ marginTop: 0 }}>
        請先到「事件」設定案件名稱、真實事件／演練與事發地點，按「確認事件」後才會有{what}。
      </p>
      <button className="btn go full" onClick={() => setTab('incident')}>
        前往案件設定 ➔
      </button>
    </section>
  );
}

/** 案件結束與戰況統整 */
function EndSection() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const runtime = useStore((s) => s.runtime);
  const now = useStore((s) => s.now);
  const end = useStore((s) => s.endIncident);
  const reopen = useStore((s) => s.reopenIncident);
  const track = useStore((s) => s.track);
  if (!incident.startAt) return null;
  const waiting = patients.filter((p) => p.status === 'waiting' && p.color !== 'K').length;
  const enroute = vehicles.filter((v) => v.status === 'transport').length;

  if (!incident.endAt) {
    return (
      <section className="section">
        <h2>案件結束</h2>
        {(waiting > 0 || enroute > 0) && (
          <p className="small" style={{ color: 'var(--orange)', fontWeight: 800, marginTop: 0 }}>
            ⚠ {[waiting ? `尚有 ${waiting} 位未後送` : '', enroute ? `${enroute} 台車運送中` : ''].filter(Boolean).join('、')}
          </p>
        )}
        <DoubleTapButton className="full end-btn" armedText="再按一次確認結束案件" onConfirm={end}>
          🏁 案件結束
        </DoubleTapButton>
      </section>
    );
  }
  const text = buildSummary(incident, patients, vehicles, runtime, now, track);
  return (
    <section className="section end-sec">
      <h2>案件總結</h2>
      <div className="report">{text}</div>
      <ShareButtons className="mt8" copyLabel="📋 複製總結" text={text} />
      <TimelineChart track={track ?? []} patients={patients} start={incident.startAt} end={incident.endAt} />
      <EndComposites />
      <div style={{ marginTop: 10, textAlign: 'right' }}>
        <DoubleTapButton className="sm del-sm" armedText="再按一次重新開啟" onConfirm={reopen}>
          重新開啟案件
        </DoubleTapButton>
      </div>
    </section>
  );
}

/** 手動存檔到「歷史案件」（同一案件覆寫） */
function ArchiveButton() {
  const startAt = useStore((s) => s.incident.startAt);
  const archivedAt = useStore((s) => s.archivedAt);
  const archive = useStore((s) => s.archiveCurrent);
  const [msg, setMsg] = useState('');
  if (!startAt) return null;
  return (
    <button
      className="btn primary"
      onClick={async () => {
        const ok = await archive();
        setMsg(ok ? '✔ 已存檔' : '存檔失敗');
        setTimeout(() => setMsg(''), 2000);
      }}
    >
      {msg || `💾 存檔案件${archivedAt ? `（上次 ${fmtClock(archivedAt)}）` : ''}`}
    </button>
  );
}

/** 後送病患傷情初步報告（回報文字下方） */
function TransportReport({ viewOnly = false }: { viewOnly?: boolean }) {
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const text = buildTransportReport(patients, vehicles, viewOnly);
  return (
    <section className="section">
      <h2>{viewOnly ? '後送病患去向' : '後送病患傷情初步報告'}</h2>
      {text ? (
        <>
          <div className="report">{viewOnly ? text.replace('【後送病患傷情初步報告】', '【後送病患去向】') : text}</div>
          {!viewOnly && <ShareButtons className="mt8" copyLabel="📋 複製報告" text={text} />}
        </>
      ) : (
        <div className="empty">尚無後送病患</div>
      )}
    </section>
  );
}

/** 案件結束：本案所有合成照片（可全部分享或存到手機） */
function EndComposites() {
  const patients = useStore((s) => s.patients);
  const { previews, files } = useStoredComposites(
    patients.map((p) => p.id),
    (pid) => patients.find((p) => p.id === pid)?.label ?? 'photo',
  );
  return <CaseComposites previews={previews} files={files} />;
}

/** 列印用後送清冊（R7）：只在列印時顯示；另加空白列供手寫 */
export function PrintManifest() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const operator = useConsent((s) => s.operator?.name ?? '');
  const rows = manifestRows(patients, vehicles);
  const head = ['代碼', '牌色', '拍拍尺', '狀態', '車號', '醫院', '出發', '備註／簽收'];
  const now = new Date();
  return (
    <div className="print-area" aria-hidden="true">
      <h1>後送清冊｜{caseTitle(incident) || '未命名案件'}</h1>
      <p>
        地點：{incident.location?.label ?? '—'}｜列印：{now.toLocaleString('zh-TW', { hour12: false })}｜列印者：{operator || '—'}
        ｜共 {patients.length} 人
      </p>
      <table>
        <thead>
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => <td key={j}>{c}</td>)}
              <td />
            </tr>
          ))}
          {Array.from({ length: 10 }, (_, i) => (
            <tr key={`b${i}`} className="blank">
              {head.map((h) => <td key={h} />)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="print-foot">本清冊含病患資訊，依保密規定保管，用畢依規定銷毀。</p>
    </div>
  );
}
