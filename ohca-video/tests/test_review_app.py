"""覆核介面煙霧測試（無影片檔時仍可編輯時間軸）。"""
from pathlib import Path

from helpers import case_a

APP = str(Path(__file__).resolve().parent.parent / "ohca" / "review_app.py")


def test_review_app_edit_and_export(tmp_path, monkeypatch):
    from streamlit.testing.v1 import AppTest
    tl = case_a()
    tl.save(tmp_path / "timeline.json")
    monkeypatch.setenv("OHCA_CASE_DIR", str(tmp_path))
    at = AppTest.from_file(APP, default_timeout=60)
    at.run()
    assert not at.exception
    assert [m.value for m in at.metric if m.label == "CCF"] == ["76.67%"]
    at.sidebar.text_input[0].set_value("R01").run()
    at.button(key="nav5").click().run()
    assert at.session_state.t == 5000
    [t for t in at.text_input if t.label == "理由（必填）"][0].set_value("測試")
    [b for b in at.button if b.label == "套用"][0].click().run()
    assert not at.exception and "改為" in at.session_state.msg
    [b for b in at.sidebar.button if b.label == "匯出報表"][0].click().run()
    assert (tmp_path / "report.xlsx").exists()
