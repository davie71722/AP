// 回報頁：一站通匯入／匯出。匯入前一定先給後送官看比對結果，按下才寫入
import { useMemo, useRef, useState } from 'react';
import { onestopCsv, onestopJson, onestopSheet, parseImport, planImport, readTextFile, type ImportItem } from '../exchange/onestop';
import { download } from '../report/report';
import { audit } from '../security/consent';
import { useStore } from '../store/store';
import { type Color } from '../types';
import { Sheet, ShareButtons } from './common';

const CN: Record<Color, string> = { R: '紅', Y: '黃', G: '綠', K: '黑' };

export function OneStopSection() {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const [importing, setImporting] = useState(false);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const noTag = patients.filter((p) => p.color !== 'K' && !p.personal?.patNo?.trim()).length;
  return (
    <section className="section onestop">
      <h2>
        一站通 <span className="muted small">匯入／匯出</span>
      </h2>
      {!incident.endAt && (
        <button className="btn primary full" onClick={() => setImporting(true)}>
          📥 匯入檢傷名單、派遣車輛
        </button>
      )}
      {patients.length > 0 && (
        <>
          {noTag > 0 && <p className="warn-line small-line">⚠ {noTag} 位沒有拍拍尺號碼，一站通對不到是哪一位</p>}
          {!incident.caseNo?.trim() && <p className="muted small" style={{ margin: '8px 0 0' }}>119 案號還沒填：到「事件」頁補上，兩邊才對得起來</p>}
          <h3>抄錄單 <span className="muted small">填一站通時照著看</span></h3>
          <ShareButtons small copyLabel="📋 複製抄錄單" text={onestopSheet(incident, patients, vehicles)} />
          <div className="grid g2 mt8">
            <button className="btn sm" onClick={() => download(`一站通-${stamp}.csv`, onestopCsv(incident, patients, vehicles), 'text/csv')}>
              匯出 CSV（Excel）
            </button>
            <button className="btn sm" onClick={() => download(`一站通-${stamp}.json`, JSON.stringify(onestopJson(incident, patients, vehicles), null, 2), 'application/json')}>
              匯出交換檔（廠商用）
            </button>
          </div>
        </>
      )}
      <p className="muted small" style={{ margin: '8px 0 0' }}>
        匯出不含姓名、電話。目前是檔案匯入匯出，還不是即時連線：要等消防局提供一站通的介接資料。
      </p>
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
    </section>
  );
}

function ImportSheet({ onClose }: { onClose: () => void }) {
  const incident = useStore((s) => s.incident);
  const patients = useStore((s) => s.patients);
  const vehicles = useStore((s) => s.vehicles);
  const importList = useStore((s) => s.importList);
  const [text, setText] = useState('');
  const [fileErr, setFileErr] = useState('');
  const file = useRef<HTMLInputElement>(null);
  /** 後送官改過勾選的改級項目（預設：變重才勾） */
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const parsed = useMemo(() => parseImport(text), [text]);
  const plan = useMemo(() => planImport(parsed, patients, vehicles, incident), [parsed, patients, vehicles, incident]);
  const of = <K extends ImportItem['kind']>(k: K) => plan.items.filter((x): x is Extract<ImportItem, { kind: K }> => x.kind === k);
  const news = of('new');
  const colors = of('color');
  const chosen = colors.filter((x) => pick[x.id] ?? x.worse);
  const fills = of('fill');
  const apply = [...news, ...chosen, ...fills];
  const todo = apply.length + plan.vehicles.length + (plan.caseNo ? 1 : 0);
  const count = (c: Color) => news.filter((x) => x.row.color === c).length;
  const label = !text.trim() ? '先貼上名單或選檔案' : !todo ? '沒有要匯入的項目'
    : `匯入${[news.length ? ` 新增 ${news.length} 位` : '', chosen.length ? ` 改級 ${chosen.length} 位` : '', plan.vehicles.length ? ` ${plan.vehicles.length} 台車` : ''].filter(Boolean).join('、') || '資料'}`;
  const open = async (f?: File) => {
    if (!f) return;
    setFileErr('');
    if (/\.(xlsx?|pdf|docx?)$/i.test(f.name)) return setFileErr('這種檔案讀不到：請在 Excel 選取表格後複製、貼到上面，或另存成 CSV');
    if (f.size > 2_000_000) return setFileErr('檔案太大（超過 2 MB），不像是傷患名單');
    setText(await readTextFile(f));
    setPick({});
  };
  const save = () => {
    if (!todo) return;
    importList({ items: apply, vehicles: plan.vehicles, caseNo: plan.caseNo });
    audit('匯入一站通名單', `新增 ${news.length}、改級 ${chosen.length}、車輛 ${plan.vehicles.length}`);
    onClose();
  };
  return (
    <Sheet onClose={onClose} ownAction action={{ label, disabled: !todo, onClick: save }} dirty={todo ? '名單還沒按「匯入」' : ''}>
      <h2>匯入名單</h2>
      <p className="small" style={{ margin: '0 0 8px' }}>
        從一站通、Excel 複製表格貼上，或選 CSV 檔。至少要有<b>拍拍尺（傷票）號碼</b>和<b>檢傷顏色</b>；車輛代號如「新工91、湖口92」也可以貼。
      </p>
      <textarea
        className="import-box"
        value={text}
        rows={5}
        placeholder={'A0123 紅 男 45\nA0124 黃 女\n或貼車號：新工91、湖口92'}
        onChange={(e) => (setText(e.target.value.slice(0, 2_000_000)), setPick({}))}
      />
      <div className="grid g2">
        <button className="btn sm" onClick={() => file.current?.click()}>
          📂 選擇檔案
        </button>
        <button className="btn sm" disabled={!text} onClick={() => (setText(''), setPick({}))}>
          清除
        </button>
      </div>
      <input ref={file} type="file" accept=".csv,.txt,.tsv,.json,text/csv,text/plain,application/json" hidden onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} />
      {fileErr && <p className="warn-line" role="alert">⚠ {fileErr}</p>}
      {text.trim() && (
        <div className="import-plan">
          {news.length > 0 && (
            <div>
              <h3>新增 {news.length} 位</h3>
              <div className="import-chips">
                {(['R', 'Y', 'G', 'K'] as Color[]).filter(count).map((c) => <span key={c} className={`chip ${c}`}>{CN[c]} {count(c)}</span>)}
              </div>
              <p className="muted small import-list">{news.map((x) => `${x.row.tagNo} ${CN[x.row.color!]}`).join('、')}</p>
            </div>
          )}
          {colors.length > 0 && (
            <div>
              <h3>檢傷和現場登錄不同 {colors.length} 位</h3>
              <p className="muted small" style={{ margin: 0 }}>打勾的才改。名單比較重的已先勾；變輕或黑牌請確認後再勾</p>
              {colors.map((x) => (
                <label key={x.id} className="import-diff">
                  <input type="checkbox" checked={pick[x.id] ?? x.worse} onChange={(e) => setPick({ ...pick, [x.id]: e.target.checked })} />
                  <span className={`chip ${x.from}`}>{x.label}</span> ➔ <span className={`chip ${x.row.color}`}>{CN[x.row.color!]}</span>
                  <span className="muted small">{x.row.tagNo}</span>
                </label>
              ))}
            </div>
          )}
          {fills.length > 0 && <p className="small">補上性別、年齡或註解：{fills.map((x) => x.label).join('、')}</p>}
          {plan.vehicles.length > 0 && <p className="small">🚑 加入趕赴中：<b>{plan.vehicles.join('、')}</b>（到場後點車輛按「已到場待命」）</p>}
          {plan.caseNo && <p className="small">119 案號：<b>{plan.caseNo}</b></p>}
          {of('same').length > 0 && <p className="muted small">已有、不用改：{of('same').length} 位</p>}
          {of('done').length > 0 && <p className="muted small">已送出或離開、不更動：{of('done').map((x) => x.label).join('、')}</p>}
          {plan.repeated.length > 0 && <p className="warn-line small-line">⚠ 名單裡號碼重複，以最後一筆為準：{plan.repeated.join('、')}</p>}
          {parsed.ignored.length > 0 && <p className="muted small">不匯入：{parsed.ignored.join('、')}</p>}
          {parsed.skipped.length > 0 && (
            <div className="warn-line import-skip">
              <b>⚠ {parsed.skipped.length} 列沒有匯入，請核對</b>
              {parsed.skipped.slice(0, 8).map((k, i) => (
                <div key={i} className="small">第 {k.line} 列「{k.text}」：{k.reason}</div>
              ))}
              {parsed.skipped.length > 8 && <div className="small">…還有 {parsed.skipped.length - 8} 列</div>}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
