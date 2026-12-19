"""以 PyAV 解碼。時間一律取解碼後的 PTS × time_base，不以固定 FPS 推算。"""
from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass
from fractions import Fraction
from typing import Iterator, Optional, Tuple

import av
import numpy as np


@dataclass
class VideoInfo:
    path: str
    duration_ms: Optional[int]
    width: int
    height: int
    fps_nominal: Optional[float]
    has_audio: bool
    first_pts_ms: int


def _ms(pts, time_base: Fraction) -> int:
    return int(round(float(pts * time_base) * 1000))


def probe(path: str) -> VideoInfo:
    with av.open(path) as c:
        vs = c.streams.video[0]
        has_audio = len(c.streams.audio) > 0
        dur = None
        if vs.duration is not None and vs.time_base is not None:
            dur = _ms(vs.duration, vs.time_base)
        elif c.duration is not None:
            dur = int(c.duration / 1000)
        fps = float(vs.average_rate) if vs.average_rate else None
        first = 0
        for frame in c.decode(vs):
            if frame.pts is not None:
                first = _ms(frame.pts, frame.time_base)
                break
        return VideoInfo(path, dur, vs.codec_context.width, vs.codec_context.height, fps, has_audio, first)


@dataclass
class Frame:
    t_ms: int  # 相對於此檔第一幀
    gray_small: np.ndarray  # analysis_width
    gray_roi: Optional[np.ndarray]  # roi_width（需要時）


def iter_frames(path: str, analysis_width: int, roi_width: Optional[int] = None,
                max_fps: float = 30.0) -> Iterator[Frame]:
    """逐幀輸出灰階縮圖。超過 max_fps 會抽幀，但時間仍取該幀真實 PTS。"""
    with av.open(path) as c:
        vs = c.streams.video[0]
        vs.codec_context.thread_type = "AUTO"
        w0, h0 = vs.codec_context.width, vs.codec_context.height
        hs = max(2, int(round(h0 * analysis_width / w0 / 2)) * 2)
        if roi_width:
            roi_width = min(roi_width, w0)
            hr = max(2, int(round(h0 * roi_width / w0 / 2)) * 2)
        first = None
        last_kept = None
        min_dt = 1000.0 / max_fps - 2.0 if max_fps else 0
        for frame in c.decode(vs):
            if frame.pts is None:
                continue
            t = _ms(frame.pts, frame.time_base)
            if first is None:
                first = t
            t -= first
            if last_kept is not None and t - last_kept < min_dt:
                continue
            last_kept = t
            small = frame.reformat(width=analysis_width, height=hs, format="gray").to_ndarray()
            big = None
            if roi_width:
                big = frame.reformat(width=roi_width, height=hr, format="gray").to_ndarray()
            yield Frame(t, np.ascontiguousarray(small), None if big is None else np.ascontiguousarray(big))


def frame_at(path: str, t_ms: int, width: int = 960) -> Tuple[Optional[np.ndarray], Optional[int]]:
    """取得最接近 t_ms（此檔時間）的 RGB 幀，供覆核介面逐幀檢視。"""
    with av.open(path) as c:
        vs = c.streams.video[0]
        first = None
        for frame in c.decode(vs):
            if frame.pts is not None:
                first = _ms(frame.pts, frame.time_base)
                break
        if first is None:
            return None, None
        target = first + max(0, t_ms)
        c.seek(int(target / 1000 / vs.time_base), stream=vs, backward=True, any_frame=False)
        best = None
        best_t = None
        for frame in c.decode(vs):
            if frame.pts is None:
                continue
            ft = _ms(frame.pts, frame.time_base)
            if best is None or abs(ft - target) <= abs(best_t - target):
                h = int(round(frame.height * width / frame.width / 2)) * 2
                best = frame.reformat(width=width, height=h, format="rgb24").to_ndarray()
                best_t = ft
            if ft >= target:
                break
        return best, (best_t - first) if best_t is not None else None


def frame_times(path: str) -> np.ndarray:
    """所有幀的 PTS（毫秒，相對第一幀），覆核時逐幀前後跳用。只解封包不解碼。"""
    out = []
    with av.open(path) as c:
        vs = c.streams.video[0]
        for pkt in c.demux(vs):
            if pkt.pts is not None:
                out.append(_ms(pkt.pts, vs.time_base))
    arr = np.array(sorted(out), dtype=np.int64)
    return arr - arr[0] if len(arr) else arr


def load_audio(path: str, sample_rate: int = 24000) -> Tuple[Optional[np.ndarray], int, int]:
    """回傳（單聲道 float32、取樣率、首個音訊樣本相對首幀影像的毫秒）。無音軌回傳 None。"""
    with av.open(path) as c:
        if not c.streams.audio:
            return None, sample_rate, 0
        vfirst = None
        vs = c.streams.video[0] if c.streams.video else None
        if vs is not None:
            for frame in c.decode(vs):
                if frame.pts is not None:
                    vfirst = _ms(frame.pts, frame.time_base)
                    break
            c.seek(0)
        a = c.streams.audio[0]
        res = av.AudioResampler(format="flt", layout="mono", rate=sample_rate)
        chunks = []
        afirst = None
        for frame in c.decode(a):
            if afirst is None and frame.pts is not None:
                afirst = _ms(frame.pts, frame.time_base)
            for out in res.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in res.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
        if not chunks:
            return None, sample_rate, 0
        x = np.concatenate(chunks).astype(np.float32)
        offset = (afirst or 0) - (vfirst or 0)
        return x, sample_rate, offset


def file_hash(path: str, mode: str = "full") -> str:
    h = hashlib.sha256()
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        if mode == "quick" and size > 64 * 1024 * 1024:
            h.update(f.read(16 * 1024 * 1024))
            f.seek(-16 * 1024 * 1024, os.SEEK_END)
            h.update(f.read())
            h.update(str(size).encode())
            return "quick:" + h.hexdigest()
        for chunk in iter(lambda: f.read(8 * 1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()
