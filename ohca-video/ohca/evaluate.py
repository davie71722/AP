"""與人工真值比較（規格第 10 節）：狀態混淆矩陣、停壓起訖誤差、電擊漏判誤判、CCF 誤差、未知比例。"""
from __future__ import annotations

import csv
from pathlib import Path
from typing import Dict, List, Optional

from . import intervals as iv
from .engine import compute
from .model import COMPRESSION_STATES, PAUSE, UNKNOWN, Timeline

LABELS = ["COMPRESSION", "PAUSE", "UNKNOWN"]
FULL = ["MANUAL", "LUCAS", "ACTIVE_OTHER", "PAUSE", "UNKNOWN"]


def _collapse(s: str) -> str:
    return "COMPRESSION" if s in COMPRESSION_STATES else s


def compare(pred: Timeline, truth: Timeline, shock_tol_ms: int = 3000) -> Dict[str, object]:
    rt = compute(truth)
    # 預測一律在真值範圍內評估
    pred_eval = Timeline.from_dict(pred.to_dict())
    pred_eval.scope = truth.scope
    rp = compute(pred_eval)
    conf = {a: {b: 0 for b in LABELS} for a in LABELS}
    conf_full = {a: {b: 0 for b in FULL} for a in FULL}
    for tp in rt.pieces:
        for pp in rp.pieces:
            ov = iv.overlap_len((tp.start_ms, tp.end_ms), (pp.start_ms, pp.end_ms))
            if ov:
                conf[_collapse(tp.state)][_collapse(pp.state)] += ov
                conf_full[tp.state][pp.state] += ov
    # 停壓配對：真值完整停壓 vs 預測停壓（有重疊者）
    pause_rows = []
    matched_pred = set()
    for tpz in rt.pauses:
        best = None
        for ppz in rp.pauses:
            ov = iv.overlap_len((tpz.visible_start_ms, tpz.visible_end_ms), (ppz.visible_start_ms, ppz.visible_end_ms))
            if ov and (best is None or ov > best[0]):
                best = (ov, ppz)
        if best:
            ppz = best[1]
            matched_pred.add(ppz.pause_id)
            pause_rows.append({
                "truth_pause": tpz.pause_id, "truth_start_ms": tpz.visible_start_ms, "truth_end_ms": tpz.visible_end_ms,
                "pred_pause": ppz.pause_id, "pred_start_ms": ppz.visible_start_ms, "pred_end_ms": ppz.visible_end_ms,
                "start_abs_err_ms": abs(ppz.visible_start_ms - tpz.visible_start_ms),
                "end_abs_err_ms": abs(ppz.visible_end_ms - tpz.visible_end_ms), "status": "matched"})
        else:
            pause_rows.append({"truth_pause": tpz.pause_id, "truth_start_ms": tpz.visible_start_ms,
                               "truth_end_ms": tpz.visible_end_ms, "pred_pause": "", "pred_start_ms": "",
                               "pred_end_ms": "", "start_abs_err_ms": "", "end_abs_err_ms": "", "status": "missed"})
    for ppz in rp.pauses:
        if ppz.pause_id not in matched_pred:
            pause_rows.append({"truth_pause": "", "truth_start_ms": "", "truth_end_ms": "", "pred_pause": ppz.pause_id,
                               "pred_start_ms": ppz.visible_start_ms, "pred_end_ms": ppz.visible_end_ms,
                               "start_abs_err_ms": "", "end_abs_err_ms": "", "status": "false_pause"})
    errs = [r["start_abs_err_ms"] for r in pause_rows if r["status"] == "matched"] + \
           [r["end_abs_err_ms"] for r in pause_rows if r["status"] == "matched"]
    # 電擊
    t_sh = [s for s in rt.shocks if s.status == "confirmed"]
    p_sh = [s for s in rp.shocks if s.status == "confirmed"]
    used = set()
    hits = 0
    for s in t_sh:
        for j, q in enumerate(p_sh):
            if j in used:
                continue
            if s.shock_ms is None or q.shock_ms is None or abs(s.shock_ms - q.shock_ms) <= shock_tol_ms:
                used.add(j)
                hits += 1
                break
    tm, pm = rt.metrics, rp.metrics
    truth_ccf = tm["ccf_pct"] if tm["ccf_pct"] is not None else tm["observed_ccf_pct"]
    ccf_err: Optional[float] = None
    in_range: Optional[bool] = None
    if truth_ccf is not None:
        if pm["ccf_pct"] is not None:
            ccf_err = round(abs(pm["ccf_pct"] - truth_ccf), 2)
        if pm["ccf_low_pct"] is not None:
            in_range = pm["ccf_low_pct"] <= truth_ccf <= pm["ccf_high_pct"]
    total = sum(sum(v.values()) for v in conf.values())
    agree = sum(conf[a][a] for a in LABELS)
    known = sum(conf[a][b] for a in LABELS for b in LABELS if b != UNKNOWN)
    agree_known = sum(conf[a][a] for a in LABELS if a != UNKNOWN)
    return {
        "T_ms": rt.totals.T,
        "confusion_ms": conf, "confusion_full_ms": conf_full,
        "agreement_pct": round(100 * agree / total, 2) if total else None,
        "agreement_on_predicted_known_pct": round(100 * agree_known / known, 2) if known else None,
        "pred_unknown_pct": round(100 * rp.totals.U / rp.totals.T, 2) if rp.totals.T else None,
        "truth_ccf_pct": truth_ccf, "pred_ccf_pct": pm["ccf_pct"],
        "pred_ccf_range": (pm["ccf_low_pct"], pm["ccf_high_pct"]), "pred_observed_ccf_pct": pm["observed_ccf_pct"],
        "ccf_abs_err_pp": ccf_err, "truth_ccf_in_pred_range": in_range,
        "pauses": pause_rows,
        "pause_boundary_mae_ms": round(sum(errs) / len(errs)) if errs else None,
        "pauses_missed": sum(1 for r in pause_rows if r["status"] == "missed"),
        "pauses_false": sum(1 for r in pause_rows if r["status"] == "false_pause"),
        "shocks_truth": len(t_sh), "shocks_pred": len(p_sh), "shocks_missed": len(t_sh) - hits,
        "shocks_false": len(p_sh) - hits,
        "note": "僅與一份真值比較；不得只剔除困難片段後宣稱準確。合成影片只驗證程式邏輯，不代表實際影片辨識效能。",
    }


def format_report(res: Dict[str, object]) -> str:
    L = [f"評估範圍 {res['T_ms'] / 1000:.1f} 秒"]
    L.append("狀態混淆矩陣（秒；列＝真值，欄＝預測）")
    L.append("真值\\預測".ljust(14) + "".join(x.ljust(14) for x in LABELS))
    for a in LABELS:
        L.append(a.ljust(14) + "".join(f"{res['confusion_ms'][a][b] / 1000:.1f}".ljust(14) for b in LABELS))
    L.append(f"整體一致 {res['agreement_pct']}%；預測非 UNKNOWN 部分一致 {res['agreement_on_predicted_known_pct']}%；"
             f"預測 UNKNOWN 比例 {res['pred_unknown_pct']}%")
    L.append(f"CCF 真值 {res['truth_ccf_pct']}%；預測 {res['pred_ccf_pct']}%；預測範圍 {res['pred_ccf_range']}；"
             f"絕對誤差 {res['ccf_abs_err_pp']} 個百分點；真值落在範圍內：{res['truth_ccf_in_pred_range']}")
    L.append(f"停壓：漏判 {res['pauses_missed']}、誤判 {res['pauses_false']}、起訖平均絕對誤差 {res['pause_boundary_mae_ms']} ms")
    for r in res["pauses"]:
        L.append(f"  {r['status']:<11} 真值 {r['truth_start_ms']}–{r['truth_end_ms']}  預測 {r['pred_start_ms']}–{r['pred_end_ms']}")
    L.append(f"電擊：真值 {res['shocks_truth']}、預測 {res['shocks_pred']}、漏判 {res['shocks_missed']}、誤判 {res['shocks_false']}")
    L.append(res["note"])
    return "\n".join(L)


def write_evaluation(res: Dict[str, object], out_dir: Path) -> Path:
    out_dir = Path(out_dir)
    (out_dir / "evaluation.txt").write_text(format_report(res) + "\n", encoding="utf-8")
    p = out_dir / "evaluation_pauses.csv"
    rows = res["pauses"]
    with open(p, "w", newline="", encoding="utf-8-sig") as f:
        if rows:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
    with open(out_dir / "evaluation_confusion.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["truth\\pred_ms"] + FULL)
        for a in FULL:
            w.writerow([a] + [res["confusion_full_ms"][a][b] for b in FULL])
    return out_dir / "evaluation.txt"
