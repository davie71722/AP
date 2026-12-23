# 自動部署到 Google Apps Script（GAS）

設定完成後，每次程式推送到 GitHub（`claude/affectionate-faraday-a4qz97` 或 `main` 分支），GitHub Actions 會自動：

1. 跑型別檢查與全部測試（**測試失敗就不部署**）
2. 產生 `gas/index.html`
3. 用 clasp 把 `Code.gs`、`index.html`、`appsscript.json` 上傳到你的 GAS 專案
4. 更新**既有**的網頁應用程式部署（**網址不變**，手機上的書籤不用改）

不用再手動複製貼上、也不用按「部署 → 管理部署作業 → 新版本」。

工作流程檔：`.github/workflows/deploy-gas.yml`。還沒設定好之前，它只會跑測試與建置，不會部署（Actions 頁面會出現黃色警告提示缺哪些設定）。

---

## 一次性設定（約 10 分鐘）

需要三個值，存成 GitHub Secrets：

| Secret 名稱 | 內容 | 哪裡找 |
|---|---|---|
| `GAS_SCRIPT_ID` | 指令碼 ID | GAS 編輯器左側 ⚙「專案設定」→「指令碼 ID」 |
| `GAS_DEPLOYMENT_ID` | 部署作業 ID（`AKfy…` 開頭） | GAS 編輯器右上「部署 → 管理部署作業」→ 選目前的網頁應用程式 →「部署作業 ID」 |
| `CLASPRC_JSON` | clasp 登入憑證（整份檔案內容） | 見下方步驟 2 |

### 步驟 1：開啟 Apps Script API

用擁有這個 GAS 專案的 Google 帳號，打開 <https://script.google.com/home/usersettings>，把「Google Apps Script API」切到**開啟**。

### 步驟 2：取得 clasp 登入憑證

在一台有安裝 Node.js 的電腦（Windows／Mac 都可以）開啟終端機，執行：

```bash
npx @google/clasp@2.4.2 login
```

瀏覽器會打開 Google 授權頁，用**擁有 GAS 專案的帳號**登入並允許。完成後電腦上會出現一個檔案：

- Windows：`C:\Users\你的使用者名稱\.clasprc.json`
- Mac：`~/.clasprc.json`

用記事本打開，**整份內容**就是 `CLASPRC_JSON`。

> 這份檔案等同你 Apps Script 的登入權限，只放進 GitHub Secrets（加密保存），**不要貼到聊天、LINE 或 email**。

### 步驟 3：存進 GitHub Secrets

GitHub 專案頁 → Settings → Secrets and variables → Actions → **New repository secret**，依序新增上表三個。

（`GAS_SCRIPT_ID`、`GAS_DEPLOYMENT_ID` 不是機密，也可以直接告訴 Claude，由 Claude 幫你存。`CLASPRC_JSON` 請自己存。）

### 步驟 4：試跑一次

GitHub 專案頁 → **Actions** → 左側「Deploy GAS」→ 右側「Run workflow」。全部打勾變綠即完成；之後每次推送都會自動部署。

---

## 注意事項

- **第一次使用稽核紀錄與同步備份**（或之後 `Code.gs` 用到新的 Google 權限）時，仍需在 GAS 編輯器手動執行一次 `setupAudit`（再執行 `setupSync`）完成授權；自動部署無法代你按「允許」。未授權前，稽核只存在手機、同步只用 6 小時快取，App 其他功能照常。
- 憑證過期或被撤銷時，「上傳到 Apps Script」步驟會失敗：重做步驟 2、更新 `CLASPRC_JSON` 即可。
- 想暫停自動部署：刪除 `GAS_DEPLOYMENT_ID` 這個 Secret，之後只會測試不部署。
- 部署紀錄：GAS 編輯器「部署 → 管理部署作業」可看到每次自動部署的版本說明（`auto <commit> <時間>`），要回到舊版可在那裡改選版本。
