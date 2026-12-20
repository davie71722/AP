"""畫面按壓偵測。

做法（針對「戴密錄器的人會走動、鏡頭不一定對著病人」）：
1. 每幀用特徵點 + RANSAC 估計全畫面（相機）運動，品質指標與動作強度分開記錄。
2. 有審查者框選的 ROI（LUCAS 機架或胸部）時：用模板比對追蹤 ROI，追丟就標記不可見，
   之後定期全畫面重新尋找；在高解析度裁切上算光流，取「相對於追蹤框」與「相對於 ROI 中位數」
   兩種殘差運動，量的是壓頭相對機架、手相對胸部的往復，而不是整個畫面的晃動。
3. 沒有 ROI 時：先把前一幀依相機運動對齊，再算網格光流的殘差，只產生按壓候選；
   因無法確認胸部可見，網格模式不會自動判 PAUSE。
4. 以滑動窗自相關找週期性（頻率只作輔助），並排除與相機晃動高度相關者。
5. 停壓邊界用約一個週期長的移動 RMS 包絡回到原始時間定位，保留方法與不確定度。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np
from scipy.ndimage import median_filter
from scipy.signal import butter, sosfiltfilt

from .config import RoiKey
from .decode import iter_frames
from .model import ACTIVE_OTHER, LUCAS, PAUSE, UNKNOWN

CHEST = "chest"
LUCAS_ROI = "lucas"


# ---------------------------------------------------------------------------
# 量測
# ---------------------------------------------------------------------------

@dataclass
class _RoiState:
    label: str
    active: bool = False
    valid: bool = False
    box: Optional[np.ndarray] = None  # x, y, w, h（analysis 像素，float）
    template: Optional[np.ndarray] = None   # 目前模板（追蹤成功時慢慢更新，跟上視角變化）
    template0: Optional[np.ndarray] = None  # 審查者框選當下的原始模板（防止漂移）
    tmpl_wh: Tuple[int, int] = (0, 0)
    since_update: int = 0
    score: float = 0.0
    lost_frames: int = 0
    prev_box: Optional[np.ndarray] = None


@dataclass
class MotionSeries:
    t_ms: np.ndarray
    dt_ms: np.ndarray
    gdx: np.ndarray
    gdy: np.ndarray
    gspeed: np.ndarray  # 全域位移 / 寬度
    inlier: np.ndarray
    brightness: np.ndarray
    sharpness: np.ndarray
    cells: np.ndarray  # (n, ncell, 2)
    roi: Dict[str, np.ndarray] = field(default_factory=dict)  # label -> (n, 1 + 子格數, 2)
    roi_valid: Dict[str, np.ndarray] = field(default_factory=dict)
    roi_score: Dict[str, np.ndarray] = field(default_factory=dict)
    width: int = 0
    height: int = 0
    grid: Tuple[int, int] = (8, 6)


def _global_motion(prev: np.ndarray, cur: np.ndarray):
    p0 = cv2.goodFeaturesToTrack(prev, maxCorners=400, qualityLevel=0.01, minDistance=6, blockSize=7)
    if p0 is None or len(p0) < 8:
        return None, 0.0
    p1, st, _ = cv2.calcOpticalFlowPyrLK(prev, cur, p0, None, winSize=(21, 21), maxLevel=3)
    if p1 is None:
        return None, 0.0
    good = st.reshape(-1) == 1
    if good.sum() < 8:
        return None, 0.0
    M, inl = cv2.estimateAffinePartial2D(p0[good], p1[good], method=cv2.RANSAC,
                                         ransacReprojThreshold=1.5, maxIters=2000, confidence=0.99)
    if M is None or inl is None:
        return None, 0.0
    return M, float(inl.sum()) / float(len(p0))


def _farneback(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return cv2.calcOpticalFlowFarneback(a, b, None, 0.5, 3, 13, 3, 5, 1.1, 0)


def _aligned_patches(prev_big: np.ndarray, cur_big: np.ndarray, box: np.ndarray,
                     M: Optional[np.ndarray], big_scale: float, patch: int):
    """在高解析度幀上取出 ROI 小圖；前一幀依相機運動（次像素）對齊到目前的框。

    只用同一個框直接裁切時，框內大片無紋理區的光流接近 0（孔徑問題），中位數扣不掉相機平移，
    走路晃動就會以接近壓胸的頻率漏進來。所以先用全畫面相似變換把前一幀對回來，
    再以相位相關修正剩餘的平移（以機架等靜止結構為主）。
    """
    x, y, w, h = [float(v) for v in box]
    A = np.array([[w / patch, 0, x], [0, h / patch, y], [0, 0, 1]], dtype=np.float64)  # 小圖 -> 目前幀
    flags = cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP
    pb = cv2.warpAffine(cur_big, A[:2], (patch, patch), flags=flags, borderMode=cv2.BORDER_REPLICATE)
    if M is not None:
        Mb = np.vstack([M, [0, 0, 1]]).astype(np.float64)
        Mb[0, 2] *= big_scale
        Mb[1, 2] *= big_scale
        Ap = np.linalg.inv(Mb) @ A  # 小圖 -> 前一幀
    else:
        Ap = A
    pa = cv2.warpAffine(prev_big, Ap[:2], (patch, patch), flags=flags, borderMode=cv2.BORDER_REPLICATE)
    win = cv2.createHanningWindow((patch, patch), cv2.CV_32F)
    (dx, dy), resp = cv2.phaseCorrelate(pa.astype(np.float32), pb.astype(np.float32), win)
    if resp > 0.1 and abs(dx) < patch / 8 and abs(dy) < patch / 8:
        T = np.array([[1, 0, -dx], [0, 1, -dy], [0, 0, 1]], dtype=np.float64)
        pa = cv2.warpAffine(prev_big, (Ap @ T)[:2], (patch, patch), flags=flags, borderMode=cv2.BORDER_REPLICATE)
    return pa, pb


def _clip_box(box: np.ndarray, w: int, h: int) -> Tuple[int, int, int, int, float]:
    x, y, bw, bh = box
    x0, y0 = max(0, int(round(x))), max(0, int(round(y)))
    x1, y1 = min(w, int(round(x + bw))), min(h, int(round(y + bh)))
    inside = max(0, x1 - x0) * max(0, y1 - y0) / max(1.0, bw * bh)
    return x0, y0, x1, y1, inside


def _match(region: np.ndarray, templ: np.ndarray) -> Tuple[float, Tuple[int, int]]:
    if region.shape[0] < templ.shape[0] or region.shape[1] < templ.shape[1] or templ.size < 16:
        return -1.0, (0, 0)
    if float(templ.std()) < 2.0:
        return -1.0, (0, 0)
    res = cv2.matchTemplate(region, templ, cv2.TM_CCOEFF_NORMED)
    _, mx, _, loc = cv2.minMaxLoc(res)
    return float(mx), loc


def _match_any(st: _RoiState, region: np.ndarray, tw: int, th_: int) -> Tuple[float, Tuple[int, int]]:
    best = (-1.0, (0, 0))
    for tp in (st.template, st.template0):
        if tp is None:
            continue
        templ = cv2.resize(tp, (tw, th_), interpolation=cv2.INTER_AREA)
        r = _match(region, templ)
        if r[0] > best[0]:
            best = r
    return best


def _update_template(st: _RoiState, img: np.ndarray, th: dict) -> None:
    """追蹤分數夠高時，把目前框內畫面慢慢混進模板：戴密錄器的人走動，視角與大小會一直變。"""
    st.since_update += 1
    if st.score < th.get("template_update_score", 0.75):
        return
    if st.since_update < int(th.get("template_update_every", 15)):
        return
    h, w = img.shape
    x0, y0, x1, y1, inside = _clip_box(st.box, w, h)
    if inside < 0.95 or x1 - x0 < 8 or y1 - y0 < 8:
        return
    cur = cv2.resize(img[y0:y1, x0:x1], st.tmpl_wh, interpolation=cv2.INTER_AREA).astype(np.float32)
    a = float(th.get("template_blend", 0.2))
    st.template = ((1 - a) * st.template.astype(np.float32) + a * cur).astype(np.uint8)
    st.since_update = 0


def _track_roi(st: _RoiState, img: np.ndarray, M: Optional[np.ndarray], cfg: dict, frame_idx: int) -> None:
    """img 是追蹤用影像（track_width），M 已換算成同一座標。"""
    h, w = img.shape
    th = cfg["video"]["thresholds"]
    st.prev_box = None if st.box is None else st.box.copy()
    if st.valid and st.box is not None:
        x, y, bw, bh = st.box
        if M is not None:
            c = np.array([x + bw / 2, y + bh / 2, 1.0])
            nc = M @ c
            s = float(np.sqrt(abs(np.linalg.det(M[:, :2]))))
            bw, bh = bw * s, bh * s
            x, y = nc[0] - bw / 2, nc[1] - bh / 2
        tw, th_ = max(8, int(round(bw))), max(8, int(round(bh)))
        mx, my = int(0.6 * tw) + 4, int(0.6 * th_) + 4
        rx0, ry0 = max(0, int(x) - mx), max(0, int(y) - my)
        rx1, ry1 = min(w, int(x + tw) + mx), min(h, int(y + th_) + my)
        score, loc = _match_any(st, img[ry0:ry1, rx0:rx1], tw, th_)
        if score >= th["roi_track_min_score"]:
            st.box = np.array([rx0 + loc[0], ry0 + loc[1], tw, th_], dtype=float)
            st.score = score
            st.lost_frames = 0
            if _clip_box(st.box, w, h)[4] < 0.8:
                st.valid = False
            else:
                _update_template(st, img, th)
        else:
            st.valid = False
            st.score = score
            st.lost_frames = 1
        return
    if st.active and st.template is not None:
        st.lost_frames += 1
        if st.lost_frames % max(1, int(th["roi_reacquire_every"])) != 0:
            return
        best = (-1.0, None, None)
        tw0, th0 = st.tmpl_wh
        for s in (0.5, 0.6, 0.75, 0.9, 1.0, 1.15, 1.35, 1.6, 2.0):
            tw, th_ = int(round(tw0 * s)), int(round(th0 * s))
            if tw < 8 or th_ < 8 or tw >= w or th_ >= h:
                continue
            score, loc = _match_any(st, img, tw, th_)
            if score > best[0]:
                best = (score, loc, (tw, th_))
        st.score = max(0.0, best[0])
        if best[0] >= th["roi_reacquire_score"]:
            loc, (tw, th_) = best[1], best[2]
            st.box = np.array([loc[0], loc[1], tw, th_], dtype=float)
            st.valid = True
            st.lost_frames = 0
            st.prev_box = None  # 剛找回的這一幀不算殘差


def measure_video(path: str, cfg: dict, rois: Optional[List[RoiKey]] = None,
                  progress: Optional[Callable[[int], None]] = None,
                  end_ms: Optional[int] = None) -> MotionSeries:
    vc = cfg["video"]
    gx, gy = vc["grid"]
    rois = sorted(rois or [], key=lambda r: r.time_ms)
    labels = sorted({r.label for r in rois if r.label in (CHEST, LUCAS_ROI)})
    states = {lb: _RoiState(lb) for lb in labels}
    pending = {lb: [r for r in rois if r.label == lb] for lb in labels}
    need_big = bool(labels)
    patch = int(vc["roi_patch"])
    rgx, rgy = vc.get("roi_grid", [4, 4])
    rx = np.linspace(0, patch, rgx + 1).astype(int)
    ry = np.linspace(0, patch, rgy + 1).astype(int)

    T, DT, GDX, GDY, GSP, INL, BR, SH, CELLS = ([] for _ in range(9))
    ROI = {lb: [] for lb in labels}
    RV = {lb: [] for lb in labels}
    RS = {lb: [] for lb in labels}
    track_w = int(vc.get("track_width", 640))

    prev_small = prev_big = None
    prev_t = None
    width = height = 0
    big_scale = 1.0
    for idx, fr in enumerate(iter_frames(path, int(vc["analysis_width"]),
                                         int(vc["roi_width"]) if need_big else None, float(vc["max_fps"]))):
        if end_ms is not None and fr.t_ms > end_ms:
            break  # 急救範圍之後不需要分析，省下解碼時間
        small = fr.gray_small
        height, width = small.shape
        if fr.gray_roi is not None:
            big_scale = fr.gray_roi.shape[1] / small.shape[1]
            tw_ = min(track_w, fr.gray_roi.shape[1])
            track = fr.gray_roi if tw_ == fr.gray_roi.shape[1] else cv2.resize(
                fr.gray_roi, (tw_, max(8, int(round(fr.gray_roi.shape[0] * tw_ / fr.gray_roi.shape[1])))),
                interpolation=cv2.INTER_AREA)
        else:
            track = small
        tsc = track.shape[1] / small.shape[1]  # 追蹤座標 / 分析座標
        th_img, tw_img = track.shape
        # 套用到時的 ROI 關鍵幀
        for lb in labels:
            while pending[lb] and pending[lb][0].time_ms <= fr.t_ms:
                key = pending[lb].pop(0)
                st = states[lb]
                if key.box is None:
                    st.active = st.valid = False
                    st.box = None
                    continue
                bx = np.array([key.box[0] * tw_img, key.box[1] * th_img,
                               key.box[2] * tw_img, key.box[3] * th_img], dtype=float)
                x0, y0, x1, y1, _ = _clip_box(bx, tw_img, th_img)
                if x1 - x0 < 8 or y1 - y0 < 8:
                    continue
                st.template = track[y0:y1, x0:x1].copy()
                st.template0 = st.template.copy()
                st.since_update = 0
                st.tmpl_wh = (x1 - x0, y1 - y0)
                st.box = np.array([x0, y0, x1 - x0, y1 - y0], dtype=float)
                st.active = st.valid = True
                st.score = 1.0
                st.lost_frames = 0
                st.prev_box = None
        if prev_small is None:
            M, inl = None, np.nan
            cells = np.zeros((gx * gy, 2), dtype=np.float32)
            dt = 0
        else:
            M, inl = _global_motion(prev_small, small)
            dt = fr.t_ms - prev_t
            fw = int(vc["flow_width"])
            fh = max(8, int(round(height * fw / width)))
            if M is not None:
                warped = cv2.warpAffine(prev_small, M, (width, height), flags=cv2.INTER_LINEAR,
                                        borderMode=cv2.BORDER_CONSTANT, borderValue=0)
                mask = cv2.warpAffine(np.full_like(prev_small, 255), M, (width, height),
                                      flags=cv2.INTER_NEAREST, borderValue=0)
            else:
                warped, mask = prev_small, np.full_like(prev_small, 255)
            a = cv2.resize(warped, (fw, fh), interpolation=cv2.INTER_AREA)
            b = cv2.resize(small, (fw, fh), interpolation=cv2.INTER_AREA)
            mk = cv2.resize(mask, (fw, fh), interpolation=cv2.INTER_NEAREST) > 200
            mk = cv2.erode(mk.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
            flow = _farneback(a, b)
            cells = np.zeros((gx * gy, 2), dtype=np.float32)
            ys = np.linspace(0, fh, gy + 1).astype(int)
            xs = np.linspace(0, fw, gx + 1).astype(int)
            k = 0
            for j in range(gy):
                for i in range(gx):
                    m = mk[ys[j]:ys[j + 1], xs[i]:xs[i + 1]]
                    if m.sum() > 4:
                        f = flow[ys[j]:ys[j + 1], xs[i]:xs[i + 1]][m]
                        cells[k] = f.mean(axis=0)
                    k += 1
        if M is not None:
            gdx, gdy = float(M[0, 2]), float(M[1, 2])
        else:
            gdx = gdy = np.nan
        T.append(fr.t_ms)
        DT.append(dt)
        GDX.append(gdx)
        GDY.append(gdy)
        GSP.append(np.hypot(gdx, gdy) / width if M is not None else np.nan)
        INL.append(inl)
        BR.append(float(small.mean()))
        SH.append(float(cv2.Laplacian(small, cv2.CV_32F).var()))
        CELLS.append(cells)
        for lb in labels:
            st = states[lb]
            if prev_small is not None:
                Mt = None
                if M is not None:
                    Mt = M.copy()
                    Mt[:, 2] *= tsc
                _track_roi(st, track, Mt, cfg, idx)
            val = np.zeros((1 + rgx * rgy, 2), dtype=np.float32)
            ok = False
            if st.valid and st.box is not None and st.prev_box is not None and fr.gray_roi is not None and prev_big is not None:
                hb, wb = fr.gray_roi.shape
                bb = st.box * (big_scale / tsc)
                c1 = _clip_box(bb, wb, hb)
                if c1[4] > 0.8 and c1[2] - c1[0] >= 4:
                    pa, pb = _aligned_patches(prev_big, fr.gray_roi, bb, M, big_scale, patch)
                    fl = _farneback(pa, pb)
                    med = np.median(fl.reshape(-1, 2), axis=0)
                    rel = fl - med  # 去掉 ROI 整體位移（含追蹤框抖動）後的局部運動
                    val[0] = rel.reshape(-1, 2).mean(axis=0)
                    k = 1
                    for j in range(rgy):
                        for i in range(rgx):
                            val[k] = rel[ry[j]:ry[j + 1], rx[i]:rx[i + 1]].reshape(-1, 2).mean(axis=0)
                            k += 1
                    ok = True
            ROI[lb].append(val)
            RV[lb].append(ok)
            RS[lb].append(st.score)
        prev_small, prev_big, prev_t = small, fr.gray_roi, fr.t_ms
        if progress and idx % 300 == 0:
            progress(fr.t_ms)

    ms = MotionSeries(
        t_ms=np.asarray(T, dtype=np.int64), dt_ms=np.asarray(DT, dtype=np.int64),
        gdx=np.asarray(GDX, dtype=float), gdy=np.asarray(GDY, dtype=float), gspeed=np.asarray(GSP, dtype=float),
        inlier=np.asarray(INL, dtype=float), brightness=np.asarray(BR, dtype=float),
        sharpness=np.asarray(SH, dtype=float),
        cells=np.asarray(CELLS, dtype=np.float32) if CELLS else np.zeros((0, gx * gy, 2), np.float32),
        width=width, height=height, grid=(gx, gy),
    )
    for lb in labels:
        ms.roi[lb] = np.asarray(ROI[lb], dtype=np.float32)
        ms.roi_valid[lb] = np.asarray(RV[lb], dtype=bool)
        ms.roi_score[lb] = np.asarray(RS[lb], dtype=float)
    return ms


# ---------------------------------------------------------------------------
# 判讀
# ---------------------------------------------------------------------------

@dataclass
class VideoClassification:
    """各 ROI／網格的逐樣本判讀（此檔時間）。"""
    t_ms: np.ndarray  # 均勻取樣時間
    step_ms: float
    states: np.ndarray  # object 陣列：MANUAL/LUCAS/ACTIVE_OTHER/PAUSE/UNKNOWN
    detail: Dict[str, np.ndarray]
    windows: List[Dict[str, float]]  # 逐窗特徵（可匯出 CSV 供校正）
    still_candidates: List[Tuple[int, int]]  # 網格模式：靜止但無法確認胸部可見
    boundary_uncertainty_ms: int
    method: str


def _uniform(ms: MotionSeries, fs: float):
    t = ms.t_ms.astype(float)
    if len(t) < 2:
        return np.array([]), np.array([], dtype=bool)
    tu = np.arange(t[0], t[-1], 1000.0 / fs)
    # 每個均勻樣本所在的幀區間若間距過大則視為掉幀
    idx = np.clip(np.searchsorted(t, tu, side="right"), 1, len(t) - 1)
    gap = t[idx] - t[idx - 1]
    return tu, gap


def _interp(tu: np.ndarray, t: np.ndarray, y: np.ndarray) -> np.ndarray:
    y = np.asarray(y, dtype=float)
    good = np.isfinite(y)
    if good.sum() < 2:
        return np.zeros_like(tu)
    return np.interp(tu, t[good], y[good])


def _bandpass(x: np.ndarray, fs: float, lo: float, hi: float) -> np.ndarray:
    hi = min(hi, 0.45 * fs)
    if len(x) < 30 or hi <= lo:
        return x - np.mean(x) if len(x) else x
    sos = butter(2, [lo / (fs / 2), hi / (fs / 2)], btype="band", output="sos")
    try:
        return sosfiltfilt(sos, x, axis=0)
    except ValueError:
        return x - np.mean(x, axis=0)


def _periodicity(x: np.ndarray, fs: float, min_bpm: float, max_bpm: float) -> Tuple[float, float]:
    x = x - x.mean()
    n = len(x)
    den = float(np.dot(x, x))
    if den <= 1e-12 or n < 8:
        return 0.0, 0.0
    lo = max(1, int(np.floor(fs * 60.0 / max_bpm)))
    hi = min(n - 2, int(np.ceil(fs * 60.0 / min_bpm)))
    if hi <= lo:
        return 0.0, 0.0
    best, best_l = -1.0, lo
    for l in range(lo, hi + 1):
        r = float(np.dot(x[:-l], x[l:])) / den * n / (n - l)
        if r > best:
            best, best_l = r, l
    return best, 60.0 * fs / best_l


def _corr(a: np.ndarray, b: np.ndarray) -> float:
    if len(a) < 4 or np.std(a) < 1e-9 or np.std(b) < 1e-9:
        return 0.0
    return float(np.corrcoef(a, b)[0, 1])


def _runs(mask: np.ndarray):
    """回傳 True 連續段的 (start, end) 索引，end 不含。"""
    if len(mask) == 0:
        return []
    d = np.diff(np.concatenate([[0], mask.astype(np.int8), [0]]))
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))


def _refine_still_edges(still, moving, speed, ref, w, thr_ratio, fs):
    """用逐樣本速度把停壓起訖拉回實際最後一次動作結束／第一次恢復的位置。

    起點：原邊界前後一個包絡窗內，最早開始「持續靜止」（之後 0.5 秒內超過門檻的樣本 ≤ 10%）的位置。
    終點：之後最早開始「持續動作」（之後 0.5 秒內 ≥ 60% 樣本超過門檻；往復運動只在折返點附近低於門檻）的位置。
    單一雜訊點不會移動邊界。
    """
    n = len(still)
    thr = thr_ratio * ref
    q = max(3, int(round(0.5 * fs)))
    hot = speed >= thr
    for s, e in _runs(still.copy()):
        new_s = s
        for j in range(max(0, s - w), min(n, s + w, e)):
            if not hot[j] and hot[j:j + q].mean() <= 0.10:
                new_s = j
                break
        new_e = e
        for k in range(max(new_s + 1, e - w), min(n, e + w)):
            if hot[k] and hot[k:k + q].mean() >= 0.60:
                new_e = k
                break
        if new_e - new_s <= 0:
            continue
        still[s:e] = False
        still[new_s:new_e] = True
        moving[new_s:new_e] = False
        if new_s > s:
            moving[s:new_s] = True
        if new_e < e:
            moving[new_e:e] = True
    return still, moving


def _classify_channel(tu, fs, gap, quality, sig, gx_bp, gy_bp, vc, th, roi_mode, valid=None, raw=None, diag=None):
    """sig: (n, ch, 2) 已帶通。回傳逐樣本 moving/still/qual、逐窗紀錄與包絡。

    兩階段：
    1. 每窗每通道算週期性、頻率、振幅、與相機晃動的相關。
    2. 以「強週期窗」的振幅中位數當此來源的參考振幅，振幅門檻取絕對值與相對值的較大者，
       避免停壓期間某個雜訊子格剛好有弱週期而被當成按壓；並找出主導通道（例如壓頭所在子格），
       停壓邊界只看主導通道的包絡。
    """
    n = len(tu)
    nch = sig.shape[1]
    win = max(8, int(round(vc["window_s"] * fs)))
    hop = max(1, int(round(vc["hop_s"] * fs)))
    p_thr = th["periodicity_roi"] if roi_mode else th["periodicity_grid"]
    a_thr = th["min_amplitude_roi"] if roi_mode else th["min_amplitude_grid"]
    strong_p = th.get("strong_periodicity", 0.8)
    rel_amp = th.get("relative_amplitude", 0.35)
    valid_s = valid if valid is not None else np.ones(n, dtype=bool)
    starts = list(range(0, max(1, n - win + 1), hop))
    nw = len(starts)
    P = np.zeros((nw, nch))
    R = np.zeros((nw, nch))
    A = np.zeros((nw, nch))
    G = np.zeros((nw, nch))
    QOK = np.zeros(nw, dtype=bool)
    for wi, s in enumerate(starts):
        e = min(n, s + win)
        QOK[wi] = (quality[s:e].mean() >= 0.9) and (valid_s[s:e].mean() >= 0.9)
        for c in range(nch):
            X = sig[s:e, c, :]
            C = np.cov(X.T) if len(X) > 2 else np.eye(2)
            if not np.all(np.isfinite(C)):
                continue
            _, vecs = np.linalg.eigh(C)
            x = X @ vecs[:, -1]
            P[wi, c], R[wi, c] = _periodicity(x, fs, vc["min_bpm"], vc["max_bpm"])
            A[wi, c] = float(np.std(x))
            G[wi, c] = max(abs(_corr(x, gx_bp[s:e])), abs(_corr(x, gy_bp[s:e])))
    # ROI 模式已先依相機運動對齊，殘差訊號又是局部的；走路晃動頻率常接近壓胸頻率，
    # 短窗內相位重疊時相關係數會偶然很高，所以 ROI 模式用較寬鬆的門檻。
    g_thr = th.get("global_corr_reject_roi", 0.95) if roi_mode else th["global_corr_reject"]
    ok_g = G < g_thr
    strong_mask = (P >= strong_p) & (A >= a_thr) & ok_g & QOK[:, None]
    ref_amp = None
    if strong_mask.any():
        best_strong = np.where(strong_mask, P, -1).argmax(axis=1)
        amps = [A[w, best_strong[w]] for w in range(nw) if strong_mask[w].any()]
        if len(amps) >= 3:
            ref_amp = float(np.median(amps))
    amp_thr = max(a_thr, rel_amp * ref_amp) if ref_amp else a_thr
    allowed = np.ones(nch, dtype=bool)
    dom_global = None
    if roi_mode and strong_mask.any():
        # ROI 內真正在動的部位（例如壓頭）位置穩定：只用強週期窗中出現過的主導子格判斷，
        # 其他子格除非本身也達到強週期，否則不採。
        best_strong = np.where(strong_mask, P, -1).argmax(axis=1)
        sel = strong_mask.any(axis=1)
        cnt = np.bincount(best_strong[sel], minlength=nch)
        dom_global = np.where(cnt >= max(2, 0.1 * cnt.max()))[0]
        if len(dom_global):
            allowed[:] = False
            allowed[dom_global] = True
    score = np.where((A >= amp_thr) & ok_g & (allowed[None, :] | (P >= strong_p)), P, 0.0)
    best_c = score.argmax(axis=1) if nch else np.zeros(nw, dtype=int)
    best_s = score[np.arange(nw), best_c] if nch else np.zeros(nw)
    act_w = QOK & (best_s >= p_thr)

    act = np.zeros(n, dtype=bool)
    win_idx = np.zeros(n, dtype=np.int64)
    windows = []
    for wi, s in enumerate(starts):
        c0 = s + win // 2 - hop // 2 if wi > 0 else 0
        c1 = s + win // 2 + (hop - hop // 2) if wi < nw - 1 else n
        c0, c1 = max(0, c0), min(n, c1)
        act[c0:c1] = act_w[wi]
        win_idx[c0:c1] = wi
        c = int(best_c[wi])
        windows.append({"t_ms": float(tu[min(n - 1, s + win // 2)]), "periodicity": round(float(P[wi, c]), 4),
                        "rate_bpm": round(float(R[wi, c]), 1), "amplitude": round(float(A[wi, c]), 4),
                        "amp_threshold": round(float(amp_thr), 4), "global_corr": round(float(G[wi, c]), 3),
                        "quality_ok": int(QOK[wi]), "active": int(act_w[wi]), "channel": c})
        if diag:
            e = min(n, s + win)
            for name, arr in diag.items():
                windows[-1][name] = round(float(np.mean(arr[s:e])), 3)
            why = []
            for name, label in (("roi_visible", "框選區追丟"), ("gap_ok", "掉幀"),
                                ("bright_ok", "太暗"), ("sharp_ok", "模糊"), ("camera_ok", "鏡頭晃動太大")):
                if name in windows[-1] and windows[-1][name] < 0.9:
                    why.append(label)
            windows[-1]["why_unusable"] = "、".join(why)

    env_w = max(3, int(round(vc["envelope_s"] * fs)))
    ker = np.ones(env_w) / env_w
    energy = (sig ** 2).sum(axis=2)  # (n, ch)

    def env_for(wins_sel):
        if len(wins_sel) == 0:
            return None
        cnt = np.bincount(best_c[wins_sel], weights=best_s[wins_sel], minlength=nch)
        dom = np.where(cnt >= 0.2 * cnt.max())[0]
        return np.sqrt(np.convolve(energy[:, dom].mean(axis=1), ker, mode="same"))

    sample_q = quality & valid_s
    min_pause = int(round(th["min_pause_ms"] / 1000.0 * fs))
    min_act = int(round(th["min_active_ms"] / 1000.0 * fs))
    all_act_w = np.where(act_w)[0]
    if dom_global is not None and len(dom_global):
        env_global = np.sqrt(np.convolve(energy[:, dom_global].mean(axis=1), ker, mode="same"))
    else:
        env_global = env_for(all_act_w)
    env_out = env_global if env_global is not None else np.sqrt(np.convolve(energy.mean(axis=1), ker, mode="same"))
    # 參考振幅取強週期窗中心的包絡（全片），避免某段按壓區大半落在停壓裡把門檻拉低
    strong_w = np.where(act_w & (best_s >= strong_p))[0]
    centers = [min(n - 1, starts[w] + win // 2) for w in strong_w]
    moving = np.zeros(n, dtype=bool)
    for a, b in _runs(act):
        a2, b2 = max(0, a - win // 2), min(n, b + win // 2)
        if dom_global is not None and len(dom_global):
            env = env_global
        else:
            wsel = np.unique(win_idx[a:b])
            wsel = wsel[act_w[wsel]]
            env = env_for(wsel)
        if env is None:
            continue
        local = [c for c in centers if a2 <= c < b2]
        if len(local) >= 3:
            ref = float(np.median(env[local]))
        elif centers:
            ref = float(np.median(env[centers]))
        else:
            ref = float(np.median(env[a:b]))
        if ref <= 0:
            continue
        env_out[a2:b2] = env[a2:b2]
        seg_m = (env[a2:b2] >= th["still_ratio"] * ref) & sample_q[a2:b2]
        for ra, rb in _runs(~seg_m):
            if rb - ra < min_pause and ra > 0 and rb < len(seg_m):
                seg_m[ra:rb] = sample_q[a2 + ra:a2 + rb]
        moving[a2:b2] |= seg_m
    for ra, rb in _runs(moving):
        if rb - ra < min_act:
            moving[ra:rb] = False
    act_ref = float(np.median(env_out[moving])) if moving.any() else None
    low = env_out < (th["still_ratio"] * act_ref if act_ref else a_thr)
    still = (~moving) & sample_q & low
    for ra, rb in _runs(still):
        if rb - ra < min_pause:
            still[ra:rb] = False
    if raw is not None and act_ref and dom_global is not None and len(dom_global):
        # 邊界精修：主導通道的逐樣本速度（僅去除慢速基線，不帶通，避免濾波振鈴延伸到停壓內）
        speed = np.sqrt((raw[:, dom_global, :] ** 2).sum(axis=2).mean(axis=1))
        still, moving = _refine_still_edges(still, moving, speed, act_ref, env_w,
                                            th.get("edge_speed_ratio", 0.40), fs)
        still &= sample_q
    return moving, still, sample_q, windows, env_out


def classify(ms: MotionSeries, cfg: dict) -> VideoClassification:
    vc = cfg["video"]
    th = vc["thresholds"]
    qc = vc["quality"]
    if len(ms.t_ms) < 2:
        return VideoClassification(np.array([]), 0.0, np.array([], dtype=object), {}, [], [], 0, "empty")
    med_dt = float(np.median(ms.dt_ms[1:])) if len(ms.dt_ms) > 1 else 33.3
    fs = float(min(vc["max_fps"], max(8.0, round(1000.0 / max(med_dt, 1.0)))))
    tu, gap = _uniform(ms, fs)
    t = ms.t_ms.astype(float)
    n = len(tu)
    inl = _interp(tu, t, ms.inlier)
    gsp = _interp(tu, t, ms.gspeed)
    br = _interp(tu, t, ms.brightness)
    sh = _interp(tu, t, ms.sharpness)
    lo_hz, hi_hz = vc["min_bpm"] / 60.0 * 0.7, vc["max_bpm"] / 60.0 * 1.6
    gx_bp = _bandpass(_interp(tu, t, ms.gdx), fs, lo_hz, hi_hz)
    gy_bp = _bandpass(_interp(tu, t, ms.gdy), fs, lo_hz, hi_hz)
    # 門檻同時看絕對值與「此片中位數的比例」，取較寬鬆者：GoPro 廣角、夜間或室內畫面整體偏暗偏軟，
    # 只用絕對門檻會把整支影片判成品質不足。
    gap_ok = gap <= vc["max_gap_ms"]
    br_ok = br >= min(qc["min_brightness"], qc.get("relative_brightness", 0.4) * float(np.median(br)))
    sh_ok = sh >= min(qc["min_sharpness"], qc.get("relative_sharpness", 0.25) * float(np.median(sh)))
    cam_ok = (inl >= qc["min_inlier_ratio"]) & (gsp <= qc["max_global_speed"])
    base_q = gap_ok & br_ok & sh_ok
    cam_q = base_q & cam_ok
    diag_base = {"gap_ok": gap_ok.astype(float), "bright_ok": br_ok.astype(float), "sharp_ok": sh_ok.astype(float)}
    detail: Dict[str, np.ndarray] = {"quality": cam_q.astype(np.int8)}
    windows_all: List[Dict[str, float]] = []
    per_label: List[Tuple[str, np.ndarray]] = []
    unc = int(round(vc["envelope_s"] * 500))
    still_cands: List[Tuple[int, int]] = []

    if ms.roi:
        for lb, arr in ms.roi.items():
            valid = ms.roi_valid[lb].astype(float)
            v_u = _interp(tu, t, valid) > 0.5
            nch = arr.shape[1]
            sig = np.zeros((n, nch, 2))
            for c in range(nch):
                for d in range(2):
                    sig[:, c, d] = _bandpass(_interp(tu, t, arr[:, c, d]), fs, lo_hz, hi_hz)
            vc_l = dict(vc)
            if lb == LUCAS_ROI:
                # LUCAS 以固定速率運作，頻率範圍可依機型縮小（仍只是輔助條件）
                vc_l["min_bpm"], vc_l["max_bpm"] = vc.get("lucas_bpm", [90, 115])
            # ROI 已追蹤補償相機運動，品質只看畫面本身與 ROI 是否可見
            raw = np.zeros((n, nch, 2))
            kw = max(3, int(round(1.5 * fs)) | 1)
            for c in range(nch):
                for d in range(2):
                    r = _interp(tu, t, arr[:, c, d])
                    # 中位數基線：單一大位移（例如壓頭停壓時回到頂端）不會被攤到前後
                    raw[:, c, d] = r - median_filter(r, size=kw, mode="nearest")
            diag = dict(diag_base)
            diag["roi_visible"] = v_u.astype(float)
            diag["track_score"] = _interp(tu, t, ms.roi_score[lb])
            moving, still, sq, wins, env = _classify_channel(tu, fs, gap, base_q, sig, gx_bp, gy_bp, vc_l, th,
                                                             True, valid=v_u, raw=raw, diag=diag)
            for w in wins:
                w["roi"] = lb
            windows_all += wins
            st = np.full(n, UNKNOWN, dtype=object)
            st[moving] = LUCAS if lb == LUCAS_ROI else ACTIVE_OTHER
            st[still] = PAUSE
            per_label.append((lb, st))
            detail[f"{lb}_visible"] = v_u.astype(np.int8)
            detail[f"{lb}_envelope"] = env
        states = _combine_labels(per_label, n)
        method = "roi"
    else:
        gx, gy = ms.grid
        sig = np.zeros((n, ms.cells.shape[1], 2))
        for c in range(ms.cells.shape[1]):
            for d in range(2):
                sig[:, c, d] = _bandpass(_interp(tu, t, ms.cells[:, c, d]), fs, lo_hz, hi_hz)
        diag = dict(diag_base)
        diag["camera_ok"] = cam_ok.astype(float)
        moving, still, sq, wins, env = _classify_channel(tu, fs, gap, cam_q, sig, gx_bp, gy_bp, vc, th, False,
                                                         diag=diag)
        for w in wins:
            w["roi"] = "grid"
        windows_all += wins
        states = np.full(n, UNKNOWN, dtype=object)
        states[moving] = ACTIVE_OTHER
        dt = 1000.0 / fs
        for a, b in _runs(still):
            still_cands.append((int(round(tu[a] - dt / 2)), int(round(tu[b - 1] + dt / 2))))
        detail["grid_envelope"] = env
        method = "grid"
    # 首幀沒有前一幀可比較，開頭最多 3 個樣本的 UNKNOWN 併入下一段
    k = 0
    while k < len(states) and states[k] == UNKNOWN:
        k += 1
    if 0 < k <= 3 and k < len(states):
        states[:k] = states[k]
    return VideoClassification(tu, 1000.0 / fs, states, detail, windows_all, still_cands, unc, method)


def _combine_labels(per_label: List[Tuple[str, np.ndarray]], n: int) -> np.ndarray:
    out = np.full(n, UNKNOWN, dtype=object)
    for k in range(n):
        vals = [st[k] for _, st in per_label]
        out[k] = combine_states(vals)
    return out


def combine_states(vals: List[str]) -> str:
    """同一時刻多個來源（ROI 或機位）的狀態合併。

    有確認按壓且無確認停壓 → 按壓（類型一致取該類型，否則 ACTIVE_OTHER）；
    只有停壓 → PAUSE；按壓與停壓互相矛盾 → UNKNOWN（送覆核）；其餘 UNKNOWN。
    """
    comp = [v for v in vals if v in (LUCAS, ACTIVE_OTHER, "MANUAL")]
    paus = [v for v in vals if v == PAUSE]
    if comp and paus:
        return UNKNOWN
    if comp:
        specific = {v for v in comp if v != ACTIVE_OTHER}
        if len(specific) == 1:
            return specific.pop()
        return ACTIVE_OTHER  # 未指明類型，或不同來源類型互相矛盾
    if paus:
        return PAUSE
    return UNKNOWN


def to_runs(vcls: VideoClassification) -> List[Tuple[int, int, str]]:
    """把逐樣本狀態轉成（此檔時間）區間。"""
    out: List[Tuple[int, int, str]] = []
    if len(vcls.t_ms) == 0:
        return out
    half = vcls.step_ms / 2
    cur = vcls.states[0]
    a = 0
    for k in range(1, len(vcls.states) + 1):
        if k == len(vcls.states) or vcls.states[k] != cur:
            s = int(round(vcls.t_ms[a] - half)) if a > 0 else int(round(vcls.t_ms[0]))
            e = int(round(vcls.t_ms[k - 1] + half))
            if out and s < out[-1][1]:
                s = out[-1][1]
            if e > s:
                out.append((max(0, s), e, cur))
            if k < len(vcls.states):
                cur = vcls.states[k]
                a = k
    return out
