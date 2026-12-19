"""ROI 框選頁面：python -m ohca roi --video 影片.mp4 [--out rois.toml]

選時間點、調整框的位置與大小（即時預覽），把 [[rois]] 設定加到 TOML 檔，之後貼進 case.toml。
LUCAS 框住整個機架（含壓頭）；胸部框住胸口與壓胸者的手；鏡頭離開後可再加一個關鍵幀重新框。
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import cv2
import streamlit as st

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ohca.decode import frame_at, probe  # noqa: E402
from ohca.timeutil import fmt_ms, parse_time  # noqa: E402


def _arg(name: str, env: str, default: str = "") -> str:
    a = sys.argv[1:]
    if name in a:
        return a[a.index(name) + 1]
    return os.environ.get(env, default)


@st.cache_data(show_spinner=False, max_entries=32)
def _frame(path: str, t: int):
    return frame_at(path, t, width=1280)


def main() -> None:
    st.set_page_config(page_title="ROI 框選", layout="wide")
    video = _arg("--video", "OHCA_VIDEO")
    out = Path(_arg("--out", "OHCA_ROI_OUT", "rois.toml"))
    vidx = int(_arg("--video-index", "OHCA_VIDEO_INDEX", "0"))
    st.title("ROI 框選")
    if not video or not Path(video).exists():
        st.error("找不到影片，請用 python -m ohca roi --video 檔案 啟動")
        return
    info = probe(video)
    dur = info.duration_ms or 0
    c1, c2 = st.columns([3, 1])
    with c2:
        t_txt = st.text_input("時間", fmt_ms(st.session_state.get("t", 0)))
        t = max(0, min(dur, parse_time(t_txt) or 0))
        st.session_state.t = t
        label = st.selectbox("標籤", ["lucas", "chest", "monitor"],
                             help="lucas：整個機架含壓頭；chest：胸口與按壓的手；monitor：電擊器螢幕（目前僅記錄，未自動判讀）")
        visible = st.checkbox("此時可見（取消＝從此時起看不到，停止追蹤）", value=True)
        x = st.slider("左", 0.0, 1.0, 0.40, 0.005)
        y = st.slider("上", 0.0, 1.0, 0.30, 0.005)
        w = st.slider("寬", 0.02, 1.0, 0.20, 0.005)
        h = st.slider("高", 0.02, 1.0, 0.25, 0.005)
    img, ft = _frame(video, t)
    with c1:
        if img is not None:
            H, W = img.shape[:2]
            show = img.copy()
            if visible:
                cv2.rectangle(show, (int(x * W), int(y * H)), (int((x + w) * W), int((y + h) * H)), (255, 40, 40), 3)
            st.image(show, caption=f"{fmt_ms(ft)}（{Path(video).name}）", width="stretch")
    box = "" if not visible else f"box = [{x:.4f}, {y:.4f}, {min(w, 1 - x):.4f}, {min(h, 1 - y):.4f}]\n"
    snippet = (f"[[rois]]\nvideo = {vidx}\nlabel = \"{label}\"\ntime = \"{fmt_ms(ft or t)}\"\n"
               + (box if visible else "visible = false\n"))
    with c2:
        st.code(snippet, language="toml")
        if st.button("加到 " + out.name):
            with open(out, "a", encoding="utf-8") as f:
                f.write(snippet + "\n")
            st.success(f"已加入 {out.resolve()}")
    if out.exists():
        with st.expander(f"{out.name} 目前內容"):
            st.code(out.read_text(encoding="utf-8"), language="toml")


main()
