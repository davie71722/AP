const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ ...devices['iPhone 13'], permissions: ['geolocation'], geolocation: { latitude: 24.8238, longitude: 121.0165, accuracy: 6 } });
  await c.route(/macros\/s\//, (r) => { const q = JSON.parse(r.request().postData() || '{}');
    if (q.origins) { const o = []; q.origins.forEach((_, i) => q.destinations.forEach((_, j) => o.push({ originIndex: i, destinationIndex: j, duration: `${540 + j * 150}s`, staticDuration: `${540 + j * 150}s`, distanceMeters: 7000, condition: 'ROUTE_EXISTS' }))); return r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) }); }
    return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
  const pg = await c.newPage(); pg.setDefaultTimeout(9000);
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  const q = async (s) => { try { await pg.locator(s).first().click({ timeout: 6000 }); } catch (e) { errs.push('點不到 ' + s); } };
  const ok = [];
  await pg.goto('http://localhost:4177/'); await pg.waitForTimeout(1100);
  await pg.locator('.consent-field input').fill('王大維'); await pg.locator('.consent-eid input').fill('A1001'); await pg.locator('.consent-check input').check(); await q('.consent-actions .btn.go');
  await pg.locator('.case-setup input').first().fill('驗證'); await q('.case-mode .btn:has-text("演練")');
  await q('text=/鄉鎮／國道/'); await q('.btn:has-text("國1 竹北－新竹")'); await pg.waitForTimeout(1300); await q('text=確認事件 ➔');

  // ① 同分隊一次登錄兩台
  await q('text=＋救護車'); await q('.sheet .grid .btn');
  await pg.waitForTimeout(200);
  const numBtns = pg.locator('.sheet .grid.g4 .btn');
  await numBtns.nth(0).click(); await numBtns.nth(1).click();
  await pg.waitForTimeout(250);
  ok.push(['多台車：兩張人力卡', (await pg.locator('.crew-card').count()) === 2]);
  // 第一台 TP+1、第二台 T2+2
  const plus = (card) => pg.locator('.crew-card').nth(card).locator('.setrow').first().locator('button').last();
  for (const i of [0, 1]) await pg.locator('.crew-card').nth(i).getByText('等級已知').click();
  await plus(0).click();
  await pg.locator('.crew-card').nth(1).locator('.setrow').nth(1).locator('button').last().click();
  await pg.locator('.crew-card').nth(1).locator('.setrow').nth(1).locator('button').last().click();
  const saveTxt = (await pg.locator('.sheet .save-btn').innerText()).replace(/\s+/g, ' ');
  ok.push(['存入鈕列出兩台', /2 台/.test(saveTxt)]);
  await q('.sheet .save-btn'); await pg.waitForTimeout(400);
  ok.push(['存入後直接回到現場頁', (await pg.locator('.sheet').count()) === 0]);
  const cars = await pg.locator('.vchips .vchip').count();
  ok.push(['現場有兩台車', cars === 2]);

  // ② 黑牌：沒設大體安置區時只顯示提示
  await q('.triage-btn.K'); await pg.waitForTimeout(400);
  const warn = await pg.locator('.morgue').innerText().catch(() => '');
  ok.push(['黑牌未設安置區→提示', warn.includes('尚未設定大體安置區')]);
  ok.push(['未設安置區時不出現看守欄位', (await pg.locator('.morgue-inputs').count()) === 0]);
  // 設定大體安置區
  await q('.tabbar button:has-text("事件")'); await pg.waitForTimeout(300);
  const row = pg.locator('.point-row', { hasText: '大體安置區' });
  ok.push(['動線有大體安置區', (await row.count()) > 0]);
  ok.push(['動線有指揮站', (await pg.locator('.point-row', { hasText: '指揮站' }).count()) > 0]);
  await row.locator('.btn:has-text("事發地點")').first().click({ timeout: 6000 }).catch(() => errs.push('設不了大體安置區'));
  await pg.waitForTimeout(400);
  await q('.tabbar button:has-text("現場")'); await pg.waitForTimeout(400);
  ok.push(['設好後出現黑牌區', (await pg.locator('.morgue-inputs').count()) > 0]);

  for (const [n, v] of ok) console.log(v ? '✅' : '❌', n);
  console.log('錯誤', errs.length ? errs : '無');
  await b.close();
  process.exit(ok.every(([, v]) => v) && !errs.length ? 0 : 1);
})().catch((e) => { console.log('FATAL ' + e.message.split('\n')[0]); process.exit(1); });
