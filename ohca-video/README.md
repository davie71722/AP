# OHCA 救護影片 CPR 判讀（ohca-video）

輸入 EMT 密錄器或救護車影片，產生可回放、可修正、可追溯的 CPR 時間軸與逐案報表。依《OHCA 救護影片判讀｜給程式開發 AI 的實作規格 v1.0》實作，Windows 本機離線執行。

> **用途限事後品管與研究，不得用於即時急救指揮。** 影片動作只能支持「有沒有在按壓」的判讀，不能據此確認灌流、按壓深度、心律或 ROSC。

## 這個版本做得到、做不到什麼

| 項目 | 狀態 |
|---|---|
| 時間引擎（停壓、階段、電擊前後、CCF、未知時間上下界） | 完成，通過規格第 09 節全部驗收案例 |
| 畫面判讀：LUCAS／胸部 ROI 的相對往復運動、鏡頭晃動補償、追丟自動重新尋找 | 完成；目前只用合成影片驗證過 |
| 無 ROI 的網格模式 | 只產生「按壓」候選；因無法確認胸部在畫面內，不會自動判停壓 |
| 音訊節律（LUCAS 壓下／回彈聲） | 完成；依規格只產生**候選**，覆核後才寫入軌道 A |
| 多機位：音訊自動對時、重疊只算一次、矛盾列 UNKNOWN | 完成 |
| 覆核介面：逐幀、跳到事件前 5 秒、修改／分割／合併、採用候選、階段與電擊器事件、急救範圍 | 完成（Streamlit） |
| ROI 框選介面 | 完成（`python -m ohca roi`） |
| 報表：report.xlsx、分表 CSV（UTF-8 BOM）、timeline.json、首頁五問 | 完成 |
| 與人工真值比較（混淆矩陣、停壓起訖誤差、CCF 誤差、電擊漏判誤判） | 完成（`python -m ohca evaluate`） |

**仍需人工處理**（程式不會自動判定）：

- 徒手按壓者的身分（EMT／旁觀者）。畫面偵測到按壓時只標 `ACTIVE_OTHER`，要由審查者指定，或在 case.toml 用 `device_context` 指定該期間的按壓方式。
- 急救起訖與排除區間。沒指定時只算「影片可見期間（待覆核）」，不會輸出全案 CCF。
- 軌道 B 階段（置板、裝機、搬運、上車）。
- 電擊。需要裝置紀錄、螢幕訊息或可辨識的放電語音；只聽到「離開」或充電聲一律 UNKNOWN。
- 監護器螢幕 OCR 與口令語音辨識未實作（`monitor` ROI 只記錄位置）。

**尚未驗證**：實際救護影片的辨識效能。目前的數字都來自合成影片，只能證明程式邏輯正確。

## 安裝（Windows）

1. 安裝 [Python 3.11](https://www.python.org/downloads/)（安裝時勾選 Add python.exe to PATH）。
2. 在本資料夾開啟「命令提示字元」：

```bat
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python -m pytest -q
```

PyAV 的安裝檔已內含 FFmpeg，不需另外安裝。之後每次使用前先執行 `.venv\Scripts\activate`。

## 快速試用（合成影片）

```bat
python -m ohca demo --out demo
python -m ohca analyze --case-file demo\demo_case.toml --out results
python -m ohca evaluate --case-dir results\DEMO01 --truth demo\demo_truth.csv
python -m ohca review --case-dir results\DEMO01
```

合成影片模擬遠處的 LUCAS、戴密錄器者走動（上下晃動頻率刻意接近壓胸頻率）、鏡頭移開 6 秒、講話蓋過機器聲。預期結果：兩次停壓的起訖誤差約 0.1 秒以內；鏡頭移開期間判為 UNKNOWN（不是停壓），所以首頁只報 CCF 範圍；音訊在鏡頭移開期間產生一筆「有規律點擊」候選。

## 實際個案流程

### 1. 框 ROI

```bat
python -m ohca roi --video D:\ohca\CASE001\cam1.mp4 --out D:\ohca\CASE001\rois.toml
```

瀏覽器會開啟本機頁面。找一個看得到 LUCAS 的時間點，用滑桿把框調到包住整個機架（含壓頭），按「加到 rois.toml」。框太小、只框到壓頭反而容易追丟；機架本身是追蹤的依據。

**戴密錄器的人會走動，請多框幾次**：每次鏡頭離開病人又轉回來、或距離角度明顯改變時，就在轉回來的時間點再框一次（同一個 rois.toml 會一直累加）。7 分鐘的影片框 5–15 次很常見。程式雖然會自己重新尋找，但視角變化大時找不回來，那段就只能是 UNKNOWN。分析完看 `diagnostics_V1.txt`，追蹤得到比例低的時段就是需要補框的地方。

### 2. 寫 case.toml

參考 `examples/case.example.toml`：影片路徑、急救範圍、`rois_file = "rois.toml"`（直接讀框選結果，不必貼上）、`device_context`（例如「全程 LUCAS」）、電擊器紀錄是否完整。

### 3. 分析

```bat
python -m ohca analyze --case-file D:\ohca\CASE001\case.toml --out D:\ohca\results
```

輸出在 `results\CASE001\`：

| 檔案 | 內容 |
|---|---|
| `report.xlsx` | 首頁（五問）＋ Cases、Segments、Pauses、Phases、Shocks、Candidates、Sources、Audit、Validation |
| `*.csv` | 每張工作表一個 CSV（UTF-8 BOM，Excel 直接開） |
| `timeline.json` | 完整時間軸，可重新匯入、覆核、重算 |
| `summary.txt` | 首頁文字 |
| `diagnostics_V1.txt` | **先看這個**：每 30 秒框選區追蹤得到多少、畫面能不能用、不能用的原因（追丟、太暗、模糊、掉幀） |
| `features_video_V1.csv` | 逐窗畫面特徵（週期性、頻率、振幅、品質、追蹤分數、不能用的原因），供調參 |
| `features_audio_V1.csv`、`audio_clicks_V1.csv` | 音訊節律粗估與被週期支持的點擊時間 |

### 4. 覆核

```bat
python -m ohca review --case-dir D:\ohca\results\CASE001
```

左側清單依序列出：未處理候選、UNKNOWN 片段、疑似電擊、階段交界、停壓。選一項按「跳到事件前 5 秒」，用逐幀按鈕確認，在右側修改。每次修改都要填審查者代碼與理由，會記入 Audit（原判、新值、時間、版本）。改完按「儲存」或「匯出報表」。

常見的批次動作（審查者回看確認後）：

```bat
python -m ohca accept --case-dir D:\ohca\results\CASE001 --kind AUDIO_RHYTHM --reviewer R01 --reason "回看確認鏡頭移開期間 LUCAS 持續運作"
python -m ohca export --case-dir D:\ohca\results\CASE001
```

採用候選時，預設只填補目前為 UNKNOWN 的時間，不覆蓋已有的畫面判讀（音訊邊界較粗，約 ±半個壓胸週期）。

### 5. 與人工真值比較

把審查者回看的時間軸寫成 CSV（格式見 `examples/truth_template.csv`，說明見 `ohca/annotations.py` 開頭），然後：

```bat
python -m ohca evaluate --case-dir D:\ohca\results\CASE001 --truth D:\ohca\CASE001\truth.csv
```

注意：如果 LUCAS 全程用 30:2 模式，每次通氣暫停都要寫進真值，否則程式抓到的通氣暫停會被算成「誤判停壓」。

## 判讀方法

**為什麼不再用「整段聲音最強的節奏」或「整個畫面有沒有動」**：戴密錄器的人會走動，走路的上下晃動頻率（約每秒 1.8 次）和壓胸頻率（每秒約 1.7 次）幾乎一樣；講話又會蓋過機器聲。所以：

1. **先扣掉鏡頭運動。** 每幀用特徵點估計全畫面的相似變換，把前一幀對齊回來，再用相位相關修正剩餘平移，最後才算 ROI 內的局部光流。框內大片無紋理區的光流接近 0（孔徑問題），只扣中位數扣不掉鏡頭平移，這是走路晃動漏進來的主要原因。
2. **在 ROI 裡找真正在動的部位。** ROI 切成 4×4 子格，先用「強週期窗」找出主導子格（例如壓頭所在位置）與參考振幅，之後只用主導子格判斷，振幅需達參考值的 35%。停壓時其他子格的弱週期不會被誤認為按壓。
3. **頻率只作輔助。** LUCAS ROI 的搜尋範圍是 90–115 次/分（機器固定速率），胸部 ROI 是 70–150 次/分。
4. **停壓邊界回到逐樣本速度定位**：找「持續靜止的開始」與「持續動作的開始」，單一雜訊點不會移動邊界；邊界方法與不確定度寫在證據欄。
5. **看不到就是 UNKNOWN。** ROI 追丟、畫面太暗太糊、掉幀、晃動太大一律 UNKNOWN，CCF 改報上下界。網格模式看不到胸部，不會自動判停壓。
6. **音訊只當候選。** 利用 LUCAS 速率固定：從每個點擊往後找「下一個週期」位置的點擊串成節拍，不在節拍上的講話起音一律忽略。某拍沒聽到時，若那一刻音量明顯升高（被講話蓋過），最多連續漏 4 拍仍算同一段；若是安靜的，漏 2 拍就當作節律中斷。中斷內有 25% 以上時間音量明顯升高者標為「可能被遮蔽」，不當停壓候選。注意：ROSC 後監護器的心跳聲（約 100 次/分）也可能被當成節律，所以聲音一定要配合急救範圍與覆核。

## 參數

`config/default.toml` 有每個參數的說明，個案可用 `--config my.toml` 只覆寫要改的鍵。遠處的小 LUCAS 可以把 `[video] roi_width` 調高（例如 1920）；解碼 4K 影片時這會變慢。

## 隱私

- 全部在本機處理，不連網。覆核介面只綁定 localhost，並關閉使用統計。
- 原片唯讀。報表不輸出病人姓名、臉部截圖或完整語音稿；Sources 只記錄檔名與 SHA-256。
- `.gitignore` 已排除影片與 `results/`。請勿把影片或結果上傳到雲端服務。

## 指令一覽

```
python -m ohca analyze  --case-file case.toml --out results   分析（也可用 --case --video --roi --context）
python -m ohca roi      --video v.mp4 --out rois.toml         ROI 框選頁面
python -m ohca review   --case-dir results/CASE                覆核介面
python -m ohca export   --case-dir results/CASE                重算並匯出
python -m ohca import   --case-dir results/CASE --annotations a.csv --reviewer R01
python -m ohca accept   --case-dir results/CASE --kind AUDIO_RHYTHM --reviewer R01 --reason "…"
python -m ohca evaluate --case-dir results/CASE --truth truth.csv
python -m ohca sync     --ref cam1.mp4 --other cam2.mp4        估計兩支影片的時間偏移
python -m ohca demo     --out demo                              產生合成示範
python -m pytest -q
```

## 程式結構

```
ohca/
  engine.py        時間引擎（純區間運算，可驗算）
  model.py         三軌時間軸資料模型與 timeline.json
  decode.py        PyAV 解碼（PTS 時間、逐幀取圖、音訊）
  video_motion.py  畫面運動量測與判讀
  audio_rhythm.py  音訊節律追蹤
  fuse.py          多機位合併、情境套用、候選產生
  sync.py          音訊互相關對時
  pipeline.py      analyze 流程
  review_ops.py    覆核操作與稽核紀錄
  annotations.py   人工標註／裝置事件 CSV 匯入
  export.py        報表匯出與匯出前檢查
  summary.py       首頁五問
  evaluate.py      與真值比較
  review_app.py    覆核介面
  roi_app.py       ROI 框選介面
  synth.py         合成示範影片
config/default.toml
examples/          case.toml 與真值 CSV 範本
tests/             驗收案例、偵測器、覆核、匯出測試
```
