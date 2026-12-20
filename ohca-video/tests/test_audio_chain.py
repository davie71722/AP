"""音訊節拍串接：講話起音不在節拍上會被忽略；安靜中漏拍＝中斷，被講話蓋住的漏拍可跨過。"""
import numpy as np

from ohca.audio_rhythm import _beat_chains
from ohca.config import load_config
from ohca.pipeline import video_diagnostics

T = 59.0  # 約 102 次/分（每秒 100 幀）


def _setup(drop, loud_region=None, seed=0):
    rng = np.random.default_rng(seed)
    beats = [i * T for i in range(60) if i not in drop]
    speech = sorted(rng.uniform(0, 60 * T, 80))  # 隨機起音
    pk = np.array(sorted(beats + list(speech)))
    energy = np.ones(int(62 * T))
    if loud_region:
        a, b = loud_region
        energy[int(a):int(b)] = 10.0
    ac = load_config()["audio"]
    return pk, energy, ac


def test_speech_onsets_ignored_one_chain():
    pk, energy, ac = _setup(drop=set())
    ch = _beat_chains(pk, T, energy, ac)
    assert len(ch) == 1
    assert ch[0][0] <= T and ch[0][-1] >= 58 * T


def test_quiet_missing_beats_split_chain():
    pk, energy, ac = _setup(drop={30, 31, 32, 33})  # 安靜中少了四拍（約 2.4 秒停壓）
    ch = _beat_chains(pk, T, energy, ac)
    assert len(ch) == 2
    assert ch[0][-1] < 30 * T and ch[1][0] > 33 * T


def test_masked_missing_beats_bridged():
    pk, energy, ac = _setup(drop={30, 31, 32}, loud_region=(29.5 * T, 33.5 * T))  # 被講話蓋過
    ch = _beat_chains(pk, T, energy, ac)
    assert len(ch) == 1


def test_video_diagnostics_text():
    wins = [{"t_ms": i * 250.0, "periodicity": 0.9, "quality_ok": int(i < 100), "active": int(i < 80),
             "roi_visible": 1.0 if i < 100 else 0.0, "track_score": 0.8, "gap_ok": 1.0, "bright_ok": 1.0,
             "sharp_ok": 1.0, "why_unusable": "" if i < 100 else "框選區追丟"} for i in range(200)]
    txt = video_diagnostics(wins)
    assert "框選區追蹤得到：50.0%" in txt
    assert "框選區追丟 100" in txt


def test_rois_file_is_read(tmp_path):
    from ohca.config import load_case
    (tmp_path / "rois.toml").write_text(
        '[[rois]]\nvideo = 0\nlabel = "lucas"\ntime = "00:00:25.000"\nbox = [0.1, 0.2, 0.3, 0.4]\n'
        '[[rois]]\nvideo = 0\nlabel = "lucas"\ntime = "00:01:30.000"\nbox = [0.2, 0.2, 0.3, 0.4]\n',
        encoding="utf-8")
    (tmp_path / "case.toml").write_text(
        'case_id = "C1"\nrois_file = "rois.toml"\n[[videos]]\npath = "v.mp4"\n', encoding="utf-8")
    spec = load_case(tmp_path / "case.toml")
    assert [r.time_ms for r in spec.rois] == [25000, 90000]
