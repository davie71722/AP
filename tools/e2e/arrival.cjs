// 救護車到場：存入置底、按下回現場頁；沒存入時的提醒；大隊抵達在事件頁
const { open, checks } = require('./lib.cjs');
const size = process.argv[2] || 'i13', big = process.argv[3] === 'xl', SHOT = process.env.SHOT; let rows;
(async () => {
  const h = await open(size); const p = h.pg; const c = (rows = checks(`救護車到場 ${size}${big ? ' 特大字' : ''}`)); const T = async (s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' ');
  const shot = async (n) => { if (SHOT) await p.screenshot({ path: `${SHOT}/ar-${n}-${size}${big ? 'xl' : ''}.png` }); };
  await h.enter(); c.ok('開始前：事件頁沒有大隊抵達', !(await p.locator('.milestone-sec').count())); await h.close();
  const g = await open(size); const q = g.pg; const t = async (s) => (await q.locator(s).first().innerText()).replace(/\s+/g, ' '); const shotq = async (n) => { if (SHOT) await q.screenshot({ path: `${SHOT}/ar-${n}-${size}${big ? 'xl' : ''}.png` }); };
  await g.startCase(); if (big) { await g.click('.size-btn'); await g.click('.size-btn'); } if (process.env.DAY) await q.locator('.theme-btn').first().click();
  await g.tab('現場'); c.ok('現場頁沒有大隊抵達', !(await q.locator('.main').innerText()).includes('大隊抵達'));
  await g.tab('事件'); await q.locator('.milestone-sec .btn', { hasText: '大隊抵達' }).click(); await q.waitForTimeout(120); c.ok('事件頁可記錄大隊抵達，並可改時間', (await q.locator('.milestone-sec input[type=time]').inputValue()).length === 5 && (await t('.milestone-sec')).includes('開始'));
  await q.locator('.milestone-sec').scrollIntoViewIfNeeded(); await shotq('event'); await g.tab('回報'); c.ok('回報文字有大隊抵達', (await t('.report')).includes('大隊抵達'));
  // 存入置底
  await g.tab('現場'); await q.locator('button:has-text("＋救護車")').click(); const save = q.locator('.save-btn'); const see = () => save.evaluate((e) => { const r = e.getBoundingClientRect(); const x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight + 1 && !!x?.closest('.save-btn'); });
  c.ok('還沒選分隊：存入停用並寫原因', (await save.isDisabled()) && (await save.innerText()) === '先選分隊'); const units = q.locator('.sheet .grid.g3').first().locator('.btn'); await units.nth(0).click();
  c.ok('不先幫忙選車號，避免多登錄沒到的車', (await save.isDisabled()) && (await save.innerText()) === '先選車號' && !(await q.locator('.crew-card').count())); const num = (i) => q.locator('.sheet .grid.g4 .btn').nth(i); const known = (i = 0) => q.locator('.crew-card').nth(i).getByText('等級已知').click();
  await num(0).click(); const n0 = (await q.locator('.crew-head b').innerText()); c.ok('預設等級未知、2 人：點車號就能存', !(await save.isDisabled()) && (await save.innerText()) === `存入 ${n0}` && (await t('.crew-card')).includes('2人')); await shotq('unknown'); await known();
  c.ok('人力是 0：不能存並寫原因', (await save.isDisabled()) && (await save.innerText()).includes(`先設 ${n0} 人力`));
  const plus = (i, k) => q.locator('.crew-card').nth(i).locator('.setrow').nth(k).locator('button').last(); await plus(0, 0).click(); await plus(0, 1).click();
  c.ok('不用捲動就看得到存入，按鈕寫出車號', (await see()) && (await save.innerText()) === `存入 ${n0}`, await save.innerText()); c.ok('底部只有返回與存入，沒有「完成」', (await q.locator('.sheet-actions .btn').count()) === 2 && !(await q.locator('.sheet').innerText()).includes('完成')); await shotq('sheet');
  if (!big && size !== 'se') c.ok('三種人力不用捲動都看得到', await q.evaluate(() => { const r = document.querySelectorAll('.crew-card .setrow')[2].getBoundingClientRect(); return r.bottom <= document.querySelector('.sheet-actions').getBoundingClientRect().top + 1; }), await q.evaluate(() => `${Math.round(document.querySelectorAll('.crew-card .setrow')[2].getBoundingClientRect().bottom)} / ${Math.round(document.querySelector('.sheet-actions').getBoundingClientRect().top)}`));
  await q.locator('.sheet').evaluate((e) => (e.scrollTop = 99999)); c.ok('捲到最下仍看得到存入', await see());
  // 沒存就點別的分隊
  await units.nth(1).click(); await q.waitForTimeout(80); c.ok('沒存就點別的分隊：先提醒，資料還在', (await t('.sheet .warn-line')).includes(`${n0} 還沒存入`) && (await q.locator('.crew-head b').innerText()) === n0); await shotq('switch');
  await save.click(); await q.waitForTimeout(200); c.ok('存入後直接回現場頁，車在清單裡', (await q.locator('.sheet').count()) === 0 && (await t('.vchips')).includes(n0) && (await q.locator('.vchip').count()) === 1);
  // 再點一次才放棄；返回會先問；返回後不留半套資料
  await q.locator('button:has-text("＋救護車")').click(); await units.nth(1).click(); await num(0).click(); await known(); await plus(0, 0).click(); const n1 = await q.locator('.crew-head b').innerText(); await units.nth(2).click(); await units.nth(2).click(); await q.waitForTimeout(80); c.ok('再點一次才換分隊', !(await q.locator('.crew-head').count()) && !(await t('.sheet .grid.g4')).includes(n1));
  await num(0).click(); await q.locator('.sheet-actions .btn', { hasText: '返回' }).click(); await q.waitForTimeout(80); c.ok('沒存就返回：先問', (await t('.sheet-actions')).includes('還沒按「存入」')); await q.locator('.sheet-actions .btn', { hasText: '放棄並離開' }).click(); await q.waitForTimeout(120); c.ok('放棄後沒有多出車輛，先前存的還在', (await q.locator('.vchip').count()) === 1);
  // 兩台一起存、存入後返回鍵不會倒回
  await g.car(1, [[1, 1], null]); c.ok('同分隊兩台一次存入', (await q.locator('.vchip').count()) === 3); await g.tab('回報'); await g.tab('現場'); c.ok('切換分頁後三台都在', (await q.locator('.vchip').count()) === 3);
  c.ok('沒有超出畫面', await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const code = c.end(g.errs); await g.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
