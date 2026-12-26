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
    await h.pick('黃1'); const w = await inView();
    c.ok('紅黃同車：不用捲動就看到原因，出發停用', (await pg.locator('.go-foot .db-msg').innerText()).includes('同車') && (await pg.locator('.go-inline').isDisabled()) && w.bottom <= w.limit, JSON.stringify(w));
    await h.pick('黃1');
    await h.scanAll(); await pg.locator('.go-inline').click(); await pg.waitForTimeout(200);
    c.ok('可以出發', (await pg.locator('.just-sent').count()) === 1);
    bad += c.end(h.errs); await h.close();
  }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
