// 進階設定在事件頁：打開確認、存檔、隨交接共享、兩支手機互相同步
const { open, room, checks } = require('./lib.cjs');
const size = process.argv[2] || 'i13', SHOT = process.env.SHOT; let rows;
(async () => {
  const srv = room(); const A = await open(size, { onSync: srv, name: '王大維' }); const a = A.pg; const c = (rows = checks(`進階設定 ${size}`)); const T = async (p, s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' ');
  const shot = async (p, n) => { if (SHOT) await p.screenshot({ path: `${SHOT}/st-${n}-${size}.png` }); }; const row = (p, t) => p.locator('.settings-body .setrow', { hasText: t }); const save = (p) => p.locator('.settings-save .btn.go');
  await A.enter(); await A.tab('回報'); c.ok('回報頁不再有進階設定', !(await T(a, '.main')).includes('進階設定')); await A.tab('事件'); c.ok('開始前：事件頁已打開進階設定並提示確認', (await T(a, '.settings-sec')).includes('請確認') && (await row(a, '裝載時間').count()) === 1);
  c.ok('拿掉沒有作用的項目', !/群送|新車預設|直接開分享|併載|綠傷每車/.test(await T(a, '.settings-sec'))); await A.close();
  const B0 = await open(size, { onSync: srv, name: '王大維' }); const p = B0.pg; await B0.startCase(); await B0.tab('事件'); c.ok('開始後還沒確認：仍打開', (await row(p, '裝載時間').count()) === 1);
  await p.locator('.settings-sec').evaluate((e) => e.scrollIntoView()); await p.waitForTimeout(100); await shot(p, 'open'); const seen = await save(p).evaluate((e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.bottom <= document.querySelector('.tabbar').getBoundingClientRect().top + 1; }); c.ok('存檔鈕不用捲到底就看得到', seen);
  // 改了沒存：不生效、離開再回來還在
  await row(p, '救護車速度').locator('.btn', { hasText: '1.25' }).click(); await row(p, '裝載時間').locator('button').first().click(); await row(p, '裝載時間').locator('button').first().click(); await p.waitForTimeout(80);
  c.ok('改了先列出、還沒生效', (await T(p, '.settings-save')).includes('改了 2 項還沒存檔') && (await T(p, '.settings-state')).includes('救護車 1.5倍・裝載 5 分')); await shot(p, 'draft');
  await B0.tab('現場'); await B0.tab('事件'); c.ok('切換分頁再回來，修改還在', (await T(p, '.settings-save')).includes('改了 2 項還沒存檔'));
  await save(p).click(); await p.waitForTimeout(150); c.ok('存檔後收合成一行，寫出誰、幾點', /王大維 \d\d:\d\d 已存檔.*救護車 1.25倍・裝載 3 分/.test(await T(p, '.settings-state')) && !(await p.locator('.settings-body').count()), await T(p, '.settings-state')); await p.locator('.settings-sec').scrollIntoViewIfNeeded(); await shot(p, 'saved');
  // 交接：另一支手機加入
  await B0.tab('回報'); c.ok('案件經過有紀錄', (await T(p, '.log')).includes('進階設定存檔：救護車速度 1.5倍→1.25倍、裝載時間 5分→3分')); await B0.click('.share .btn.primary.full'); await p.locator('.qr-box').waitFor(); await p.waitForTimeout(800);
  const C = await open(size, { onSync: srv, name: '李晉緯', eid: 'B2002' }); const q = C.pg; q.on('dialog', (d) => d.accept()); await C.enter('?room=r1&k=E'); await q.waitForTimeout(4200); await C.tab('事件');
  c.ok('加入的人拿到存檔的設定', /王大維 \d\d:\d\d 已存檔.*1.25倍・裝載 3 分/.test(await T(q, '.settings-state')), await T(q, '.settings-state'));
  // 兩人幾乎同時存不同項目
  await B0.tab('事件'); await p.locator('.settings-sec > .btn').click(); await q.locator('.settings-sec > .btn').click(); await row(p, '交接時間').locator('button').first().click(); await row(q, '救護車速度').locator('.btn', { hasText: '1.75' }).click(); await Promise.all([save(p).click(), save(q).click()]); await p.waitForTimeout(8500);
  const sa = await T(p, '.settings-state'), sb = await T(q, '.settings-state'); c.ok('兩人同時改不同項目：兩邊都保留且一致', sa.includes('1.75倍・裝載 3 分・交接 10 分') && sb.includes('1.75倍・裝載 3 分・交接 10 分'), `${sa} ／ ${sb}`);
  c.ok('檢核事項自動打勾', await (async () => { await B0.tab('現場'); await p.locator('.checklist-sec > .btn').click(); return (await p.locator('.checklist li.ok').allInnerTexts()).some((x) => x.includes('確認進階設定')); })());
  // 唯讀者不受影響
  const V = await open(size, { onSync: srv, name: '指揮官' }); V.pg.on('dialog', (d) => d.accept()); await V.enter('?room=r1&k=V'); await V.pg.waitForTimeout(3500); c.ok('唯讀者看不到進階設定', !(await V.pg.locator('.settings-sec').count()) && (await V.pg.locator('.tabbar button').count()) <= 1);
  c.ok('沒有超出畫面', await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const code = c.end([...B0.errs, ...C.errs, ...V.errs]); await B0.close(); await C.close(); await V.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
