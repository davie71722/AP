// 發車不預設分享、想到再按；ETA 用救護車 1.5 倍速並即時更新
const { open, checks } = require('./lib.cjs');
const size = process.argv[2] || 'i13', SHOT = process.env.SHOT; let rows;
(async () => {
  const h = await open(size); const p = h.pg; const c = (rows = checks(`分享與 ETA ${size}`)); const T = async (s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' '); const wide = size === 'pc' || size.startsWith('ipad');
  const shot = async (n) => { if (SHOT) await p.screenshot({ path: `${SHOT}/eta-${n}-${size}.png` }); };
  // 模擬舊手機：以前存下的「出發時自動分享」
  await p.addInitScript(() => { localStorage.setItem('zhuxian-mci-settings', JSON.stringify({ autoShare: true, prefVer: 2 })); window.__shared = []; navigator.share = async (d) => { window.__shared.push(d.text); }; });
  await p.clock.install({ time: new Date('2026-12-27T01:00:00+08:00') });
  await h.startCase(); await h.tab('現場'); await h.car(0, [[1, 1], [1, 1]]); await h.triage(1, 0, 1, 0); await h.pick('紅1'); await p.clock.runFor(300);
  c.ok('車程標示救護車 1.5 倍', /÷ 1.5（救護車速度）/.test(await T('.dispatch-panel'))); await h.scanAll(); await p.clock.runFor(500);
  const go = +(await T('.dispatch-panel .btn.hit.on')).match(/(\d+)′/)[1];
  await p.locator(wide ? '.go-inline' : '.db-go').click(); await p.clock.runFor(800);
  c.ok('就算手機存著舊的自動分享，出發也不跳分享', (await p.evaluate(() => window.__shared.length)) === 0);
  const line = await T('.just-sent'); c.ok('發車後只留一行與「要分享再按」', line.includes('要分享再按') && (await p.locator('.just-sent .report').count()) === 0, line);
  const left0 = +line.match(/約 (\d+) 分後/)[1]; c.ok('ETA＝上車 5 分＋救護車車程', Math.abs(left0 - (go + 5)) <= 1, `${left0} vs ${go}+5`); await shot('sent');
  // 三分鐘後才想到要分享
  await p.clock.runFor(180000); await p.locator('.just-sent .btn', { hasText: '要分享再按' }).click(); await p.clock.runFor(300); await p.locator('.just-sent .btn', { hasText: '📤 分享' }).click(); await p.clock.runFor(300);
  const t1 = await p.evaluate(() => window.__shared.at(-1)); const left1 = +t1.match(/約 (\d+) 分後/)[1]; c.ok('三分鐘後才按：剩餘時間以按下當時為準', left0 - left1 >= 2 && left0 - left1 <= 4, `${left0} → ${left1}`); await shot('share');
  await p.locator('.just-sent h2 .btn').click(); await h.tab('送醫進度'); await p.clock.runFor(300); const eta = async () => (await T('.trip')).match(/預估抵院 (\d\d:\d\d)（約 (\d+) 分後）/); const a = await eta(); c.ok('送醫進度顯示約幾分後', !!a, await T('.trip')); await shot('trip');
  await p.clock.runFor(60000); const b = await eta(); c.ok('畫面會自己倒數', a[2] - b[2] === 1 && a[1] === b[1], `${a[2]} → ${b[2]}`);
  // 改救護車速度 → 途中的 ETA 立刻更新
  await h.tab('事件'); const row = p.locator('.setrow', { hasText: '救護車速度' }); c.ok('設定預設 1.5', (await row.locator('.btn.on').innerText()) === '1.5'); c.ok('設定裡沒有「出發時直接開分享」', !(await T('.main')).includes('直接開分享')); await row.locator('.btn').first().click(); await p.locator('.settings-save .btn.go').click(); await p.clock.runFor(200);
  await h.tab('送醫進度'); await p.clock.runFor(300); const d = await eta(); c.ok('速度改成一般行車：途中車輛的 ETA 立刻變晚', d[1] > b[1], `${b[1]} → ${d[1]}`);
  await p.clock.runFor(60 * 60000); c.ok('過了預估時間顯示已抵院', (await T('.trip')).includes('已抵院')); c.ok('沒有超出畫面', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const code = c.end(h.errs); await h.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
