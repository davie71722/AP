// 2026/12/27 回饋：黑牌位置、檢核事項、義消／役男、出發前掃拍拍尺、兩份報告
const { open, checks } = require('./lib.cjs');
const size = process.argv[2] || 'i13', big = process.argv[3] === 'xl', SHOT = process.env.SHOT;
let rows = null;
(async () => {
  const h = await open(size); const p = h.pg; const wide = !['i13', 'se', 'land'].includes(size); const c = checks(`拍拍尺與報告 ${size}${big ? ' 特大字' : ''}`); rows = c; if (process.env.DAY) h.day = true;
  const T = async (s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' '); const go = wide ? '.go-foot .go-inline' : '.dispatch-bar .db-go'; const foot = wide ? '.go-foot' : '.dispatch-bar';
  const shot = async (n) => { if (SHOT) await p.screenshot({ path: `${SHOT}/pn-${n}-${size}${big ? 'xl' : ''}.png` }); };
  const depart = async () => { await p.locator(go).click(); await p.waitForTimeout(200); await p.locator('.just-sent h2 .btn').click(); };
  await h.startCase(); if (big) { await h.click('.size-btn'); await h.click('.size-btn'); }
  if (h.day) await p.locator('.theme-btn').first().click();
  // 黑牌：先設大體安置區，再按黑牌
  await h.tab('事件'); await p.locator('.point-row', { hasText: '大體安置區' }).locator('.btn', { hasText: '事發地點' }).click();
  await h.tab('現場'); await h.triage(0, 0, 0, 1); const m = await T('.section.morgue');
  c.ok('設過大體安置區：不再說沒有記錄位置', m.includes('大體安置區已設定') && !/尚未記錄|尚未設定/.test(m), m); await shot('morgue');
  // 檢核事項
  await p.locator('.checklist-sec > .btn').click(); const ck = await T('.checklist');
  c.ok('檢核：與醫療官核對、向指揮官通報', ck.includes('與醫療官核對傷患總數') && ck.includes('依提示向指揮官通報') && !/檢傷官|衛生局/.test(ck)); await p.locator('.checklist-sec > .btn').click();
  // 義消／役男
  await p.locator('button:has-text("＋救護車")').click(); await p.locator('.sheet .grid.g3 .btn').nth(0).click(); await p.locator('.sheet .grid.g4 .btn').nth(0).click();
  for (const k of [0, 1, 2]) await p.locator('.crew-card .setrow').nth(k).locator('button').last().click(); await shot('crew');
  await p.locator('.sheet .btn.go.full').click(); await p.locator('.sheet-actions .btn').click();
  await h.car(1, [[1, 1, 1], [0, 2]]); await h.car(2, [[1, 1]]);
  c.ok('車輛列標註義消/役男', (await T('.vchips')).includes('TP＋T2＋義消/役男') && (await p.locator('.section h2', { hasText: '救護車' }).first().innerText()).includes('義消/役男 2')); await shot('cars');
  // 沒掃不能走
  await h.triage(2, 2, 2, 0); await h.pick('紅1'); await shot('ask');
  c.ok('沒掃拍拍尺：出發鈕換成掃描鈕並說明', (await T(foot)).includes('請先掃拍拍尺：紅1') && !(await T(go)).includes('出發') && (await T(go)).includes('掃拍拍尺'));
  if (!big) c.ok('三人車：預設留義消/役男', (await T(wide ? '.spare-line' : '.dispatch-bar')).includes('留 1 名 義消/役男'));
  const inView = await p.locator(go).evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.width > 100; }); c.ok('掃描鈕不用捲動就看得到', inView);
  const sum = await p.locator(foot).evaluate((e) => Math.round(e.getBoundingClientRect().height)); c.ok('底部不會佔掉半個畫面', sum < (await p.evaluate(() => innerHeight)) / 2, `${sum}px`);
  // 讀不到 → 有說明；讀到 → 可出發
  await p.locator(`${foot} .scan-ask .scan-btn input`).setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }); await p.waitForTimeout(500);
  c.ok('QR 讀不到：說明原因，仍不能出發', /讀不到|讀取失敗/.test(await T(foot)) && !(await T(go)).includes('出發'), await T(foot));
  await h.scan('https://ppc.example/t?id=PP-778'); c.ok('掃到後：顯示號碼、變成可出發', (await T('.patno-line')).includes('✔ 拍拍尺 PP-778') && (await T(go)).includes('出發') && !(await p.locator(go).isDisabled()), await T(foot)); await shot('ok');
  // 傷勢＋處置
  await p.locator('.note-row input[placeholder*="註解"]').fill('意識模糊'); await p.locator('.note-row input[placeholder*="註解"]').blur();
  await p.locator('.note-row .btn', { hasText: '傷勢' }).click(); await p.locator('.sheet .fold-btn', { hasText: '創傷與處置' }).click(); await p.locator('.sheet .fold-body button', { hasText: '骨盆' }).first().click(); await p.waitForTimeout(150);
  await p.locator('.sheet .fold-body button', { hasText: '骨盆固定帶' }).first().click(); await p.locator('.sheet-actions .btn.primary').click(); await p.waitForTimeout(150); await depart();
  // 號碼重複 → 提醒
  await h.pick('黃1'); await h.scan('PP-778'); c.ok('同一條拍拍尺掃到兩人：提醒號碼重複', (await T(foot)).includes('拍拍尺號碼重複') && (await T('.patno-line .dup')).includes('紅1')); await h.pick('黃1');
  await h.pick('黃1'); await p.locator('.patno-line .scan-btn input').setInputFiles({ name: 'q.png', mimeType: 'image/png', buffer: await require('qrcode').toBuffer('PP-900', { width: 400 }) }); await p.waitForTimeout(400);
  c.ok('可重掃更正', (await T('.patno-line')).includes('PP-900') && !(await T(foot)).includes('重複')); await h.pick('綠1');
  c.ok('同車第二人也要掃', (await T(foot)).includes('請先掃拍拍尺：綠1'));
  // 掃不到 → 兩段確認後先出發
  await p.locator(`${foot} .skip-tag`).click(); c.ok('按一次還不能走', !(await T(go)).includes('出發')); await p.locator(`${foot} .skip-tag`).click(); await p.waitForTimeout(150);
  c.ok('再按一次確認後可先出發', (await T(go)).includes('出發')); await depart();
  // 送醫進度：補掃
  await h.tab('送醫進度'); const one = p.locator('.trip', { hasText: '綠1' }); c.ok('沒掃的趟次有「補掃」鈕', (await one.locator('.rescan').innerText()).includes('補掃拍拍尺：綠1') && (await p.locator('.rescan').count()) === 1);
  c.ok('車趟標示人力', /TP×1、T2×1、義消\/役男×1/.test(await T('.main'))); await shot('trips');
  // 報告（補掃前）
  await h.tab('回報'); const rep = async () => p.locator('.section', { hasText: '後送病患傷情初步報告' }).locator('.report').innerText(); let r = await rep();
  c.ok('報告：合計人力與每人車上人力', /隨車人力合計：TP×1、T2×3、義消\/役男×1/.test(r) && /後送/.test(r) && r.includes('（TP×1、T2×1、義消/役男×1）後送'), r);
  c.ok('報告：有拍拍尺與傷勢、沒有處置', r.includes('拍拍尺 PP-778') && r.includes('骨盆骨折') && r.includes('意識模糊') && !/處置|固定帶/.test(r), r); c.ok('報告：沒掃的標未掃', /綠1｜拍拍尺未掃/.test(r));
  c.ok('案件經過記下誰沒掃', (await T('.log')).includes('綠1 未掃拍拍尺，後送官確認先出發，待補掃')); await p.locator('.section', { hasText: '後送病患傷情初步報告' }).scrollIntoViewIfNeeded(); await shot('report');
  await h.tab('送醫進度'); await one.locator('.scan-btn input').setInputFiles({ name: 'q.png', mimeType: 'image/png', buffer: await require('qrcode').toBuffer('PP-901', { width: 400 }) }); await p.waitForTimeout(400); c.ok('補掃後按鈕消失，沒有誤開車輛視窗', (await p.locator('.rescan').count()) === 0 && (await p.locator('.sheet').count()) === 0);
  await h.tab('回報'); r = await rep(); c.ok('補掃後報告更新', r.includes('綠1｜拍拍尺 PP-901'));
  // 通報卡片：對象都是指揮官
  await h.tab('現場'); await h.triage(0, 0, 9, 0); const bar = await T('.notice-box'); c.ok('待通報卡片改為通報指揮官', bar.includes('待通報指揮官 1：醫院收治機制') && bar.includes('通報指揮官：請衛生局通知責任醫院啟動'), bar); await p.locator('.main').evaluate((e) => (e.scrollTop = 0)); await shot('notice');
  const nb = p.locator('.notice-box .notice-item .btn').first(); await nb.click(); await nb.click(); await p.waitForTimeout(150); c.ok('記錄後顯示已通報指揮官', (await T('.notice-box')).includes('✔ 已通報指揮官：醫院收治機制'));
  await h.tab('回報'); const all = await p.locator('.report').first().innerText(); c.ok('回報文字：通報指揮官', /• 通報指揮官：醫院收治機制 \d\d:\d\d 已通報/.test(all), all); const items = await p.locator('.notice-item b').allInnerTexts(); c.ok('四張卡片都是通報指揮官', items.length === 4 && items.every((x) => x.startsWith('通報指揮官：')), items.join('／'));
  // 彙整
  await h.tab('送醫進度'); await p.locator('.btn', { hasText: '多趟分享' }).click(); await p.evaluate(() => { navigator.share = async (d) => { window.__t = d.text; }; }); await p.locator('.multi-share .btn', { hasText: '📤 分享' }).click(); await p.waitForTimeout(150);
  const s = await p.evaluate(() => window.__t); c.ok('彙整：合計與每趟人力', /• 隨車人力合計：TP×1、T2×3、義消\/役男×1/.test(s) && /1\. .*（TP×1、T2×1、義消\/役男×1） ➔/.test(s), s);
  if (process.env.PRINT) console.log(`${s}\n\n${r}`);
  c.ok('沒有超出畫面', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const code = c.end(h.errs); await h.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
