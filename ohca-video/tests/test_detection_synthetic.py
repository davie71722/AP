"""合成影片端對端：只驗證程式邏輯，不代表實際影片辨識效能。"""
import pytest

from ohca.audio_rhythm import analyze_audio
from ohca.config import RoiKey, load_config
from ohca.decode import load_audio
from ohca.model import PAUSE, UNKNOWN
from ohca.synth import SynthSpec, lucas_roi_at_t0, write_video
from ohca.video_motion import classify, measure_video, to_runs

SPEC = SynthSpec(duration_s=30, truth=[(0, 12, "LUCAS"), (12, 14, "PAUSE"), (14, 30, "LUCAS")],
                 look_away=[(21.0, 25.0)], speech=[(5, 8, 0.4), (16, 18, 0.6)])


@pytest.fixture(scope="module")
def demo(tmp_path_factory):
    d = tmp_path_factory.mktemp("synth")
    p = d / "v.mp4"
    write_video(SPEC, p)
    return str(p)


@pytest.fixture(scope="module")
def runs(demo):
    cfg = load_config()
    roi = RoiKey(0, "lucas", 0, lucas_roi_at_t0(SPEC))
    ms = measure_video(demo, cfg, [roi])
    return to_runs(classify(ms, cfg))


def test_pause_detected_with_small_boundary_error(runs):
    pauses = [(a, b) for a, b, s in runs if s == PAUSE]
    assert len(pauses) == 1
    a, b = pauses[0]
    assert abs(a - 12000) <= 400 and abs(b - 14000) <= 400


def test_look_away_is_unknown_not_pause(runs):
    look = [(a, b) for a, b, s in runs if s == UNKNOWN and b - a > 1000]
    assert any(a <= 21700 and b >= 24300 for a, b in look)
    assert not any(s == PAUSE and a < 25000 and b > 21000 for a, b, s in runs)


def test_compression_elsewhere(runs):
    lucas = sum(b - a for a, b, s in runs if s == "LUCAS")
    assert lucas >= 20000  # 實際按壓 28 秒，其中 4 秒鏡頭移開


def test_audio_gap_found(demo):
    cfg = load_config()
    x, sr, off = load_audio(demo, 24000)
    res = analyze_audio(x, sr, cfg, off)
    assert res.rate_bpm and 98 <= res.rate_bpm <= 106
    quiet = [g for g in res.gaps if g["kind"] == "quiet"]
    assert any(g["start_ms"] <= 12600 and g["end_ms"] >= 13500 for g in quiet)
    # 講話期間不可被當成安靜停壓
    assert not any(g["kind"] == "quiet" and g["start_ms"] > 15500 and g["end_ms"] < 18500 for g in res.gaps)


def test_stretcher_shake_without_patient_is_not_compression(tmp_path):
    spec = SynthSpec(duration_s=15, truth=[(0, 15, "LUCAS")], look_away=[], patient_visible=False,
                     stretcher_shake=True, speech=[])
    p = tmp_path / "shake.mp4"
    write_video(spec, p, with_audio=False)
    cfg = load_config()
    runs = to_runs(classify(measure_video(str(p), cfg, []), cfg))
    active = sum(b - a for a, b, s in runs if s in ("LUCAS", "ACTIVE_OTHER", "MANUAL"))
    assert active < 1500
    assert not any(s == PAUSE for _, _, s in runs)  # 網格模式不自動判停壓


def test_variable_frame_rate_uses_pts(tmp_path):
    from ohca.decode import iter_frames
    spec = SynthSpec(duration_s=4, vfr=True, truth=[(0, 4, "LUCAS")], look_away=[], speech=[])
    p = tmp_path / "vfr.mp4"
    write_video(spec, p, with_audio=False)
    ts = [f.t_ms for f in iter_frames(str(p), 160, None, 1000)]
    d = [b - a for a, b in zip(ts, ts[1:])]
    assert max(d) - min(d) >= 5  # 間距不固定，時間來自 PTS
