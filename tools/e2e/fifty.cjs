// 50 人全程走畫面：檢傷 → 到場 → 掃拍拍尺 → 派車 → 返場再派 → 更正、撤銷 → 黑牌 → 案件結束；沿途核對各處數字
const { open, checks } = require('./lib.cjs');
const size = process.argv[2] || 'i13', SHOT = process.env.SHOT; let rows;
(async () => {
  const h = await open(size); const p = h.pg; const c = (rows = checks(`50 人全程 ${size}`)); const wide = size === 'pc' || size.startsWith('ipad'); p.on('dialog', (d) => d.accept());
  const T = async (s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' '); const goBtn = wide ? '.go-foot .go-inline' : '.dispatch-bar .db-go'; const slow = {};
  const time = async (name, fn) => { const t = Date.now(); const r = await fn(); (slow[name] ??= []).push(Date.now() - t); return r; };
  const shot = async (n) => { if (SHOT) await p.screenshot({ path: `${SHOT}/50-${n}-${size}.png` }); };
  const J = (s, o) => p.evaluate(([q]) => [...document.querySelectorAll(q)].map((e) => e.click()).length, [s, o]);
  await p.clock.install({ time: new Date('2026-12-27T14:00:00+08:00') }); await h.enter(); await p.locator('.case-setup input').first().fill('五十人測試'); await h.click('.case-mode .btn:has-text("演練")'); await h.click(p.getByText(/鄉鎮／國道/)); await h.click('.btn:has-text("國1 竹北－新竹")'); await h.click('.btn:has-text("爆炸")'); await p.clock.runFor(1500); await h.click(p.getByText('確認事件 ➔')); await p.clock.runFor(300);
  await h.tab('事件'); await p.locator('.point-row', { hasText: '大體安置區' }).locator('.btn', { hasText: '事發地點' }).click(); await p.locator('.settings-save .btn.go').click(); await h.tab('現場');
  const run = (ms) => p.clock.runFor(ms); const counts = async () => (await T('.counts')).match(/\d+(\/\d+)?/g).join(' ');
  // 檢傷 50 人
  const plan = [['R', 10], ['Y', 15], ['G', 23], ['K', 2]]; for (const [k, n] of plan) for (let i = 0; i < n; i++) await time('檢傷一人', async () => { await p.locator(k === 'R' ? '.triage-btn.R.abcd' : `.triage-btn.${k}`).nth(k === 'R' ? i % 4 : 0).click(); }); await run(500);
  c.ok('頂列人數 10/15/23/2', (await counts()) === '10/10 15/15 23/23 2', await counts()); c.ok('待送人數核對', (await T('.headcount')).includes('50＝待送 48＋黑 2 ✔'), await T('.headcount')); await shot('triage');
  c.ok('達門檻：待通報指揮官', (await T('.notice-box')).includes('待通報指揮官'), await T('.notice-box'));
  // 12 台車：前 6 個分隊各 2 台
  for (let i = 0; i < 6; i++) await time('登錄兩台車', () => h.car(i, [[1, 1, i % 2], [0, 2]])); c.ok('12 台車', (await p.locator('.vchip').count()) === 12); await shot('cars');
  // 派車：紅＋綠、黃＋綠
  const pick = async (sel) => { for (const [color, n] of sel) for (let i = 0; i < n; i++) { const t = p.locator(`.ptags .selwrap:not(.on) .ptag.${color}`).first(); if (await t.count()) await t.click(); } };
  let trips = 0, sent = 0; const dispatch = async (sel, reds) => { await time('選傷患', () => pick(sel)); await run(100); const n = await p.locator('.ptags .selwrap.on').count(); if (!n) return false; await h.scanAll(); await run(200); const b = p.locator(goBtn); if (await b.isDisabled()) { c.ok(`第 ${trips + 1} 趟可以出發`, false, await T(wide ? '.go-foot' : '.dispatch-bar')); await p.locator('.clear-sel').click(); return false; } await time('按出發', () => b.click()); await run(300); await p.locator('.just-sent h2 .btn').click(); trips++; sent += n; return true; };
  for (let i = 0; i < 10; i++) await dispatch([['R', 1], ['G', 1]]); // 11 台可派（1 台留守）
  c.ok('10 趟紅＋綠都出去', trips === 10 && (await counts()) === '0/10 15/15 13/23 2', `${trips} 趟 ${await counts()}`); await shot('mid');
  // 派車後又來 5 人，接著撤銷上一筆：只退回那一趟
  await h.tab('現場'); await p.locator('.triage-btn.Y').click(); await run(50); const order = (await p.locator('.ptags .ptag').allInnerTexts()).map((x) => x.trim()[0]).join(''); c.ok('後來登錄的黃傷排在綠傷前面', /^紅*黃+綠+$/.test(order), order); for (let i = 0; i < 2; i++) await p.locator('.triage-btn.Y').click(); await h.click('button:has-text("＋救護車")'); await h.click('.sheet .grid.g3 .btn', 2); await h.click('.sheet .grid.g4 .btn:not([disabled])'); await p.locator('.crew-card').getByText('等級已知').click(); for (const k of [0, 1]) await p.locator('.crew-card .setrow').nth(k).locator('button').last().click(); await h.click('.save-btn'); await run(100); const cars0 = await p.locator('.vchip').count(); await h.tab('送醫進度'); await p.locator('.btn', { hasText: '撤銷上一筆' }).click(); await run(300); await h.tab('現場');
  c.ok('撤銷上一筆：後來登錄的傷患和車都還在', (await counts()) === '1/10 18/18 14/23 2' && (await p.locator('.vchip').count()) === cars0, `${await counts()}｜車 ${await p.locator('.vchip').count()}/${cars0}`); trips--; sent -= 2;
  c.ok('退回的傷患保留拍拍尺', await (async () => { await p.locator('.ptags .ptag.R').first().click(); await run(100); const ok = (await T('.patno-line')).includes('✔ 拍拍尺'); await p.locator('.clear-sel').click(); return ok; })()); await dispatch([['R', 1], ['G', 1]]);
  // 返場再派
  const back = async () => { const v = p.locator('.vchip.transport').first(); if (!(await v.count())) return false; await v.click(); await p.locator('.sheet .btn', { hasText: '已返場' }).click(); await run(100); return true; };
  await run(35 * 60000); for (let i = 0; i < 10; i++) await time('返場', back); for (let i = 0; i < 11; i++) await dispatch([['Y', 1], ['G', 1]]); await shot('late'); await run(40 * 60000); for (let i = 0; i < 12; i++) await back(); for (let i = 0; i < 9 && (await p.locator('.ptags .ptag.Y').count()); i++) await dispatch([['Y', 1]]);
  c.ok('紅黃都送完', /^0\/10 0\/18/.test(await counts()), await counts());
  // 剩下的綠：巴士、自行離開
  const greens = await p.locator('.ptags .ptag.G').count(); if (greens > 1) { await p.locator('.ptags .ptag.G').first().click(); await run(100); await p.locator('.dispatch-panel .btn', { hasText: '自行離開' }).click(); await p.locator('.dispatch-panel .btn', { hasText: '再按一次確認' }).click(); await run(100); }
  await run(25 * 60000); for (let i = 0; i < 12; i++) await back(); const outBefore = await p.locator('.vchip.transport').count();
  // 送醫進度：更正一趟
  await h.tab('送醫進度'); await run(300); const fold = p.locator('.arrived-fold'); c.ok('已抵院的車趟先收合，寫出趟數', (await fold.innerText()).includes(`已抵院 ${trips} 趟`) && (await p.locator('.trip').count()) === 0, await fold.innerText()); await shot('fold'); await fold.click(); await run(100); const nTrips = await p.locator('.trip').count(); c.ok('送醫進度趟數', nTrips === trips, `${nTrips} vs ${trips}`); await shot('progress'); await p.locator('.fix-trip').last().scrollIntoViewIfNeeded(); await p.locator('.fix-trip').last().click(); await run(100); await p.locator('.sheet .grid.g3 .btn:not(.on):not([disabled])').first().click().catch(() => c.ok('更正車趟有車可換', false)); await p.locator('.sheet .btn', { hasText: '派錯' }).first().click().catch(async () => p.locator('.sheet .grid.g2').last().locator('.btn').first().click()); await p.locator('.sheet .btn', { hasText: '確認更正' }).click(); await run(300);
  await h.tab('現場'); const st = await p.locator('.vchip').allInnerTexts(); c.ok('更正早就跑完的一趟：換上的車不會變成運送中', (await p.locator('.vchip.transport').count()) === outBefore && !st.some((x) => /應已返場/.test(x)), `${outBefore} → ${await p.locator('.vchip.transport').count()}`); const bad = st.filter((x) => /NaN|undefined/.test(x)); c.ok('車輛狀態文字正常', !bad.length, bad.join());
  // 各處數字一致
  await h.tab('回報'); await run(500); const rep = await p.locator('.report').first().innerText(); const total = 53; const f = (re) => (rep.match(re) ?? [])[1]; const tr = await p.locator('.section', { hasText: '後送病患傷情初步報告' }).locator('.report').innerText(); const lines = (tr.match(/^• /gm) ?? []).length;
  c.ok('回報：總數與核對', rep.includes(`傷患總數：${total}`) && /人數核對：.*✔/.test(rep), rep.match(/• (傷患總數|人數核對).*/g)?.join(' ')); c.ok('傷情報告人數＝已送人數', lines === sent, `${lines} vs ${sent}`);
  const perH = [...(f(/各院收治：(.*)/) ?? '').matchAll(/[紅黃綠](\d+)/g)].reduce((n, m) => n + +m[1], 0); c.ok('各院收治加總＝已送人數', perH === sent, `${perH} vs ${sent}`); c.ok('文字沒有異常字樣', !/undefined|NaN|null|Invalid/.test(rep + tr)); await shot('report');
  c.ok('傷情報告沒有「未掃」', !tr.includes('未掃'), tr.match(/.*未掃.*/)?.[0]);
  // 重新整理後不變
  await run(3000); await p.waitForTimeout(700); const before = await counts(); await p.reload(); await p.locator('.counts, .consent-field input').first().waitFor(); if (await p.locator('.consent-field input').count()) { await p.locator('.consent-check input').check(); await h.click('.consent-actions .btn.go'); } await run(500); await p.waitForTimeout(400); c.ok('重新整理後人數不變', (await counts()) === before, `${before} → ${await counts()}`);
  // 案件結束
  await h.tab('回報'); await p.locator('.btn', { hasText: '案件結束' }).first().click(); await p.locator('.btn', { hasText: '再按一次確認結束' }).click(); await run(800); const sum = await p.locator('.main').innerText(); c.ok('結束後有總結', sum.includes('案件總結') && /救護車後送/.test(sum)); c.ok('總結沒有異常字樣', !/undefined|NaN|null|Invalid/.test(sum), sum.match(/.{20}(undefined|NaN|null|Invalid).{10}/)?.[0]); await shot('end');
  c.ok('沒有超出畫面', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const avg = Object.entries(slow).map(([k, v]) => `${k} 平均 ${Math.round(v.reduce((a, b) => a + b, 0) / v.length)}ms 最慢 ${Math.max(...v)}ms`); console.log(avg.join('｜'), `｜共 ${trips} 趟 ${sent} 人`);
  const code = c.end(h.errs); await h.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 5).join(' | ')); process.exit(1); });
