"""analyze：影片 → 自動初判時間軸（timeline.json）＋ 特徵檔。"""
from __future__ import annotations

import csv
from pathlib import Path
from typing import Callable, Dict, List, Optional

from . import MODEL_VERSION, __version__
from .annotations import import_annotations, import_device_events
from .audio_rhythm import analyze_audio
from .config import CaseSpec, load_config
from .decode import file_hash, load_audio, probe
from .fuse import (
    SourceRuns, add_candidates, apply_context, audio_candidates, build_segments,
    default_scope_from_segments, fuse_sources,
)
from .model import Device, Episode, Exclusion, Scope, Source, Timeline
from .sync import estimate_offset
from .timeutil import fmt_ms
from .video_motion import classify, measure_video, to_runs


def _log(progress, msg):
    if progress:
        progress(msg)


def analyze_case(spec: CaseSpec, cfg: dict, out_dir: Path, progress: Optional[Callable[[str], None]] = None,
                 use_audio: Optional[bool] = None) -> Timeline:
    out_dir = Path(out_dir) / spec.case_id
    out_dir.mkdir(parents=True, exist_ok=True)
    use_audio = cfg["audio"]["enabled"] if use_audio is None else use_audio
    tl = Timeline(case_id=spec.case_id, model_version=MODEL_VERSION)
    tl.settings = {"config": cfg, "program_version": __version__}
    sources: List[SourceRuns] = []
    method_by_source: Dict[str, str] = {}
    audio_results = []
    unc = 0
    issues: List[str] = []
    for i, v in enumerate(spec.videos):
        sid = f"V{i+1}"
        info = probe(v.path)
        _log(progress, f"[{sid}] {Path(v.path).name}：{info.width}x{info.height}，{fmt_ms(info.duration_ms)}")
        offset = v.offset_ms
        basis = v.sync_basis
        err = v.sync_error_ms
        drift = v.drift_ppm
        if i == 0:
            offset, basis = 0, basis or "參考影片（首幀為 0）"
        elif offset is None:
            r = estimate_offset(spec.videos[0].path, v.path)
            if r.offset_ms is None or r.confidence < 3:
                issues.append(f"{sid} 無法可靠對時（{r.basis}），未納入合併；請個別分析或在 case.toml 指定 offset")
                _log(progress, issues[-1])
                continue
            offset, basis, err, drift = r.offset_ms, r.basis, r.error_ms, r.drift_ppm
        _log(progress, f"[{sid}] 計算雜湊…")
        src = Source(sid, str(v.path), "video", int(offset), drift, err, basis, info.duration_ms,
                     file_hash(v.path, cfg["privacy"]["hash"]), info.has_audio, info.fps_nominal)
        tl.sources.append(src)
        rois = [r for r in spec.rois if r.video == i]
        _log(progress, f"[{sid}] 畫面運動分析（{'ROI：' + ', '.join(sorted({r.label for r in rois})) if rois else '無 ROI，網格模式'}）…")
        ms = measure_video(v.path, cfg, rois, progress=lambda t: _log(progress, f"  {fmt_ms(t)}"))
        if len(ms.dt_ms) > 2:
            dts = ms.dt_ms[1:]
            src.vfr = bool(dts.max() - dts.min() > 3)
        vcls = classify(ms, cfg)
        unc = max(unc, vcls.boundary_uncertainty_ms)
        runs = [(a + src.offset_ms, b + src.offset_ms, s) for a, b, s in to_runs(vcls)]
        cov = (src.offset_ms, src.offset_ms + int(ms.t_ms[-1]) if len(ms.t_ms) else src.offset_ms)
        sources.append(SourceRuns(sid, runs, vcls.method, vcls.boundary_uncertainty_ms, cov))
        method_by_source[sid] = f"{sid}:{'ROI 相對運動' if vcls.method == 'roi' else '網格殘差運動'}"
        _write_csv(out_dir / f"features_video_{sid}.csv", vcls.windows, offset=src.offset_ms)
        if vcls.still_candidates:
            add_candidates(tl, "VIDEO_STILL", [(a + src.offset_ms, b + src.offset_ms) for a, b in vcls.still_candidates],
                           "PAUSE", "網格模式偵測到無週期動作，但無法確認胸部在畫面內；需框選或人工確認", None, sid)
        if use_audio and info.has_audio:
            _log(progress, f"[{sid}] 音訊節律分析…")
            x, sr, aoff = load_audio(v.path, int(cfg["audio"]["sample_rate"]))
            if x is not None:
                res = analyze_audio(x, sr, cfg, aoff)
                audio_results.append((sid, res, src.offset_ms))
                _write_csv(out_dir / f"features_audio_{sid}.csv", res.coarse, offset=src.offset_ms)
                _write_csv(out_dir / f"audio_clicks_{sid}.csv",
                           [{"t_ms": int(c)} for c in res.clicks_ms], offset=src.offset_ms)
    if not sources:
        raise RuntimeError("沒有可分析的影片")
    # 急救範圍
    span_end = max(s.coverage[1] for s in sources)
    span_start = min(s.coverage[0] for s in sources)
    if spec.episodes:
        tl.scope = Scope("審查者指定", True,
                         [Episode(**e) for e in spec.episodes],
                         [Exclusion(**x) for x in spec.exclusions])
        span_start = min(span_start, min(e["start_ms"] for e in spec.episodes))
        span_end = max(span_end, max(e["end_ms"] for e in spec.episodes))
    pieces, conflicts = fuse_sources(sources, (span_start, span_end))
    pieces = apply_context(pieces, spec.context)
    build_segments(tl, pieces, method_by_source, unc)
    if conflicts:
        add_candidates(tl, "CONFLICT_SOURCES", conflicts, None, "不同機位或 ROI 判讀互相矛盾，已暫列 UNKNOWN，需覆核")
    if not spec.episodes:
        sc = default_scope_from_segments(tl)
        if sc:
            tl.scope = Scope("影片可見期間（待覆核）", False,
                             [Episode("E1", sc[0], sc[1], "第一次至最後一次可確認按壓；尚未由審查者指定急救起訖")], [])
        else:
            issues.append("整段無法確認按壓，未建立急救範圍；只列候選事件")
    lucas_bpm = tuple(cfg["video"].get("lucas_bpm", [90, 115]))
    for sid, res, off in audio_results:
        audio_candidates(tl, sid, res, off, spec.context, lucas_bpm)
    for d in spec.devices:
        tl.devices.append(Device(d.get("device_id", "AED1"), d.get("kind", "AED"),
                                 bool(d.get("record_complete", False)), d.get("note", "")))
    if spec.device_events:
        n = import_device_events(tl, spec.device_events, reviewer="DEVICE_IMPORT")
        _log(progress, f"匯入裝置事件 {n} 筆")
    if spec.annotations:
        c = import_annotations(tl, spec.annotations, reviewer="ANNOT")
        _log(progress, f"匯入人工標註：{c}")
    tl.settings["analysis_issues"] = issues
    tl.save(out_dir / "timeline.json")
    return tl


def _write_csv(path: Path, rows: List[dict], offset: int = 0) -> None:
    if not rows:
        return
    keys = list(rows[0].keys())
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(keys + (["t_unified_ms"] if "t_ms" in keys else []))
        for r in rows:
            vals = [r.get(k, "") for k in keys]
            if "t_ms" in keys:
                vals.append(int(round(float(r["t_ms"]))) + offset)
            w.writerow(vals)
