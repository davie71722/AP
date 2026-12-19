"""規格第 09 節：必須通過的合成驗收案例。"""
from helpers import CASE_A_ROWS, case_a, make_timeline, sec

from ohca.engine import compute
from ohca.model import Device, DeviceEvent


def test_case_a_totals_and_ccf():
    r = compute(case_a())
    t = r.totals
    assert t.M == sec(40)
    assert t.L == sec(52)
    assert t.C == sec(92)
    assert t.P == sec(28)
    assert t.U == 0
    assert t.T == sec(120) == t.C + t.P + t.U
    assert r.metrics["ccf_pct"] == 76.67
    assert r.full_case_ccf_pct == 76.67
    assert len(r.complete_pauses) == 4
    assert r.longest_complete.observed_pause_ms == sec(10)
    assert not r.issues


def test_case_a_install():
    r = compute(case_a())
    assert r.install["install_duration_ms"] == sec(25)
    assert r.install["install_pause_ms"] == sec(10)
    assert r.install["backplate_pause_ms"] == sec(4)
    assert r.install["mount_pause_ms"] == sec(6)
    assert r.install["transition_pause_ms"] == sec(6)
    assert r.install["transition_before_mode"] == "MANUAL"


def test_case_a_shock():
    r = compute(case_a())
    assert r.shock_status == "YES"
    assert r.confirmed_count == 1
    s = r.shocks[0]
    assert s.pre_ms == sec(5) and s.post_ms == sec(3) and s.peri_ms == sec(8)


def test_case_a_loading():
    r = compute(case_a())
    ld = r.loading[0]
    assert ld["pause_overlap_ms"] == sec(7)
    assert ld["whole_pause_ms"] == sec(10)
    assert ld["resume_delay_ms"] == sec(3)
    assert ld["pause_status"] == "YES"


def test_case_b_occlusion():
    rows = [row for row in CASE_A_ROWS if row[0] != 95] + [(95, 105, "UNKNOWN")]
    r = compute(case_a(rows=rows))
    t = r.totals
    assert t.P == sec(18) and t.U == sec(10)
    m = r.metrics
    assert m["coverage_pct"] == 91.67
    assert m["observed_ccf_pct"] == 83.64
    assert m["ccf_pct"] is None
    assert r.full_case_ccf_pct is None
    assert (m["ccf_low_pct"], m["ccf_high_pct"]) == (76.67, 85.00)
    ld = r.loading[0]
    assert ld["pause_status"] == "UNKNOWN"
    assert ld["resume_delay_ms"] is None


def test_shock_only_charge_and_clear_is_unknown():
    events = [
        DeviceEvent("C0001", "CHARGING", "suspected", source="voice", evidence_ms=sec(72)),
        DeviceEvent("C0002", "CLEAR", "suspected", source="voice", evidence_ms=sec(74)),
    ]
    r = compute(case_a(events=events, devices=[Device("AED1", record_complete=False)]))
    assert r.shock_status == "UNKNOWN"
    assert r.confirmed_count == 0


def test_shock_complete_record_cancelled_is_no():
    events = [DeviceEvent("C0001", "CANCELLED", "confirmed", device_id="AED1", time_ms=sec(74),
                          source="device_record")]
    r = compute(case_a(events=events, devices=[Device("AED1", record_complete=True)]))
    assert r.shock_status == "NO"
    assert r.confirmed_count == 0


def test_second_device_shock_shares_pause():
    events = [
        DeviceEvent("C0001", "DELIVERED", "confirmed", device_id="AED1", shock_id="SH1",
                    time_ms=sec(75), source="device_record"),
        DeviceEvent("C0002", "DELIVERED", "confirmed", device_id="AED2", shock_id="SH2",
                    group_id="G1", time_ms=sec(76), source="device_record"),
    ]
    r = compute(case_a(events=events, devices=[Device("AED1", record_complete=True),
                                               Device("AED2", record_complete=True)]))
    assert r.confirmed_count == 2
    assert r.totals.P == sec(28)
    assert r.shocks[0].pause_id == r.shocks[1].pause_id


def test_duplicate_evidence_of_same_shock_counted_once():
    events = [
        DeviceEvent("C0001", "DELIVERED", "confirmed", device_id="AED1", shock_id="SH1",
                    time_ms=sec(75), source="device_record"),
        DeviceEvent("C0002", "DELIVERED", "confirmed", device_id="AED1", shock_id="SH1",
                    evidence_ms=sec(76.5), time_ms=sec(76.5), time_is_event=False, source="voice"),
    ]
    r = compute(case_a(events=events))
    assert r.confirmed_count == 1
    assert r.shocks[0].shock_ms == sec(75)


def test_video_ends_during_pause_is_censored():
    tl = make_timeline([(0, 20, "LUCAS"), (20, 24, "PAUSE")], episodes=((0, 24),), true_end=False)
    r = compute(tl)
    p = r.pauses[0]
    assert p.observed_pause_ms == sec(4)
    assert p.resume_ms is None and p.right_censored
    assert r.complete_pauses == []


def test_all_unknown_observed_ccf_null():
    tl = make_timeline([(0, 30, "UNKNOWN")], episodes=((0, 30),))
    r = compute(tl)
    assert r.metrics["observed_ccf_pct"] is None
    assert r.metrics["ccf_pct"] is None


def test_split_episodes_with_rosc():
    rows = [(0, 45, "LUCAS"), (45, 60, "PAUSE"), (60, 80, "UNKNOWN"),
            (80, 107, "LUCAS"), (107, 110, "PAUSE")]
    tl = make_timeline(rows, episodes=((0, 60), (80, 110)))
    r = compute(tl)
    assert r.totals.T == sec(90)
    assert r.totals.C == sec(72)
    assert r.metrics["ccf_pct"] == 80.0
    assert r.episode_totals["E1"].C == sec(45)
    assert r.episode_totals["E2"].C == sec(27)


def test_pauses_do_not_merge_across_unknown():
    rows = [(0, 10, "LUCAS"), (10, 12, "PAUSE"), (12, 13, "UNKNOWN"), (13, 15, "PAUSE"), (15, 30, "LUCAS")]
    r = compute(make_timeline(rows, episodes=((0, 30),)))
    assert len(r.pauses) == 2
    assert r.pauses[0].right_censored and r.pauses[1].left_censored


def test_gap_is_unknown_and_flagged():
    rows = [(0, 10, "LUCAS"), (12, 30, "LUCAS")]
    r = compute(make_timeline(rows, episodes=((0, 30),)))
    assert r.totals.U == sec(2)
    assert any("缺口" in i for i in r.issues)


def test_shock_during_compression_zero():
    events = [DeviceEvent("C0001", "DELIVERED", "confirmed", time_ms=sec(60), source="device_record")]
    r = compute(case_a(events=events))
    s = r.shocks[0]
    assert (s.pre_ms, s.post_ms) == (0, 0)


def test_shock_without_time_keeps_count():
    events = [DeviceEvent("C0001", "DELIVERED", "confirmed", source="voice", evidence_ms=sec(80),
                          time_ms=None)]
    r = compute(case_a(events=events, devices=[]))
    assert r.confirmed_count == 1 and r.shock_status == "YES"
    assert r.shocks[0].pre_ms is None and not r.count_complete


def test_shock_exactly_at_resume_belongs_to_pause():
    events = [DeviceEvent("C0001", "DELIVERED", "confirmed", time_ms=sec(78), source="device_record")]
    r = compute(case_a(events=events))
    s = r.shocks[0]
    assert (s.pre_ms, s.post_ms, s.peri_ms) == (sec(8), 0, sec(8))
    assert s.pause_id == r.pauses[2].pause_id


def test_truth_template_loads():
    from pathlib import Path
    from ohca.annotations import timeline_from_annotations
    p = Path(__file__).resolve().parent.parent / "examples" / "truth_template.csv"
    r = compute(timeline_from_annotations(str(p)))
    assert r.totals.T == 463000 and r.totals.P == 21000
    assert [(x.pre_ms, x.post_ms) for x in r.shocks] == [(7000, 0), (12000, 0)]
