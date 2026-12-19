"""時間引擎：由三軌時間軸算出停壓、階段、電擊與 CCF。

這裡只做可驗算的區間運算，不碰影片。所有比率最後才四捨五入。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from . import intervals as iv
from .model import (
    ACTIVE_OTHER, COMPRESSION_STATES, LUCAS, MANUAL, PAUSE, POINT_PHASES, STATES, UNKNOWN,
    Episode, Timeline,
)
from .timeutil import fmt_ms, pct


@dataclass
class Piece:
    """軌道 A 在納入範圍內、裁切後的一段。"""
    episode_id: str
    part_index: int
    start_ms: int
    end_ms: int
    state: str
    provider: Optional[str]
    segment_id: Optional[str]
    evidence_id: Optional[str]
    review_status: str
    note: str = ""

    @property
    def dur(self) -> int:
        return self.end_ms - self.start_ms


@dataclass
class Part:
    episode: Episode
    index: int
    start_ms: int
    end_ms: int
    at_episode_start: bool
    at_episode_end: bool


@dataclass
class PauseRow:
    pause_id: str
    episode_id: str
    visible_start_ms: int
    visible_end_ms: int
    stop_ms: Optional[int]
    resume_ms: Optional[int]
    observed_pause_ms: int
    before_mode: str
    after_mode: str
    left_censored: bool
    right_censored: bool
    phase_ids: List[str] = field(default_factory=list)
    reason: str = ""
    certainty: str = "unknown"
    evidence_id: Optional[str] = None

    @property
    def complete(self) -> bool:
        return self.stop_ms is not None and self.resume_ms is not None

    @property
    def censored(self) -> bool:
        return self.left_censored or self.right_censored


@dataclass
class PhaseRow:
    phase_id: str
    type: str
    start_ms: Optional[int]
    end_ms: Optional[int]
    attempt: int
    start_truncated: bool
    end_truncated: bool
    duration_ms: Optional[int]
    pause_overlap_ms: Optional[int]
    unknown_ms: Optional[int]
    compression_ms: Optional[int]
    whole_pause_ms: Optional[int]
    pause_ids: List[str]
    pause_status: Optional[str]
    resume_delay_ms: Optional[int]
    ccf_pct: Optional[float]
    ccf_low_pct: Optional[float]
    ccf_high_pct: Optional[float]


@dataclass
class ShockRow:
    shock_id: str
    status: str  # confirmed / suspected
    device_ids: List[str]
    group_id: Optional[str]
    event_ids: List[str]
    shock_ms: Optional[int]
    evidence_ms: Optional[int]
    uncertainty_ms: Optional[int]
    time_source: str
    pause_id: Optional[str]
    pre_ms: Optional[int]
    post_ms: Optional[int]
    peri_ms: Optional[int]
    needs_review: bool
    evidence_id: Optional[str]
    note: str = ""


@dataclass
class Totals:
    T: int = 0
    M: int = 0
    L: int = 0
    A: int = 0
    P: int = 0
    U: int = 0

    @property
    def C(self) -> int:
        return self.M + self.L + self.A

    def add_state(self, state: str, d: int) -> None:
        if state == MANUAL:
            self.M += d
        elif state == LUCAS:
            self.L += d
        elif state == ACTIVE_OTHER:
            self.A += d
        elif state == PAUSE:
            self.P += d
        else:
            self.U += d

    def metrics(self) -> Dict[str, Optional[float]]:
        T, C, P, U = self.T, self.C, self.P, self.U
        ccf = pct(C, T) if (T > 0 and U == 0) else None
        low = pct(C, T) if T > 0 else None
        high = pct(C + U, T) if T > 0 else None
        return {
            "ccf_pct": ccf,
            "ccf_low_pct": low,
            "ccf_high_pct": high,
            "observed_ccf_pct": pct(C, C + P),
            "coverage_pct": pct(T - U, T),
        }


@dataclass
class CaseResult:
    case_id: str
    scope_label: str
    scope_confirmed: bool
    parts: List[Part]
    pieces: List[Piece]
    totals: Totals
    episode_totals: Dict[str, Totals]
    pauses: List[PauseRow]
    phases: List[PhaseRow]
    shocks: List[ShockRow]
    shock_status: str
    confirmed_count: int
    suspected_count: int
    count_complete: bool
    install: Dict[str, Optional[int]]
    loading: List[Dict[str, object]]
    issues: List[str]

    @property
    def metrics(self) -> Dict[str, Optional[float]]:
        return self.totals.metrics()

    @property
    def full_case_ccf_pct(self) -> Optional[float]:
        m = self.metrics
        return m["ccf_pct"] if self.scope_confirmed else None

    @property
    def complete_pauses(self) -> List[PauseRow]:
        return [p for p in self.pauses if p.complete and not p.censored]

    @property
    def longest_complete(self) -> Optional[PauseRow]:
        cps = self.complete_pauses
        return max(cps, key=lambda p: p.observed_pause_ms) if cps else None

    def state_at(self, t: int) -> Optional[Piece]:
        for p in self.pieces:
            if p.start_ms <= t < p.end_ms:
                return p
        return None


# ---------------------------------------------------------------------------

def scope_parts(tl: Timeline) -> Tuple[List[Part], List[str]]:
    issues: List[str] = []
    parts: List[Part] = []
    eps = sorted(tl.scope.episodes, key=lambda e: e.start_ms)
    for a, b in zip(eps, eps[1:]):
        if b.start_ms < a.end_ms:
            issues.append(f"急救分段 {a.episode_id} 與 {b.episode_id} 重疊")
    excl = [(x.start_ms, x.end_ms) for x in tl.scope.exclusions]
    idx = 0
    for ep in eps:
        if ep.end_ms <= ep.start_ms:
            issues.append(f"急救分段 {ep.episode_id} 起訖不合理")
            continue
        for s, e in iv.subtract([(ep.start_ms, ep.end_ms)], excl):
            parts.append(Part(ep, idx, s, e, s == ep.start_ms, e == ep.end_ms))
            idx += 1
    return parts, issues


def build_pieces(tl: Timeline, parts: List[Part]) -> Tuple[List[Piece], List[str]]:
    issues: List[str] = []
    segs = tl.sorted_segments()
    for s in segs:
        if s.end_ms <= s.start_ms:
            issues.append(f"片段 {s.segment_id} 長度非正（{fmt_ms(s.start_ms)}–{fmt_ms(s.end_ms)}）")
        if s.state not in STATES:
            issues.append(f"片段 {s.segment_id} 狀態不明：{s.state}")
    for a, b in zip(segs, segs[1:]):
        if b.start_ms < a.end_ms:
            issues.append(f"軌道 A 重疊：{a.segment_id} 與 {b.segment_id}（{fmt_ms(b.start_ms)}）")
    pieces: List[Piece] = []
    for part in parts:
        cur = part.start_ms
        for s in segs:
            if s.end_ms <= part.start_ms or s.start_ms >= part.end_ms or s.end_ms <= s.start_ms:
                continue
            a = max(s.start_ms, part.start_ms, cur)
            b = min(s.end_ms, part.end_ms)
            if b <= a:
                continue
            if a > cur:
                issues.append(f"未標示缺口 {fmt_ms(cur)}–{fmt_ms(a)}，以 UNKNOWN 計")
                pieces.append(Piece(part.episode.episode_id, part.index, cur, a, UNKNOWN, None, None,
                                    None, "auto", "未標示缺口"))
            state = s.state if s.state in STATES else UNKNOWN
            pieces.append(Piece(part.episode.episode_id, part.index, a, b, state,
                                s.provider if state == MANUAL else None, s.segment_id,
                                s.evidence_id, s.review_status, s.note))
            cur = b
        if cur < part.end_ms:
            issues.append(f"未標示缺口 {fmt_ms(cur)}–{fmt_ms(part.end_ms)}，以 UNKNOWN 計")
            pieces.append(Piece(part.episode.episode_id, part.index, cur, part.end_ms, UNKNOWN, None,
                                None, None, "auto", "未標示缺口"))
    return pieces, issues


def _mode_label(state: str) -> str:
    return state


def find_pauses(tl: Timeline, parts: List[Part], pieces: List[Piece]) -> List[PauseRow]:
    out: List[PauseRow] = []
    by_part: Dict[int, List[Piece]] = {}
    for p in pieces:
        by_part.setdefault(p.part_index, []).append(p)
    part_map = {p.index: p for p in parts}
    n = 0
    for pidx in sorted(by_part):
        part = part_map[pidx]
        items = by_part[pidx]
        i = 0
        while i < len(items):
            if items[i].state != PAUSE:
                i += 1
                continue
            j = i
            while j + 1 < len(items) and items[j + 1].state == PAUSE and items[j + 1].start_ms == items[j].end_ms:
                j += 1
            start, end = items[i].start_ms, items[j].end_ms
            prev = items[i - 1] if i > 0 else None
            nxt = items[j + 1] if j + 1 < len(items) else None
            if prev is not None:
                before = prev.state
                left_c = prev.state not in COMPRESSION_STATES
            elif part.at_episode_start and part.episode.start_is_true_start:
                before, left_c = "EPISODE_START", False
            else:
                before, left_c = ("SCOPE_START" if part.at_episode_start else "EXCLUSION"), True
            if nxt is not None:
                after = nxt.state
                right_c = nxt.state not in COMPRESSION_STATES
            elif part.at_episode_end and part.episode.end_is_true_end:
                after, right_c = "EPISODE_END", False
            else:
                after, right_c = ("SCOPE_END" if part.at_episode_end else "EXCLUSION"), True
            stop = start if (prev is not None and prev.state in COMPRESSION_STATES) or before == "EPISODE_START" else None
            resume = end if (nxt is not None and nxt.state in COMPRESSION_STATES) else None
            n += 1
            row = PauseRow(
                pause_id=f"P{n:03d}", episode_id=part.episode.episode_id,
                visible_start_ms=start, visible_end_ms=end, stop_ms=stop, resume_ms=resume,
                observed_pause_ms=end - start, before_mode=before, after_mode=after,
                left_censored=left_c, right_censored=right_c, evidence_id=items[i].evidence_id,
            )
            for ph in tl.phases:
                if ph.start_ms is None:
                    continue
                if ph.type in POINT_PHASES or ph.end_ms is None:
                    if start <= ph.start_ms < end:
                        row.phase_ids.append(ph.phase_id)
                elif iv.overlap_len((ph.start_ms, ph.end_ms), (start, end)) > 0:
                    row.phase_ids.append(ph.phase_id)
            for r in tl.pause_reasons:
                if start <= r.pause_key_ms < end:
                    row.reason, row.certainty = r.reason, r.certainty
                    if r.evidence_id:
                        row.evidence_id = r.evidence_id
            out.append(row)
            i = j + 1
    return out


def _state_intervals(pieces: List[Piece]) -> Dict[str, List[Tuple[int, int]]]:
    d: Dict[str, List[Tuple[int, int]]] = {s: [] for s in STATES}
    for p in pieces:
        d[p.state].append((p.start_ms, p.end_ms))
    return d


def _totals_in(pieces: List[Piece], window: List[Tuple[int, int]]) -> Totals:
    t = Totals()
    for p in pieces:
        for a, b in iv.intersect([(p.start_ms, p.end_ms)], window):
            t.add_state(p.state, b - a)
            t.T += b - a
    return t


def _piece_at(pieces: List[Piece], t: int) -> Optional[Piece]:
    for p in pieces:
        if p.start_ms <= t < p.end_ms:
            return p
    return None


def _pause_at(pauses: List[PauseRow], t: int) -> Optional[PauseRow]:
    for p in pauses:
        if p.visible_start_ms <= t < p.visible_end_ms:
            return p
    return None


def phase_metrics(tl: Timeline, parts: List[Part], pieces: List[Piece],
                  pauses: List[PauseRow]) -> List[PhaseRow]:
    scope_ivs = [(p.start_ms, p.end_ms) for p in parts]
    rows: List[PhaseRow] = []
    for ph in sorted(tl.phases, key=lambda x: (x.start_ms if x.start_ms is not None else -1)):
        base = dict(phase_id=ph.phase_id, type=ph.type, start_ms=ph.start_ms, end_ms=ph.end_ms,
                    attempt=ph.attempt, start_truncated=ph.start_truncated, end_truncated=ph.end_truncated)
        if ph.type in POINT_PHASES or ph.start_ms is None or ph.end_ms is None or ph.end_ms <= ph.start_ms:
            rows.append(PhaseRow(**base, duration_ms=None, pause_overlap_ms=None, unknown_ms=None,
                                 compression_ms=None, whole_pause_ms=None, pause_ids=[],
                                 pause_status=None, resume_delay_ms=None, ccf_pct=None,
                                 ccf_low_pct=None, ccf_high_pct=None))
            continue
        window = iv.intersect([(ph.start_ms, ph.end_ms)], scope_ivs)
        t = _totals_in(pieces, window)
        hit = [p for p in pauses if iv.overlap_len((p.visible_start_ms, p.visible_end_ms), (ph.start_ms, ph.end_ms)) > 0]
        if not window:
            status = None
        elif t.P > 0:
            status = "YES"
        elif t.U == 0 and t.C == t.T:
            status = "NO"
        else:
            status = "UNKNOWN"
        resume_delay: Optional[int] = None
        if not ph.end_truncated:
            at = _piece_at(pieces, ph.end_ms)
            if at is not None:
                if at.state in COMPRESSION_STATES:
                    resume_delay = 0
                elif at.state == PAUSE:
                    pz = _pause_at(pauses, ph.end_ms)
                    if pz is not None and pz.resume_ms is not None:
                        resume_delay = pz.resume_ms - ph.end_ms
        m = t.metrics()
        rows.append(PhaseRow(
            **base, duration_ms=ph.end_ms - ph.start_ms, pause_overlap_ms=t.P if window else None,
            unknown_ms=t.U if window else None, compression_ms=t.C if window else None,
            whole_pause_ms=sum(p.observed_pause_ms for p in hit) if window else None,
            pause_ids=[p.pause_id for p in hit], pause_status=status, resume_delay_ms=resume_delay,
            ccf_pct=m["ccf_pct"], ccf_low_pct=m["ccf_low_pct"], ccf_high_pct=m["ccf_high_pct"],
        ))
    return rows


def install_metrics(tl: Timeline, pieces: List[Piece], pauses: List[PauseRow]) -> Dict[str, Optional[int]]:
    states = _state_intervals(pieces)
    bps = [p for p in tl.phases if p.type == "BACKPLATE" and p.start_ms is not None]
    mounts = [p for p in tl.phases if p.type == "MOUNT" and p.start_ms is not None]
    fl_phase = [p for p in tl.phases if p.type == "FIRST_LUCAS" and p.start_ms is not None]
    if fl_phase:
        first_lucas = min(p.start_ms for p in fl_phase)
    else:
        lucas_pieces = [p for p in pieces if p.state == LUCAS]
        first_lucas = min((p.start_ms for p in lucas_pieces), default=None)
    starts = [p.start_ms for p in bps] or [p.start_ms for p in mounts]
    first_start = min(starts) if starts else None
    out: Dict[str, Optional[int]] = {
        "install_start_ms": first_start,
        "first_lucas_ms": first_lucas,
        "install_start_basis": "BACKPLATE" if bps else ("MOUNT" if mounts else None),
        "install_duration_ms": None, "install_pause_ms": None, "install_unknown_ms": None,
        "backplate_pause_ms": None, "mount_pause_ms": None,
        "transition_pause_ms": None, "transition_pause_id": None, "transition_before_mode": None,
    }
    if first_start is not None and first_lucas is not None and first_lucas >= first_start:
        w = [(first_start, first_lucas)]
        out["install_duration_ms"] = first_lucas - first_start
        out["install_pause_ms"] = iv.total(iv.intersect(states[PAUSE], w))
        out["install_unknown_ms"] = iv.total(iv.intersect(states[UNKNOWN], w))
    closed = lambda lst: [(p.start_ms, p.end_ms) for p in lst if p.end_ms is not None and p.end_ms > p.start_ms]
    if bps:
        out["backplate_pause_ms"] = iv.total(iv.intersect(states[PAUSE], closed(bps)))
    if mounts:
        out["mount_pause_ms"] = iv.total(iv.intersect(states[PAUSE], closed(mounts)))
    if first_lucas is not None:
        for p in pauses:
            if p.visible_end_ms == first_lucas and p.after_mode == LUCAS:
                out["transition_pause_ms"] = p.observed_pause_ms if p.complete else None
                out["transition_pause_id"] = p.pause_id
                out["transition_before_mode"] = p.before_mode
    return out


def loading_metrics(phase_rows: List[PhaseRow]) -> List[Dict[str, object]]:
    out = []
    for r in phase_rows:
        if r.type != "LOADING":
            continue
        out.append({
            "phase_id": r.phase_id, "attempt": r.attempt, "start_ms": r.start_ms, "end_ms": r.end_ms,
            "pause_overlap_ms": r.pause_overlap_ms, "whole_pause_ms": r.whole_pause_ms,
            "resume_delay_ms": r.resume_delay_ms, "pause_status": r.pause_status,
            "unknown_ms": r.unknown_ms,
        })
    return out


_SOURCE_RANK = {"device_record": 0, "screen": 1, "video": 2, "annotation": 3, "voice": 4}


def shock_metrics(tl: Timeline, pieces: List[Piece], pauses: List[PauseRow]):
    delivered = [e for e in tl.device_events if e.type == "DELIVERED" and e.status != "rejected"]
    groups: Dict[str, list] = {}
    for e in delivered:
        groups.setdefault(e.shock_id or e.event_id, []).append(e)
    rows: List[ShockRow] = []
    for sid, evs in groups.items():
        confirmed = any(e.status == "confirmed" for e in evs)
        timed = [e for e in evs if e.time_ms is not None and e.time_is_event]
        timed.sort(key=lambda e: (_SOURCE_RANK.get(e.source, 9), 0 if e.status == "confirmed" else 1))
        best = timed[0] if timed else None
        t = best.time_ms if best else None
        ev_ms = min((e.evidence_ms for e in evs if e.evidence_ms is not None), default=None)
        unc = best.uncertainty_ms if best else None
        pause_id = pre = post = peri = None
        needs_review = False
        if t is not None:
            at = _piece_at(pieces, t)
            # 放電瞬間恰好落在停壓終點（放電後立即恢復按壓）：仍屬該次停壓，電擊後停壓為 0
            edge = next((p for p in pauses if p.visible_end_ms == t), None)
            if edge is not None and (at is None or at.state in COMPRESSION_STATES):
                at = Piece(edge.episode_id, -1, edge.visible_start_ms, edge.visible_end_ms, PAUSE,
                           None, None, None, "auto")
                t_eff = t - 1
            else:
                t_eff = t
            if at is not None and at.state in COMPRESSION_STATES:
                pre = post = peri = 0
                if unc:
                    near = [p for p in pauses if p.visible_start_ms - unc <= t < p.visible_end_ms + unc]
                    needs_review = bool(near)
            elif at is not None and at.state == PAUSE:
                pz = _pause_at(pauses, t_eff)
                if pz is not None:
                    pause_id = pz.pause_id
                    pre = t - pz.stop_ms if pz.stop_ms is not None else None
                    post = pz.resume_ms - t if pz.resume_ms is not None else None
                    peri = (pz.resume_ms - pz.stop_ms) if (pz.stop_ms is not None and pz.resume_ms is not None) else None
                    if unc and (t - unc < pz.visible_start_ms or t + unc >= pz.visible_end_ms):
                        needs_review = True
            # UNKNOWN 或範圍外：前後停壓皆為 null
        rows.append(ShockRow(
            shock_id=sid, status="confirmed" if confirmed else "suspected",
            device_ids=sorted({e.device_id for e in evs if e.device_id}),
            group_id=next((e.group_id for e in evs if e.group_id), None),
            event_ids=[e.event_id for e in evs], shock_ms=t, evidence_ms=ev_ms, uncertainty_ms=unc,
            time_source=best.source if best else "", pause_id=pause_id, pre_ms=pre, post_ms=post,
            peri_ms=peri, needs_review=needs_review, evidence_id=evs[0].evidence_id,
        ))
    rows.sort(key=lambda r: (r.shock_ms is None, r.shock_ms or 0))
    confirmed_count = sum(1 for r in rows if r.status == "confirmed")
    suspected_count = sum(1 for r in rows if r.status == "suspected")
    devices = tl.devices
    count_complete = bool(devices) and all(d.record_complete for d in devices)
    if confirmed_count > 0:
        status = "YES"
    elif count_complete:
        status = "NO"
    else:
        status = "UNKNOWN"
    return rows, status, confirmed_count, suspected_count, count_complete


def compute(tl: Timeline) -> CaseResult:
    parts, issues = scope_parts(tl)
    pieces, piece_issues = build_pieces(tl, parts)
    issues += piece_issues
    totals = Totals()
    ep_totals: Dict[str, Totals] = {}
    for p in pieces:
        totals.add_state(p.state, p.dur)
        totals.T += p.dur
        et = ep_totals.setdefault(p.episode_id, Totals())
        et.add_state(p.state, p.dur)
        et.T += p.dur
    scope_T = sum(p.end_ms - p.start_ms for p in parts)
    if totals.T != scope_T or totals.T != totals.C + totals.P + totals.U:
        issues.append(f"時間不守恆：T={totals.T} 範圍={scope_T} C+P+U={totals.C + totals.P + totals.U}")
    for ph in tl.phases:
        if ph.start_ms is not None and ph.end_ms is not None and ph.end_ms < ph.start_ms:
            issues.append(f"階段 {ph.phase_id} 終點早於起點")
    ev_ids = {e.evidence_id for e in tl.evidence}
    for s in tl.segments:
        if s.evidence_id and s.evidence_id not in ev_ids:
            issues.append(f"片段 {s.segment_id} 的證據 {s.evidence_id} 找不到")
    pauses = find_pauses(tl, parts, pieces)
    phase_rows = phase_metrics(tl, parts, pieces, pauses)
    shocks, status, cc, sc, complete = shock_metrics(tl, pieces, pauses)
    for r in shocks:
        if r.needs_review:
            issues.append(f"電擊 {r.shock_id} 時間誤差與停壓邊界重疊，需覆核")
    return CaseResult(
        case_id=tl.case_id, scope_label=tl.scope.label, scope_confirmed=tl.scope.confirmed,
        parts=parts, pieces=pieces, totals=totals, episode_totals=ep_totals, pauses=pauses,
        phases=phase_rows, shocks=shocks, shock_status=status, confirmed_count=cc,
        suspected_count=sc, count_complete=complete,
        install=install_metrics(tl, pieces, pauses), loading=loading_metrics(phase_rows), issues=issues,
    )
