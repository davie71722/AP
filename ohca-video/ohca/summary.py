"""每案首頁：直接回答規格的五個問題。"""
from __future__ import annotations

from typing import List

from .engine import CaseResult
from .model import COMPRESSION_STATES, LUCAS, MANUAL, Timeline
from .timeutil import fmt_ms, fmt_sec

DISCLAIMER = ("用途限事後品管與研究，不得用於即時急救指揮。影片動作只能支持按壓活動判讀，"
              "不能據此確認灌流、按壓深度、心律或 ROSC。")

MANUAL_ITEMS = [
    "徒手按壓的身分（EMT／旁觀者）與 MANUAL 類型：自動判讀只標 ACTIVE_OTHER，需審查者指定或以情境設定套用",
    "急救起訖、排除區間（ROSC 期間等）：需審查者指定，否則僅為「影片可見期間」",
    "軌道 B 階段（置板、裝機、搬運、上車）：目前需人工標記",
    "電擊：需裝置紀錄、螢幕訊息或可辨識的放電語音，自動流程不判定放電",
    "音訊節律候選：機器聲不足以單獨確認按壓，需覆核後採用",
]


def _pct_text(v) -> str:
    return "—" if v is None else f"{v:.2f}%"


def _merge(pieces, states):
    out = []
    for p in pieces:
        if p.state in states:
            if out and out[-1][1] == p.start_ms:
                out[-1] = (out[-1][0], p.end_ms)
            else:
                out.append((p.start_ms, p.end_ms))
    return out


def answer_lines(tl: Timeline, r: CaseResult) -> List[str]:
    L: List[str] = []
    t = r.totals
    m = r.metrics
    L.append(f"個案 {tl.case_id}｜範圍：{r.scope_label}{'（已確認）' if r.scope_confirmed else '（未確認，需覆核）'}"
             f"｜{len(r.parts)} 段納入區間，共 {fmt_sec(t.T)}")
    n_auto = sum(1 for p in r.pieces if p.review_status != "reviewed")
    open_c = sum(1 for c in tl.candidates if c.status == "open")
    L.append(f"覆核狀態：軌道 A 共 {len(r.pieces)} 段，其中 {n_auto} 段仍為自動初判；未處理候選 {open_c} 筆")
    L.append("")
    # Q1
    L.append("一、哪些時段由 EMT 徒手按壓？LUCAS 何時開始實際按壓？中途是否改回徒手？")
    manual = [p for p in r.pieces if p.state == MANUAL]
    if manual:
        for a, b in _merge(r.pieces, (MANUAL,)):
            provs = sorted({p.provider or "UNKNOWN" for p in manual if a <= p.start_ms < b})
            L.append(f"　徒手 {fmt_ms(a)}–{fmt_ms(b)}（{fmt_sec(b - a)}，{'/'.join(provs)}）")
    else:
        L.append("　沒有判為徒手（MANUAL）的時段" + ("；另有未指明方式的按壓（ACTIVE_OTHER）"
                                                if t.A > 0 else ""))
    fl = r.install.get("first_lucas_ms")
    L.append(f"　LUCAS 首次確認實際按壓：{fmt_ms(fl) if fl is not None else '未確認'}"
             + ("（若影片開始時已在按壓，這只是影片中第一次看到，不是開始時間）"
                if fl is not None and r.parts and fl - r.parts[0].start_ms <= 1000 else ""))
    back = [p for p in manual if fl is not None and p.start_ms > fl]
    L.append(f"　LUCAS 後改回徒手：{'是，' + '、'.join(fmt_ms(p.start_ms) for p in back) if back else '未見'}")
    L.append("")
    # Q2
    L.append("二、每次何時停、何時恢復、停多久？總共停多久？最長一次在哪裡？")
    if not r.pauses:
        L.append("　未判讀到停壓")
    for p in r.pauses:
        dur = fmt_sec(p.observed_pause_ms)
        if p.censored:
            dur = "至少 " + dur
        L.append(f"　{p.pause_id} 停 {fmt_ms(p.stop_ms) or '（未見停止點）'} → 恢復 {fmt_ms(p.resume_ms) or '（未見恢復）'}"
                 f"｜{dur}｜{p.before_mode}→{p.after_mode}" + (f"｜原因：{p.reason}（{p.certainty}）" if p.reason else ""))
    lc = r.longest_complete
    L.append(f"　完整停壓 {len(r.complete_pauses)} 次，截斷片段 {sum(1 for p in r.pauses if p.censored)} 段；"
             f"確認停壓總計 {fmt_sec(t.P)}；最長完整停壓 "
             + (f"{lc.pause_id}（{fmt_ms(lc.visible_start_ms)} 起，{fmt_sec(lc.observed_pause_ms)}）" if lc else "—"))
    L.append("")
    # Q3
    L.append("三、放背板、安裝機身及搬運上車期間各有多少秒停壓？上車前後有無持續按壓？")
    ins = r.install
    if ins.get("install_duration_ms") is not None:
        L.append(f"　裝機歷時（{ins['install_start_basis']} 開始至首次機械按壓）{fmt_sec(ins['install_duration_ms'])}，"
                 f"其中停壓 {fmt_sec(ins['install_pause_ms'])}、未知 {fmt_sec(ins['install_unknown_ms'])}")
        L.append(f"　置板期間停壓 {fmt_sec(ins['backplate_pause_ms'])}；裝機架期間停壓 {fmt_sec(ins['mount_pause_ms'])}；"
                 f"徒手轉機械最後一次停壓 {fmt_sec(ins['transition_pause_ms'])}")
    else:
        L.append("　沒有可計算的置板／裝機紀錄（需在軌道 B 標記，或 LUCAS 在影片開始前已裝好）")
    if r.loading:
        for ld in r.loading:
            L.append(f"　上車 {ld['phase_id']}（第 {ld['attempt']} 次）：期間有無停壓 {ld['pause_status']}；"
                     f"與上車重疊停壓 {fmt_sec(ld['pause_overlap_ms'])}；跨上車整次停壓 {fmt_sec(ld['whole_pause_ms'])}；"
                     f"上車完成後恢復按壓 {fmt_sec(ld['resume_delay_ms'])}")
    else:
        L.append("　沒有上車（LOADING）階段標記")
    L.append("")
    # Q4
    L.append("四、有沒有實際放電？幾次？每次時間及電擊前後停壓多久？依據為何？")
    cnt = f"{r.confirmed_count} 次" if r.count_complete else f"至少 {r.confirmed_count} 次"
    L.append(f"　判定：{r.shock_status}｜確認 {cnt if r.confirmed_count else '0 次'}，疑似 {r.suspected_count} 筆"
             f"｜裝置紀錄{'完整' if r.count_complete else '不完整或未提供'}")
    for s in r.shocks:
        L.append(f"　{s.shock_id}（{s.status}）{fmt_ms(s.shock_ms) or '時間不明'}｜依據：{s.time_source or '見證據'}"
                 f"｜電擊前停壓 {fmt_sec(s.pre_ms)}、後 {fmt_sec(s.post_ms)}" + ("｜需覆核" if s.needs_review else ""))
    L.append("")
    # Q5
    L.append("五、分析涵蓋多久？徒手與機械各壓多久？CCF 為多少？多少時間無法判讀？")
    L.append(f"　分析期間 {fmt_sec(t.T)}；徒手 {fmt_sec(t.M)}、LUCAS {fmt_sec(t.L)}、其他／未指明 {fmt_sec(t.A)}；"
             f"停壓 {fmt_sec(t.P)}；無法判讀 {fmt_sec(t.U)}（可判讀比例 {_pct_text(m['coverage_pct'])}）")
    if m["ccf_pct"] is not None:
        L.append(f"　CCF {_pct_text(m['ccf_pct'])}" + ("（全案）" if r.scope_confirmed else "（僅影片可見期間，非全案值）"))
    else:
        L.append(f"　CCF 可能範圍 {_pct_text(m['ccf_low_pct'])}–{_pct_text(m['ccf_high_pct'])}（上下界，非信賴區間）；"
                 f"可判讀期間 CCF {_pct_text(m['observed_ccf_pct'])}（分母為可判讀的 {fmt_sec(t.C + t.P)}，不能當全案值）")
    if r.issues:
        L.append("")
        L.append("檢查提醒：")
        L += [f"　- {i}" for i in r.issues]
    L.append("")
    L.append("仍需人工處理：")
    L += [f"　- {x}" for x in MANUAL_ITEMS]
    L.append("")
    L.append(DISCLAIMER)
    return L
