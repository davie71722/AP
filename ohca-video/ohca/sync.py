"""多機位對時：以兩支影片的音訊起音包絡做互相關，估計偏移與漂移。"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np

from .audio_rhythm import FPS, _band_energies, _flux
from .decode import load_audio


@dataclass
class SyncResult:
    offset_ms: Optional[int]  # 其他影片時間 + offset_ms = 參考影片時間
    confidence: float  # 主峰 / 次峰（> 3 才算可信）
    drift_ppm: float
    error_ms: int
    basis: str


def _envelope(path: str, sr: int = 16000):
    x, sr, off = load_audio(path, sr)
    if x is None:
        return None, 0
    edges = np.geomspace(250, 7500, 6)
    F = _flux(_band_energies(x, sr, edges, int(sr / FPS), 512))
    o = F.sum(axis=1)
    o = (o - o.mean()) / (o.std() + 1e-9)
    return o, off


def _xcorr_peak(a: np.ndarray, b: np.ndarray, max_lag: int):
    n = 1 << int(np.ceil(np.log2(len(a) + len(b))))
    r = np.fft.irfft(np.fft.rfft(a, n) * np.conj(np.fft.rfft(b, n)), n)
    lags = np.r_[np.arange(0, len(a)), np.arange(-len(b) + 1, 0)]
    vals = np.r_[r[:len(a)], r[n - len(b) + 1:]]
    m = np.abs(lags) <= max_lag
    lags, vals = lags[m], vals[m]
    i = int(np.argmax(vals))
    peak = vals[i]
    far = np.abs(lags - lags[i]) > FPS
    second = float(vals[far].max()) if far.any() else 0.0
    return int(lags[i]), float(peak / (abs(second) + 1e-9))


def estimate_offset(ref_path: str, other_path: str, max_lag_s: float = 600.0) -> SyncResult:
    a, off_a = _envelope(ref_path)
    b, off_b = _envelope(other_path)
    if a is None or b is None:
        return SyncResult(None, 0.0, 0.0, 0, "缺音軌，無法自動對時")
    lag, conf = _xcorr_peak(a, b, int(max_lag_s * FPS))
    offset = int(round(lag / FPS * 1000)) + off_a - off_b
    drift = 0.0
    if len(b) > 120 * FPS:
        half = len(b) // 2
        l1, c1 = _xcorr_peak(a, b[:half], int(max_lag_s * FPS))
        l2, c2 = _xcorr_peak(a, np.r_[np.zeros(half), b[half:]], int(max_lag_s * FPS))
        if c1 > 3 and c2 > 3:
            drift = (l2 - l1) / (half) * 1e6
    return SyncResult(offset, conf, drift, int(1000 / FPS),
                      f"音訊互相關（信心 {conf:.1f}，10 ms 解析度）")
