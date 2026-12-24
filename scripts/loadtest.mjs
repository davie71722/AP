// 多人同時使用壓力測試：模擬後送官、協助編輯者、唯讀觀看者同時連到同一場事件。
// 行為比照 App：觀看者每 3 秒查一次（版本相同不回傳資料）；編輯者每次送出完整案件資料，版本衝突時取回最新再重送。
// 用法：node scripts/loadtest.mjs <GAS exec 網址> <案件資料 json> <編輯人數> <觀看人數> <秒數> [標籤]
// （在有代理的環境加 NODE_USE_ENV_PROXY=1）
import { readFileSync } from 'node:fs';

const [url, wirePath, editorsArg, viewersArg, secArg, label = ''] = process.argv.slice(2);
const EDITORS = Number(editorsArg);
const VIEWERS = Number(viewersArg);
const DURATION = Number(secArg) * 1000;
const baseState = JSON.parse(readFileSync(wirePath, 'utf8'));

const stats = {};
function rec(kind, ms, ok, err) {
  const s = (stats[kind] ??= { n: 0, ok: 0, lat: [], errors: {} });
  s.n++;
  if (ok) s.ok++;
  else s.errors[err] = (s.errors[err] ?? 0) + 1;
  s.lat.push(ms);
}
async function call(body) {
  const t = Date.now();
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    const text = await r.text();
    const ms = Date.now() - t;
    if (!r.ok) return { ms, err: `HTTP ${r.status}` };
    try {
      const j = JSON.parse(text);
      return { ms, j, bytes: text.length };
    } catch {
      return { ms, err: text.includes('<html') ? 'HTML 錯誤頁' : 'JSON 解析失敗' };
    }
  } catch (e) {
    return { ms: Date.now() - t, err: String(e.cause?.code ?? e.message) };
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((a.length * p) / 100))] : 0);

const created = await call({ sync: 'create', state: baseState });
if (!created.j?.room) {
  console.log('建立房間失敗', created.err ?? created.j);
  process.exit(1);
}
const { room, editKey, viewKey } = created.j;
const end = Date.now() + DURATION;
let conflicts = 0;
let conflictRecovered = 0;
let maxSeenRev = 1;
const made = new Set(); // 每次修改的識別碼
const propagation = []; // 編輯送出到觀看者看到的延遲
const putTimes = new Map(); // rev → 送出成功時間

async function editor(i, periodMs) {
  let rev = 1;
  let state = structuredClone(baseState);
  let k = 0;
  await sleep(Math.random() * periodMs);
  while (Date.now() < end) {
    k++;
    // 模擬一次修改：加一筆案件經過
    state = { ...state, log: { ...(state.log ?? {}), [`lt-${i}-${k}`]: { at: Date.now(), text: `壓力測試 編輯${i} 第${k}次` } } };
    made.add(`lt-${i}-${k}`);
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await call({ sync: 'put', room, key: editKey, rev, state });
      if (r.err || r.j?.error) {
        rec('送出', r.ms, false, r.err ?? r.j.error);
        break;
      }
      if (r.j.conflict) {
        conflicts++;
        rec('送出', r.ms, true);
        // 比照 App：採用伺服器版本並合併本機修改後重送
        state = { ...r.j.state, log: { ...(r.j.state.log ?? {}), ...state.log } };
        rev = r.j.rev;
        if (attempt === 0) continue;
        continue;
      }
      rec('送出', r.ms, true);
      if (attempt > 0) conflictRecovered++;
      rev = r.j.rev;
      maxSeenRev = Math.max(maxSeenRev, rev);
      putTimes.set(rev, Date.now());
      break;
    }
    await sleep(periodMs);
  }
  // 比照 App：結束前把還沒送成功的修改補送完（App 會在下一輪自動補送）
  for (let attempt = 0; attempt < 10; attempt++) {
    const r = await call({ sync: 'put', room, key: editKey, rev, state });
    if (r.err || r.j?.error) break;
    if (r.j.conflict) {
      conflicts++;
      state = { ...r.j.state, log: { ...(r.j.state.log ?? {}), ...state.log } };
      rev = r.j.rev;
      continue;
    }
    break;
  }
}

async function viewer(i, key, kind) {
  let rev = -1;
  await sleep(Math.random() * 3000);
  while (Date.now() < end) {
    const r = await call({ sync: 'get', room, key, rev });
    if (r.err || r.j?.error) rec(kind, r.ms, false, r.err ?? r.j.error);
    else {
      rec(kind, r.ms, true);
      if (r.j.state) {
        const seenAt = Date.now();
        const sent = putTimes.get(r.j.rev);
        if (sent && rev !== -1) propagation.push(seenAt - sent);
        rev = r.j.rev;
        stats[kind].bytes = (stats[kind].bytes ?? 0) + r.bytes;
      }
    }
    await sleep(3000);
  }
}

const t0 = Date.now();
await Promise.all([
  editor(0, 4000), // 後送官：約每 4 秒一個動作
  ...Array.from({ length: EDITORS - 1 }, (_, i) => editor(i + 1, 8000)),
  ...Array.from({ length: VIEWERS }, (_, i) => viewer(i, viewKey, '觀看')),
  ...Array.from({ length: EDITORS }, (_, i) => viewer(100 + i, editKey, '編輯者同步')),
]);
const secs = (Date.now() - t0) / 1000;
// 結束後：未送成功的修改比照 App 在下一輪補送，確認伺服器最後資料包含每一次修改
const fin = await call({ sync: 'get', room, key: editKey, rev: -1 });
const finalLog = fin.j?.state?.log ?? {};
const missing = [...made].filter((k) => !(k in finalLog));

const total = Object.values(stats).reduce((n, s) => n + s.n, 0);
const out = [
  `### ${label || `${EDITORS} 人編輯＋${VIEWERS} 人觀看`}（${Math.round(secs)} 秒）`,
  '',
  `- 總請求 ${total} 次（每秒 ${(total / secs).toFixed(1)} 次）；伺服器版本推進到 ${maxSeenRev}`,
  `- 版本衝突 ${conflicts} 次，合併後重送成功 ${conflictRecovered} 次`,
  `- 修改共 ${made.size} 筆，伺服器最後資料缺 ${missing.length} 筆${missing.length ? `（${missing.slice(0, 5).join('、')}…）` : '（全部保留）'}`,
  `- 修改傳到觀看者：中位 ${(pct(propagation, 50) / 1000).toFixed(1)} 秒、95% 在 ${(pct(propagation, 95) / 1000).toFixed(1)} 秒內（觀看者每 3 秒查一次）`,
  '',
  '| 動作 | 次數 | 成功率 | 中位延遲 | 95% 延遲 | 最慢 | 錯誤 |',
  '|---|---|---|---|---|---|---|',
  ...Object.entries(stats).map(
    ([k, s]) =>
      `| ${k} | ${s.n} | ${((s.ok / s.n) * 100).toFixed(1)}% | ${(pct(s.lat, 50) / 1000).toFixed(2)} 秒 | ${(pct(s.lat, 95) / 1000).toFixed(2)} 秒 | ${(Math.max(...s.lat) / 1000).toFixed(2)} 秒 | ${Object.entries(s.errors).map(([e, n]) => `${e}×${n}`).join('、') || '—'} |`,
  ),
  '',
];
console.log(out.join('\n'));
