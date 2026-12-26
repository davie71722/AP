// 兩支手機用同一個姓名加入同一案件
const { open, room, checks } = require('./lib.cjs');
(async () => {
  const c = checks('多人同名'); const srv = room();
  const A = await open('i13', { onSync: srv }); await A.startCase(); await A.tab('現場'); await A.triage(1, 0, 1, 0);
  await A.tab('回報'); await A.click('.share .btn.primary.full'); await A.pg.locator('.qr-box').waitFor(); await A.pg.waitForTimeout(800);
  const B = await open('i13', { onSync: srv });
  B.pg.on('dialog', (d) => d.accept());
  await B.enter('?room=r1&k=E'); await B.pg.waitForTimeout(4500);
  const bar = B.pg.locator('.same-name');
  c.ok('後加入的手機看到同名提醒', (await bar.count()) === 1 && (await bar.innerText()).includes('王大維(2)'));
  c.ok('先加入的手機不受打擾', (await A.pg.locator('.same-name').count()) === 0);
  await B.tab('現場'); await B.triage(0, 1, 0, 0); await B.pg.waitForTimeout(3800);
  const by = await A.pg.locator('.log .log-by').allInnerTexts();
  c.ok('案件經過分得出是哪一支', by.some((x) => x.includes('王大維(2)')) && by.some((x) => x.trim() === '— 王大維'), by.slice(0, 5).join('/'));
  c.ok('交接區列出操作人員', (await A.pg.locator('.op-names').innerText()).includes('王大維、王大維(2)'));
  await bar.locator('.btn', { hasText: '改填姓名' }).click(); await B.pg.locator('.consent-field input').fill('李晉緯'); await B.pg.locator('.consent-check input').check(); await B.click('.consent-actions .btn.go');
  await B.pg.waitForTimeout(4200);
  c.ok('改名後提醒消失、案件還在', (await B.pg.locator('.same-name').count()) === 0 && (await B.pg.locator('.ptags .ptag').count()) === 3);
  await A.pg.waitForTimeout(3300);
  c.ok('名單更新為兩個不同的人', (await A.pg.locator('.op-names').innerText()).includes('王大維、李晉緯'), await A.pg.locator('.op-names').innerText());
  const code = c.end([...A.errs, ...B.errs]); await A.close(); await B.close(); process.exit(code);
})().catch((e) => { console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
