"""人工覆核操作。每次修改都留下原判、修改者、時間、理由與版本。"""
from __future__ import annotations

import json
from dataclasses import asdict
from typing import Iterable, List, Optional

from .model import (
    COMPRESSION_STATES, DEVICE_EVENT_TYPES, MANUAL, PHASE_TYPES, STATES, AuditEntry, Candidate,
    DeviceEvent, Episode, Exclusion, Phase, Segment, Timeline, now_iso,
)
from .timeutil import fmt_ms


class ReviewError(ValueError):
    pass


def _require(reviewer: str) -> None:
    if not reviewer:
        raise ReviewError("修改需填審查者代碼")


def _audit(tl: Timeline, reviewer: str, note: str, old, new, evidence_id: Optional[str] = None,
           evidence_type: str = "manual_review", source_id: Optional[str] = None,
           source_ms: Optional[int] = None) -> None:
    if not reviewer:
        raise ReviewError("修改需填審查者代碼")
    tl.audit.append(AuditEntry(
        evidence_id=evidence_id, source_id=source_id, source_ms=source_ms, offset_ms=None,
        evidence_type=evidence_type, note=note,
        old_value=old if isinstance(old, str) else json.dumps(old, ensure_ascii=False),
        new_value=new if isinstance(new, str) else json.dumps(new, ensure_ascii=False),
        reviewer_id=reviewer, updated_at=now_iso(), version=tl.version + 1,
    ))


def _seg_brief(s: Segment) -> dict:
    return {"id": s.segment_id, "start": fmt_ms(s.start_ms), "end": fmt_ms(s.end_ms), "state": s.state,
            "provider": s.provider, "review": s.review_status}


def set_state(tl: Timeline, start_ms: int, end_ms: int, state: str, reviewer: str, reason: str,
              provider: Optional[str] = None, evidence_type: str = "manual_review",
              evidence_note: str = "", source_id: str = "reviewer") -> Segment:
    """把 [start, end) 改成指定狀態：切開重疊片段，插入已覆核片段。"""
    if not reviewer:
        raise ReviewError("修改需填審查者代碼")
    if state not in STATES:
        raise ReviewError(f"狀態不明：{state}")
    if end_ms <= start_ms:
        raise ReviewError("終點須晚於起點")
    if not reason:
        raise ReviewError("請填修改理由")
    if state == MANUAL and provider is None:
        provider = "UNKNOWN"
    if state != MANUAL:
        provider = None
    old = []
    keep: List[Segment] = []
    for s in tl.segments:
        if s.end_ms <= start_ms or s.start_ms >= end_ms:
            keep.append(s)
            continue
        old.append(_seg_brief(s))
        if s.start_ms < start_ms:
            keep.append(Segment(s.segment_id, s.start_ms, start_ms, s.state, s.provider, s.evidence_id,
                                s.review_status, s.note))
        if s.end_ms > end_ms:
            keep.append(Segment(tl.next_id("S", [x.segment_id for x in keep + tl.segments]), end_ms, s.end_ms,
                                s.state, s.provider, s.evidence_id, s.review_status, s.note))
    eid = tl.add_evidence(source_id, None, 0, evidence_type, evidence_note or reason)
    new = Segment(tl.next_id("S", [x.segment_id for x in keep + tl.segments]), start_ms, end_ms, state,
                  provider, eid, "reviewed", reason)
    keep.append(new)
    tl.segments = sorted(keep, key=lambda s: (s.start_ms, s.end_ms))
    _audit(tl, reviewer, f"軌道 A {fmt_ms(start_ms)}–{fmt_ms(end_ms)} 改為 {state}：{reason}", old,
           _seg_brief(new), eid, evidence_type, source_id)
    return new


def mark_reviewed(tl: Timeline, segment_id: str, reviewer: str, reason: str = "確認自動判讀") -> None:
    _require(reviewer)
    s = next((x for x in tl.segments if x.segment_id == segment_id), None)
    if s is None:
        raise ReviewError("找不到片段")
    old = _seg_brief(s)
    s.review_status = "reviewed"
    _audit(tl, reviewer, f"確認片段 {segment_id}：{reason}", old, _seg_brief(s), s.evidence_id)


def split_segment(tl: Timeline, segment_id: str, t_ms: int, reviewer: str, reason: str = "分割") -> None:
    _require(reviewer)
    s = next((x for x in tl.segments if x.segment_id == segment_id), None)
    if s is None or not (s.start_ms < t_ms < s.end_ms):
        raise ReviewError("分割點須在片段內")
    old = _seg_brief(s)
    nid = tl.new_segment_id()
    tl.segments.append(Segment(nid, t_ms, s.end_ms, s.state, s.provider, s.evidence_id, s.review_status, s.note))
    s.end_ms = t_ms
    tl.segments.sort(key=lambda x: (x.start_ms, x.end_ms))
    _audit(tl, reviewer, f"於 {fmt_ms(t_ms)} 分割 {segment_id}：{reason}", old, [segment_id, nid], s.evidence_id)


def merge_segments(tl: Timeline, first_id: str, second_id: str, reviewer: str, state: Optional[str] = None,
                   reason: str = "合併") -> None:
    _require(reviewer)
    a = next((x for x in tl.segments if x.segment_id == first_id), None)
    b = next((x for x in tl.segments if x.segment_id == second_id), None)
    if a is None or b is None or a.end_ms != b.start_ms:
        raise ReviewError("只能合併相鄰片段")
    target = state or (a.state if a.state == b.state else None)
    if target is None:
        raise ReviewError("兩段狀態不同，請指定合併後的狀態")
    set_state(tl, a.start_ms, b.end_ms, target, reviewer, reason, provider=a.provider)


def upsert_phase(tl: Timeline, reviewer: str, reason: str, phase_id: Optional[str] = None, **fields) -> Phase:
    _require(reviewer)
    if fields.get("type") and fields["type"] not in PHASE_TYPES:
        raise ReviewError(f"階段類型不明：{fields['type']}")
    ph = next((p for p in tl.phases if p.phase_id == phase_id), None) if phase_id else None
    old = asdict(ph) if ph else None
    if ph is None:
        ph = Phase(phase_id or tl.new_phase_id(), fields.pop("type", "OTHER"))
        tl.phases.append(ph)
    for k, v in fields.items():
        if hasattr(ph, k):
            setattr(ph, k, v)
    ph.review_status = "reviewed"
    if ph.start_ms is not None and ph.end_ms is not None and ph.end_ms < ph.start_ms:
        raise ReviewError("階段終點早於起點")
    _audit(tl, reviewer, f"階段 {ph.phase_id}（{ph.type}）：{reason}", old or "", asdict(ph))
    return ph


def delete_phase(tl: Timeline, phase_id: str, reviewer: str, reason: str) -> None:
    _require(reviewer)
    ph = next((p for p in tl.phases if p.phase_id == phase_id), None)
    if ph is None:
        raise ReviewError("找不到階段")
    tl.phases.remove(ph)
    _audit(tl, reviewer, f"刪除階段 {phase_id}：{reason}", asdict(ph), "")


def upsert_device_event(tl: Timeline, reviewer: str, reason: str, event_id: Optional[str] = None,
                        **fields) -> DeviceEvent:
    _require(reviewer)
    if fields.get("type") and fields["type"] not in DEVICE_EVENT_TYPES:
        raise ReviewError(f"電擊器事件類型不明：{fields['type']}")
    ev = next((e for e in tl.device_events if e.event_id == event_id), None) if event_id else None
    old = asdict(ev) if ev else None
    if ev is None:
        ev = DeviceEvent(event_id or tl.new_event_id(), fields.pop("type", "DELIVERED"))
        tl.device_events.append(ev)
    for k, v in fields.items():
        if hasattr(ev, k):
            setattr(ev, k, v)
    ev.review_status = "reviewed"
    _audit(tl, reviewer, f"電擊器事件 {ev.event_id}（{ev.type}）：{reason}", old or "", asdict(ev))
    return ev


def delete_device_event(tl: Timeline, event_id: str, reviewer: str, reason: str) -> None:
    _require(reviewer)
    ev = next((e for e in tl.device_events if e.event_id == event_id), None)
    if ev is None:
        raise ReviewError("找不到事件")
    tl.device_events.remove(ev)
    _audit(tl, reviewer, f"刪除電擊器事件 {event_id}：{reason}", asdict(ev), "")


def set_scope(tl: Timeline, reviewer: str, reason: str, episodes: List[Episode],
              exclusions: Optional[List[Exclusion]] = None, confirmed: bool = True,
              label: str = "審查者指定") -> None:
    _require(reviewer)
    old = asdict(tl.scope)
    tl.scope.episodes = list(episodes)
    tl.scope.exclusions = list(exclusions or [])
    tl.scope.confirmed = confirmed
    tl.scope.label = label
    _audit(tl, reviewer, f"急救範圍：{reason}", old, asdict(tl.scope))


def accept_candidate(tl: Timeline, candidate_id: str, reviewer: str, reason: str,
                     state: Optional[str] = None, provider: Optional[str] = None,
                     only_unknown: bool = True) -> int:
    """採用候選。預設只填補目前為 UNKNOWN 的部分，不覆蓋已有的畫面判讀或人工判讀
    （音訊邊界較粗，約 ±半個週期）；要覆蓋時傳 only_unknown=False。回傳實際修改的毫秒數。"""
    _require(reviewer)
    from . import intervals as iv
    c = next((x for x in tl.candidates if x.candidate_id == candidate_id), None)
    if c is None:
        raise ReviewError("找不到候選")
    target = state or c.suggested_state
    if target is None:
        raise ReviewError("此候選沒有建議狀態，請指定")
    if only_unknown:
        unknown = [(s.start_ms, s.end_ms) for s in tl.segments if s.state == "UNKNOWN"]
        spans = iv.intersect([(c.start_ms, c.end_ms)], unknown)
    else:
        spans = [(c.start_ms, c.end_ms)]
    changed = 0
    for a, b in spans:
        set_state(tl, a, b, target, reviewer, reason, provider=provider,
                  evidence_type=f"candidate:{c.kind}", evidence_note=f"採用候選 {c.candidate_id}：{c.note}")
        changed += b - a
    if not spans:
        _audit(tl, reviewer, f"候選 {candidate_id}（{c.kind}）與現有判讀一致或無 UNKNOWN 可填，未修改：{reason}",
               c.status, "accepted", c.evidence_id)
    c.status = "accepted"
    return changed


def reject_candidate(tl: Timeline, candidate_id: str, reviewer: str, reason: str) -> None:
    _require(reviewer)
    c = next((x for x in tl.candidates if x.candidate_id == candidate_id), None)
    if c is None:
        raise ReviewError("找不到候選")
    old = c.status
    c.status = "rejected"
    _audit(tl, reviewer, f"不採用候選 {candidate_id}（{c.kind}）：{reason}", old, "rejected", c.evidence_id)


def accept_candidates(tl: Timeline, kinds: Iterable[str], reviewer: str, reason: str) -> int:
    """批次採用某類候選（例如審查者回看後確認音訊節律可信）。依時間先後套用。"""
    kinds = set(kinds)
    todo = sorted([c for c in tl.candidates if c.kind in kinds and c.status == "open" and c.suggested_state],
                  key=lambda c: c.start_ms)
    for c in todo:
        accept_candidate(tl, c.candidate_id, reviewer, reason, only_unknown=True)
    return len(todo)


def finalize_version(tl: Timeline) -> None:
    if any(a.version > tl.version for a in tl.audit):
        tl.version += 1
