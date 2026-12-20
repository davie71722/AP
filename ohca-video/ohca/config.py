"""設定與個案描述（case.toml）讀取。"""
from __future__ import annotations

import copy
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from .timeutil import parse_time

DEFAULT_CONFIG = Path(__file__).resolve().parent.parent / "config" / "default.toml"


def deep_merge(base: Dict[str, Any], over: Dict[str, Any]) -> Dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def load_config(path: Optional[Path] = None) -> Dict[str, Any]:
    with open(DEFAULT_CONFIG, "rb") as f:
        cfg = tomllib.load(f)
    if path:
        with open(path, "rb") as f:
            cfg = deep_merge(cfg, tomllib.load(f))
    return cfg


@dataclass
class RoiKey:
    video: int
    label: str  # chest / lucas / monitor
    time_ms: int
    box: Optional[List[float]]  # [x, y, w, h]，0–1 正規化；None 代表此後不可見


@dataclass
class ContextInterval:
    start_ms: int
    end_ms: int
    mode: str  # LUCAS / MANUAL
    provider: Optional[str]
    basis: str


@dataclass
class VideoSpec:
    path: str
    offset_ms: Optional[int] = None
    sync_basis: str = ""
    sync_error_ms: Optional[int] = None
    drift_ppm: float = 0.0


@dataclass
class CaseSpec:
    case_id: str
    videos: List[VideoSpec] = field(default_factory=list)
    episodes: List[Dict[str, Any]] = field(default_factory=list)
    exclusions: List[Dict[str, Any]] = field(default_factory=list)
    rois: List[RoiKey] = field(default_factory=list)
    context: List[ContextInterval] = field(default_factory=list)
    devices: List[Dict[str, Any]] = field(default_factory=list)
    annotations: Optional[str] = None
    device_events: Optional[str] = None
    base_dir: Path = Path(".")


def load_case(path: Path) -> CaseSpec:
    path = Path(path)
    with open(path, "rb") as f:
        d = tomllib.load(f)
    base = path.parent
    spec = CaseSpec(case_id=str(d["case_id"]), base_dir=base)
    for v in d.get("videos", []):
        p = Path(v["path"])
        if not p.is_absolute():
            p = base / p
        spec.videos.append(VideoSpec(
            str(p), parse_time(v.get("offset")) if v.get("offset") is not None else v.get("offset_ms"),
            v.get("sync_basis", ""), v.get("sync_error_ms"), float(v.get("drift_ppm", 0.0))))
    for e in d.get("episodes", []):
        spec.episodes.append({
            "episode_id": e.get("episode_id", f"E{len(spec.episodes)+1}"),
            "start_ms": parse_time(e["start"]), "end_ms": parse_time(e["end"]),
            "basis": e.get("basis", ""), "start_is_true_start": bool(e.get("start_is_true_start", False)),
            "end_is_true_end": bool(e.get("end_is_true_end", False)), "end_reason": e.get("end_reason", ""),
        })
    for x in d.get("exclusions", []):
        spec.exclusions.append({"start_ms": parse_time(x["start"]), "end_ms": parse_time(x["end"]),
                                "reason": x.get("reason", "")})
    roi_items = list(d.get("rois", []))
    # rois_file = "rois.toml"：直接讀框選頁面產生的檔案，不必把每個 [[rois]] 貼進 case.toml
    rf = d.get("rois_file")
    if rf:
        rp = Path(rf)
        if not rp.is_absolute():
            rp = base / rp
        with open(rp, "rb") as f:
            roi_items += tomllib.load(f).get("rois", [])
    for r in roi_items:
        box = r.get("box")
        if r.get("visible", True) is False:
            box = None
        spec.rois.append(RoiKey(int(r.get("video", 0)), r.get("label", "lucas"), parse_time(r["time"]), box))
    for c in d.get("device_context", []):
        spec.context.append(ContextInterval(parse_time(c["start"]), parse_time(c["end"]),
                                            c.get("mode", "LUCAS").upper(), c.get("provider"),
                                            c.get("basis", "")))
    spec.devices = list(d.get("devices", []))
    for key in ("annotations", "device_events"):
        val = d.get(key)
        if val:
            p = Path(val)
            setattr(spec, key, str(p if p.is_absolute() else base / p))
    return spec
