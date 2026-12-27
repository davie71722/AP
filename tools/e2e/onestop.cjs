// 116/1 現場回饋＋一站通：等級未知／已知、預估啟動大傷、紅黃同車只提示、改級、匯入匯出、當機保護
const { open, checks } = require('./lib.cjs');
const fs = require('fs');
const size = process.argv[2] || 'i13', big = process.argv[3] === 'xl', SHOT = process.env.SHOT; let rows;
(async () => {
  const h = await open(size); const p = h.pg; const c = (rows = checks(`一站通與現場回饋 ${size}${big ? ' 特大字' : ''}`));
  const T = async (s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' '); const wide = size === 'ipadL' || size === 'pc' || size === 'laptop';
  const shot = async (n) => { if (SHOT) await p.screenshot({ path: `${SHOT}/os-${n}-${size}${big ? 'xl' : ''}.png` }); };
  const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  await h.startCase(); if (big) { await h.click('.size-btn'); await h.click('.size-btn'); }
  // ③ 沒有任何檢傷也能啟動大傷
  await h.tab('現場'); await h.click('.mci-declare > .btn'); c.ok('預估 15 人是預設，不能再少', (await T('.mci-go')).includes('預估 15 人') && await p.locator('.est-pick .stepper button, .est-pick button').filter({ hasText: /^[−-]$/ }).first().isDisabled().catch(() => true));
  await h.click('.est-pick .btn:has-text("30 人")'); await shot('mci'); await h.click('.mci-go'); await h.click('.mci-go'); await p.waitForTimeout(150);
  c.ok('0 位檢傷就能啟動，顯示預估人數', (await T('.mci-status')).includes('預估 30 人')); c.ok('立刻提醒通報醫院收治與 EOC', /醫院收治機制.*EOC/.test(await T('.notice-head')));
  // ② 等級未知：點車號就存；之後可補登
  await h.car(0, [null, null]); await h.car(1, [[1, 1]]); c.ok('等級未知的車顯示 2人', (await T('.vchips')).includes('2人')); c.ok('標題分開列出未知人數', /等級未知 4/.test(await T('.car-head')), await T('.car-head'));
  await h.triage(2, 2, 2);
  // ⑤ 改級
  await h.pick('綠1'); await h.click('.regrade-btn'); await p.waitForTimeout(250); await shot('regrade');
  c.ok('改級按鈕展開後不用捲動就看得到', await p.evaluate(() => { const r = document.querySelector('.regrade .g3').getBoundingClientRect(); const x = document.elementFromPoint(r.left + 20, r.top + r.height / 2); return !!x?.closest('.regrade'); }));
  await h.click('.regrade .chip.Y'); await p.waitForTimeout(150); c.ok('綠轉黃：兩下完成，仍在選取中', (await T('.dispatch-panel .note-row .chip')) === '黃3', await T('.dispatch-panel .note-row .chip'));
  await h.click('.regrade-btn'); await h.click('.regrade .btn:has-text("紅C")'); await p.waitForTimeout(150); c.ok('黃轉紅（指定 C）', (await T('.dispatch-panel .note-row .chip')) === '紅3-C'); c.ok('收起後沒有當機', await p.locator('.dispatch-panel').isVisible()); await h.click('.clear-sel');
  // ④ 紅黃同車：提示但能走
  await h.pick('紅1'); await h.pick('黃1'); await h.scanAll(); const foot = wide || size === 'ipad' ? '.go-foot' : '.dispatch-bar'; c.ok('紅黃同車：看得到提示', (await T(`${foot} .db-msg`)).includes('紅傷和黃傷同車'));
  c.ok('等級未知的車不誤報「沒有 EMTP」', !(await T('.dispatch-panel')).includes('沒有 EMTP')); await h.click(foot === '.go-foot' ? '.go-inline' : '.db-go'); await p.waitForTimeout(300); c.ok('紅黃同車可以出發', (await p.locator('.ptags .ptag').count()) === 4, String(await p.locator('.ptags .ptag').count()));
  // 119 案號
  await h.tab('事件'); await p.locator('.case-no input').fill('1160101-0001');
  // 匯入
  await h.tab('回報'); c.ok('回報文字有案號與大傷成立', /119 案號：1160101-0001/.test(await T('.report')) && /大量傷病患：.*預估 30 人/.test(await T('.report'))); await h.click('.onestop .btn:has-text("匯入檢傷名單")');
  await p.locator('.import-box').fill('傷票號碼,姓名,檢傷,性別\nZ001,王小明,紅,男\nZ002,李小華,黃,女\nZ003,,2,\nPP-101,,黑,'); await p.waitForTimeout(150); await shot('import'); const pl = await T('.import-plan');
  c.ok('先看比對：新增 2、看不懂 1、要改黑牌 1', /新增 2 位/.test(pl) && /1 列沒有匯入/.test(pl) && /已送出或離開、不更動/.test(pl), pl.slice(0, 200)); c.ok('姓名不匯入', pl.includes('不匯入：姓名') && !pl.includes('王小明')); c.ok('匯入鈕寫出數量、不用捲動看得到', (await T('.save-btn')).includes('新增 2 位'));
  await h.click('.save-btn'); await p.waitForTimeout(200); await h.tab('現場'); c.ok('匯入後待送多 2 位', (await p.locator('.ptags .ptag').count()) === 6); await h.pick('紅4'); c.ok('拍拍尺號碼已帶入，不用再掃', (await T('.patno-line')).includes('Z001')); await h.click('.clear-sel');
  // 同一份再匯入：不重複；選檔案（Big5）；讀不了的檔案
  await h.tab('回報'); await h.click('.onestop .btn:has-text("匯入檢傷名單")'); await p.locator('.import-box').fill('Z001 紅\nZ002 黃'); await p.waitForTimeout(100); c.ok('同一份再匯入：沒有要匯入的', (await T('.save-btn')) === '沒有要匯入的項目' && await p.locator('.save-btn').isDisabled());
  const f = p.locator('.sheet input[type=file]'); await f.setInputFiles({ name: 'a.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK') }); await p.waitForTimeout(100); c.ok('Excel 檔：告訴使用者怎麼做', (await T('.sheet .warn-line')).includes('複製')); await f.setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.concat([Buffer.from('Z009 '), Buffer.from([0xac, 0xf5])]) }); await p.waitForTimeout(150); c.ok('Big5 CSV 讀得到', (await T('.save-btn')).includes('新增 1 位'));
  await p.locator('.sheet-actions .btn', { hasText: '返回' }).click(); await p.waitForTimeout(100); c.ok('沒按匯入就返回：先問', (await T('.sheet-actions')).includes('還沒按「匯入」')); await p.locator('.sheet-actions .btn', { hasText: '放棄' }).click(); await p.waitForTimeout(150);
  // 匯出
  const dl = async (t) => { const [d] = await Promise.all([p.waitForEvent('download'), h.click(`.onestop .btn:has-text("${t}")`)]); return fs.readFileSync(await d.path(), 'utf8'); };
  const csv = await dl('匯出 CSV'), js = JSON.parse(await dl('匯出交換檔')); await p.locator('.onestop').scrollIntoViewIfNeeded(); await shot('section');
  c.ok('CSV 有 TEMSIS 編碼與醫院代碼', csv.includes('eResponse.T03') && /=""\d{10}""/.test(csv) && csv.includes('1160101-0001')); c.ok('交換檔：已出發的有車輛、醫院代碼、離開時間', js.patients.filter((x) => x.status === 'sent').length === 2 && js.patients.every((x) => x.status !== 'sent' || (/^\d{10}$/.test(x.destinationId) && /\+08:00$/.test(x.leaveSceneDateTime) && x.tagNo)));
  await h.click('.onestop .btn:has-text("複製抄錄單")'); const clip = await p.evaluate(() => navigator.clipboard.readText()); c.ok('抄錄單可複製', clip.includes('【一站通抄錄單】') && clip.includes('醫事機構代碼') && !/王小明/.test(clip)); if (SHOT && size === 'i13' && !big) fs.writeFileSync(`${SHOT}/sheet.txt`, clip);
  // 重新整理後資料還在
  const relog = async () => { if (await p.locator('.consent-field input').count()) { await p.locator('.consent-field input').fill('王大維'); if (await p.locator('.consent-eid input').count()) await p.locator('.consent-eid input').fill('A1001'); await p.locator('.consent-check input').check(); await h.click('.consent-actions .btn.go'); await p.waitForTimeout(500); } };
  await p.reload(); await p.waitForTimeout(900); await relog();
  await h.tab('現場'); c.ok('重新整理後：大傷預估、匯入的傷患都在', (await T('.mci-status')).includes('預估 30 人') && (await p.locator('.ptags .ptag').count()) === 6); c.ok('沒有超出畫面', await fits());
  // 當機保護：故意讓畫面出錯（這次的真實案例是展開「改級」時當機）
  await h.pick('黃2'); const real = h.errs.length; await p.evaluate(() => { Element.prototype.scrollIntoView = () => { throw new Error('測試用錯誤'); }; }); await h.click('.regrade-btn'); await p.waitForTimeout(250); await shot('crash');
  c.ok('畫面出錯：不是一片黑，說明資料還在', (await T('.crash')).includes('案件資料還在') && (await T('.crash')).includes('測試用錯誤')); h.errs.length = real;
  await h.click('.crash .btn'); await p.waitForTimeout(1200); await relog(); await h.tab('現場'); c.ok('按一下就回到案件，傷患都在', (await p.locator('.ptags .ptag').count()) === 6);
  const code = c.end(h.errs); await h.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
