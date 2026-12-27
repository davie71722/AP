const { chromium, devices } = require('playwright');
const DEV = { 'iPhone SE': devices['iPhone SE'], 'iPhone 13': devices['iPhone 13'],
  'iPad (portrait)': { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: devices['iPad (gen 7)'].userAgent }, '桌機': { viewport: { width: 1280, height: 800 } } };
(async () => {
  const b = await chromium.launch(); const bad = [];
  for (const [name, dev] of Object.entries(DEV)) {
    const c = await b.newContext({ ...dev, permissions: ['geolocation'], geolocation: { latitude: 24.8238, longitude: 121.0165, accuracy: 6 } });
    await c.route(/macros\/s\//, (r) => { const q = JSON.parse(r.request().postData() || '{}');
      if (q.origins) { const o = []; q.origins.forEach((_, i) => q.destinations.forEach((_, j) => o.push({ originIndex: i, destinationIndex: j, duration: `${540 + j * 150}s`, staticDuration: `${540 + j * 150}s`, distanceMeters: 7000, condition: 'ROUTE_EXISTS' }))); return r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) }); }
      return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
    const pg = await c.newPage(); pg.setDefaultTimeout(9000);
    const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
    const q = async (s) => { try { await pg.locator(s).first().click({ timeout: 5000 }); } catch { errs.push('點不到 ' + s); } };
    const type = async (s, t) => { const l = pg.locator(s).first(); await l.waitFor({ timeout: 20000 }); await l.fill(t); };
    await pg.goto('http://localhost:4177/'); await type('.consent-field input', '王大維'); await type('.consent-eid input', 'A1001');
    await pg.locator('.consent-check input').check(); await q('.consent-actions .btn.go');
    await type('.case-setup input', '同屏驗證'); await q('.case-mode .btn:has-text("演練")');
    await q('text=/鄉鎮／國道/'); await q('.btn:has-text("國1 竹北－新竹")'); await pg.waitForTimeout(1300); await q('text=確認事件 ➔');
    for (const i of [0, 1, 2]) { await q('text=＋救護車'); await q(`.sheet .grid .btn >> nth=${i}`);
      await pg.locator('.sheet .grid.g4 .btn').nth(0).click().catch(() => {});
      await pg.locator('.crew-card').getByText('等級已知').click().catch(() => {});
      await pg.locator('.crew-card .setrow').first().locator('button').last().click().catch(() => {});
      await pg.locator('.crew-card .setrow').nth(1).locator('button').last().click().catch(() => {});
      await q('.sheet .save-btn'); }
    for (let i = 0; i < 2; i++) await q('.triage-btn.R.abcd');
    for (let i = 0; i < 3; i++) await q('.triage-btn.Y');
    for (let i = 0; i < 8; i++) await q('.triage-btn.G');
    await q('.ptags .ptag.R'); await pg.waitForTimeout(600);

    const wide = (dev.viewport?.width ?? 390) >= 820;
    const ck = [];
    const barOn = await pg.locator('.dispatch-bar').isVisible().catch(() => false);
    ck.push([wide ? '寬螢幕不顯示底部列' : '手機顯示底部列', barOn === !wide]);
    if (wide) {
      const cols = await pg.evaluate(() => { const l = document.querySelector('.scene-col.left'), r = document.querySelector('.scene-col.right');
        return l && r ? Math.round(r.getBoundingClientRect().left - l.getBoundingClientRect().left) : 0; });
      ck.push(['左右兩欄（右欄在右邊）', cols > 200]);
      ck.push(['面板內有出發鈕', await pg.locator('.dispatch-panel .go-inline').isVisible()]);
    } else {
      ck.push(['面板內的出發鈕已隱藏', !(await pg.locator('.dispatch-panel .go-inline').isVisible())]);
      // 捲到最上與最下，出發鈕都要看得見
      for (const to of [0, 99999]) {
        await pg.evaluate((v) => (document.querySelector('.main').scrollTop = v), to);
        await pg.waitForTimeout(250);
        const vis = await pg.evaluate(() => { const e = document.querySelector('.db-go'); if (!e) return false;
          const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 && r.height > 20; });
        ck.push([`捲到${to ? '最下' : '最上'}仍看得到出發鈕`, vis]);
      }
      // 輸入註解時收起
      await pg.locator('.note-row input').first().focus(); await pg.waitForTimeout(250);
      ck.push(['輸入註解時收起', !(await pg.locator('.dispatch-bar').isVisible().catch(() => false))]);
      await pg.locator('.note-row input').first().blur(); await pg.waitForTimeout(250);
      ck.push(['離開輸入框後回來', await pg.locator('.dispatch-bar').isVisible()]);
      // 紅＋黃同車 → 擋下並寫原因
      await q('.ptags .ptag.Y:not(.sent)'); await pg.waitForTimeout(400);
      const msg = await pg.locator('.dispatch-bar .db-msg').innerText().catch(() => '');
      ck.push(['紅黃同車→底部列提示、不擋（還沒掃拍拍尺時先請掃描）', /同車|拍拍尺/.test(msg) && (await pg.locator('.dispatch-bar.blocked').count()) === 0]);
      await q('.db-x'); await pg.waitForTimeout(300);
      ck.push(['✕ 可取消選取', !(await pg.locator('.dispatch-bar').isVisible().catch(() => false))]);
      // 老花放大：只剩一行
      await q(".size-btn"); await q(".size-btn"); await pg.waitForTimeout(300);
      await q('.ptags .ptag.G:not(.sent)'); await pg.waitForTimeout(400);
      const size = await pg.evaluate(() => document.documentElement.dataset.size);
      ck.push([`放大模式(${size})：車／院那行收起`, !(await pg.locator('.db-pick').isVisible().catch(() => false))]);
    }
    console.log(`\n【${name}】`);
    for (const [n, v] of ck) { console.log(' ', v ? '✅' : '❌', n); if (!v) bad.push(`${name}：${n}`); }
    if (errs.length) { console.log('  錯誤', errs.slice(0, 3)); bad.push(...errs.slice(0, 3)); }
    await c.close();
  }
  await b.close();
  console.log(bad.length ? `\n未通過 ${bad.length} 項` : '\n全部通過');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.log('FATAL ' + e.message.split('\n')[0]); process.exit(1); });
