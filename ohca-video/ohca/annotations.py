"""人工標註與裝置事件 CSV 匯入。

欄位（UTF-8，可含 BOM）：track, start, end, type, provider, status, device_id, shock_id, note
選填：reviewer_id, time_is_event, uncertainty_ms, source, start_truncated, end_truncated, attempt

track：
  A       軌道 A 狀態。type = MANUAL / LUCAS / ACTIVE_OTHER / PAUSE / UNKNOWN
  B       軌道 B 階段。type = BACKPLATE / MOUNT / FIRST_LUCAS / TRANSFER / LOADING / IN_AMBULANCE …
  C       電擊器事件。type = ANALYSIS / SHOCK_ADVISED / CHARGING / CLEAR / DELIVERED / NO_SHOCK_ADVISED / CANCELLED
  SCOPE   type = EPISODE（急救分段，note 寫依據）或 EXCLUDE（排除區間，note 寫原因）
  DEVICE  device_id；status = complete / incomplete（整段紀錄是否完整）
  REASON  停壓原因：start = 停壓內任一時間，type = 原因文字，status = confirmed / suspected / unknown
時間可寫 HH:MM:SS.sss、MM:SS 或秒數。
"""
from __future__ import annotations

import csv
from pathlib import Path
from typing import Dict, List, Optional

from . import review_ops
from .model import (
    DEVICE_EVENT_TYPES, PHASE_TYPES, STATES, Device, DeviceEvent, Episode, Exclusion, PauseReason,
    Phase, Scope, Segment, Timeline,
)
from .timeutil import parse_time


def _rows(path: str) -> List[Dict[str, str]]:
    with open(path, newline="", encoding="utf-8-sig") as f:
        return [{(k or "").strip().lower(): (v or "").strip() for k, v in r.items()} for r in csv.DictReader(f)]


def _bool(v: str, default: bool = False) -> bool:
    if v == "":
        return default
    return v.lower() in ("1", "true", "yes", "y", "是")


def import_annotations(tl: Timeline, path: str, reviewer: str = "", default_source: str = "annotation") -> Dict[str, int]:
    """把標註套用到既有時間軸（人工優先於自動），每筆都進稽核紀錄。"""
    counts = {"A": 0, "B": 0, "C": 0, "SCOPE": 0, "DEVICE": 0, "REASON": 0}
    rows = _rows(path)
    episodes: List[Episode] = []
    exclusions: List[Exclusion] = []
    for r in rows:
        track = r.get("track", "").upper()
        who = r.get("reviewer_id") or reviewer or "ANNOT"
        start = parse_time(r.get("start"))
        end = parse_time(r.get("end"))
        typ = r.get("type", "").upper()
        note = r.get("note", "")
        if track == "A":
            if typ not in STATES or start is None or end is None:
                raise ValueError(f"軌道 A 標註不完整：{r}")
            review_ops.set_state(tl, start, end, typ, who, note or "人工標註",
                                 provider=(r.get("provider") or None), evidence_type="annotation",
                                 source_id=Path(path).name)
        elif track == "B":
            if typ not in PHASE_TYPES:
                raise ValueError(f"階段類型不明：{typ}")
            review_ops.upsert_phase(tl, who, note or "人工標註", type=typ, start_ms=start, end_ms=end,
                                    start_truncated=_bool(r.get("start_truncated", "")) or start is None,
                                    end_truncated=_bool(r.get("end_truncated", "")) or (end is None and typ != "FIRST_LUCAS"),
                                    attempt=int(r.get("attempt") or 1), note=note)
        elif track == "C":
            if typ not in DEVICE_EVENT_TYPES:
                raise ValueError(f"電擊器事件類型不明：{typ}")
            src = r.get("source") or default_source
            is_event = _bool(r.get("time_is_event", ""), default=True)
            review_ops.upsert_device_event(
                tl, who, note or "人工標註", type=typ, status=(r.get("status") or "suspected").lower(),
                device_id=r.get("device_id") or None, shock_id=r.get("shock_id") or None,
                time_ms=start if is_event else None, evidence_ms=start, time_is_event=is_event,
                uncertainty_ms=int(r["uncertainty_ms"]) if r.get("uncertainty_ms") else None,
                source=src, note=note)
        elif track == "SCOPE":
            if typ == "EPISODE":
                episodes.append(Episode(f"E{len(episodes)+1}", start, end, note,
                                        start_is_true_start=_bool(r.get("start_is_true_start", "")),
                                        end_is_true_end=_bool(r.get("end_is_true_end", "")),
                                        end_reason=r.get("status", "")))
            elif typ == "EXCLUDE":
                exclusions.append(Exclusion(start, end, note))
        elif track == "DEVICE":
            did = r.get("device_id") or "AED1"
            complete = (r.get("status") or "").lower() == "complete"
            d = next((x for x in tl.devices if x.device_id == did), None)
            if d is None:
                tl.devices.append(Device(did, r.get("type") or "AED", complete, note))
            else:
                d.record_complete = complete
                d.note = note or d.note
        elif track == "REASON":
            tl.pause_reasons.append(PauseReason(start, r.get("type", ""), (r.get("status") or "unknown").lower()))
        else:
            continue
        counts[track] = counts.get(track, 0) + 1
    if episodes:
        review_ops.set_scope(tl, reviewer or "ANNOT", f"由 {Path(path).name} 匯入", episodes, exclusions, True)
    return counts


def timeline_from_annotations(path: str, case_id: str = "TRUTH") -> Timeline:
    """只由標註建立時間軸（評估用的真值）。"""
    tl = Timeline(case_id=case_id)
    import_annotations(tl, path, reviewer="TRUTH")
    if not tl.scope.episodes and tl.segments:
        s = min(x.start_ms for x in tl.segments)
        e = max(x.end_ms for x in tl.segments)
        tl.scope = Scope("標註範圍", True, [Episode("E1", s, e, "標註最早至最晚時間")], [])
    return tl


def import_device_events(tl: Timeline, path: str, offset_ms: int = 0, reviewer: str = "") -> int:
    """匯入已對時的 AED／監護器事件紀錄（time 欄為裝置時間，加 offset_ms 換成統一時間）。

    欄位：time, type, device_id, status(預設 confirmed), shock_id, note
    """
    n = 0
    for r in _rows(path):
        typ = r.get("type", "").upper()
        if typ not in DEVICE_EVENT_TYPES:
            continue
        t = parse_time(r.get("time") or r.get("start"))
        review_ops.upsert_device_event(
            tl, reviewer or "DEVICE_IMPORT", f"裝置紀錄 {Path(path).name}", type=typ,
            status=(r.get("status") or "confirmed").lower(), device_id=r.get("device_id") or None,
            shock_id=r.get("shock_id") or None, time_ms=None if t is None else t + offset_ms,
            evidence_ms=None if t is None else t + offset_ms, source="device_record",
            uncertainty_ms=int(r["uncertainty_ms"]) if r.get("uncertainty_ms") else None, note=r.get("note", ""))
        n += 1
    return n
