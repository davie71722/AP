import csv

from helpers import CASE_A_ROWS, case_a, sec

from ohca import review_ops
from ohca.annotations import timeline_from_annotations
from ohca.engine import compute
from ohca.evaluate import compare
from ohca.export import export_case
from ohca.fuse import SourceRuns, combine, fuse_sources
from ohca.model import Candidate, Timeline


def test_two_cameras_same_minute_counted_once():
    a = SourceRuns("V1", [(0, 60000, "MANUAL")], "roi", 300, (0, 60000))
    b = SourceRuns("V2", [(0, 60000, "MANUAL")], "roi", 300, (0, 60000))
    pieces, conflicts = fuse_sources([a, b], (0, 60000))
    assert sum(p[1] - p[0] for p in pieces) == 60000
    assert pieces[0][2] == "MANUAL" and not conflicts


def test_camera_conflict_becomes_unknown():
    a = SourceRuns("V1", [(0, 10000, "LUCAS")], "roi", 300, (0, 10000))
    b = SourceRuns("V2", [(0, 10000, "PAUSE")], "roi", 300, (0, 10000))
    pieces, conflicts = fuse_sources([a, b], (0, 10000))
    assert pieces[0][2] == "UNKNOWN" and conflicts == [(0, 10000)]
    assert combine(["UNKNOWN", "LUCAS"]) == ("LUCAS", False)
    assert combine(["ACTIVE_OTHER", "LUCAS"]) == ("LUCAS", False)


def test_set_state_keeps_audit_and_requires_reviewer():
    tl = case_a()
    try:
        review_ops.set_state(tl, sec(1), sec(2), "PAUSE", "", "x")
        raise AssertionError("應要求審查者代碼")
    except review_ops.ReviewError:
        pass
    review_ops.set_state(tl, sec(10), sec(12), "PAUSE", "R01", "回看確認換手停頓")
    r = compute(tl)
    assert r.totals.P == sec(30)
    assert tl.audit[-1].reviewer_id == "R01" and "MANUAL" in tl.audit[-1].old_value
    assert not r.issues


def test_split_and_merge():
    tl = case_a()
    first = tl.sorted_segments()[0]
    review_ops.split_segment(tl, first.segment_id, sec(10), "R01")
    assert len(tl.segments) == len(CASE_A_ROWS) + 1
    segs = tl.sorted_segments()
    review_ops.merge_segments(tl, segs[0].segment_id, segs[1].segment_id, "R01")
    assert compute(tl).totals.M == sec(40)


def test_accept_candidate_only_fills_unknown():
    rows = [row for row in CASE_A_ROWS if row[0] != 95] + [(95, 100, "UNKNOWN"), (100, 105, "PAUSE")]
    tl = case_a(rows=rows)
    tl.candidates.append(Candidate("K0001", "AUDIO_RHYTHM", sec(93), sec(103), suggested_state="LUCAS"))
    changed = review_ops.accept_candidate(tl, "K0001", "R01", "確認")
    assert changed == sec(5)
    r = compute(tl)
    assert r.totals.U == 0 and r.totals.P == sec(23)


def test_export_files_and_roundtrip(tmp_path):
    tl = case_a()
    out, issues = export_case(tl, tmp_path)
    assert out.exists() and not issues
    for name in ("Cases", "Segments", "Pauses", "Phases", "Shocks", "Audit"):
        raw = (tmp_path / f"{name}.csv").read_bytes()
        assert raw.startswith(b"\xef\xbb\xbf")
    with open(tmp_path / "Cases.csv", encoding="utf-8-sig") as f:
        row = next(csv.DictReader(f))
    assert row["ccf_pct"] == "76.67" and row["T_ms"] == "120000" and row["shock_status"] == "YES"
    with open(tmp_path / "Pauses.csv", encoding="utf-8-sig") as f:
        cols = next(csv.reader(f))
    for c in ("pause_id", "visible_start_ms", "visible_end_ms", "stop_ms", "resume_ms", "observed_pause_ms",
              "before_mode", "after_mode", "left_censored", "right_censored", "phase_ids", "reason",
              "certainty", "evidence_id"):
        assert c in cols
    tl2 = Timeline.load(tmp_path / "timeline.json")
    assert compute(tl2).metrics == compute(tl).metrics
    assert "五、" in (tmp_path / "summary.txt").read_text(encoding="utf-8")


def test_annotations_csv_and_evaluate(tmp_path):
    p = tmp_path / "truth.csv"
    p.write_text(
        "track,start,end,type,provider,status,device_id,shock_id,note\n"
        "SCOPE,0,120,EPISODE,,,,,全程\n"
        + "".join(f"A,{a},{b},{s},,,,,\n" for a, b, s in CASE_A_ROWS)
        + "C,75,,DELIVERED,,confirmed,AED1,SH1,螢幕顯示已放電\n",
        encoding="utf-8-sig")
    truth = timeline_from_annotations(str(p))
    rt = compute(truth)
    assert rt.metrics["ccf_pct"] == 76.67 and rt.confirmed_count == 1
    pred = case_a(rows=[row for row in CASE_A_ROWS if row[0] != 95] + [(95, 105, "UNKNOWN")])
    res = compare(pred, truth)
    assert res["truth_ccf_in_pred_range"] is True
    assert res["confusion_ms"]["PAUSE"]["UNKNOWN"] == sec(10)
    assert res["pauses_missed"] == 1 and res["shocks_missed"] == 0
