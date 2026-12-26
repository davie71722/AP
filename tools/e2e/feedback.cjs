// 2026/12/26 李晉緯先生 LINE 回饋＋功能性 Bug 9 項：逐項對照
const { open, checks } = require('./lib.cjs');
const size = process.argv[2] || 'pc';
// 文字與背景的對比（WCAG），4.5 以上才算看得清楚
const contrast = (e) => { const p = (c) => c.match(/[\d.]+/g).map(Number); const L = ([r, g, b]) => { const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  let n = e, bg; while (n) { bg = p(getComputedStyle(n).backgroundColor); if (bg.length < 4 || bg[3] > 0.5) break; n = n.parentElement; } const a = L(p(getComputedStyle(e).color)), b = L(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
(async () => {
  const c = checks(`回饋逐項對照 ${size}`); let h = await open(size); let p = h.pg; const T = async (s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' ');
  await h.enter(); await h.tab('送醫進度'); c.ok('Bug9 送醫進度空白頁文案', (await T('.main')).includes('才會有送醫進度') && !(await T('.main')).includes('回報內容'));
  await h.tab('回報'); await p.locator('.roster-open, .btn:has-text("名冊")').first().click(); const pw = p.locator('.roster-code'); c.ok('Bug7 名冊密碼遮蔽＋autocomplete', (await pw.getAttribute('type')) === 'password' && !!(await pw.getAttribute('autocomplete'))); await h.close();

  h = await open(size); p = h.pg; await h.startCase(); if ((await p.evaluate(() => document.documentElement.dataset.theme)) !== 'day') await p.locator('.theme-btn').first().click();
  await h.tab('現場'); const main0 = await T('.main');
  c.ok('圖4 沒點傷患前就看得到勤務車、民間救護車、巴士', /勤務車/.test(main0) && /巴士/.test(main0));
  // 救護車到場
  await p.locator('button:has-text("＋救護車")').click(); await p.locator('.sheet .grid.g3 .btn').nth(0).click(); await p.locator('.sheet .grid.g4 .btn').nth(1).click();
  const st = (card, k) => p.locator('.crew-card').nth(card).locator('.setrow').nth(k).locator('button');
  await st(0, 0).last().click(); await st(0, 0).last().click(); await st(0, 0).first().click(); await st(0, 1).last().click();
  c.ok('圖6 TP/T2 用＋−，按錯可以減回來', /1人/.test(await p.locator('.crew-card .setrow').first().innerText()));
  await p.locator('.sheet .grid.g4 .btn').nth(2).click(); c.ok('圖5 同分隊一次兩台、各設人數', (await p.locator('.crew-card').count()) === 2);
  await p.locator('.sheet .btn.go.full').click(); await p.waitForTimeout(150);
  const chips = p.locator('.sheet h2 .chip'); c.ok('圖1 已存入的車標籤看得清楚（日間）', (await chips.first().evaluate(contrast)) >= 4.5, (await chips.first().evaluate(contrast)).toFixed(1));
  c.ok('Bug4 存入後底部是「完成」，不再寫「不存檔」', (await T('.sheet-actions')).includes('完成') && !(await T('.sheet-actions')).includes('不存檔'));
  await p.locator('.sheet-actions .btn').click(); c.ok('Bug4 完成後兩台都在', (await p.locator('.vchip').count()) === 2);
  await h.car(1, [[1, 1]]); await h.triage(1, 1, 5, 1);
  // 綠牌
  await h.pick('綠1'); c.ok('圖4 綠牌可以自行離開', (await p.locator('.dispatch-panel .btn', { hasText: '自行離開' }).count()) === 1);
  const lv = p.locator('.dispatch-panel .btn', { hasText: '自行離開' }); await lv.click(); await p.locator('.dispatch-panel .btn', { hasText: '再按一次確認' }).click(); await p.waitForTimeout(150);
  c.ok('圖4 自行離開後不在待送', !(await p.locator('.ptags').first().innerText()).includes('綠1'));
  // 出發不跳分享
  await p.evaluate(() => { window.__n = 0; navigator.share = async () => { window.__n++; }; });
  const go = async () => { await h.scanAll(); await p.locator(size === 'pc' ? '.go-inline' : '.db-go').click(); await p.waitForTimeout(150); await p.locator('.just-sent h2 .btn').click(); };
  await h.pick('紅1'); await go(); await h.pick('黃1'); await go(); c.ok('圖3 出發不再跳分享', (await p.evaluate(() => window.__n)) === 0);
  await h.tab('送醫進度'); c.ok('圖3 每趟標未分享、可多趟分享', (await p.locator('.share-chip').count()) === 2 && (await p.locator('.btn', { hasText: '多趟分享' }).count()) === 1);
  // 更正車趟
  await p.locator('.fix-trip').first().click(); const ok = p.locator('.sheet .btn', { hasText: /確認更正|請選/ }); c.ok('Bug2 只有一個確認鈕，沒變更時停用', (await p.locator('.sheet .btn', { hasText: /確認/ }).count()) === 0 && (await ok.isDisabled()));
  await p.locator('.sheet .grid.g2 .btn:not(.on)').first().click(); await p.locator('.sheet .btn', { hasText: '中途改送' }).click(); await ok.click(); await p.waitForTimeout(150);
  c.ok('圖1 改醫院後車趟有標示', (await T('.corrected')).includes('中途改送'));
  // 醫院負荷
  await p.locator('.load-btn').click(); await p.waitForTimeout(150); const row = p.locator('.hosp-row').nth(3); const info = row.locator('.info-btn'); const before = await info.innerText();
  await row.locator('.btn', { hasText: '滿載' }).click(); await p.waitForTimeout(150); c.ok('Bug3 按滿載不會改到「已聯絡」', (await info.innerText()) === before, `${before} → ${await info.innerText()}`);
  await row.locator('.btn', { hasText: '關閉' }).click(); await p.waitForTimeout(150); c.ok('Bug3 按關閉不會改到「已聯絡」', (await info.innerText()) === before, `${before} → ${await info.innerText()}`);
  c.ok('Bug3 狀態明確：正常／滿載／關閉三選一', (await row.locator('.btn.on').count()) === 1 && (await row.locator('.btn', { hasText: '正常' }).count()) === 1, (await row.locator('.hbtns').innerText()).replace(/\s+/g, ' '));
  c.ok('Bug8 縣內、縣外分組標題', (await p.locator('.hosp-group').count()) >= 2);
  // 年齡
  await h.tab('現場'); await h.pick('綠2'); await p.locator('.note-row .btn', { hasText: '傷勢' }).click(); await p.locator('.sheet .btn', { hasText: '個案備註' }).click(); const age = p.locator('.personal input[inputmode="numeric"]').first();
  const err = p.locator('.age-err'); const typed = async (v) => { await age.fill(''); await age.pressSequentially(v); return `${await age.inputValue()}${(await err.count()) ? '!' : ''}`; };
  const pasted = async (v) => { await age.fill('45'); await age.fill(v); return `${await age.inputValue()}${(await err.count()) ? '!' : ''}`; };
  const r = []; for (const v of ['abc', '四十', '105', '99', '0', '78']) r.push(await typed(v)); for (const v of ['-5', '100', '45歲', '７８']) r.push(await pasted(v));
  c.ok('Bug6 年齡只收 0–99：文字、負數、超過 99 都不存入並提示（!）', r.join() === '!,!,10!,99,0,78,45!,45!,45!,78', r.join('／'));
  await typed('105'); await p.locator('.personal input').first().click(); c.ok('Bug6 離開欄位後提示還在，看得到目前存的歲數', (await err.innerText()).includes('目前：10 歲') && (await p.locator('.pf.bad').innerText()).includes('0–99')); if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/age-${size}.png` }); await typed('78');
  await p.locator('.sheet-actions .btn.primary').click();
  // 動線
  await h.tab('事件'); const pts = await p.locator('.point-row').allInnerTexts(); c.ok('圖3 動線有指揮站、大體安置區', pts.some((x) => x.includes('指揮站')) && pts.some((x) => x.includes('大體安置區')));
  // 通報
  await h.tab('現場'); await h.triage(0, 0, 9, 0); await h.tab('回報'); const nb = p.locator('.notice-item', { hasText: '通知責任醫院' }).first().locator('button'); await nb.click(); await p.waitForTimeout(6600); const back = await nb.innerText(); await nb.click(); await p.waitForTimeout(4000); await nb.click(); await p.waitForTimeout(100);
  c.ok('Bug1 通報衛生局：逾時會復原、之後仍可記錄', back.includes('已通報') && (await nb.innerText()).includes('✔'), `${back} → ${await nb.innerText()}`);
  const code = c.end(h.errs); await h.close();

  // 車程：醫院算完、分隊還沒回來時不能停在 100%
  h = await open(size); p = h.pg; await h.c.unroute(/macros\/s\//); let slow = true;
  await h.c.route(/macros\/s\//, async (rt) => { const q = JSON.parse(rt.request().postData() || '{}'); if (!q.origins) return rt.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); if (q.origins.length > 1 && slow) await new Promise((z) => setTimeout(z, 3500)); const o = []; q.origins.forEach((_, i) => q.destinations.forEach((_, j) => o.push({ originIndex: i, destinationIndex: j, duration: '600s', staticDuration: '600s', distanceMeters: 7000, condition: 'ROUTE_EXISTS' }))); await rt.fulfill({ contentType: 'application/json', body: JSON.stringify(o) }).catch(() => {}); });
  await h.enter(); await p.locator('.case-setup input').first().fill('車程'); await h.click('.case-mode .btn:has-text("演練")'); await h.click(p.getByText(/鄉鎮／國道/)); await h.click('.btn:has-text("國1 竹北－新竹")'); await p.waitForTimeout(1800);
  const c2 = checks('Bug5 車程進度'); const mid = (await p.locator('.travel-box').first().innerText()).replace(/\s+/g, ' '); await p.waitForTimeout(3500); const end = (await p.locator('.travel-box').first().innerText()).replace(/\s+/g, ' ');
  c2.ok('醫院算完、還在算分隊時不顯示「計算中 100%」', !mid.includes('100%'), mid.slice(0, 80)); c2.ok('全部算完後進度條收起', end.includes('26/26') && !/計算中|整理結果/.test(end) && (await p.locator('.travel-bar').count()) === 0, end.slice(0, 100));
  const code2 = c2.end(h.errs); await h.close(); process.exit(code || code2);
})().catch((e) => { console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
