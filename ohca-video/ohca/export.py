"""匯出 report.xlsx、同名分表 CSV（UTF-8 BOM）與可重新匯入的 timeline.json。"""
from __future__ import annotations

import csv
from pathlib import Path
from typing import Any, Dict, List, Tuple

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from .engine import CaseResult, compute
from .model import Timeline
from .summary import answer_lines
from .timeutil import fmt_ms


def _review_status(tl: Timeline, r: CaseResult) -> str:
    if not r.pieces:
        return "auto"
    reviewed = all(p.review_status == "reviewed" for p in r.pieces)
    open_c = any(c.status == "open" for c in tl.candidates)
    if reviewed and not open_c:
        return "reviewed"
    if any(p.review_status == "reviewed" for p in r.pieces) or any(a for a in tl.audit):
        return "partial"
    return "auto"


def tables(tl: Timeline, r: CaseResult) -> Dict[str, Tuple[List[str], List[List[Any]]]]:
    t, m = r.totals, r.metrics
    lc = r.longest_complete
    reasons = []
    if m["ccf_pct"] is None and t.T > 0:
        reasons.append("ccf_pct 留白：有無法判讀時間（U>0），改報 ccf_low_pct–ccf_high_pct")
    if not r.scope_confirmed:
        reasons.append("急救範圍未經審查者確認，比率只代表影片可見期間")
    if t.T == 0:
        reasons.append("無納入區間，比率均為空")
    cases_cols = ["case_id", "scope", "start_ms", "end_ms", "T_ms", "M_ms", "L_ms", "A_ms", "P_ms", "U_ms",
                  "coverage_pct", "ccf_pct", "ccf_low_pct", "ccf_high_pct", "observed_ccf_pct",
                  "pause_count_complete", "truncated_count", "longest_complete_ms", "shock_status",
                  "confirmed_count", "suspected_count", "count_complete", "review_status", "missing_reason"]
    cases = [[tl.case_id, f"{r.scope_label}{'（已確認）' if r.scope_confirmed else '（未確認）'}",
              min((p.start_ms for p in r.parts), default=None), max((p.end_ms for p in r.parts), default=None),
              t.T, t.M, t.L, t.A, t.P, t.U, m["coverage_pct"], m["ccf_pct"], m["ccf_low_pct"], m["ccf_high_pct"],
              m["observed_ccf_pct"], len(r.complete_pauses), sum(1 for p in r.pauses if p.censored),
              lc.observed_pause_ms if lc else None, r.shock_status, r.confirmed_count, r.suspected_count,
              r.count_complete, _review_status(tl, r), "；".join(reasons)]]
    seg_cols = ["case_id", "episode_id", "segment_id", "start_ms", "end_ms", "state", "provider", "evidence_id",
                "review_status", "start_hms", "end_hms", "note"]
    segs = [[tl.case_id, p.episode_id, p.segment_id or "", p.start_ms, p.end_ms, p.state, p.provider,
             p.evidence_id, p.review_status, fmt_ms(p.start_ms), fmt_ms(p.end_ms), p.note] for p in r.pieces]
    pause_cols = ["case_id", "pause_id", "episode_id", "visible_start_ms", "visible_end_ms", "stop_ms", "resume_ms",
                  "observed_pause_ms", "before_mode", "after_mode", "left_censored", "right_censored",
                  "phase_ids", "reason", "certainty", "evidence_id", "display", "missing_reason"]
    pauses = []
    for p in r.pauses:
        miss = []
        if p.stop_ms is None:
            miss.append("stop_ms 留白：左側截斷，未見實際停止點")
        if p.resume_ms is None:
            miss.append("resume_ms 留白：右側截斷，未見恢復")
        disp = f"{'至少 ' if p.censored else ''}{p.observed_pause_ms / 1000:.1f} 秒（{fmt_ms(p.visible_start_ms)}–{fmt_ms(p.visible_end_ms)}）"
        pauses.append([tl.case_id, p.pause_id, p.episode_id, p.visible_start_ms, p.visible_end_ms, p.stop_ms,
                       p.resume_ms, p.observed_pause_ms, p.before_mode, p.after_mode, p.left_censored,
                       p.right_censored, ",".join(p.phase_ids), p.reason, p.certainty, p.evidence_id, disp,
                       "；".join(miss)])
    phase_cols = ["case_id", "phase_id", "type", "attempt", "start_ms", "end_ms", "start_truncated", "end_truncated",
                  "pause_overlap_ms", "whole_pause_ms", "unknown_ms", "pause_ids", "pause_status",
                  "resume_delay_ms", "ccf_pct", "ccf_low_pct", "ccf_high_pct", "missing_reason"]
    phases = []
    for ph in r.phases:
        miss = ""
        if ph.end_ms is None and ph.type != "FIRST_LUCAS":
            miss = "終點看不到（截斷）"
        elif ph.resume_delay_ms is None and ph.type == "LOADING":
            miss = "上車完成時無連續按壓證據，恢復延遲無法判定"
        phases.append([tl.case_id, ph.phase_id, ph.type, ph.attempt, ph.start_ms, ph.end_ms, ph.start_truncated,
                       ph.end_truncated, ph.pause_overlap_ms, ph.whole_pause_ms, ph.unknown_ms,
                       ",".join(ph.pause_ids), ph.pause_status, ph.resume_delay_ms, ph.ccf_pct, ph.ccf_low_pct,
                       ph.ccf_high_pct, miss])
    shock_cols = ["case_id", "event_id", "device_id", "type", "status", "shock_id", "group_id", "shock_ms",
                  "evidence_ms", "uncertainty_ms", "source", "pause_id", "pre_ms", "post_ms", "peri_ms",
                  "evidence_id", "note"]
    by_shock = {s.shock_id: s for s in r.shocks}
    shocks = []
    for e in sorted(tl.device_events, key=lambda e: (e.time_ms if e.time_ms is not None else (e.evidence_ms or 0))):
        s = by_shock.get(e.shock_id or e.event_id) if e.type == "DELIVERED" else None
        shocks.append([tl.case_id, e.event_id, e.device_id, e.type, e.status, e.shock_id, e.group_id,
                       s.shock_ms if s else (e.time_ms if e.time_is_event else None), e.evidence_ms,
                       e.uncertainty_ms, e.source, s.pause_id if s else None, s.pre_ms if s else None,
                       s.post_ms if s else None, s.peri_ms if s else None, e.evidence_id, e.note])
    cand_cols = ["case_id", "candidate_id", "kind", "start_ms", "end_ms", "suggested_state", "status", "score",
                 "evidence_id", "start_hms", "end_hms", "note"]
    cands = [[tl.case_id, c.candidate_id, c.kind, c.start_ms, c.end_ms, c.suggested_state, c.status, c.score,
              c.evidence_id, fmt_ms(c.start_ms), fmt_ms(c.end_ms), c.note]
             for c in sorted(tl.candidates, key=lambda c: c.start_ms)]
    audit_cols = ["case_id", "evidence_id", "source_id", "source_ms", "offset_ms", "evidence_type", "note",
                  "old_value", "new_value", "reviewer_id", "updated_at", "version"]
    audit = [[tl.case_id, e.evidence_id, e.source_id, e.source_ms, e.offset_ms, e.evidence_type, e.note,
              "", "", "", "", tl.version] for e in tl.evidence]
    audit += [[tl.case_id, a.evidence_id, a.source_id, a.source_ms, a.offset_ms, a.evidence_type, a.note,
               a.old_value, a.new_value, a.reviewer_id, a.updated_at, a.version] for a in tl.audit]
    src_cols = ["case_id", "source_id", "path_name", "offset_ms", "drift_ppm", "sync_error_ms", "sync_basis",
                "duration_ms", "sha256", "has_audio", "fps_nominal", "vfr"]
    srcs = [[tl.case_id, s.source_id, Path(s.path).name, s.offset_ms, s.drift_ppm, s.sync_error_ms, s.sync_basis,
             s.duration_ms, s.sha256, s.has_audio, s.fps_nominal, s.vfr] for s in tl.sources]
    val = [[tl.case_id, i] for i in validation(tl, r)]
    return {
        "Cases": (cases_cols, cases), "Segments": (seg_cols, segs), "Pauses": (pause_cols, pauses),
        "Phases": (phase_cols, phases), "Shocks": (shock_cols, shocks), "Candidates": (cand_cols, cands),
        "Sources": (src_cols, srcs), "Audit": (audit_cols, audit), "Validation": (["case_id", "issue"], val),
    }


def validation(tl: Timeline, r: CaseResult) -> List[str]:
    issues = list(r.issues) + list(tl.settings.get("analysis_issues", []))
    for p in r.pieces:
        if p.end_ms <= p.start_ms:
            issues.append(f"片段 {p.segment_id} 長度非正")
    for p in r.pauses:
        if p.observed_pause_ms < 0:
            issues.append(f"{p.pause_id} 時長為負")
    ev = {e.evidence_id for e in tl.evidence}
    for c in tl.candidates:
        if c.evidence_id and c.evidence_id not in ev:
            issues.append(f"候選 {c.candidate_id} 證據無法追溯")
    for e in tl.device_events:
        if e.evidence_id and e.evidence_id not in ev:
            issues.append(f"事件 {e.event_id} 證據無法追溯")
    return issues


def export_case(tl: Timeline, case_dir: Path) -> Tuple[Path, List[str]]:
    case_dir = Path(case_dir)
    case_dir.mkdir(parents=True, exist_ok=True)
    r = compute(tl)
    tabs = tables(tl, r)
    lines = answer_lines(tl, r)
    (case_dir / "summary.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    wb = Workbook()
    ws = wb.active
    ws.title = "首頁"
    ws.column_dimensions["A"].width = 140
    for i, line in enumerate(lines, start=1):
        c = ws.cell(row=i, column=1, value=line)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        if line[:2] in ("一、", "二、", "三、", "四、", "五、") or i == 1:
            c.font = Font(bold=True)
    head = PatternFill("solid", fgColor="DDEBF7")
    for name, (cols, rows) in tabs.items():
        sh = wb.create_sheet(name)
        sh.append(cols)
        for c in sh[1]:
            c.font = Font(bold=True)
            c.fill = head
        for row in rows:
            sh.append(["" if v is None else v for v in row])
        for j, col in enumerate(cols, start=1):
            sh.column_dimensions[get_column_letter(j)].width = max(10, min(48, len(col) + 4))
        sh.freeze_panes = "A2"
        with open(case_dir / f"{name}.csv", "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(cols)
            for row in rows:
                w.writerow(["" if v is None else v for v in row])
    out = case_dir / "report.xlsx"
    wb.save(out)
    tl.save(case_dir / "timeline.json")
    return out, validation(tl, r)
