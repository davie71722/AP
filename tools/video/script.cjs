// 教學影片：51 句旁白，每句對應一段真實操作（捲動／點擊／輸入），逐格算圖
const { chromium, devices } = require('playwright');
const fs = require('fs');
const { Reel, FPS } = require('./engine.cjs');
const SP = process.argv[2];
const DUR = JSON.parse(fs.readFileSync(process.argv[3] || SP + '/motion/lines51.json'));

const GAS = /macros\/s\//;
const routes = (q) => { const o = []; q.origins.forEach((_, i) => q.destinations.forEach((_, j) => o.push({ originIndex: i, destinationIndex: j, duration: `${540 + j * 150}s`, staticDuration: `${540 + j * 150}s`, distanceMeters: 7000 + j * 1100, condition: 'ROUTE_EXISTS' }))); return o; };

(async () => {
  const b = await chromium.launch();
  const mk = async () => {
    const c = await b.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2,
      permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], geolocation: { latitude: 24.82378, longitude: 121.01646, accuracy: 6 } });
    await c.addInitScript(() => { const o = Date.now, t0 = new Date('2026-12-26T14:05:00+08:00').getTime(), s = o(), D = Date;
      window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(t0 + (o() - s)); } static now() { return t0 + (o() - s); } }; });
    await c.route(GAS, (r) => { const q = JSON.parse(r.request().postData() || '{}');
      if (q.origins) return r.fulfill({ contentType: 'application/json', body: JSON.stringify(routes(q)) });
      if (q.sync === 'create') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ room: 'demo1234', editKey: 'edit000000', viewKey: 'view000000', rev: 1, role: 'edit', url: 'https://davie71722.github.io/AP/mci/' }) });
      if (q.sync === 'get') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ rev: 1, role: 'edit', url: 'https://davie71722.github.io/AP/mci/', keys: { editKey: 'edit000000', viewKey: 'view000000' } }) });
      if (q.sync === 'put') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ rev: 2, role: 'edit' }) });
      return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
    return c;
  };
  let ctx = await mk(), pg = await ctx.newPage();
  pg.setDefaultTimeout(9000);
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.goto('http://localhost:4177/'); await pg.waitForTimeout(1300);
  const R = new Reel(pg, SP + '/motion/frames'); await R.ensure();

  // ── 動作小工具 ─────────────────────────────────────────
  const loc = (s) => (typeof s === 'string' ? pg.locator(s).first() : s);
  const mid = async (s) => { const l = loc(s); await l.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {}); const bb = await l.boundingBox(); return bb && [bb.x + bb.width / 2, bb.y + bb.height / 2]; };
  const tap = async (s, mv = 0.42) => { const p = await mid(s); if (!p) return false; await R.moveTo(p[0], p[1], mv); await R.tapHere(() => loc(s).click({ timeout: 4000 }).catch(() => {})); await pg.waitForTimeout(60); return true; };
  const quick = async (s) => { await loc(s).click({ timeout: 4000 }).catch(() => {}); };  // 不入鏡的操作
  const tab = (n) => tap(`.tabbar button:has-text("${n}")`);
  const scr = (dy, sec) => R.scrollBy(dy, sec);
  const still = async (sec) => { await R.shot(); R.hold(Math.max(0, sec - 1 / FPS)); };
  const tiles = async () => { for (let i = 0; i < 30; i++) { if ((await pg.locator('.leaflet-tile-loaded').count()) >= 4) break; await pg.waitForTimeout(350); } await pg.waitForTimeout(400); };

  // ── 建一個已在進行中的案件（開場 2–6 句用） ──────────────
  const buildDemo = async () => {
    await quick('.consent-field input'); await pg.locator('.consent-field input').fill('王大維');
    await pg.locator('.consent-check input').check(); await quick('.consent-actions .btn.go');
    await pg.locator('.case-setup input').first().fill('國1 竹北段追撞');
    await quick('.case-mode .btn:has-text("演練")');
    await quick('text=/鄉鎮／國道/'); await quick('.btn:has-text("國1 竹北－新竹")');
    await pg.waitForTimeout(1400); await quick('text=確認事件 ➔'); await pg.waitForTimeout(300);
    const car = async (i, tp, t2) => { await quick('text=＋救護車'); await quick(`.sheet .grid .btn >> nth=${i}`);
      for (let k = 0; k < tp; k++) await quick('.sheet .btn:has-text("TP")');
      for (let k = 0; k < t2; k++) await quick('.sheet .btn:has-text("T2")');
      await quick('.sheet .btn.go'); if (await pg.locator('.sheet').count()) await quick('text=✔ 確認'); };
    await car(0, 1, 1); await car(1, 0, 2); await car(2, 0, 2);
    for (let i = 0; i < 2; i++) await quick(`.triage-btn.R.abcd >> nth=${i}`);
    for (let i = 0; i < 3; i++) await quick('.triage-btn.Y');
    for (let i = 0; i < 10; i++) await quick('.triage-btn.G');
    await quick('.ptags .ptag.R'); await quick('.ptags .ptag.G');
    await quick('.dispatch-panel .btn.go.full >> nth=-1'); await pg.waitForTimeout(300);
    if (await pg.locator('.just-sent h2 .btn').count()) await quick('.just-sent h2 .btn');
  };

  // ── 每句的動作 ───────────────────────────────────────
  const SC = {
    2: async () => { await tab('現場'); await scr(260, 1.4); await scr(240, 1.4); },
    3: async () => { await scr(-480, 1.1); await still(0.8); },
    4: async () => { await scr(420, 1.3); await tap('.ptags .ptag.Y'); await scr(300, 1.2); await tab('送醫進度'); },
    5: async () => { await tab('回報'); await scr(320, 1.3); },
    6: async () => { await tab('現場'); await scr(-900, 1.0); await still(0.6); },
    7: async () => { await scr(300, 1.2); await still(0.5); },
    8: async () => { await tap('.consent-field input'); await R.type('.consent-field input', '王大維', 0.14); },
    9: async () => { await tap('.consent-check input', 0.3); await tap('.consent-actions .btn.go', 0.35); await pg.waitForTimeout(350); },
    10: async () => { await tap('.case-setup input'); await R.type('.case-setup input', '國1 竹北段追撞', 0.1); await tap('.case-mode .btn:has-text("演練")'); },
    11: async () => { await tap('text=/鄉鎮／國道/'); await tap('.btn:has-text("國1 竹北－新竹")'); await pg.waitForTimeout(1200); await tiles(); await still(0.5); },
    12: async () => { await scr(200, 0.8); await tap('text=確認事件 ➔'); await pg.waitForTimeout(400); await still(0.6); },
    13: async () => { await tap('text=＋救護車'); await still(0.5); },
    14: async () => { await tap('.sheet .grid .btn'); await scr(170, 0.7, '.sheet'); await tap('.sheet .btn:has-text("竹北91")'); },
    15: async () => { await tap('.sheet .btn:has-text("TP")'); await tap('.sheet .btn:has-text("T2")'); },
    16: async () => { await tap('.sheet .btn.go'); if (await pg.locator('.sheet').count()) await quick('text=✔ 確認');
      for (const [i, tp, t2] of [[1, 0, 2], [2, 0, 2]]) { await quick('text=＋救護車'); await quick(`.sheet .grid .btn >> nth=${i}`);
        for (let k = 0; k < tp; k++) await quick('.sheet .btn:has-text("TP")'); for (let k = 0; k < t2; k++) await quick('.sheet .btn:has-text("T2")');
        await quick('.sheet .btn.go'); if (await pg.locator('.sheet').count()) await quick('text=✔ 確認'); }
      await still(0.8); },
    17: async () => { await tap('.triage-btn.Y'); await tap('.triage-btn.Y', 0.2); await quick('.triage-btn.Y'); await tap('.triage-btn.G', 0.3); for (let i = 0; i < 4; i++) await quick('.triage-btn.G'); },
    18: async () => { await scr(-260, 0.7); await tap('.triage-btn.R.abcd'); await tap('.triage-btn.R.abcd >> nth=1', 0.25); },
    19: async () => { await tap('.triage-btn.G'); await tap('text=/−1 ?撤銷/ >> nth=2', 0.3); },
    20: async () => { for (let i = 0; i < 5; i++) await quick('.triage-btn.G'); await scr(-400, 0.9); await tap('.notice-head'); await still(0.7); },
    // 傷勢與處置：選了病人後，派車面板的註解列有「傷勢」按鈕
    21: async () => { await scr(420, 1.0); await tap('.ptags .ptag.R', 0.3); await pg.waitForTimeout(250); await scr(420, 0.9); await tap('.note-row .btn:has-text("傷勢")', 0.3); await pg.waitForTimeout(400); },
    22: async () => { await tap('.sheet .fold-btn'); await pg.waitForTimeout(350); await scr(340, 1.2, '.sheet'); await scr(320, 1.3, '.sheet'); },
    23: async () => { await tap('.sheet .tr-name:has-text("氣胸")'); await pg.waitForTimeout(300); await still(1.0); },
    24: async () => { await tap('.sheet .tr-acts .btn:has-text("已針刺減壓(左)")'); await tap('.sheet .tr-acts .btn:has-text("已貼胸部封閉敷料")', 0.3); await tap('.sheet .tr-acts .btn:has-text("已打大口徑IV")', 0.3); },
    // 病人已有氣胸（軀幹鈍挫傷），再選股骨骨折時 Nalbuphine 會被鎖住
    25: async () => { await R.scrollToEl('.sheet .tr-name:has-text("股骨骨折")', 1.0, '.sheet');
      await tap('.sheet .tr-name:has-text("股骨骨折")', 0.3); await pg.waitForTimeout(350);
      await R.scrollToEl('.sheet .tr-acts .btn:has-text("Nalbuphine")', 1.0, '.sheet'); await still(1.8); },
    26: async () => { await scr(900, 1.1, '.sheet'); await tap('.sheet .fold-body > .btn:has-text("人形圖")', 0.35); await pg.waitForTimeout(700); await scr(300, 0.9, '.sheet'); await still(0.9); },
    27: async () => { if (!(await R.scrollToEl('.sheet .tr-sub:has-text("交接註解")', 1.3, '.sheet'))) await scr(-1000, 1.3, '.sheet'); await still(1.1); },
    28: async () => { await scr(-600, 1.0, '.sheet'); await tap('.sheet-actions .btn:has-text("確認")', 0.4); await pg.waitForTimeout(400); await still(0.5); },
    29: async () => { if (await pg.locator('.sheet').count()) await quick('.sheet-actions .btn:has-text("確認")');
      await scr(-600, 1.0); await still(0.6); await scr(400, 1.1); },
    30: async () => { await scr(240, 1.2); await still(1.0); },
    31: async () => { await scr(-160, 0.8); await still(1.2); },
    32: async () => { await tap('.dispatch-panel .btn.go.full >> nth=-1'); await pg.waitForTimeout(400); await still(1.0); },
    33: async () => { if (await pg.locator('.just-sent h2 .btn').count()) await tap('.just-sent h2 .btn'); await still(0.8); },
    34: async () => { await tap('.ptags .ptag.R'); await tap('.ptags .ptag.Y', 0.3); await scr(300, 1.0); await still(1.2); await quick('.clear-sel'); },
    35: async () => { for (let i = 0; i < 3; i++) await tap(`.ptags .ptag.G >> nth=${i}`, 0.25); await scr(260, 1.0); await still(0.6); },
    36: async () => { await tap('.ptags .ptag.G >> nth=3'); await scr(200, 0.9); await still(1.4); await quick('.clear-sel'); },
    37: async () => { await tab('事件'); await scr(420, 1.3); await still(0.6); },
    38: async () => { for (const i of [0, 1, 2, 3]) { await tap(`.point-row >> nth=${i}`, 0.3); } },
    39: async () => { await tiles(); await scr(220, 1.0); await still(1.4); },
    40: async () => { await tab('送醫進度'); await scr(300, 1.3); await scr(260, 1.2); },
    41: async () => { await tap('.fix-trip'); await pg.waitForTimeout(300); await scr(220, 1.0); await quick('text=← 返回（不存檔）'); },
    42: async () => { await tab('回報'); await scr(600, 1.3); await tap('text=/產生交接 QR Code/');
      for (let i = 0; i < 26 && !(await pg.locator('.qr-box img').count()); i++) await pg.waitForTimeout(350); await still(0.8); },
    43: async () => { await scr(-200, 0.8); await still(1.3); },
    44: async () => { await quick('.btn:has-text("收起 QR Code")'); await pg.waitForTimeout(250);
      await tap('.btn:has-text("唯讀")'); await tap('text=/產生交接 QR Code/', 0.3);
      for (let i = 0; i < 26 && !(await pg.locator('.qr-box img').count()); i++) await pg.waitForTimeout(350); await scr(160, 0.8); await still(0.8); },
    45: async () => { await tab('事件'); await scr(-900, 0.8); await tap('.btn:has-text("化災")', 0.35); await tab('化災'); },
    46: async () => { await tap('.hazmat-row input'); await R.type('.hazmat-row input', '氯氣', 0.14);
      await pg.locator('.hazmat-row input').nth(1).fill('1017'); await pg.locator('.hazmat-row input').nth(1).blur();
      await scr(240, 0.9); await pg.locator('.hz-range input').nth(0).fill('60'); await pg.locator('.hz-range input').nth(1).fill('400');
      await pg.locator('.hz-range input').nth(2).fill('45'); await pg.locator('.hz-range input').nth(3).fill('3.2');
      await tap('.btn.go:has-text("套用風向")'); await pg.waitForTimeout(700); await tiles(); await scr(260, 1.0); },
    47: async () => { await scr(-200, 0.8); await still(1.6); },
    48: async () => { await tab('回報'); await scr(900, 1.1); await tap('text=🏁 案件結束', 0.35); await quick('text=再按一次確認結束案件'); await pg.waitForTimeout(500); },
    49: async () => { await scr(400, 1.3); await scr(360, 1.3); },
    50: async () => { await scr(-3000, 1.0); await still(1.2); },
  };

  // ── 執行 ───────────────────────────────────────────
  const marks = [];
  const run = async (i) => {
    const want = DUR.est[i - 1];
    const t0 = R.list.reduce((a, x) => a + x[1], 0);
    try { if (SC[i]) await SC[i](); else await still(want); } catch (e) { errs.push(`第${i}句 ${e.message.split('\n')[0]}`); }
    let t1 = R.list.reduce((a, x) => a + x[1], 0);
    if (!R.list.length) await R.shot();
    if (t1 - t0 < want) { R.hold(want - (t1 - t0)); t1 = t0 + want; }
    marks.push({ line: i, start: +t0.toFixed(3), end: +t1.toFixed(3), over: +(t1 - t0 - want).toFixed(2) });
  };

  await run(1);                                  // 片頭（用第一格；組裝時換成標題卡）
  await buildDemo();                             // 先把案件做起來（不入鏡）
  await R.ensure();
  for (let i = 2; i <= 6; i++) await run(i);
  // 換全新環境，從同意聲明重演一次
  await ctx.close(); ctx = await mk(); pg = await ctx.newPage(); pg.setDefaultTimeout(9000);
  pg.on('pageerror', (e) => errs.push(e.message));
  await pg.goto('http://localhost:4177/'); await pg.waitForTimeout(1300);
  R.pg = pg; await R.ensure(); await R.setFinger(195, 700, 0);
  for (let i = 7; i <= 51; i++) await run(i);

  const total = R.write(SP + '/motion/frames.txt');
  fs.writeFileSync(SP + '/motion/marks.json', JSON.stringify(marks));
  console.log('格數', R.n, '總長', total.toFixed(1), '秒');
  const over = marks.filter((m) => m.over > 0.35);
  console.log('超時的句子', over.length ? over.map((m) => `${m.line}(+${m.over})`).join(' ') : '無');
  console.log('錯誤', errs.length ? errs.slice(0, 6) : '無');
  await b.close();
})().catch((e) => { console.log('FATAL ' + e.message.split('\n')[0]); process.exit(1); });
