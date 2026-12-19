"""把各機位的畫面判讀合成軌道 A，並把音訊、網格靜止、來源矛盾等轉成候選。"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

from . import intervals as iv
from .config import ContextInterval
from .model import (
    ACTIVE_OTHER, COMPRESSION_STATES, LUCAS, MANUAL, PAUSE, UNKNOWN, Candidate, Segment, Timeline,
)
from .timeutil import fmt_ms


@dataclass
class SourceRuns:
    source_id: str
    runs: List[Tuple[int, int, str]]  # 統一時間
    method: str
    uncertainty_ms: int
    coverage: Tuple[int, int]  # 統一時間的影片涵蓋範圍


def _state_at(runs: List[Tuple[int, int, str]], a: int, b: int) -> Optional[str]:
    mid = (a + b) / 2
    for s, e, st in runs:
        if s <= mid < e:
            return st
    return None


def combine(values: Sequence[str]) -> Tuple[str, bool]:
    """回傳（狀態, 是否互相矛盾）。"""
    vals = [v for v in values if v is not None]
    comp = [v for v in vals if v in COMPRESSION_STATES]
    paus = [v for v in vals if v == PAUSE]
    if comp and paus:
        return UNKNOWN, True
    if comp:
        specific = {v for v in comp if v != ACTIVE_OTHER}
        if len(specific) == 1:
            return specific.pop(), False
        return ACTIVE_OTHER, len(specific) > 1
    if paus:
        return PAUSE, False
    return UNKNOWN, False


def fuse_sources(sources: List[SourceRuns], span: Tuple[int, int]) -> Tuple[List[Tuple[int, int, str, List[str]]], List[Tuple[int, int]]]:
    """多機位合併：重疊畫面只算一次。回傳（區間清單, 矛盾區間）。"""
    pts = {span[0], span[1]}
    for s in sources:
        pts.add(s.coverage[0])
        pts.add(s.coverage[1])
        for a, b, _ in s.runs:
            pts.add(a)
            pts.add(b)
    pts = sorted(p for p in pts if span[0] <= p <= span[1])
    out: List[Tuple[int, int, str, List[str]]] = []
    conflicts: List[Tuple[int, int]] = []
    for a, b in zip(pts, pts[1:]):
        if b <= a:
            continue
        vals, srcs = [], []
        for s in sources:
            st = _state_at(s.runs, a, b)
            if st is not None:
                vals.append(st)
                if st != UNKNOWN:
                    srcs.append(s.source_id)
        state, conflict = combine(vals)
        if not vals:
            srcs = []
        if conflict:
            conflicts.append((a, b))
        if out and out[-1][2] == state and out[-1][1] == a and out[-1][3] == srcs:
            out[-1] = (out[-1][0], b, state, srcs)
        else:
            out.append((a, b, state, srcs))
    return out, iv.normalize(conflicts)


def apply_context(pieces: List[Tuple[int, int, str, List[str]]], context: List[ContextInterval]):
    """審查者指定的裝置情境：把未指明類型的按壓（ACTIVE_OTHER）改成指定的方式。"""
    out = []
    for a, b, st, srcs in pieces:
        if st != ACTIVE_OTHER or not context:
            out.append((a, b, st, srcs, None, None))
            continue
        pts = sorted({a, b} | {c.start_ms for c in context if a < c.start_ms < b}
                     | {c.end_ms for c in context if a < c.end_ms < b})
        for x, y in zip(pts, pts[1:]):
            mode = None
            for c in context:
                if c.start_ms <= x and y <= c.end_ms:
                    mode = c
            if mode is not None and mode.mode in (LUCAS, MANUAL):
                out.append((x, y, mode.mode, srcs, mode.provider if mode.mode == MANUAL else None, mode.basis))
            else:
                out.append((x, y, st, srcs, None, None))
    return out


def build_segments(tl: Timeline, pieces, method_by_source: Dict[str, str], unc_ms: int) -> None:
    tl.segments = []
    for a, b, st, srcs, provider, basis in pieces:
        if b <= a:
            continue
        if srcs:
            note = f"畫面判讀（{', '.join(method_by_source.get(s, s) for s in srcs)}）；邊界誤差約 ±{unc_ms} ms"
            etype = "video_motion"
            src = srcs[0]
        elif st == UNKNOWN:
            note = "無法確定有無按壓（遮擋、晃動、鏡頭移開、掉幀或無影片覆蓋）"
            etype = "video_quality"
            src = "-"
        else:
            note, etype, src = "", "video_motion", "-"
        if basis:
            note += f"；按壓方式依審查者情境：{basis}"
        eid = tl.add_evidence(src, None, 0, etype, note)
        tl.segments.append(Segment(tl.new_segment_id(), a, b, st, provider, eid, "auto", ""))


def add_candidates(tl: Timeline, kind: str, spans: List[Tuple[int, int]], suggested: Optional[str],
                   note: str, score: Optional[float] = None, source_id: str = "-") -> None:
    for a, b in spans:
        if b <= a:
            continue
        eid = tl.add_evidence(source_id, None, 0, kind.lower(), note)
        tl.candidates.append(Candidate(tl.new_candidate_id(), kind, int(a), int(b), score, "open",
                                       suggested, eid, note))


def audio_candidates(tl: Timeline, source_id: str, analysis, offset_ms: int, context: List[ContextInterval],
                     lucas_bpm: Tuple[float, float], min_ms: int = 1000) -> None:
    """音訊節律段與 A 的 UNKNOWN 交集 → 支持按壓候選；安靜中斷 → 停壓候選。"""
    if analysis is None:
        return
    unknown = [(s.start_ms, s.end_ms) for s in tl.segments if s.state == UNKNOWN]
    comp = [(s.start_ms, s.end_ms) for s in tl.segments if s.state in COMPRESSION_STATES]
    paused = [(s.start_ms, s.end_ms) for s in tl.segments if s.state == PAUSE]
    lucas_ctx = [(c.start_ms, c.end_ms) for c in context if c.mode == LUCAS]
    for r in analysis.runs:
        a, b = int(r["start_ms"]) + offset_ms, int(r["end_ms"]) + offset_ms
        rate = r.get("rate_bpm") or 0
        in_band = lucas_bpm[0] <= rate <= lucas_bpm[1]
        for x, y in iv.intersect([(a, b)], unknown):
            if y - x < min_ms:
                continue
            sugg = LUCAS if (in_band and iv.total(iv.intersect([(x, y)], lucas_ctx)) == y - x) else ACTIVE_OTHER
            add_candidates(tl, "AUDIO_RHYTHM", [(x, y)], sugg,
                           f"畫面無法判讀，但音訊有規律點擊（約 {rate:.0f} 次/分）；機器聲不足以單獨確認，需覆核",
                           None, source_id)
    for g in analysis.gaps:
        a, b = int(g["start_ms"]) + offset_ms, int(g["end_ms"]) + offset_ms
        if b - a < min_ms:
            continue
        unc = g.get("uncertainty_ms")
        if g["kind"] == "masked":
            add_candidates(tl, "AUDIO_MASKED", [(a, b)], None,
                           f"節律中斷，但其中 {round(100 * g.get('loud_fraction', 0))}% 的時間音量明顯高於背景（第 75 百分位為背景 {g['level_ratio']} 倍），可能被講話蓋過，不能當作停壓", None, source_id)
            continue
        overlap_comp = iv.total(iv.intersect([(a, b)], comp))
        overlap_pause = iv.total(iv.intersect([(a, b)], paused))
        if overlap_comp > 0.5 * (b - a):
            kind, note = "CONFLICT_AUDIO_VIDEO", "音訊節律中斷，但畫面判為按壓，需覆核"
        elif overlap_pause > 0.5 * (b - a):
            kind, note = "AUDIO_PAUSE", "音訊節律中斷，與畫面停壓一致"
        else:
            kind, note = "AUDIO_PAUSE", "音訊節律安靜中斷（停壓候選）"
        if g.get("note"):
            note += "；" + str(g["note"])
        note += f"；邊界誤差約 ±{unc} ms（無法分辨最後一聲是壓下或回彈）"
        add_candidates(tl, kind, [(a, b)], PAUSE, note, None, source_id)


def default_scope_from_segments(tl: Timeline) -> Optional[Tuple[int, int]]:
    comp = [s for s in tl.segments if s.state in COMPRESSION_STATES]
    if not comp:
        return None
    return min(s.start_ms for s in comp), max(s.end_ms for s in comp)


def describe(pieces) -> str:
    return "; ".join(f"{fmt_ms(a)}-{fmt_ms(b)} {st}" for a, b, st, *_ in pieces)
