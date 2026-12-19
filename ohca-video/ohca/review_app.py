"""本機覆核介面：python -m ohca review --case-dir results/CASE

逐幀檢視、跳到事件前後 5 秒、修改軌道 A 狀態、分割、合併、採用或不採用候選、
標記階段與電擊器事件、指定急救範圍，並即時重算。原片唯讀，只在本機處理。
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import altair as alt
import pandas as pd
import streamlit as st

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ohca import review_ops  # noqa: E402
from ohca.decode import frame_at, frame_times  # noqa: E402
from ohca.engine import compute  # noqa: E402
from ohca.export import export_case  # noqa: E402
from ohca.model import (  # noqa: E402
    DEVICE_EVENT_TYPES, PHASE_TYPES, PROVIDERS, STATES, Episode, Exclusion, Timeline,
)
from ohca.summary import answer_lines  # noqa: E402
from ohca.timeutil import fmt_ms, parse_time  # noqa: E402

COLORS = {"MANUAL": "#2b8a3e", "LUCAS": "#1971c2", "ACTIVE_OTHER": "#7048e8", "PAUSE": "#e03131",
          "UNKNOWN": "#adb5bd"}


def _case_dir() -> Path:
    args = sys.argv[1:]
    if "--case-dir" in args:
        return Path(args[args.index("--case-dir") + 1])
    return Path(os.environ.get("OHCA_CASE_DIR", "."))


def _load(case_dir: Path) -> Timeline:
    if "tl" not in st.session_state:
        st.session_state.tl = Timeline.load(case_dir / "timeline.json")
        st.session_state.t = 0
        st.session_state.dirty = False
        st.session_state.msg = ""
    return st.session_state.tl


def _changed(msg: str) -> None:
    st.session_state.dirty = True
    st.session_state.msg = msg


@st.cache_data(show_spinner=False)
def _frame_times(path: str):
    return frame_times(path)


@st.cache_data(show_spinner=False, max_entries=64)
def _frame(path: str, t_ms: int):
    return frame_at(path, t_ms)


def _source_at(tl: Timeline, t: int):
    for s in tl.sources:
        end = s.offset_ms + (s.duration_ms or 0)
        if s.offset_ms <= t <= end:
            return s
    return tl.sources[0] if tl.sources else None


def _queue(tl: Timeline, r):
    items = []
    for c in sorted(tl.candidates, key=lambda c: c.start_ms):
        if c.status == "open":
            items.append((c.start_ms, c.end_ms, f"候選 {c.candidate_id} {c.kind}"))
    for p in r.pieces:
        if p.state == "UNKNOWN":
            items.append((p.start_ms, p.end_ms, f"未知 {p.segment_id or ''}"))
    for s in r.shocks:
        if s.status == "suspected" or s.needs_review:
            t = s.shock_ms or 0
            items.append((t, t + 1, f"電擊 {s.shock_id} {s.status}"))
    for ph in tl.phases:
        if ph.start_ms is not None:
            items.append((ph.start_ms, ph.end_ms or ph.start_ms + 1, f"階段 {ph.phase_id} {ph.type}"))
    for p in r.pauses:
        items.append((p.visible_start_ms, p.visible_end_ms, f"停壓 {p.pause_id}"))
    order = {"候選": 0, "未知": 1, "電擊": 2, "階段": 3, "停壓": 4}
    items.sort(key=lambda x: (order.get(x[2][:2], 9), x[0]))
    return items


def _chart(tl: Timeline, r, t_now: int):
    rows = []
    for p in r.pieces:
        rows.append({"軌道": "A 狀態", "start": p.start_ms / 1000, "end": p.end_ms / 1000, "label": p.state,
                     "審查": p.review_status})
    for ph in tl.phases:
        if ph.start_ms is not None:
            rows.append({"軌道": "B 階段", "start": ph.start_ms / 1000,
                         "end": (ph.end_ms or ph.start_ms + 300) / 1000, "label": ph.type, "審查": ph.review_status})
    for e in tl.device_events:
        t = e.time_ms if e.time_ms is not None else e.evidence_ms
        if t is not None:
            rows.append({"軌道": "C 電擊器", "start": t / 1000, "end": (t + 400) / 1000,
                         "label": f"{e.type}/{e.status}", "審查": e.review_status})
    for c in tl.candidates:
        if c.status == "open":
            rows.append({"軌道": "候選", "start": c.start_ms / 1000, "end": c.end_ms / 1000, "label": c.kind,
                         "審查": "open"})
    if not rows:
        return None
    df = pd.DataFrame(rows)
    domain = list(COLORS) + sorted(set(df["label"]) - set(COLORS))
    rng = list(COLORS.values()) + ["#f08c00", "#0ca678", "#c2255c", "#5c940d", "#495057"] * 10
    bars = alt.Chart(df).mark_bar(height=18).encode(
        x=alt.X("start:Q", title="秒"), x2="end:Q", y=alt.Y("軌道:N", sort=["A 狀態", "B 階段", "C 電擊器", "候選"]),
        color=alt.Color("label:N", scale=alt.Scale(domain=domain, range=rng[:len(domain)]), legend=alt.Legend(title="")),
        tooltip=["軌道", "label", "start", "end", "審查"])
    rule = alt.Chart(pd.DataFrame({"x": [t_now / 1000]})).mark_rule(color="black").encode(x="x:Q")
    return (bars + rule).properties(height=170).interactive(bind_y=False)


def main() -> None:
    st.set_page_config(page_title="OHCA 影片覆核", layout="wide")
    case_dir = _case_dir()
    tl = _load(case_dir)
    r = compute(tl)
    st.title(f"OHCA 影片覆核｜{tl.case_id}")
    st.caption("事後品管與研究用，不得用於即時急救指揮。原片唯讀，只在本機處理。")

    with st.sidebar:
        reviewer = st.text_input("審查者代碼（修改必填）", key="reviewer")
        st.write(f"版本 {tl.version}" + ("｜有未儲存修改" if st.session_state.dirty else ""))
        if st.session_state.msg:
            st.info(st.session_state.msg)
        c1, c2 = st.columns(2)
        if c1.button("儲存", width="stretch"):
            review_ops.finalize_version(tl)
            tl.save(case_dir / "timeline.json")
            st.session_state.dirty = False
            st.session_state.msg = f"已儲存版本 {tl.version}"
            st.rerun()
        if c2.button("匯出報表", width="stretch"):
            review_ops.finalize_version(tl)
            out, issues = export_case(tl, case_dir)
            st.session_state.dirty = False
            st.session_state.msg = f"已匯出 {out.name}" + (f"（{len(issues)} 項提醒）" if issues else "")
            st.rerun()
        st.subheader("待覆核清單")
        q = _queue(tl, r)
        labels = [f"{fmt_ms(a)}｜{lab}" for a, b, lab in q]
        pick = st.selectbox("優先：候選、未知、電擊、階段交界", ["（不選）"] + labels, key="queue")
        if pick != "（不選）":
            a, b, lab = q[labels.index(pick)]
            st.session_state.sel = (a, b, lab)
            if st.button("跳到事件前 5 秒"):
                st.session_state.t = max(0, a - 5000)
                st.rerun()

    m = r.metrics
    t = r.totals
    cols = st.columns(6)
    cols[0].metric("分析期間", f"{t.T / 1000:.1f} s")
    cols[1].metric("按壓", f"{t.C / 1000:.1f} s")
    cols[2].metric("停壓", f"{t.P / 1000:.1f} s")
    cols[3].metric("未知", f"{t.U / 1000:.1f} s")
    cols[4].metric("CCF", f"{m['ccf_pct']:.2f}%" if m["ccf_pct"] is not None else
                   (f"{m['ccf_low_pct']}–{m['ccf_high_pct']}%" if m["ccf_low_pct"] is not None else "—"))
    cols[5].metric("電擊", f"{r.shock_status}（{r.confirmed_count}）")

    ch = _chart(tl, r, st.session_state.t)
    if ch is not None:
        st.altair_chart(ch, width="stretch")

    left, right = st.columns([3, 2])
    with left:
        src = _source_at(tl, st.session_state.t)
        nav = st.columns(7)
        steps = [("−5 s", -5000), ("−1 s", -1000), ("−1 幀", "prev"), ("+1 幀", "next"), ("+1 s", 1000), ("+5 s", 5000)]
        for i, (lab, d) in enumerate(steps):
            if nav[i].button(lab, key=f"nav{i}"):
                if isinstance(d, int):
                    st.session_state.t = max(0, st.session_state.t + d)
                elif src is not None:
                    ft = _frame_times(src.path) + src.offset_ms
                    import numpy as np
                    k = int(np.searchsorted(ft, st.session_state.t))
                    if d == "next":
                        k = min(len(ft) - 1, k + (1 if k < len(ft) and ft[k] <= st.session_state.t else 0))
                    else:
                        k = max(0, k - 1)
                    st.session_state.t = int(ft[k])
                st.rerun()
        with nav[6].popover("跳至"):
            with st.form("jump_form"):
                jump = st.text_input("時間（HH:MM:SS.sss 或秒）", fmt_ms(st.session_state.t))
                if st.form_submit_button("跳") and parse_time(jump) is not None:
                    st.session_state.t = max(0, parse_time(jump))
                    st.rerun()
        if src is not None and Path(src.path).exists():
            img, ft = _frame(src.path, int(st.session_state.t - src.offset_ms))
            if img is not None:
                st.image(img, caption=f"{src.source_id} 統一時間 {fmt_ms(st.session_state.t)}"
                                      f"（此幀 {fmt_ms((ft or 0) + src.offset_ms)}）", width="stretch")
            with st.expander("播放（一般速度；慢放請用逐幀按鈕）"):
                st.video(src.path, start_time=int(max(0, st.session_state.t - src.offset_ms) / 1000))
        else:
            st.warning("找不到影片檔，只能編輯時間軸")
        here = r.state_at(st.session_state.t)
        st.write(f"目前狀態：**{here.state if here else '範圍外'}**"
                 + (f"（{here.segment_id}，{here.review_status}，{fmt_ms(here.start_ms)}–{fmt_ms(here.end_ms)}）" if here else ""))

    with right:
        tabs = st.tabs(["軌道 A", "候選", "階段 B", "電擊器 C", "急救範圍", "結果"])
        sel = st.session_state.get("sel")
        with tabs[0]:
            d0 = sel[0] if sel else st.session_state.t
            d1 = sel[1] if sel else st.session_state.t + 1000
            with st.form("set_state"):
                a = st.text_input("起", fmt_ms(d0))
                b = st.text_input("訖", fmt_ms(d1))
                state = st.selectbox("狀態", STATES)
                provider = st.selectbox("徒手者（MANUAL 才用）", PROVIDERS)
                reason = st.text_input("理由（必填）")
                if st.form_submit_button("套用"):
                    try:
                        review_ops.set_state(tl, parse_time(a), parse_time(b), state, reviewer, reason,
                                             provider=provider if state == "MANUAL" else None)
                        _changed(f"{fmt_ms(parse_time(a))}–{fmt_ms(parse_time(b))} 改為 {state}")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
            c1, c2, c3 = st.columns(3)
            if here and here.segment_id:
                if c1.button("在目前時間分割"):
                    try:
                        review_ops.split_segment(tl, here.segment_id, st.session_state.t, reviewer)
                        _changed("已分割")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
                if c2.button("與下一段合併"):
                    segs = tl.sorted_segments()
                    i = next((k for k, s in enumerate(segs) if s.segment_id == here.segment_id), None)
                    try:
                        if i is None or i + 1 >= len(segs):
                            raise review_ops.ReviewError("沒有下一段")
                        review_ops.merge_segments(tl, segs[i].segment_id, segs[i + 1].segment_id, reviewer,
                                                  state=here.state)
                        _changed("已合併")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
                if c3.button("確認此段"):
                    try:
                        review_ops.mark_reviewed(tl, here.segment_id, reviewer)
                        _changed("已確認")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
        with tabs[1]:
            opens = [c for c in tl.candidates if c.status == "open"]
            if not opens:
                st.write("沒有未處理候選")
            else:
                ids = [f"{c.candidate_id} {c.kind} {fmt_ms(c.start_ms)}–{fmt_ms(c.end_ms)}" for c in opens]
                k = st.selectbox("候選", ids, key="cand")
                c = opens[ids.index(k)]
                st.caption(c.note)
                over = st.selectbox("採用為", [c.suggested_state or "（請選）"] + [s for s in STATES if s != c.suggested_state])
                force = st.checkbox("覆蓋既有判讀（預設只填補 UNKNOWN）")
                why = st.text_input("理由", key="cand_reason")
                b1, b2, b3 = st.columns(3)
                if b1.button("看前 5 秒"):
                    st.session_state.t = max(0, c.start_ms - 5000)
                    st.rerun()
                if b2.button("採用"):
                    try:
                        review_ops.accept_candidate(tl, c.candidate_id, reviewer, why,
                                                    state=None if over == "（請選）" else over,
                                                    only_unknown=not force)
                        _changed(f"已採用 {c.candidate_id}")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
                if b3.button("不採用"):
                    try:
                        review_ops.reject_candidate(tl, c.candidate_id, reviewer, why or "不採用")
                        _changed(f"不採用 {c.candidate_id}")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
        with tabs[2]:
            with st.form("phase"):
                typ = st.selectbox("類型", PHASE_TYPES)
                a = st.text_input("起（空白＝看不到）", fmt_ms(st.session_state.t))
                b = st.text_input("訖（空白＝看不到／單一時間點）", "")
                att = st.number_input("第幾次嘗試", 1, 20, 1)
                why = st.text_input("理由／備註")
                if st.form_submit_button("新增階段"):
                    try:
                        review_ops.upsert_phase(tl, reviewer, why or "人工標記", type=typ, start_ms=parse_time(a),
                                                end_ms=parse_time(b), start_truncated=parse_time(a) is None,
                                                end_truncated=parse_time(b) is None and typ != "FIRST_LUCAS",
                                                attempt=int(att), note=why)
                        _changed(f"新增階段 {typ}")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
            if tl.phases:
                st.dataframe(pd.DataFrame([{"id": p.phase_id, "類型": p.type, "起": fmt_ms(p.start_ms),
                                            "訖": fmt_ms(p.end_ms), "次": p.attempt} for p in tl.phases]),
                             hide_index=True)
                dp = st.selectbox("刪除階段", ["（不刪）"] + [p.phase_id for p in tl.phases])
                if dp != "（不刪）" and st.button("刪除所選階段"):
                    review_ops.delete_phase(tl, dp, reviewer, "人工刪除")
                    _changed(f"刪除 {dp}")
                    st.rerun()
        with tabs[3]:
            with st.form("event"):
                typ = st.selectbox("事件", DEVICE_EVENT_TYPES, index=DEVICE_EVENT_TYPES.index("DELIVERED"))
                status = st.selectbox("狀態", ["confirmed", "suspected", "rejected"])
                tt = st.text_input("時間", fmt_ms(st.session_state.t))
                is_ev = st.checkbox("此時間就是事件瞬間（延後語音請取消）", value=True)
                src_kind = st.selectbox("依據", ["screen", "voice", "video", "device_record", "annotation"])
                dev = st.text_input("裝置代碼", "AED1")
                sid = st.text_input("電擊代碼（同一次電擊的多筆證據填相同代碼）", "")
                why = st.text_input("理由／證據描述")
                if st.form_submit_button("新增事件"):
                    try:
                        tm = parse_time(tt)
                        review_ops.upsert_device_event(tl, reviewer, why or "人工標記", type=typ, status=status,
                                                       time_ms=tm if is_ev else None, evidence_ms=tm,
                                                       time_is_event=is_ev, source=src_kind, device_id=dev or None,
                                                       shock_id=sid or None, note=why)
                        _changed(f"新增 {typ}")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
            for d in tl.devices:
                st.write(f"裝置 {d.device_id}：紀錄{'完整' if d.record_complete else '不完整'}")
            if tl.device_events:
                st.dataframe(pd.DataFrame([{"id": e.event_id, "事件": e.type, "狀態": e.status,
                                            "時間": fmt_ms(e.time_ms if e.time_ms is not None else e.evidence_ms),
                                            "依據": e.source, "電擊代碼": e.shock_id} for e in tl.device_events]),
                             hide_index=True)
                de = st.selectbox("刪除事件", ["（不刪）"] + [e.event_id for e in tl.device_events])
                if de != "（不刪）" and st.button("刪除所選事件"):
                    review_ops.delete_device_event(tl, de, reviewer, "人工刪除")
                    _changed(f"刪除 {de}")
                    st.rerun()
        with tabs[4]:
            st.write(f"目前：{tl.scope.label}｜{'已確認' if tl.scope.confirmed else '未確認'}")
            ep0 = tl.scope.episodes[0] if tl.scope.episodes else None
            with st.form("scope"):
                a = st.text_input("急救起", fmt_ms(ep0.start_ms) if ep0 else "")
                b = st.text_input("急救訖", fmt_ms(ep0.end_ms) if ep0 else "")
                basis = st.text_input("依據", ep0.basis if ep0 else "")
                ts = st.checkbox("起點是真正的急救開始", value=bool(ep0 and ep0.start_is_true_start))
                te = st.checkbox("終點是真正的急救結束（停止急救／確認 ROSC／交接）", value=bool(ep0 and ep0.end_is_true_end))
                er = st.text_input("結束原因", ep0.end_reason if ep0 else "")
                ex = st.text_area("排除區間（每行：起,訖,原因）",
                                  "\n".join(f"{fmt_ms(x.start_ms)},{fmt_ms(x.end_ms)},{x.reason}" for x in tl.scope.exclusions))
                ok = st.checkbox("此為完整急救範圍（審查者確認）", value=tl.scope.confirmed)
                if st.form_submit_button("套用範圍（單一分段）"):
                    try:
                        exc = []
                        for line in ex.splitlines():
                            if line.strip():
                                p = [x.strip() for x in line.split(",", 2)]
                                exc.append(Exclusion(parse_time(p[0]), parse_time(p[1]), p[2] if len(p) > 2 else ""))
                        review_ops.set_scope(tl, reviewer, basis or "審查者指定",
                                             [Episode("E1", parse_time(a), parse_time(b), basis, ts, te, er)], exc, ok)
                        _changed("已更新急救範圍")
                        st.rerun()
                    except Exception as e:  # noqa: BLE001
                        st.error(str(e))
            st.caption("多個急救分段（例如中間 ROSC 後再停止）請用標註 CSV 的 SCOPE 列匯入。")
        with tabs[5]:
            st.text("\n".join(answer_lines(tl, r)))


main()
