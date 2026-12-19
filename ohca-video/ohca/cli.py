"""命令列入口：python -m ohca <指令>"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

from .config import CaseSpec, ContextInterval, RoiKey, VideoSpec, load_case, load_config
from .timeutil import parse_time


def _p(msg: str) -> None:
    print(msg, flush=True)


def _parse_roi(text: str) -> RoiKey:
    # label@time=x,y,w,h  例如 lucas@00:00:25=0.42,0.30,0.18,0.25；video 可用 lucas#1@...
    label, rest = text.split("@", 1)
    video = 0
    if "#" in label:
        label, v = label.split("#", 1)
        video = int(v)
    t, box = rest.split("=", 1)
    if box.strip().lower() in ("none", "hidden"):
        return RoiKey(video, label, parse_time(t), None)
    return RoiKey(video, label, parse_time(t), [float(x) for x in box.split(",")])


def _parse_context(text: str) -> ContextInterval:
    # LUCAS@00:00:00-00:07:43  或  MANUAL:EMT@00:00:00-00:01:30
    mode, rng = text.split("@", 1)
    provider = None
    if ":" in mode:
        mode, provider = mode.split(":", 1)
    a, b = rng.split("-", 1)
    return ContextInterval(parse_time(a), parse_time(b), mode.upper(), provider, "命令列指定")


def cmd_analyze(a) -> int:
    from .export import export_case
    from .pipeline import analyze_case
    cfg = load_config(a.config)
    if a.case_file:
        spec = load_case(a.case_file)
        if a.case:
            spec.case_id = a.case
    else:
        if not a.case:
            _p("請指定 --case 或 --case-file")
            return 2
        spec = CaseSpec(case_id=a.case)
    for v in a.video or []:
        spec.videos.append(VideoSpec(v))
    spec.rois += [_parse_roi(x) for x in a.roi or []]
    spec.context += [_parse_context(x) for x in a.context or []]
    if a.annotations:
        spec.annotations = a.annotations
    if a.device_events:
        spec.device_events = a.device_events
    if not spec.videos:
        _p("至少需要一個影片檔（--video 或 case.toml 的 [[videos]]）")
        return 2
    tl = analyze_case(spec, cfg, Path(a.out), progress=_p, use_audio=not a.no_audio)
    out, issues = export_case(tl, Path(a.out) / spec.case_id)
    _p(f"完成：{out}")
    for i in issues:
        _p(f"  提醒：{i}")
    _p((Path(a.out) / spec.case_id / "summary.txt").read_text(encoding="utf-8"))
    return 1 if (a.strict and issues) else 0


def cmd_export(a) -> int:
    from .export import export_case
    from .model import Timeline
    d = Path(a.case_dir)
    tl = Timeline.load(d / "timeline.json")
    out, issues = export_case(tl, d)
    _p(f"已匯出：{out}")
    for i in issues:
        _p(f"  提醒：{i}")
    return 1 if (a.strict and issues) else 0


def cmd_review(a) -> int:
    app = Path(__file__).resolve().parent / "review_app.py"
    env = dict(os.environ)
    env["STREAMLIT_BROWSER_GATHER_USAGE_STATS"] = "false"
    cmd = [sys.executable, "-m", "streamlit", "run", str(app), "--server.address", "localhost",
           "--server.headless", "false", "--browser.gatherUsageStats", "false", "--", "--case-dir",
           str(Path(a.case_dir).resolve())]
    return subprocess.call(cmd, env=env)


def cmd_roi(a) -> int:
    app = Path(__file__).resolve().parent / "roi_app.py"
    env = dict(os.environ)
    cmd = [sys.executable, "-m", "streamlit", "run", str(app), "--server.address", "localhost",
           "--browser.gatherUsageStats", "false", "--", "--video", str(Path(a.video).resolve()),
           "--out", str(Path(a.out).resolve()), "--video-index", str(a.video_index)]
    return subprocess.call(cmd, env=env)


def cmd_import(a) -> int:
    from .annotations import import_annotations, import_device_events
    from .model import Timeline
    from .review_ops import finalize_version
    d = Path(a.case_dir)
    tl = Timeline.load(d / "timeline.json")
    if a.annotations:
        _p(f"人工標註：{import_annotations(tl, a.annotations, a.reviewer)}")
    if a.device_events:
        _p(f"裝置事件：{import_device_events(tl, a.device_events, parse_time(a.device_offset) or 0, a.reviewer)} 筆")
    finalize_version(tl)
    tl.save(d / "timeline.json")
    _p("已更新 timeline.json，請執行 export 重新產生報表")
    return 0


def cmd_accept(a) -> int:
    from .model import Timeline
    from .review_ops import accept_candidates, finalize_version
    d = Path(a.case_dir)
    tl = Timeline.load(d / "timeline.json")
    n = accept_candidates(tl, a.kind, a.reviewer, a.reason)
    finalize_version(tl)
    tl.save(d / "timeline.json")
    _p(f"已採用 {n} 筆候選（{', '.join(a.kind)}），審查者 {a.reviewer}")
    return 0


def cmd_evaluate(a) -> int:
    from .annotations import timeline_from_annotations
    from .evaluate import compare, format_report, write_evaluation
    from .model import Timeline
    d = Path(a.case_dir)
    pred = Timeline.load(d / "timeline.json")
    truth = timeline_from_annotations(a.truth)
    res = compare(pred, truth)
    write_evaluation(res, d)
    _p(format_report(res))
    return 0


def cmd_sync(a) -> int:
    from .sync import estimate_offset
    r = estimate_offset(a.ref, a.other)
    _p(f"offset_ms={r.offset_ms}（其他影片時間 + offset = 參考影片時間）confidence={r.confidence:.1f} "
       f"drift_ppm={r.drift_ppm:.1f}｜{r.basis}")
    return 0


def cmd_demo(a) -> int:
    from .synth import write_demo
    vid, truth, case = write_demo(Path(a.out))
    _p(f"合成影片：{vid}\n真值：{truth}\n個案設定：{case}")
    _p(f"下一步：python -m ohca analyze --case-file {case} --out results")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m ohca", description="OHCA 救護影片 CPR 時間軸判讀（事後品管與研究用）")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("analyze", help="分析影片，產生自動初判時間軸與報表")
    s.add_argument("--case", help="匿名個案代碼")
    s.add_argument("--case-file", help="case.toml（影片、急救範圍、ROI、情境、裝置）")
    s.add_argument("--video", action="append", help="影片檔，可重複；第一支為時間參考")
    s.add_argument("--roi", action="append", help="label@時間=x,y,w,h（0–1），例如 lucas@00:00:25=0.42,0.3,0.18,0.25")
    s.add_argument("--context", action="append", help="審查者情境，例如 LUCAS@00:00:00-00:07:43")
    s.add_argument("--annotations", help="人工標註 CSV")
    s.add_argument("--device-events", help="已對時的 AED／監護器事件 CSV")
    s.add_argument("--config", help="覆寫參數的 TOML")
    s.add_argument("--out", default="results")
    s.add_argument("--no-audio", action="store_true")
    s.add_argument("--strict", action="store_true", help="匯出檢查有問題時回傳非零")
    s.set_defaults(func=cmd_analyze)
    s = sub.add_parser("review", help="開啟本機覆核介面（Streamlit）")
    s.add_argument("--case-dir", required=True)
    s.set_defaults(func=cmd_review)
    s = sub.add_parser("roi", help="開啟 ROI 框選頁面，產生 case.toml 的 [[rois]] 設定")
    s.add_argument("--video", required=True)
    s.add_argument("--out", default="rois.toml")
    s.add_argument("--video-index", type=int, default=0, help="此影片在 case.toml [[videos]] 的順序（從 0 起）")
    s.set_defaults(func=cmd_roi)
    s = sub.add_parser("export", help="依 timeline.json 重算並匯出報表")
    s.add_argument("--case-dir", required=True)
    s.add_argument("--strict", action="store_true")
    s.set_defaults(func=cmd_export)
    s = sub.add_parser("import", help="匯入人工標註或裝置事件到既有個案")
    s.add_argument("--case-dir", required=True)
    s.add_argument("--annotations")
    s.add_argument("--device-events")
    s.add_argument("--device-offset", default="0", help="裝置時間加上此值＝統一時間")
    s.add_argument("--reviewer", required=True)
    s.set_defaults(func=cmd_import)
    s = sub.add_parser("accept", help="批次採用某類候選（需審查者代碼與理由）")
    s.add_argument("--case-dir", required=True)
    s.add_argument("--kind", action="append", required=True,
                   help="AUDIO_RHYTHM / AUDIO_PAUSE / VIDEO_STILL / CONFLICT_AUDIO_VIDEO …")
    s.add_argument("--reviewer", required=True)
    s.add_argument("--reason", required=True)
    s.set_defaults(func=cmd_accept)
    s = sub.add_parser("evaluate", help="與人工真值比較")
    s.add_argument("--case-dir", required=True)
    s.add_argument("--truth", required=True, help="真值標註 CSV（格式同 annotations）")
    s.set_defaults(func=cmd_evaluate)
    s = sub.add_parser("sync", help="以音訊估計兩支影片的時間偏移")
    s.add_argument("--ref", required=True)
    s.add_argument("--other", required=True)
    s.set_defaults(func=cmd_sync)
    s = sub.add_parser("demo", help="產生合成示範影片、真值與 case.toml")
    s.add_argument("--out", default="demo")
    s.set_defaults(func=cmd_demo)
    a = ap.parse_args(argv)
    return a.func(a)
