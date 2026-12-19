"""合成示範影片：模擬遠處的 LUCAS、戴密錄器者走動、鏡頭移開及講話蓋過機器聲。

只用於驗證程式邏輯與偵測器行為，不代表實際影片辨識效能。
"""
from __future__ import annotations

import csv
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path
from typing import List, Optional, Tuple

import av
import cv2
import numpy as np

from .timeutil import fmt_ms

W, H = 640, 360
CANVAS_W, CANVAS_H = 1800, 700


@dataclass
class SynthSpec:
    duration_s: float = 60.0
    fps: float = 30.0
    vfr: bool = False
    rate_bpm: float = 102.0
    # 實際按壓狀態（真值）：(起, 訖, 狀態)
    truth: List[Tuple[float, float, str]] = field(default_factory=lambda: [
        (0, 20, "LUCAS"), (20, 22, "PAUSE"), (22, 35, "LUCAS"), (35, 43, "PAUSE"), (43, 60, "LUCAS"),
    ])
    look_away: List[Tuple[float, float]] = field(default_factory=lambda: [(47.0, 53.0)])
    walk_bob_hz: float = 1.8  # 走路上下晃動，刻意接近壓胸頻率
    walk_bob_px: float = 4.0
    speech: List[Tuple[float, float, float]] = field(default_factory=lambda: [
        (5, 8, 0.25), (24, 27, 0.6), (38, 41, 0.35), (55, 58, 0.3)])
    patient_visible: bool = True
    stretcher_shake: bool = False  # 整個畫面週期晃動但看不到病人
    seed: int = 7


def _texture(rng: np.random.Generator, w: int, h: int) -> np.ndarray:
    img = np.full((h, w), 110, np.uint8)
    for _ in range(int(w * h / 900)):
        x, y = int(rng.integers(0, w)), int(rng.integers(0, h))
        r = int(rng.integers(2, 9))
        cv2.circle(img, (x, y), r, int(rng.integers(30, 230)), -1)
    img = cv2.GaussianBlur(img, (3, 3), 0)
    return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)


def _state_at(spec: SynthSpec, t: float) -> str:
    for a, b, s in spec.truth:
        if a <= t < b:
            return s
    return "PAUSE"


def _piston_offset(spec: SynthSpec, t: float, phase_anchor: dict) -> float:
    """LUCAS 壓頭位移（像素）；停壓時回到頂端。恢復時從新的相位開始。"""
    state = _state_at(spec, t)
    if state != "LUCAS":
        phase_anchor["t0"] = None
        return 0.0
    if phase_anchor.get("t0") is None:
        phase_anchor["t0"] = t
    f = spec.rate_bpm / 60.0
    ph = ((t - phase_anchor["t0"]) * f) % 1.0
    # 壓下半週期、回彈半週期（近似 50% duty）
    return 9.0 * (np.sin(np.pi * ph) ** 2)


LUCAS_XY = (380, 300)  # canvas 上機架左上角


def _camera(spec: SynthSpec, t: float, rng_walk: np.ndarray) -> Tuple[float, float]:
    base_x, base_y = 200.0, 150.0
    k = min(len(rng_walk) - 1, int(t * 10))
    wx, wy = rng_walk[k]
    bob = spec.walk_bob_px * np.sin(2 * np.pi * spec.walk_bob_hz * t)
    away = 0.0
    for a, b in spec.look_away:
        ramp = 0.6
        if a - ramp <= t < b + ramp:
            if t < a:
                away = (t - (a - ramp)) / ramp
            elif t >= b:
                away = 1 - (t - b) / ramp
            else:
                away = 1.0
    x = base_x + wx + away * 900.0
    y = base_y + wy + bob
    if spec.stretcher_shake:
        y += 6.0 * np.sin(2 * np.pi * 1.7 * t)
        x += 3.0 * np.sin(2 * np.pi * 1.7 * t + 0.5)
    return x, y


def render_frames(spec: SynthSpec):
    rng = np.random.default_rng(spec.seed)
    canvas = _texture(rng, CANVAS_W, CANVAS_H)
    if spec.patient_visible:
        # 病人與地板
        cv2.rectangle(canvas, (300, 330), (700, 420), (150, 170, 200), -1)
        cv2.circle(canvas, (270, 375), 35, (150, 170, 200), -1)
    steps = np.cumsum(rng.normal(0, 1.2, size=(int(spec.duration_s * 10) + 20, 2)), axis=0)
    steps -= np.linspace(0, 1, len(steps))[:, None] * steps[-1]  # 不要漂太遠
    walk = np.clip(steps, -40, 40)
    anchor: dict = {}
    t = 0.0
    dt_choices = np.array([1 / spec.fps, 1.05 / spec.fps, 0.92 / spec.fps, 1.25 / spec.fps])
    while t < spec.duration_s:
        frame = canvas.copy()
        if spec.patient_visible:
            off = _piston_offset(spec, t, anchor)
            x0, y0 = LUCAS_XY
            # 機架：深色拱形
            cv2.rectangle(frame, (x0, y0 - 70), (x0 + 120, y0 - 55), (25, 25, 25), -1)
            cv2.rectangle(frame, (x0, y0 - 70), (x0 + 14, y0 + 40), (25, 25, 25), -1)
            cv2.rectangle(frame, (x0 + 106, y0 - 70), (x0 + 120, y0 + 40), (25, 25, 25), -1)
            cv2.rectangle(frame, (x0 + 30, y0 - 56), (x0 + 90, y0 - 35), (235, 235, 235), -1)
            # 壓頭：亮色圓柱，往下壓
            py = int(round(y0 - 35 + off))
            cv2.rectangle(frame, (x0 + 50, y0 - 35), (x0 + 70, py + 20), (210, 210, 210), -1)
            cv2.rectangle(frame, (x0 + 40, py + 20), (x0 + 80, py + 30), (40, 160, 230), -1)
        cx, cy = _camera(spec, t, walk)
        M = np.float32([[1, 0, -cx], [0, 1, -cy]])
        out = cv2.warpAffine(frame, M, (W, H), borderMode=cv2.BORDER_REFLECT)
        yield t, out
        if spec.vfr:
            t += float(rng.choice(dt_choices))
        else:
            t += 1.0 / spec.fps


def lucas_roi_at_t0(spec: SynthSpec) -> List[float]:
    rng = np.random.default_rng(spec.seed)
    _texture(rng, CANVAS_W, CANVAS_H)
    steps = np.cumsum(rng.normal(0, 1.2, size=(int(spec.duration_s * 10) + 20, 2)), axis=0)
    steps -= np.linspace(0, 1, len(steps))[:, None] * steps[-1]
    walk = np.clip(steps, -40, 40)
    cx, cy = _camera(spec, 0.0, walk)
    x0, y0 = LUCAS_XY
    bx, by, bw, bh = x0 - 6 - cx, y0 - 76 - cy, 132, 126
    return [bx / W, by / H, bw / W, bh / H]


def render_audio(spec: SynthSpec, sr: int = 48000) -> np.ndarray:
    rng = np.random.default_rng(spec.seed + 1)
    n = int(spec.duration_s * sr)
    x = rng.normal(0, 0.006, n).astype(np.float32)
    f = spec.rate_bpm / 60.0
    click_len = int(0.012 * sr)
    env = np.exp(-np.arange(click_len) / (0.0025 * sr)).astype(np.float32)
    t = 0.0
    anchor = None
    step = 1.0 / sr * 64
    while t < spec.duration_s:
        if _state_at(spec, t) == "LUCAS":
            if anchor is None:
                anchor = t
            k = (t - anchor) * f
            # 在每個週期 0 與 0.5 相位放點擊
            for frac, amp in ((0.0, 0.22), (0.5, 0.15)):
                tc = anchor + (np.floor(k) + frac) / f
                if t <= tc < t + step:
                    i = int(tc * sr)
                    if i + click_len < n:
                        b = rng.normal(0, 1, click_len).astype(np.float32)
                        b = np.diff(np.concatenate([[0], b])).astype(np.float32)  # 偏高頻
                        x[i:i + click_len] += amp * b * env
        else:
            anchor = None
        t += step
    # 講話：300–3000 Hz 雜訊，以 4 Hz 音節包絡調變
    from scipy.signal import butter, sosfilt
    sos = butter(4, [300 / (sr / 2), 3000 / (sr / 2)], btype="band", output="sos")
    for a, b, amp in spec.speech:
        i0, i1 = int(a * sr), min(n, int(b * sr))
        noise = sosfilt(sos, rng.normal(0, 1, i1 - i0)).astype(np.float32)
        # 音節：長度與間隔隨機（真實講話沒有固定節拍）
        syl = np.zeros(i1 - i0, dtype=np.float32)
        k = 0
        while k < len(syl):
            L = int(rng.uniform(0.08, 0.35) * sr)
            g = int(rng.uniform(0.02, 0.2) * sr)
            seg = np.hanning(max(4, L)).astype(np.float32) * rng.uniform(0.5, 1.0)
            syl[k:k + len(seg)] = seg[:len(syl) - k]
            k += L + g
        x[i0:i1] += amp * noise / (np.std(noise) + 1e-9) * syl
    return np.clip(x, -1, 1)


def write_video(spec: SynthSpec, out: Path, with_audio: bool = True) -> None:
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tb = Fraction(1, 90000)
    with av.open(str(out), "w") as c:
        codec = "libx264" if "libx264" in av.codecs_available else "mpeg4"
        vs = c.add_stream(codec, rate=int(spec.fps))
        cc = vs.codec_context
        cc.width, cc.height = W, H
        cc.pix_fmt = "yuv420p"
        vs.time_base = tb
        vs.codec_context.time_base = tb  # 可變幀率：編碼器也用 1/90000，PTS 不必等間距
        if codec == "libx264":
            cc.options = {"crf": "20", "preset": "veryfast"}
        else:
            cc.bit_rate = 4_000_000
        as_ = None
        if with_audio:
            as_ = c.add_stream("aac", rate=48000)
            as_.codec_context.layout = "mono"
        last_pts = -1
        for t, img in render_frames(spec):
            fr = av.VideoFrame.from_ndarray(img, format="bgr24")
            pts = int(round(t / tb))
            if pts <= last_pts:
                pts = last_pts + 1
            fr.pts, fr.time_base = pts, tb
            last_pts = pts
            for pkt in vs.encode(fr):
                c.mux(pkt)
        for pkt in vs.encode():
            c.mux(pkt)
        if as_ is not None:
            audio = render_audio(spec)
            hop = 1024
            for i in range(0, len(audio), hop):
                chunk = audio[i:i + hop]
                af = av.AudioFrame.from_ndarray(chunk.reshape(1, -1), format="flt", layout="mono")
                af.sample_rate = 48000
                af.pts = i
                af.time_base = Fraction(1, 48000)
                for pkt in as_.encode(af):
                    c.mux(pkt)
            for pkt in as_.encode():
                c.mux(pkt)


def write_truth_csv(spec: SynthSpec, out: Path) -> None:
    with open(out, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["track", "start", "end", "type", "provider", "status", "device_id", "shock_id", "note"])
        for a, b, s in spec.truth:
            w.writerow(["A", fmt_ms(int(a * 1000)), fmt_ms(int(b * 1000)), s, "", "", "", "", "合成真值"])
        w.writerow(["SCOPE", fmt_ms(0), fmt_ms(int(spec.duration_s * 1000)), "EPISODE", "", "", "", "",
                    "合成案例全程"])


def write_demo(out_dir: Path, spec: Optional[SynthSpec] = None) -> Tuple[Path, Path, Path]:
    spec = spec or SynthSpec()
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    vid = out_dir / "demo.mp4"
    write_video(spec, vid)
    truth = out_dir / "demo_truth.csv"
    write_truth_csv(spec, truth)
    roi = lucas_roi_at_t0(spec)
    case = out_dir / "demo_case.toml"
    case.write_text(
        "# 合成示範個案（虛構）\n"
        'case_id = "DEMO01"\n\n'
        "[[videos]]\n"
        'path = "demo.mp4"\n'
        'offset = "00:00:00.000"\n'
        'sync_basis = "參考影片"\n\n'
        "[[episodes]]\n"
        'episode_id = "E1"\n'
        'start = "00:00:00.000"\n'
        f'end = "{fmt_ms(int(spec.duration_s * 1000))}"\n'
        'basis = "合成案例：全程"\n\n'
        "[[rois]]\n"
        "video = 0\n"
        'label = "lucas"\n'
        'time = "00:00:00.000"\n'
        f"box = [{roi[0]:.4f}, {roi[1]:.4f}, {roi[2]:.4f}, {roi[3]:.4f}]\n\n"
        "[[device_context]]\n"
        'start = "00:00:00.000"\n'
        f'end = "{fmt_ms(int(spec.duration_s * 1000))}"\n'
        'mode = "LUCAS"\n'
        'basis = "合成案例：全程已裝 LUCAS"\n',
        encoding="utf-8",
    )
    return vid, truth, case
