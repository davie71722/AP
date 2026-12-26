// 手機流程：第 6 人、三人車留 1 人、分享標記、多趟分享、更正車趟、通報鈕、空白頁、地圖收合
const { open, checks } = require('./lib.cjs');
(async () => {
  const size = process.argv[2] || 'i13'; const h = await open(size); const { pg } = h; const c = checks(`手機 ${size}`);
  const txt = async (s) => (await pg.locator(s).first().innerText()).replace(/\s+/g, ' ');
  const vis = (s) => pg.locator(s).first().isVisible();
  await h.enter(); await h.tab('送醫進度');
  c.ok('還沒建案：送醫進度頁文案正確', (await txt('.main')).includes('後才會有送醫進度'));
  await h.tab('回報'); c.ok('還沒建案：回報頁文案正確', (await txt('.main')).includes('後才會有回報內容'));
  await h.close();

  const g = await open(size); const p = g.pg; const T = async (s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' ');
  await g.startCase(); await g.tab('事件');
  c.ok('案件開始後：地點地圖預設收合', (await p.locator('.loc-map .map-box').count()) === 0);
  c.ok('還沒設點位：動線地圖展開', (await p.locator('.points-sec .map-box').count()) === 1);
  await p.locator('.point-row').nth(0).locator('.btn', { hasText: '事發地點' }).click(); await g.tab('現場'); await g.tab('事件');
  c.ok('設了點位再回來：動線地圖收合', (await p.locator('.points-sec .map-box').count()) === 0);

  await g.tab('現場');
  await g.car(0, [[1, 1]]); await g.car(1, [[1, 2], [0, 2]]); await g.triage(2, 2, 5, 0);
  // 三人車留 1 人（有紅傷也要出現）
  await g.pick('紅1'); 
  c.ok('底部列人力標示清楚（TP＋T2×2）', (await T('.db-chip')).includes('TP＋T2×2'), await T('.db-chip'));
  c.ok('三人車載紅傷：出現「留 1 名 T2」', await p.locator('.db-spare').isVisible());
  await p.locator('.db-spare').click(); await p.waitForTimeout(150);
  c.ok('留下後：車上剩 2 人、不再提示', (await T('.db-chip')).includes('TP＋T2') && !(await T('.db-chip')).includes('×2') && (await p.locator('.db-spare').count()) === 0);
  c.ok('現場協助名單多 1 名', (await T('.helper-row')).includes('現場協助 1 名'));
  c.ok('時間說明點開看得到公式', await (async () => { await p.locator('.dispatch-panel .link-btn').click(); return (await T('.dispatch-panel .time-help')).includes('出發時間＋上車'); })());
  await g.scanAll(); await p.locator('.db-go').click(); await p.waitForTimeout(200);
  c.ok('發車後不自動跳分享，只留一行', (await T('.just-sent')).includes('要分享再按') && (await p.locator('.just-sent .report').count()) === 0);
  await p.locator('.just-sent h2 .btn').click();
  // 第 6 人：隨車 2＋4 綠
  for (const n of [1, 2, 3, 4]) await g.pick(`綠${n}`);
  await g.scanAll();
  c.ok('第 6 人：底部列直接出現確認鈕', (await T('.db-go')).includes('確定加入第 6 人'), await T('.db-go'));
  await p.locator('.db-go').click(); await p.waitForTimeout(120);
  c.ok('按一次後變成可出發', (await T('.db-go')).includes('出發') && !(await p.locator('.db-go').isDisabled()));
  await p.locator('.db-go').click(); await p.waitForTimeout(200); await p.locator('.just-sent h2 .btn').click();

  // 分享標記
  await g.tab('送醫進度');
  const chips = p.locator('.share-chip');
  c.ok('兩趟都標未分享', (await T('.section h2 .muted')).includes('未分享 2') && (await chips.count()) === 2, await T('.section h2 .muted'));
  await p.evaluate(() => { window.__shared = []; navigator.share = async (d) => { window.__shared.push(d.text); }; });
  await p.locator('.trip').nth(0).locator('.btn', { hasText: '📤 分享' }).click(); await p.waitForTimeout(150);
  c.ok('分享後自動標已分享', (await chips.nth(0).innerText()).includes('✔ 已分享'));
  await p.evaluate(() => { navigator.share = async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); }; });
  await p.locator('.trip').nth(1).locator('.btn', { hasText: '📤 分享' }).click(); await p.waitForTimeout(150);
  c.ok('取消分享不會標成已分享', (await chips.nth(1).innerText()) === '未分享');
  // 多趟分享
  await p.locator('.btn', { hasText: '多趟分享' }).click(); await p.waitForTimeout(100);
  c.ok('多趟分享預先勾好未分享的', (await T('.multi-share')).includes('已選 1 趟'));
  await p.locator('.multi-share .btn', { hasText: '全選' }).click();
  await p.evaluate(() => { navigator.share = async (d) => { window.__shared.push(d.text); }; });
  await p.locator('.multi-share .btn', { hasText: '📤 分享' }).click(); await p.waitForTimeout(150);
  const sent = await p.evaluate(() => window.__shared.at(-1));
  c.ok('彙整文字含兩趟', /【後送彙整】.*2 趟 5 人/.test(sent) && sent.includes('1. ') && sent.includes('2. '), sent);
  await p.locator('.multi-share .btn', { hasText: '結束' }).click(); await p.waitForTimeout(100);
  c.ok('全部變已分享', (await T('.section h2 .muted')).includes('未分享 0'));

  // 更正車趟
  await p.locator('.fix-trip').first().click(); await p.locator('.sheet .grid.g2 .btn:not(.on)').first().click();
  await p.locator('.sheet-actions .btn').click(); await p.waitForTimeout(100);
  c.ok('選了沒套用就離開：會先問', (await T('.sheet-actions')).includes('更正還沒套用') && (await p.locator('.sheet').count()) === 1);
  await p.locator('.sheet-actions .btn', { hasText: '繼續編輯' }).click();
  await p.locator('.sheet-bg').click({ position: { x: 5, y: 5 } }); await p.waitForTimeout(100);
  c.ok('點視窗外也會先問', (await p.locator('.sheet').count()) === 1 && (await T('.sheet-actions')).includes('更正還沒套用'));
  await p.goBack().catch(() => {}); await p.waitForTimeout(150);
  c.ok('手機返回鍵也不會默默丟掉', (await p.locator('.sheet').count()) === 1);
  await p.locator('.sheet-actions .btn', { hasText: '繼續編輯' }).click();
  await p.locator('.sheet .btn', { hasText: '醫院拒收' }).click(); await p.locator('.sheet .btn', { hasText: '確認更正' }).click(); await p.waitForTimeout(200);
  c.ok('更正後視窗關閉', (await p.locator('.sheet').count()) === 0);
  c.ok('車趟標示已更正與原醫院', /已更正.*原為.*醫院拒收/.test(await T('.corrected')));
  c.ok('更正後要重新分享', (await chips.nth(0).innerText()).includes('未分享更正後內容'));

  // 醫院負荷：分組、關閉可讀
  await p.locator('.load-btn').click(); await p.waitForTimeout(100);
  c.ok('醫院負荷分縣市內外標題', (await p.locator('.hosp-group').allInnerTexts()).join().includes('新竹縣市（依車程）,外縣市（依車程）'));
  await p.locator('.hosp-row .full-btn').first().click(); await p.locator('.hosp-row .close-btn').first().click(); await p.waitForTimeout(100);
  const row = await p.locator('.hosp-row').first().evaluate((e) => { const n = e.querySelector('.hn'); const cs = getComputedStyle(n); return { op: cs.opacity, deco: cs.textDecorationLine, t: n.innerText.replace(/\s+/g, ' ') }; });
  c.ok('關閉的醫院字看得清楚並標「不送」', row.op === '1' && row.deco === 'none' && row.t.includes('不送'), JSON.stringify(row));
  c.ok('只算關閉、不重複算滿載', (await T('.load-btn')).includes('關閉 1') && !(await T('.load-btn')).includes('滿載'));

  // 通報鈕：隔 4.5 秒按第二次也要記錄得到
  await g.tab('現場'); await g.triage(0, 0, 7, 0); await g.tab('回報');
  const nb = p.locator('.notice-item', { hasText: '通知責任醫院' }).first().locator('button');
  await nb.click(); await p.waitForTimeout(4500); await nb.click(); await p.waitForTimeout(150);
  c.ok('通報鈕：隔 4.5 秒按第二次仍可記錄', (await nb.innerText()).includes('✔'), await nb.innerText());
  const code = c.end([...h.errs, ...g.errs]); await g.close(); process.exit(code);
})().catch((e) => { console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
