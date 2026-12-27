// 平板與桌機：選了病人後，不捲動就看得到出發鈕
const { open, checks } = require('./lib.cjs');
(async () => {
  let bad = 0;
  // 尺寸後面加 :xl 代表特大字
  for (const spec of (process.argv[2] || 'ipad,ipadL,pc,laptop,ipad:xl,ipadL:xl').split(',')) {
    const [size, big] = spec.split(':'); const h = await open(size); const { pg } = h; const c = checks(`寬螢幕 ${spec}`);
    await h.startCase(); if (big) { await h.click('.size-btn'); await h.click('.size-btn'); } await h.tab('現場'); await h.car(0, [[1, 1]]); await h.car(1, [[1, 1]]); await h.triage(2, 3, 8, 0);
    await h.pick('紅1'); await pg.waitForTimeout(300);
    const inView = () => pg.evaluate(() => { const b = document.querySelector('.go-inline').getBoundingClientRect(); const bar = document.querySelector('.tabbar').getBoundingClientRect(); const x = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { top: Math.round(b.top), bottom: Math.round(b.bottom), limit: Math.round(bar.top), hit: !!x?.closest('.go-inline') }; });
    const v = await inView(); c.ok('選好病人不用捲動就看得到、按得到出發', v.hit && v.bottom <= v.limit, JSON.stringify(v));
    c.ok('左右兩欄', await pg.evaluate(() => document.querySelector('.scene-col.right').getBoundingClientRect().left > document.querySelector('.scene-col.left').getBoundingClientRect().right - 5));
    c.ok('沒有底部列', !(await pg.locator('.dispatch-bar').isVisible().catch(() => false)));
    await h.scanAll(); const tip = pg.locator('.add-green'); c.ok('只選 1 名紅傷：可直接出發，並提示可加 1 綠、不強制', !(await pg.locator('.go-inline').isDisabled()) && (await tip.innerText()).includes('可加可不加'));
    await h.pick('綠1'); c.ok('加 1 綠：不再提示、也不擋', !(await tip.count()) && !(await pg.locator('.go-foot .db-msg').innerText().catch(() => '')).includes('同車')); await h.pick('綠2'); c.ok('加第 2 名綠傷才擋', (await pg.locator('.go-foot .db-msg').innerText()).includes('最多再加 1 名傷患')); await h.pick('綠2'); await h.pick('綠1');
    await h.pick('黃1'); await h.scanAll(); const w = await inView();
    c.ok('紅黃同車：不用捲動就看到提示，但不擋出發', (await pg.locator('.go-foot .db-msg.soft').innerText()).includes('紅傷和黃傷同車') && !(await pg.locator('.go-inline').isDisabled()) && w.bottom <= w.limit, JSON.stringify(w));
    await h.pick('黃1');
    await h.scanAll(); await pg.locator('.go-inline').click(); await pg.waitForTimeout(200);
    c.ok('可以出發', (await pg.locator('.just-sent').count()) === 1);
    bad += c.end(h.errs); await h.close();
  }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
