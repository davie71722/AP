const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const dev of ['iPhone SE', 'iPhone 13']) {
    const c = await b.newContext({ ...devices[dev], permissions: ['geolocation'], geolocation: { latitude: 24.8238, longitude: 121.0165, accuracy: 6 } });
    await c.route(/macros\/s\//, (r) => { const q = JSON.parse(r.request().postData() || '{}');
      if (q.origins) { const o = []; q.origins.forEach((_, i) => q.destinations.forEach((_, j) => o.push({ originIndex: i, destinationIndex: j, duration: `${540 + j * 150}s`, staticDuration: `${540 + j * 150}s`, distanceMeters: 7000, condition: 'ROUTE_EXISTS' }))); return r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) }); }
      return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
    const pg = await c.newPage(); pg.setDefaultTimeout(9000);
    const q = async (s) => { try { await pg.locator(s).first().click({ timeout: 5000 }); } catch {} };
    const type = async (s, t) => { const l = pg.locator(s).first(); await l.waitFor({ timeout: 20000 }); await l.fill(t); };
    await pg.goto('http://localhost:4177/'); await pg.locator('.consent-field input').waitFor({ timeout: 20000 }); await pg.waitForTimeout(600);
    await type('.consent-field input', '王大維'); await type('.consent-eid input', 'A1001'); await pg.locator('.consent-check input').check(); await q('.consent-actions .btn.go');
    await type('.case-setup input', '量'); await q('.case-mode .btn:has-text("演練")');
    await q('text=/鄉鎮／國道/'); await q('.btn:has-text("國1 竹北－新竹")'); await pg.waitForTimeout(1200); await q('text=確認事件 ➔');
    // 三台車、幾位傷患
    for (const i of [0, 1, 2]) { await q('text=＋救護車'); await q(`.sheet .grid .btn >> nth=${i}`);
      const n = pg.locator('.sheet .grid.g4 .btn'); await n.nth(0).click().catch(() => {});
      await pg.locator('.crew-card').getByText('等級已知').click().catch(() => {});
      await pg.locator('.crew-card .setrow').first().locator('button').last().click().catch(() => {});
      await q('.sheet .btn.go.full'); await q('.sheet-actions .btn'); }
    for (let i = 0; i < 2; i++) await q('.triage-btn.R.abcd');
    for (let i = 0; i < 3; i++) await q('.triage-btn.Y');
    for (let i = 0; i < 8; i++) await q('.triage-btn.G');
    await q('.ptags .ptag.R'); await pg.waitForTimeout(500);

    const m = await pg.evaluate(() => {
      const main = document.querySelector('.main');
      const p = document.querySelector('.dispatch-panel');
      const pick = (s) => { const e = p.querySelector(s); if (!e) return null;
        const r = e.getBoundingClientRect(), mr = main.getBoundingClientRect();
        return Math.round(r.top - mr.top + main.scrollTop); };
      return {
        視窗可見高: Math.round(main.getBoundingClientRect().height),
        面板總高: Math.round(p.getBoundingClientRect().height),
        病人列: pick('.note-row'),
        車輛: pick('h3'),
        醫院第一家: pick('.btn.hit'),
        座位或警告: pick('.seat-line, .warn-line'),
        出發鈕: pick('.go-inline'),
      };
    });
    console.log(`\n【${dev}  ${devices[dev].viewport.width}×${devices[dev].viewport.height}】`);
    for (const [k, v] of Object.entries(m)) console.log(`  ${k}: ${v}`);
    const span = m.出發鈕 - m.病人列;
    console.log(`  → 病人列到出發鈕相距 ${span}px，可見高 ${m.視窗可見高}px：需要捲動約 ${Math.max(0, Math.round((span - m.視窗可見高) / m.視窗可見高 * 100) / 100 + 1).toFixed(1)} 屏`);
    await c.close();
  }
  await b.close();
})().catch((e) => console.log('FATAL ' + e.message.split('\n')[0]));
