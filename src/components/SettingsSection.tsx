// 進階設定（事件頁）：先打開供後送官確認，按「確認並存檔」才生效；存檔內容隨交接共享，之後誰改都會同步
import { useState } from 'react';
import { create } from 'zustand';
import { fmtClock } from '../engine/actions';
import { optionOn, settingDiff, SETTING_GROUPS, SETTING_ROWS } from '../engine/settingRows';
import { useStore } from '../store/store';
import { useSync } from '../sync/client';
import type { Settings } from '../types';
import { Stepper } from './common';

/** 改了還沒存檔的項目：切換分頁再回來仍在；清除案件或換案件時丟掉 */
const useDraft = create<{ draft: Partial<Settings> }>(() => ({ draft: {} }));
useStore.subscribe((s, p) => {
  if (p.incident.startAt !== s.incident.startAt && p.incident.startAt) useDraft.setState({ draft: {} });
});

export function SettingsSection() {
  const saved = useStore((s) => s.incident.settings);
  const info = useStore((s) => s.incident.settingsSaved);
  const ended = useStore((s) => !!s.incident.endAt);
  const save = useStore((s) => s.saveSettings);
  const room = useSync((s) => s.room);
  const draft = useDraft((s) => s.draft);
  const [manual, setManual] = useState<boolean | null>(null);
  const st: Settings = { ...saved, ...draft };
  const changes = settingDiff(saved, st);
  const change = (p: Partial<Settings>) => useDraft.setState((s) => ({ draft: { ...s.draft, ...p } }));
  // 還沒有人確認過、或有沒存檔的修改：打開；確認後收合成一行
  const open = manual ?? ((!info && !ended) || changes.length > 0);
  const submit = () => {
    save(draft);
    useDraft.setState({ draft: {} });
    setManual(null);
  };
  return (
    <section className={`section settings-sec ${!info && !ended ? 'todo' : ''}`}>
      <button className={`btn sm full ${open ? 'on' : ''}`} aria-expanded={open} onClick={() => setManual(!open)}>
        ⚙ 進階設定 {info ? '' : '：請確認'} {open ? '▲' : '▼'}
      </button>
      <p className="small settings-state">
        {info ? `✔ ${info.by ? `${info.by} ` : ''}${fmtClock(info.at)} 已存檔` : '還沒確認，目前用預設值'}
        ｜救護車 {SETTING_ROWS[0].text(saved)}・裝載 {saved.loadMin} 分・交接 {saved.handoverMin} 分
      </p>
      {open && (
        <fieldset className="settings-body" disabled={ended}>
          {SETTING_GROUPS.map((g) => (
            <div key={g.id} className="settings-group">
              <h3>{g.name}</h3>
              {g.hint && <p className="muted small" style={{ margin: '0 0 4px' }}>{g.hint}</p>}
              {SETTING_ROWS.filter((r) => r.group === g.id && (r.show?.(st) ?? true)).map((r) => (
                <div key={r.id} className={`setrow ${r.text(saved) !== r.text(st) ? 'changed' : ''}`}>
                  <span>{r.label}</span>
                  {r.stepper ? (
                    <Stepper
                      value={r.stepper.get(st)}
                      min={r.stepper.min}
                      max={r.stepper.max}
                      step={r.stepper.step}
                      onChange={(v) => change(r.stepper!.patch(v, st))}
                      format={(v) => `${v}${r.stepper!.unit}`}
                    />
                  ) : (
                    <div className="seg">
                      {r.options!.map((o) => (
                        <button key={o.name} className={`btn sm ${optionOn(st, o.patch) ? 'on' : ''}`} onClick={() => change(o.patch)}>
                          {o.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
          <div className="settings-save">
            <p className="small">
              {changes.length ? `⚠ 改了 ${changes.length} 項還沒存檔：${changes.join('、')}` : room ? '存檔後，共享的夥伴會自動同步' : '存檔後，產生交接 QR Code 時會一起帶給加入的人'}
            </p>
            <div className="grid g2">
              <button className="btn" disabled={!changes.length} onClick={() => useDraft.setState({ draft: {} })}>
                放棄修改
              </button>
              <button className="btn go" disabled={!!info && !changes.length} onClick={submit}>
                {info && !changes.length ? '✔ 已存檔' : '💾 確認並存檔'}
              </button>
            </div>
          </div>
        </fieldset>
      )}
    </section>
  );
}
