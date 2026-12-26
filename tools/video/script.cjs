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
  const tap = async (s, mv = 0.42, box) => { await R.bring(s, box); const p = await mid(s); if (!p) return false;
    await R.moveTo(p[0], p[1], mv); await R.tapHere(() => loc(s).click({ timeout: 4000 }).catch(() => {})); await pg.waitForTimeout(60); return true; };
  let shownAt = null;   // 這句的主角何時到位（reel 秒數）
  const now = () => R.list.reduce((a, x) => a + x[1], 0);
  const show = async (s, hold = 0.8, sec = 1.0, box, align) => {
    const r = await R.show(s, hold, sec, box, align); shownAt = now() - hold; return r; };
  const quick = async (s) => { await loc(s).click({ timeout: 4000 }).catch(() => {}); };  // 不入鏡的操作
  const tab = (n) => tap(`.tabbar button:has-text("${n}")`);
  const scr = (dy, sec) => R.scrollBy(dy, sec);
  const still = async (sec) => { await R.shot(); R.hold(Math.max(0, sec - 1 / FPS)); };
  const tiles = async () => { for (let i = 0; i < 30; i++) { if ((await pg.locator('.leaflet-tile-loaded').count()) >= 4) break; await pg.waitForTimeout(350); } await pg.waitForTimeout(400); };

  // ── 建一個已在進行中的案件（開場 2–6 句用） ──────────────
  const buildDemo = async () => {
    await quick('.consent-field input'); await pg.locator('.consent-field input').fill('王大維'); await pg.locator('.consent-eid input').fill('A1001');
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
    await quick('.db-go'); await pg.waitForTimeout(300);
    if (await pg.locator('.just-sent h2 .btn').count()) await quick('.just-sent h2 .btn');
  };

  // ── 每句的動作 ───────────────────────────────────────
  // 每句結束時，旁白講的東西要停在畫面上（SUBJ 會自動檢查）
  const SUBJ = {
    5: '.report', 7: '.consent-field', 8: '.consent-field input',
    10: '.case-mode', 11: '.loc-now',
    13: '.sheet', 14: '.sheet', 15: '.sheet .btn:has-text("TP")', 16: '.vchips',
    17: '.triage-btn.G', 18: '.triage-btn.R.abcd', 19: '.triage-btn.G', 20: '.notice-head',
    21: '.sheet', 22: '.sheet .tr-region', 23: '.sheet .tr-acts', 24: '.sheet .tr-acts',
    25: '.sheet .tr-acts .btn:has-text("Nalbuphine")', 26: '.sheet .bodymap',
    27: '.sheet .tr-sub:has-text("交接註解")', 28: '.ptags',
    29: '.dispatch-panel', 30: '.dispatch-panel .btn.hit', 31: '.dispatch-panel .btn.hit',
    32: '.just-sent', 33: '.ptags', 34: '.dispatch-panel .warn-line',
    35: '.seat-line', 36: '.sixth-box', 37: '.points-sec', 38: '.point-list',
    39: '.points-sec .map-box', 40: '.trip', 41: '.sheet', 42: '.qr-box',
    43: '.share .grid.g2', 44: '.qr-box', 45: '.hazmat-input', 46: '.map-box',
    47: '.danger-sec', 48: '.end-sec', 49: '.timeline', 50: '.trial-bar',
  };

  const SC = {
    // 開場：帶看現場頁，上下滑動讓人看清楚版面
    2: async () => { await tab('現場'); await scr(300, 1.5); await scr(300, 1.5); await scr(-320, 1.2); },
    3: async () => { await scr(-400, 1.0); await still(1.0); },
    4: async () => { await show('.ptags', 0.5, 1.0); await tap('.ptags .ptag.Y', 0.35);
      await show('.dispatch-panel .btn.hit', 0.5, 1.2); await tab('送醫進度'); await show('.trip', 0.6, 0.9); },
    5: async () => { await quick('.tabbar button:has-text("回報")'); await show('.report', 0.5, 0.8); await scr(220, 1.0); },
    6: async () => { await tab('現場'); await scr(-900, 1.0); await still(0.8); },

    // 同意聲明
    // 同意畫面是自己的捲動容器 .consent-bg
    7: async () => { await scr(300, 1.3, '.consent-bg'); await show('.consent-field', 0.6, 0.9, '.consent-bg'); },
    8: async () => { await tap('.consent-field input', 0.42, '.consent-bg'); await R.type('.consent-field input', '王大維', 0.14); await pg.locator('.consent-eid input').fill('A1001'); },
    9: async () => { await tap('.consent-check input', 0.3, '.consent-bg'); await tap('.consent-actions .btn.go', 0.35, '.consent-bg'); await pg.waitForTimeout(400); await still(0.4); },

    // 建立案件
    10: async () => { await tap('.case-setup input'); await R.type('.case-setup input', '國1 竹北段追撞', 0.1); await tap('.case-mode .btn:has-text("演練")', 0.35); },
    11: async () => { await tap('text=/鄉鎮／國道/'); await tap('.btn:has-text("國1 竹北－新竹")', 0.3); await pg.waitForTimeout(1200); await tiles(); await show('.loc-now', 0.6, 0.9); },
    12: async () => { await show('.case-setup', 0.4, 0.8, null, 'top'); await tap('text=確認事件 ➔', 0.35); await pg.waitForTimeout(400); await still(0.5); },

    // 救護車
    13: async () => { await tap('text=＋救護車'); await still(0.6); },
    14: async () => { await tap('.sheet .grid .btn'); await scr(170, 0.8, '.sheet'); await tap('.sheet .btn:has-text("竹北91")', 0.35, '.sheet'); },
    15: async () => { await tap('.sheet .btn:has-text("TP")', 0.4, '.sheet'); await tap('.sheet .btn:has-text("T2")', 0.3, '.sheet'); },
    16: async () => { await tap('.sheet .btn.go', 0.35, '.sheet'); if (await pg.locator('.sheet').count()) await quick('text=✔ 確認');
      for (const [i, tp, t2] of [[1, 0, 2], [2, 0, 2]]) { await quick('text=＋救護車'); await quick(`.sheet .grid .btn >> nth=${i}`);
        for (let k = 0; k < tp; k++) await quick('.sheet .btn:has-text("TP")'); for (let k = 0; k < t2; k++) await quick('.sheet .btn:has-text("T2")');
        await quick('.sheet .btn.go'); if (await pg.locator('.sheet').count()) await quick('text=✔ 確認'); }
      await show('.vchips', 1.0, 0.9); },

    // 檢傷
    17: async () => { await show('.triage-btn.Y', 0.2, 0.8); await tap('.triage-btn.Y', 0.35); await tap('.triage-btn.Y', 0.2);
      await quick('.triage-btn.Y'); await tap('.triage-btn.G', 0.3); for (let i = 0; i < 4; i++) await quick('.triage-btn.G'); },
    18: async () => { await tap('.triage-btn.R.abcd', 0.4); await tap('.triage-btn.R.abcd >> nth=1', 0.25); await still(0.4); },
    19: async () => { await tap('.triage-btn.G', 0.35); await tap('text=/−1 ?撤銷/ >> nth=2', 0.3); await still(0.4); },
    20: async () => { for (let i = 0; i < 5; i++) await quick('.triage-btn.G'); await tap('.notice-head', 0.5); await still(0.9); },

    // 傷勢與處置
    21: async () => { await show('.ptags', 0.2, 1.0); await tap('.ptags .ptag.R', 0.3); await pg.waitForTimeout(250);
      await tap('.note-row .btn:has-text("傷勢")', 0.35); await pg.waitForTimeout(450); await still(0.4); },
    22: async () => { await tap('.sheet .fold-btn', 0.35, '.sheet'); await pg.waitForTimeout(350);
      await scr(320, 1.2, '.sheet'); await show('.sheet .tr-region', 0.5, 1.1, '.sheet'); },
    23: async () => { await tap('.sheet .tr-name:has-text("氣胸")', 0.35, '.sheet'); await pg.waitForTimeout(300);
      await show('.sheet .tr-acts', 0.9, 0.9, '.sheet'); },
    24: async () => { await tap('.sheet .tr-acts .btn:has-text("已針刺減壓(左)")', 0.4, '.sheet');
      await tap('.sheet .tr-acts .btn:has-text("已貼胸部封閉敷料")', 0.3, '.sheet');
      await tap('.sheet .tr-acts .btn:has-text("已打大口徑IV")', 0.3, '.sheet'); },
    25: async () => { await R.scrollToEl('.sheet .tr-name:has-text("股骨骨折")', 1.1, '.sheet');
      await tap('.sheet .tr-name:has-text("股骨骨折")', 0.3, '.sheet'); await pg.waitForTimeout(350);
      await show('.sheet .tr-acts .btn:has-text("Nalbuphine")', 1.6, 1.0, '.sheet'); },
    26: async () => { await R.scrollToEl('.sheet .fold-body > .btn:has-text("人形圖")', 1.0, '.sheet');
      await tap('.sheet .fold-body > .btn:has-text("人形圖")', 0.35, '.sheet'); await pg.waitForTimeout(700);
      await show('.sheet .bodymap', 0.8, 0.9, '.sheet'); },
    27: async () => { await show('.sheet .tr-sub:has-text("交接註解")', 1.2, 1.4, '.sheet'); },
    28: async () => { await R.scrollToEl('.sheet-actions', 0.9, '.sheet'); await tap('.sheet-actions .btn:has-text("確認")', 0.4);
      await pg.waitForTimeout(400); await quick('.clear-sel'); await show('.ptags', 0.5, 0.8); },

    // 派車
    29: async () => { if (!(await pg.locator('.dispatch-panel').count())) await tap('.ptags .ptag.R', 0.35);
      await pg.waitForTimeout(250); await show('.dispatch-panel', 0.4, 1.1, null, 'top'); },
    30: async () => { await show('.dispatch-panel .btn.hit', 0.3, 1.1); await scr(180, 1.0); await scr(-180, 1.0); },
    31: async () => { await show('.dispatch-panel .btn.hit', 1.4, 0.9); },
    32: async () => { await tap('.db-go', 0.4); await pg.waitForTimeout(450); await show('.just-sent', 1.0, 0.8); },
    33: async () => { if (await pg.locator('.just-sent h2 .btn').count()) await tap('.just-sent h2 .btn', 0.35); await show('.ptags', 0.8, 0.9); },
    34: async () => { await tap('.ptags .ptag.R:not(.sent)', 0.35); await tap('.ptags .ptag.Y:not(.sent)', 0.3); await pg.waitForTimeout(250);
      await show('.dispatch-panel .warn-line', 1.5, 1.1); },
    35: async () => { await quick('.clear-sel'); await tap('.ptags .ptag.G:not(.sent)', 0.3);
      for (const i of [1, 2]) await quick(`.ptags .ptag.G:not(.sent) >> nth=${i}`);
      await pg.waitForTimeout(200); await show('.seat-line', 1.0, 0.8); },
    36: async () => { await tap('.ptags .ptag.G:not(.sent) >> nth=3', 0.3); await pg.waitForTimeout(300); await show('.sixth-box', 1.6, 1.0); },

    // 動線
    37: async () => { await quick('.clear-sel'); await quick('.tabbar button:has-text("事件")');
      await show('.points-sec', 0.5, 0.8, null, 'top'); },
    38: async () => { // 逐一帶看四個點位，順手設起來（下一段的地圖與下風區警示要用）
      await tap('.point-row >> nth=0 >> .btn:has-text("GPS")', 0.3); await pg.waitForTimeout(300);
      await show('.point-list', 0.2, 0.8, null, 'top'); await scr(170, 0.9);
      await tap('.point-row >> nth=3 >> .btn:has-text("事發地點")', 0.3);
      for (const i of [1, 2]) await quick(`.point-row >> nth=${i} >> .btn:has-text("事發地點")`); },
    39: async () => { if (!(await pg.locator('.points-sec .map-box').count())) await quick('.map-toggle');
      await pg.waitForTimeout(400); await tiles(); await show('.points-sec .map-box', 1.4, 1.0); },

    // 送醫進度
    40: async () => { await tab('送醫進度'); await scr(280, 1.3); await show('.trip', 0.5, 0.9); await scr(240, 1.1); },
    41: async () => { await tap('.fix-trip', 0.4); await pg.waitForTimeout(350); await scr(220, 1.0, '.sheet'); await still(0.6); },

    // 交接 QR
    42: async () => { await quick('text=← 返回（不存檔）'); await quick('.tabbar button:has-text("回報")');
      await scr(560, 0.6); await tap('text=/產生交接 QR Code/', 0.25);
      for (let i = 0; i < 26 && !(await pg.locator('.qr-box img').count()); i++) await pg.waitForTimeout(350); await show('.qr-box', 0.6, 0.8); },
    43: async () => { await show('.share .grid.g2', 1.4, 1.0); },
    44: async () => { await quick('.btn:has-text("收起 QR Code")'); await pg.waitForTimeout(250);
      await tap('.btn:has-text("唯讀")', 0.35); await tap('text=/產生交接 QR Code/', 0.3);
      for (let i = 0; i < 26 && !(await pg.locator('.qr-box img').count()); i++) await pg.waitForTimeout(350); await show('.qr-box', 0.9, 0.9); },

    // 化災
    // 事件類型改成化災（不入鏡），鏡頭只拍「多出化災分頁」這件事
    45: async () => { await quick('.tabbar button:has-text("事件")'); await quick('.btn:has-text("化災")');
      await tap('.tabbar button:has-text("化災")', 0.35); await show('.hazmat-input', 0.5, 0.7); },
    46: async () => { await tap('.hazmat-row input'); await R.type('.hazmat-row input', '氯氣', 0.14);
      await pg.locator('.hazmat-row input').nth(1).fill('1017'); await pg.locator('.hazmat-row input').nth(1).blur();
      await scr(240, 0.9); await pg.locator('.hz-range input').nth(0).fill('60'); await pg.locator('.hz-range input').nth(1).fill('400');
      await pg.locator('.hz-range input').nth(2).fill('45'); await pg.locator('.hz-range input').nth(3).fill('3.2');
      await tap('.btn.go:has-text("套用風向")', 0.35); await pg.waitForTimeout(700); await tiles(); await show('.map-box', 0.8, 1.0); },
    47: async () => { await show('.danger-sec', 1.8, 1.0); },

    // 結束
    48: async () => { await tab('回報'); await scr(900, 0.9); await tap('text=🏁 案件結束', 0.3); await quick('text=再按一次確認結束案件'); await pg.waitForTimeout(500); },
    49: async () => { await scr(420, 1.2); await show('.timeline', 0.8, 1.2, null, 'top'); },
    50: async () => { await scr(-4000, 1.1); await show('.trial-bar', 1.0, 0.6, null, 'top'); },
  };

  // ── 執行 ───────────────────────────────────────────
  const marks = [];
  let acc = 0;   // 這句結束時應該到達的絕對秒數
  const run = async (i) => {
    const want = DUR.est[i - 1];
    acc += want;
    const t0 = R.list.reduce((a, x) => a + x[1], 0);
    shownAt = null;
    try { if (SC[i]) await SC[i](); else await still(want); } catch (e) { errs.push(`第${i}句 ${e.message.split('\n')[0]}`); }
    let t1 = R.list.reduce((a, x) => a + x[1], 0);
    if (!R.list.length) await R.shot();
    if (t1 < acc) { R.hold(acc - t1); t1 = acc; }   // 不足補靜止；超過就讓後面的句子吸收
    let vis = null;
    if (SUBJ[i]) { const box = SUBJ[i].startsWith('.sheet') && SUBJ[i] !== '.sheet' ? '.sheet' : null;
      vis = await R.onScreen(SUBJ[i], box); }
    marks.push({ line: i, start: +t0.toFixed(3), end: +t1.toFixed(3), over: +(t1 - acc).toFixed(2),
      subj: SUBJ[i] ?? null, vis, at: shownAt === null ? null : +((shownAt - t0) / want).toFixed(2) });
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
  const miss = marks.filter((m) => m.subj && m.vis !== true);
  console.log('主角沒在畫面上的句子', miss.length ? miss.map((m) => `${m.line}:${m.subj}${m.vis === null ? '(找不到)' : ''}`).join('  ') : '無');
  const late = marks.filter((m) => m.at !== null && m.at > 0.5);
  console.log('主角太晚到位（超過該句一半）', late.length ? late.map((m) => `${m.line}:${Math.round(m.at * 100)}%`).join('  ') : '無');
  const over = marks.filter((m) => m.over > 0.35);
  console.log('最終偏移', (marks[marks.length - 1].end - acc).toFixed(2), '秒');
  console.log('超時的句子', over.length ? over.map((m) => `${m.line}(+${m.over})`).join(' ') : '無');
  console.log('錯誤', errs.length ? errs.slice(0, 6) : '無');
  await b.close();
})().catch((e) => { console.log('FATAL ' + e.message.split('\n')[0]); process.exit(1); });
