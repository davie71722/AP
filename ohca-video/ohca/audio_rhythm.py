"""音訊節律：追蹤 LUCAS 的壓下／回彈聲，找出節律中斷。

依規格，機器聲不足以單獨確認按壓狀態，所以這裡的結果只產生「候選」，
不會寫進軌道 A；審查者覆核後才可採用（見 review_ops.accept_candidates）。

與「看哪一段聲音最強」不同，這裡利用 LUCAS 速率固定的特性：
1. 自動挑出同一支影片中節律最明顯的頻帶（講話能量多在較低頻）。
2. 粗估週期 T 後，逐一檢查每個點擊在 ±T、±2T 是否也有點擊（週期支持），
   講話的起音很少剛好落在等間距位置，因此被過濾掉。
3. 連續被支持的點擊組成節律段，段與段之間的空白就是中斷，時間解析度約一個週期。
4. 中斷內若背景能量明顯升高，標為「被遮蔽」（可能是講話蓋過），不當作停壓候選。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

import numpy as np
from scipy.signal import find_peaks
from scipy.ndimage import median_filter

FPS = 100.0  # 包絡取樣率（10 ms）


@dataclass
class AudioAnalysis:
    band_hz: Tuple[float, float]
    period_ms: Optional[float]
    rate_bpm: Optional[float]
    clicks_ms: np.ndarray
    runs: List[Dict[str, float]] = field(default_factory=list)
    gaps: List[Dict[str, object]] = field(default_factory=list)
    coarse: List[Dict[str, float]] = field(default_factory=list)
    offset_ms: int = 0  # 音訊相對影像首幀


def _band_energies(x: np.ndarray, sr: int, edges: np.ndarray, hop: int, n_fft: int) -> np.ndarray:
    """分段計算各子頻帶能量，避免長影片一次做整個 STFT。回傳 (幀數, 頻帶數)。"""
    win = np.hanning(n_fft).astype(np.float32)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    idx = [(np.searchsorted(freqs, lo), np.searchsorted(freqs, hi)) for lo, hi in zip(edges[:-1], edges[1:])]
    n_frames = max(0, 1 + (len(x) - n_fft) // hop)
    out = np.zeros((n_frames, len(idx)), dtype=np.float32)
    chunk = 4000
    for f0 in range(0, n_frames, chunk):
        f1 = min(n_frames, f0 + chunk)
        starts = np.arange(f0, f1) * hop
        frames = np.lib.stride_tricks.as_strided(
            x[starts[0]:], shape=(f1 - f0, n_fft), strides=(x.strides[0] * hop, x.strides[0])
        ) * win
        spec = np.abs(np.fft.rfft(frames, axis=1)) ** 2
        for b, (a, c) in enumerate(idx):
            out[f0:f1, b] = spec[:, a:max(a + 1, c)].sum(axis=1)
    return out


def _flux(E: np.ndarray) -> np.ndarray:
    L = np.log1p(E / (np.median(E, axis=0, keepdims=True) + 1e-12))
    d = np.diff(L, axis=0, prepend=L[:1])
    return np.maximum(d, 0)


def _acf_score(o: np.ndarray, lo: int, hi: int) -> Tuple[float, int]:
    o = o - o.mean()
    den = float(np.dot(o, o))
    if den <= 1e-12 or hi >= len(o) - 1:
        return 0.0, lo
    n = len(o)
    best, bl = -1.0, lo
    for l in range(lo, hi + 1):
        r = float(np.dot(o[:-l], o[l:])) / den * n / (n - l)
        if r > best:
            best, bl = r, l
    return best, bl


def _coarse(o: np.ndarray, cfg: dict) -> List[Tuple[int, float, int]]:
    ac = cfg["audio"]
    w = int(ac["coarse_window_s"] * FPS)
    hop = int(FPS)
    lo = int(np.floor(FPS * 60.0 / ac["cycle_bpm"][1]))
    hi = int(np.ceil(FPS * 60.0 / ac["cycle_bpm"][0]))
    out = []
    for s in range(0, max(1, len(o) - w + 1), hop):
        score, lag = _acf_score(o[s:s + w], lo, hi)
        out.append((s + w // 2, score, lag))
    return out


def _beat_chains(pk: np.ndarray, T: float, energy: np.ndarray, ac: dict) -> List[List[float]]:
    """依 LUCAS 固定週期串起節拍。

    講話的起音很多，但不會剛好每隔一個週期出現；所以從每個候選點擊往後找「下一個週期」位置的點擊，
    找到就接上，不在節拍上的點擊一律忽略。某一拍找不到時：
    - 那一拍附近音量明顯升高（被講話蓋過）：當作漏聽，最多連續漏 max_masked_misses 拍；
    - 那一拍附近是安靜的：最多容忍 max_quiet_misses 拍，再多就當作節律在此中斷（停壓候選）。
    壓下、回彈兩聲只會有一聲落在節拍上，另一聲自然被忽略。
    """
    tol = ac["support_tolerance"] * T + 2
    max_mask = int(ac.get("max_masked_misses", 4))
    max_quiet = int(ac.get("max_quiet_misses", 1))
    min_hits = int(ac["min_run_clicks"])
    ratio = float(ac["masking_ratio"])
    pk = np.sort(np.asarray(pk, dtype=float))
    used = np.zeros(len(pk), dtype=bool)
    half = max(1, int(T / 2))

    def nearest(target):
        j = np.searchsorted(pk, target)
        best, bi = None, -1
        for q in (j - 1, j):
            if 0 <= q < len(pk) and not used[q]:
                d = abs(pk[q] - target)
                if d <= tol and (best is None or d < best):
                    best, bi = d, q
        return bi

    chains: List[List[float]] = []
    i = 0
    while i < len(pk):
        if used[i]:
            i += 1
            continue
        chain = [i]
        last = pk[i]
        miss_m = miss_q = 0
        k = 1
        while True:
            target = last + k * T
            if target >= len(energy):
                break
            q = nearest(target)
            if q >= 0:
                chain.append(q)
                last = pk[q]
                k = 1
                miss_m = miss_q = 0
                continue
            if len(chain) < 3:
                break  # 起頭三拍必須連續，避免從講話起音開始的假節律
            t0 = int(target)
            ctx = energy[max(0, int(pk[chain[0]])):int(last) + 1]
            base = float(np.median(ctx)) + 1e-12 if len(ctx) else 1e-12
            seg = energy[max(0, t0 - half):t0 + half]
            loud = len(seg) > 0 and float(np.mean(seg > ratio * base)) >= 0.5
            if loud:
                miss_m += 1
            else:
                miss_q += 1
            if miss_m > max_mask or miss_q > max_quiet:
                break
            k += 1
        if len(chain) >= min_hits:
            used[chain] = True
            chains.append([float(pk[c]) for c in chain])
        i += 1
    chains.sort(key=lambda c: c[0])
    # 重疊的鏈（例如分別鎖到壓下聲與回彈聲）合併
    merged: List[List[float]] = []
    for c in chains:
        if merged and c[0] <= merged[-1][-1] + T:
            merged[-1] = sorted(set(merged[-1]) | set(c))
        else:
            merged.append(c)
    return merged


def analyze_audio(x: np.ndarray, sr: int, cfg: dict, offset_ms: int = 0) -> AudioAnalysis:
    ac = cfg["audio"]
    hop = int(round(sr / FPS))
    n_fft = 1024 if sr >= 22050 else 512
    nyq = sr / 2
    edges = np.geomspace(250, min(11000, nyq * 0.95), 9)
    E = _band_energies(x.astype(np.float32), sr, edges, hop, n_fft)
    F = _flux(E)
    if ac.get("band_auto", True):
        scores = []
        for b in range(F.shape[1]):
            cs = _coarse(F[:, b], cfg)
            vals = np.array([c[1] for c in cs]) if cs else np.array([0.0])
            scores.append(float(np.percentile(vals, 90)))
        scores = np.array(scores)
        chosen = np.where(scores >= 0.7 * scores.max())[0] if scores.max() > 0 else np.arange(F.shape[1])
    else:
        lo_b, hi_b = ac["band_hz"]
        chosen = np.array([b for b in range(F.shape[1]) if edges[b + 1] > lo_b and edges[b] < hi_b])
    band = (float(edges[chosen.min()]), float(edges[chosen.max() + 1]))
    Fn = F[:, chosen] / (np.median(F[:, chosen], axis=0) + np.mean(F[:, chosen], axis=0) + 1e-12)
    o = Fn.sum(axis=1)
    energy = E.sum(axis=1)

    coarse = _coarse(o, cfg)
    act = [(c, s, l) for c, s, l in coarse if s >= ac["coarse_threshold"]]
    res = AudioAnalysis(band, None, None, np.array([], dtype=np.int64), offset_ms=offset_ms)
    res.coarse = [{"t_ms": c / FPS * 1000 + offset_ms, "score": round(s, 4), "rate_bpm": round(60 * FPS / l, 1)}
                  for c, s, l in coarse]
    if len(act) < 3:
        return res
    T = float(np.median([l for _, _, l in act]))
    res.period_ms = T / FPS * 1000
    res.rate_bpm = 60.0 * FPS / T

    # 點擊候選：超過局部中位數 + k × MAD
    win = int(5 * FPS)
    med = median_filter(o, size=win, mode="nearest")
    mad = median_filter(np.abs(o - med), size=win, mode="nearest") + 1e-9
    peaks, _ = find_peaks(o, height=med + ac["click_k"] * mad, distance=max(1, int(0.12 * FPS)))
    tol = ac["support_tolerance"] * T + 2

    def support(pk_arr):
        out = []
        for p in pk_arr:
            hits = {}
            for k in (-2, -1, 1, 2):
                target = p + k * T
                j = np.searchsorted(pk_arr, target)
                near = [pk_arr[q] for q in (j - 1, j) if 0 <= q < len(pk_arr)]
                hits[k] = bool(near) and min(abs(v - target) for v in near) <= tol
            out.append(hits)
        return out

    pk = np.asarray(peaks, dtype=float)
    hits = support(pk)
    # 典型點擊高度：前後四個位置都被支持的點擊
    strong = [o[int(p)] for p, h in zip(pk, hits) if all(h.values())]
    if len(strong) >= 5:
        keep = o[pk.astype(int)] >= ac.get("click_rel_height", 0.3) * float(np.median(strong))
        pk = pk[keep]
        hits = support(pk)
    runs = _beat_chains(pk, T, energy, ac)
    beats = [p for r in runs for p in r]
    res.clicks_ms = (np.asarray(beats, dtype=float) / FPS * 1000 + offset_ms).astype(np.int64)

    def run_rate(r):
        d = np.diff(r)
        cyc = d / np.maximum(1, np.round(d / T))  # 中間漏掉的拍子（被講話蓋過）折算回一個週期
        return 60 * FPS / float(np.median(cyc)) if len(cyc) else 0.0

    for r in runs:
        res.runs.append({"start_ms": r[0] / FPS * 1000 + offset_ms, "end_ms": r[-1] / FPS * 1000 + offset_ms,
                         "n_clicks": len(r), "rate_bpm": round(run_rate(r), 1)})
    for r1, r2 in zip(runs, runs[1:]):
        g0, g1 = r1[-1], r2[0]
        gi = slice(int(g0) + 3, max(int(g0) + 4, int(g1) - 2))
        ctx = np.r_[energy[max(0, int(r1[-1] - 5 * FPS)):int(r1[-1])], energy[int(r2[0]):int(r2[0] + 5 * FPS)]]
        base = float(np.median(ctx)) + 1e-12 if len(ctx) else 1e-12
        seg = energy[gi]
        # 講話斷斷續續：看中斷內有多少比例的時間明顯高於節律段背景，而不是看中位數
        loud_frac = float(np.mean(seg > ac["masking_ratio"] * base)) if len(seg) else 0.0
        ratio = float(np.percentile(seg, 75) / base) if len(seg) else 1.0
        kind = "masked" if loud_frac >= ac.get("masking_fraction", 0.25) else "quiet"
        cycles_before = (r1[-1] - r1[0]) / T
        note = ""
        if kind == "quiet" and 26 <= cycles_before <= 34 and (g1 - g0) / FPS < 6:
            note = "前段約 30 次壓胸後中斷，符合 30:2 通氣暫停型態（候選）"
        res.gaps.append({
            "start_ms": g0 / FPS * 1000 + offset_ms, "end_ms": g1 / FPS * 1000 + offset_ms,
            "kind": kind, "level_ratio": round(ratio, 2), "loud_fraction": round(loud_frac, 2), "uncertainty_ms": round(T / FPS * 500),
            "note": note,
        })
    return res
