// 同名：員編相同＝同一人的另一支裝置；員編不同＝不能加入；唯讀者不用員編
const { open, room, checks } = require('./lib.cjs');
const SHOT = process.env.SHOT; let rows;
(async () => {
  const c = (rows = checks('同名與員工編號')); const srv = room(); const T = async (p, s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' '); const seen = [];
  const spy = async (q) => { seen.push(JSON.stringify(q)); return srv(q); };
  const A = await open('i13', { onSync: spy, name: '王大維', eid: 'a1001' }); const a = A.pg;
  // 同意畫面
  await a.goto(process.env.APP_URL || 'http://localhost:4177/'); await a.locator('.consent-field input').fill('王大維'); await a.locator('.consent-check input').check(); const go = a.locator('.consent-actions .btn.go');
  c.ok('同意聲明第 4 點與勾選文字都有員工編號', /須填寫真實姓名及員工編號.*記錄使用者之姓名、員工編號、操作時間/.test(await T(a, '.consent-body')) && (await T(a, '.consent-check')).includes('記錄本人姓名、員工編號、裝置識別碼與操作軌跡'));
  c.ok('沒填員編不能進入', await go.isDisabled()); await a.locator('.consent-eid input').fill('員編'); c.ok('員編只收英文字母與數字', (await go.isDisabled()) && (await T(a, '.consent-eid')).includes('2–20 個英文字母或數字')); if (SHOT) { await a.locator('.consent-eid').scrollIntoViewIfNeeded(); await a.locator('.consent-eid input').fill(''); await a.screenshot({ path: `${SHOT}/id-gate.png` }); }
  await A.startCase(); await A.tab('現場'); await A.triage(1, 0, 1, 0); await A.tab('回報'); await A.click('.share .btn.primary.full'); await a.locator('.qr-box').waitFor(); await a.waitForTimeout(700);
  c.ok('浮水印只有姓名，沒有員編', !decodeURIComponent(await a.locator('.watermark').getAttribute('style')).includes('A1001'));
  c.ok('傳到伺服器的共享資料沒有員編原文', !seen.some((x) => /a1001/i.test(x)) && seen.some((x) => x.includes('"idh"')));
  // 同名、員編不同
  const B = await open('i13', { onSync: srv, name: '王大維', eid: 'B2002' }); const b = B.pg; b.on('dialog', (d) => d.accept()); await B.enter('?room=r1&k=E'); await b.locator('.identity-block').waitFor();
  c.ok('同名、員編不同：擋下並說明怎麼辦', /不能用「王大維」.*員工編號和你填的不同.*改填姓名、員編.*同名同姓/.test(await T(b, '.identity-block'))); if (SHOT) await b.screenshot({ path: `${SHOT}/id-block.png` });
  c.ok('擋下時沒有拿到案件資料', (await b.locator('.ptags .ptag').count()) === 0 && !(await b.locator('.app').innerText()).includes('測試案件')); await a.waitForTimeout(3300);
  c.ok('先加入的人不受影響，名單沒有多人', !(await a.locator('.identity-block').count()) && (await T(a, '.op-names')).includes('（1）：王大維'));
  // 改填：姓名換了，舊員編要清掉
  await b.locator('.identity-block .btn', { hasText: '改填姓名' }).click(); await b.locator('.consent-field input').fill('李晉緯'); c.ok('換姓名時不沿用前一個人的員編', (await b.locator('.consent-eid input').inputValue()) === ''); await b.locator('.consent-eid input').fill('B2002'); await b.locator('.consent-check input').check(); await B.click('.consent-actions .btn.go'); await b.waitForTimeout(4200);
  c.ok('改成自己的姓名後自動加入', !(await b.locator('.identity-block').count()) && (await b.locator('.ptags .ptag').count()) === 2);
  // 同名、員編相同
  const C = await open('i13', { onSync: srv, name: '王大維', eid: ' Ａ1001 ' }); C.pg.on('dialog', (d) => d.accept()); await C.enter('?room=r1&k=E'); await C.pg.waitForTimeout(4200);
  c.ok('同名、員編相同：自己的另一支手機照常加入，不提醒', !(await C.pg.locator('.identity-block').count()) && !(await C.pg.locator('.same-name').count()) && (await C.pg.locator('.ptags .ptag').count()) === 2);
  await C.tab('現場'); await C.triage(0, 1, 0, 0); await C.pg.waitForTimeout(3600); await a.waitForTimeout(3300); const by = await a.locator('.log .log-by').allInnerTexts();
  c.ok('紀錄都標王大維，不加 (2)', by.every((x) => !x.includes('(2)')) && (await T(a, '.op-names')).includes('王大維（2 支裝置）、李晉緯'), await T(a, '.op-names'));
  // 案件中改填成別人的姓名
  await B.tab('回報'); await b.locator('.op-names .fix-me').click(); await b.locator('.consent-field input').fill('王大維'); await b.locator('.consent-eid input').fill('B2002'); await b.locator('.consent-check input').check(); await B.click('.consent-actions .btn.go'); await b.waitForTimeout(4200);
  c.ok('加入後才改成別人的姓名：一樣擋下', (await b.locator('.identity-block').count()) === 1); await b.locator('.identity-block .btn', { hasText: '離開這個案件' }).click(); await b.waitForTimeout(200); c.ok('可以離開案件繼續用自己的資料', !(await b.locator('.identity-block').count()));
  // 唯讀
  const V = await open('i13', { onSync: srv, name: '指揮官' }); await V.pg.goto((process.env.APP_URL || 'http://localhost:4177/') + '?room=r1&k=V&v=1'); await V.pg.locator('.consent-field input').waitFor(); await V.pg.waitForTimeout(150); c.ok('唯讀連結不用填員編，勾選文字也不寫員編', !(await V.pg.locator('.consent-eid').count()) && !(await T(V.pg, '.consent-check')).includes('員工編號'));
  await V.pg.locator('.consent-field input').fill('王大維'); await V.pg.locator('.consent-check input').check(); await V.click('.consent-actions .btn.go'); await V.pg.waitForTimeout(3500); c.ok('唯讀者同名也能看回報', (await V.pg.locator('.readonly-bar').count()) === 1 && !(await V.pg.locator('.identity-block').count()));
  // 把唯讀標記加到可操作連結：仍要補員編
  const W = await open('i13', { onSync: srv, name: '陳小明' }); await W.pg.goto((process.env.APP_URL || 'http://localhost:4177/') + '?room=r1&k=E&v=1'); await W.pg.locator('.consent-field input').fill('陳小明'); await W.pg.locator('.consent-check input').check(); await W.click('.consent-actions .btn.go'); await W.pg.waitForTimeout(4000); c.ok('用唯讀標記繞過員編：會被要求補填', (await W.pg.locator('.consent-eid input').count()) === 1);
  const all = [A, B, C, V, W]; const code = c.end(all.flatMap((x) => x.errs)); for (const x of all) await x.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
