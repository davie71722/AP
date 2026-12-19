"""時間軸資料模型與 timeline.json 讀寫。

三條軌道：
- 軌道 A（segments）：每個納入的毫秒恰有一個狀態，是唯一計算 CCF 的依據。
- 軌道 B（phases）：動作與階段，可互相重疊，不改寫 A。
- 軌道 C（device_events）：電擊器事件。
另有 candidates：自動偵測產生、尚未成為軌道 A 狀態的候選（例如音訊節律），只能經人工覆核採用。
"""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field, fields
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

# ---- 軌道 A ----
MANUAL = "MANUAL"
LUCAS = "LUCAS"
ACTIVE_OTHER = "ACTIVE_OTHER"
PAUSE = "PAUSE"
UNKNOWN = "UNKNOWN"
STATES = (MANUAL, LUCAS, ACTIVE_OTHER, PAUSE, UNKNOWN)
COMPRESSION_STATES = (MANUAL, LUCAS, ACTIVE_OTHER)
PROVIDERS = ("EMT", "BYSTANDER", "UNKNOWN")

# ---- 軌道 B ----
PHASE_TYPES = (
    "BACKPLATE", "MOUNT", "FIRST_LUCAS", "TRANSFER", "LOADING", "IN_AMBULANCE",
    "HANDOVER_SWAP", "VENTILATION", "RHYTHM_ANALYSIS", "PULSE_CHECK", "PADS", "OTHER",
)
POINT_PHASES = ("FIRST_LUCAS",)
PAUSE_REASON_CERTAINTY = ("confirmed", "suspected", "unknown")

# ---- 軌道 C ----
DEVICE_EVENT_TYPES = (
    "ANALYSIS", "SHOCK_ADVISED", "CHARGING", "CLEAR", "DELIVERED", "NO_SHOCK_ADVISED", "CANCELLED",
)
EVENT_STATUS = ("confirmed", "suspected", "rejected")

REVIEW_STATUS = ("auto", "reviewed")


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def _from_dict(cls, data: Dict[str, Any]):
    names = {f.name for f in fields(cls)}
    return cls(**{k: v for k, v in data.items() if k in names})


@dataclass
class Segment:
    segment_id: str
    start_ms: int
    end_ms: int
    state: str
    provider: Optional[str] = None  # 只對 MANUAL 有意義
    evidence_id: Optional[str] = None
    review_status: str = "auto"
    note: str = ""


@dataclass
class Phase:
    phase_id: str
    type: str
    start_ms: Optional[int] = None
    end_ms: Optional[int] = None  # 單一時間點事件（FIRST_LUCAS）只填 start_ms
    start_truncated: bool = False  # 起點看不到
    end_truncated: bool = False
    attempt: int = 1  # 多次裝機／上車嘗試各自編號
    evidence_id: Optional[str] = None
    review_status: str = "auto"
    note: str = ""


@dataclass
class PauseReason:
    """停壓原因（與動作時間重疊只能證明同時發生，原因另記確定程度）。"""
    pause_key_ms: int  # 以停壓可見起點對應
    reason: str
    certainty: str = "unknown"
    evidence_id: Optional[str] = None


@dataclass
class DeviceEvent:
    event_id: str
    type: str
    status: str = "suspected"
    device_id: Optional[str] = None
    shock_id: Optional[str] = None  # 同一次電擊的多筆證據共用；不同電擊不同 id
    group_id: Optional[str] = None  # 兩台機器短時間接續放電可標同組
    time_ms: Optional[int] = None  # 事件（放電）時刻；不確定時為 None
    evidence_ms: Optional[int] = None  # 證據出現時刻（例如延後的語音）
    time_is_event: bool = True  # False 表示 evidence_ms 不能當放電瞬間
    uncertainty_ms: Optional[int] = None
    source: str = ""  # device_record / screen / voice / video / annotation
    evidence_id: Optional[str] = None
    review_status: str = "auto"
    note: str = ""


@dataclass
class Device:
    device_id: str
    kind: str = "AED"
    record_complete: bool = False  # 整個分析期間有完整可靠紀錄
    note: str = ""


@dataclass
class Episode:
    episode_id: str
    start_ms: int
    end_ms: int
    basis: str = ""
    start_is_true_start: bool = False
    end_is_true_end: bool = False
    end_reason: str = ""


@dataclass
class Exclusion:
    start_ms: int
    end_ms: int
    reason: str = ""


@dataclass
class Scope:
    label: str = "影片可見期間"  # 或「審查者指定」
    confirmed: bool = False  # 完整急救範圍是否已由審查者確認
    episodes: List[Episode] = field(default_factory=list)
    exclusions: List[Exclusion] = field(default_factory=list)


@dataclass
class Source:
    source_id: str
    path: str
    kind: str = "video"
    offset_ms: int = 0  # 統一時間 = 原檔時間 + offset_ms
    drift_ppm: float = 0.0
    sync_error_ms: Optional[int] = None
    sync_basis: str = "reference"
    duration_ms: Optional[int] = None
    sha256: Optional[str] = None
    has_audio: bool = False
    fps_nominal: Optional[float] = None
    vfr: Optional[bool] = None


@dataclass
class Evidence:
    evidence_id: str
    source_id: str
    source_ms: Optional[int]
    offset_ms: int
    evidence_type: str
    note: str = ""


@dataclass
class AuditEntry:
    evidence_id: Optional[str]
    source_id: Optional[str]
    source_ms: Optional[int]
    offset_ms: Optional[int]
    evidence_type: str
    note: str
    old_value: str
    new_value: str
    reviewer_id: str
    updated_at: str
    version: int


@dataclass
class Candidate:
    candidate_id: str
    kind: str
    start_ms: int
    end_ms: int
    score: Optional[float] = None
    status: str = "open"  # open / accepted / rejected
    suggested_state: Optional[str] = None
    evidence_id: Optional[str] = None
    note: str = ""


@dataclass
class Timeline:
    case_id: str
    scope: Scope = field(default_factory=Scope)
    segments: List[Segment] = field(default_factory=list)
    phases: List[Phase] = field(default_factory=list)
    pause_reasons: List[PauseReason] = field(default_factory=list)
    device_events: List[DeviceEvent] = field(default_factory=list)
    devices: List[Device] = field(default_factory=list)
    sources: List[Source] = field(default_factory=list)
    evidence: List[Evidence] = field(default_factory=list)
    candidates: List[Candidate] = field(default_factory=list)
    audit: List[AuditEntry] = field(default_factory=list)
    settings: Dict[str, Any] = field(default_factory=dict)
    model_version: str = ""
    version: int = 1
    created_at: str = field(default_factory=now_iso)

    # ---- id helpers ----
    def next_id(self, prefix: str, existing: List[str]) -> str:
        n = 1
        used = set(existing)
        while f"{prefix}{n:04d}" in used:
            n += 1
        return f"{prefix}{n:04d}"

    def new_segment_id(self) -> str:
        return self.next_id("S", [s.segment_id for s in self.segments])

    def new_evidence_id(self) -> str:
        return self.next_id("EV", [e.evidence_id for e in self.evidence])

    def new_phase_id(self) -> str:
        return self.next_id("PH", [p.phase_id for p in self.phases])

    def new_event_id(self) -> str:
        return self.next_id("C", [e.event_id for e in self.device_events])

    def new_candidate_id(self) -> str:
        return self.next_id("K", [c.candidate_id for c in self.candidates])

    def add_evidence(self, source_id: str, source_ms: Optional[int], offset_ms: int,
                     evidence_type: str, note: str = "") -> str:
        eid = self.new_evidence_id()
        self.evidence.append(Evidence(eid, source_id, source_ms, offset_ms, evidence_type, note))
        return eid

    def sorted_segments(self) -> List[Segment]:
        return sorted(self.segments, key=lambda s: (s.start_ms, s.end_ms))

    # ---- serialization ----
    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Timeline":
        scope_d = d.get("scope") or {}
        scope = Scope(
            label=scope_d.get("label", "影片可見期間"),
            confirmed=bool(scope_d.get("confirmed", False)),
            episodes=[_from_dict(Episode, e) for e in scope_d.get("episodes", [])],
            exclusions=[_from_dict(Exclusion, e) for e in scope_d.get("exclusions", [])],
        )
        tl = cls(case_id=d["case_id"], scope=scope)
        tl.segments = [_from_dict(Segment, x) for x in d.get("segments", [])]
        tl.phases = [_from_dict(Phase, x) for x in d.get("phases", [])]
        tl.pause_reasons = [_from_dict(PauseReason, x) for x in d.get("pause_reasons", [])]
        tl.device_events = [_from_dict(DeviceEvent, x) for x in d.get("device_events", [])]
        tl.devices = [_from_dict(Device, x) for x in d.get("devices", [])]
        tl.sources = [_from_dict(Source, x) for x in d.get("sources", [])]
        tl.evidence = [_from_dict(Evidence, x) for x in d.get("evidence", [])]
        tl.candidates = [_from_dict(Candidate, x) for x in d.get("candidates", [])]
        tl.audit = [_from_dict(AuditEntry, x) for x in d.get("audit", [])]
        tl.settings = d.get("settings", {})
        tl.model_version = d.get("model_version", "")
        tl.version = int(d.get("version", 1))
        tl.created_at = d.get("created_at", now_iso())
        return tl

    def save(self, path: Path) -> None:
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self.to_dict(), ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)

    @classmethod
    def load(cls, path: Path) -> "Timeline":
        return cls.from_dict(json.loads(Path(path).read_text(encoding="utf-8")))
