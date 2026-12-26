# 使用說明影片：配音步驟

影片畫面與字幕已完成（`guide-silent.mp4`，3 分 44 秒，43 句）。只差旁白聲音。

TTSMaker 免費網頁版有驗證碼，刻意防止自動化，所以**這一步要你手動操作**，約兩分鐘。
（它的程式介面在 `pro.ttsmaker.com`，屬於付費方案。）

## 步驟

1. 開啟 <https://ttsmaker.com/>
2. 左邊大框貼上 **`docs/narration-tts.txt`** 的全部內容（866 字，在單次 1000 字上限內）
3. 右邊 **Language** 選「中文 - Simplified and Traditional Chinese」
4. **Voices** 清單找 **Yun Jhe**（雲哲）並選取
5. 按 **More Settings**，把 **Paragraph pause time** 設為 **800ms**
   （每句之間的停頓拉長，我才能準確依句切分、對齊字幕）
6. 填驗證碼，按 **Convert To Speech**
7. 下載 MP3，回傳到這個對話

## 我收到音檔後會做的

1. 依句間靜音切成 43 句，取得每句實際秒數
2. 用實際秒數重排畫面與字幕
3. 合成最終影片，並抽幾個時間點檢查畫面與字幕對得上

## 注意

- 旁白稿若要修改，改 `docs/narration.txt`（`字幕 || 唸法` 格式），我會重新產生貼上用的檔案。
- Claude 無法實際聽聲音，**最後請你完整聽一遍**。
- 片尾已標註「旁白為 AI 合成語音」。
- TTSMaker 標示生成音訊可商業使用，但發布前請自行確認其授權條款。
