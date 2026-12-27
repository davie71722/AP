// 50 人、兩支可操作手機＋一支唯讀：斷線中操作並重開網頁、同時派同一台車、別人登錄後撤銷
const { open, room, checks } = require('./lib.cjs'); let rows;
(async () => {
  const srv = room(); let offB = false; let bytes = 0; const c = (rows = checks('50 人多支手機')); const T = async (p, s) => (await p.locator(s).first().innerText()).replace(/\s+/g, ' ');
  let busy = 0, dead = false; const spy = async (q) => { if (dead) return { error: 'room_not_found' }; if (busy > 0 && q.sync === 'put') { busy--; return { error: 'Lock timeout: another process was holding the lock for too long.' }; } if (q.state) bytes = Math.max(bytes, JSON.stringify(q.state).length); return srv(q); };
  const A = await open('i13', { onSync: spy, name: '王大維', eid: 'A1' }), B = await open('i13', { onSync: async (q) => (offB ? { error: 'network' } : spy(q)), name: '李晉緯', eid: 'B2' }), V = await open('i13', { onSync: spy, name: '指揮官' });
  const a = A.pg, b = B.pg; for (const h of [A, B, V]) h.pg.on('dialog', (d) => d.accept()); const settle = (ms = 7200) => a.waitForTimeout(ms); const counts = async (p) => (await T(p, '.counts')).match(/\d+(\/\d+)?/g).join(' '); const chip = (p, l) => p.locator('.ptags .ptag', { hasText: new RegExp(`^${l}`) }).first();
  const same = async (n) => { const [x, y, z] = [await counts(a), await counts(b), await counts(V.pg)]; c.ok(n, x === y && y === z, `A ${x}｜B ${y}｜唯讀 ${z}`); return x; };
  await A.startCase(); await A.tab('現場'); for (let i = 0; i < 5; i++) await A.car(i, [[1, 1], [0, 2]]); await A.triage(10, 15, 23, 2);
  await A.tab('回報'); await A.click('.share .btn.primary.full'); await a.locator('.qr-box').waitFor(); await a.waitForTimeout(700); await Promise.all([B.enter('?room=r1&k=E'), V.pg.goto((process.env.APP_URL || 'http://localhost:4177/') + '?room=r1&k=V&v=1').then(async () => { await V.pg.locator('.consent-field input').fill('指揮官'); await V.pg.locator('.consent-check input').check(); await V.click('.consent-actions .btn.go'); })]); await settle(4500);
  await same('加入後三支人數相同'); await A.tab('現場'); await B.tab('現場');
  // 1. B 斷線：掃拍拍尺、寫註解、登錄 3 人；A 同時派走其中一位、改別的
  offB = true; await chip(b, '紅1').click(); await B.scan('PP-B1'); await b.locator('.note-row input[placeholder="註解"]').fill('B 的註解'); await b.locator('.note-row input[placeholder="註解"]').blur(); await b.locator('.clear-sel').click(); await B.triage(0, 2, 1, 0);
  await chip(a, '紅1').click(); await a.locator('.dispatch-bar .skip-tag').click(); await a.locator('.dispatch-bar .skip-tag').click(); await a.waitForTimeout(100); await a.locator('.db-go').click(); await a.waitForTimeout(150); await a.locator('.just-sent h2 .btn').click(); await a.waitForTimeout(1500);
  // 斷線中網頁被關掉再打開
  await b.goto((process.env.APP_URL || 'http://localhost:4177/')); await b.waitForTimeout(500); if (await b.locator('.consent-field input').count()) { await b.locator('.consent-check input').check(); await B.click('.consent-actions .btn.go'); } await b.waitForTimeout(600); c.ok('斷線中重開：B 自己登錄的還在', (await counts(b)) === '10/10 17/17 24/24 2', await counts(b));
  offB = false; await settle(9000); const s1 = await same('恢復連線後三支相同'); c.ok('A 派走的那位沒有被 B 拉回待送，B 登錄的 3 人都在', s1 === '9/10 17/17 24/24 2', s1);
  await A.tab('回報'); const tr = await a.locator('.section', { hasText: '後送病患傷情初步報告' }).locator('.report').innerText(); c.ok('B 斷線時掃的拍拍尺和註解也保留', tr.includes('PP-B1') && tr.includes('B 的註解'), tr);
  // 2. 兩人同時派同一台車
  await A.tab('現場'); await B.tab('現場'); const go = async (h, l) => { const p = h.pg; await chip(p, l).click(); await h.scanAll(); await p.waitForTimeout(80); const car = (await T(p, '.db-chip')).match(/🚑 (\S+)/)[1]; return car; };
  offB = true; const ca = await go(A, '紅2'), cb = await go(B, '紅3'); await a.locator('.db-go').click(); await b.locator('.db-go').click(); await a.waitForTimeout(1500); offB = false; await settle(9000);
  c.ok('兩人選到同一台車（測試前提）', ca === cb, `${ca} ${cb}`); c.ok('後送出的人看到派車衝突', (await b.locator('.conflict-bar', { hasText: '派車衝突' }).count()) === 1); const s2 = await same('衝突後三支相同'); c.ok('只退回 B 的派車，傷患回到待送', s2 === '8/10 17/17 24/24 2' && (await chip(b, '紅3').count()) === 1, s2);
  for (const p of [a, b]) for (const s of ['.just-sent h2 .btn', '.conflict-bar .btn']) if (await p.locator(s).count()) await p.locator(s).first().click();
  // 3. B 又登錄，A 撤銷上一筆
  await B.triage(1, 0, 2, 0); await settle(5000); await A.tab('送醫進度'); await a.locator('.btn', { hasText: '撤銷上一筆' }).click(); await settle(7000); const s3 = await same('撤銷後三支相同'); c.ok('A 撤銷，B 剛登錄的 3 人沒有不見', s3 === '10/11 17/17 26/26 2', s3);
  // 4. 同時各改各的：A 記大隊抵達、B 指定看守與檢核
  await A.tab('事件'); await a.locator('.milestone-sec .btn', { hasText: '大隊抵達' }).click(); await a.locator('.point-row', { hasText: '集結區' }).locator('.btn', { hasText: '事發地點' }).click(); await B.tab('事件'); await b.locator('.point-row', { hasText: '治療區' }).locator('.btn', { hasText: '事發地點' }).click(); await settle(8000);
  for (const [n, h] of [['A', A], ['B', B]]) { await h.tab('事件'); c.ok(`${n}：兩人同時設的不同點位都在`, (await h.pg.locator('.point-row.set').count()) === 2, `${await h.pg.locator('.point-row.set').count()}`); }
  await A.tab('現場'); await B.tab('現場'); const cars = async (p) => (await p.locator('.vchip').allInnerTexts()).map((x) => x.replace(/\d+′/g, 'N′').replace(/\s+/g, ' ')).sort().join('|'); c.ok('兩支手機的車輛狀態一致', (await cars(a)) === (await cars(b)), `${await cars(a)}\n${await cars(b)}`);
  // 5. 伺服器忙線回錯誤：不能當成已送出
  busy = 3; await A.triage(0, 0, 1, 0); await settle(12000); const s5 = await same('伺服器忙線後補送成功，三支相同'); c.ok('忙線時登錄的人沒有遺失', s5 === '10/11 17/17 27/27 2', s5);
  // 6. 共享失效：要警告，資料留在本機
  dead = true; await settle(5000); c.ok('共享失效時顯示警告、資料還在', (await a.locator('.conflict-bar', { hasText: '共享已中斷' }).count()) === 1 && (await counts(a)) === s5);
  c.ok('唯讀者看不到傷勢與註解', !(await V.pg.locator('body').innerText()).includes('B 的註解')); console.log('共享資料最大', Math.round(bytes / 1024), 'KB');
  const code = c.end([...A.errs, ...B.errs, ...V.errs]); for (const h of [A, B, V]) await h.close(); process.exit(code);
})().catch((e) => { rows?.end(); console.log('FATAL', e.message.split('\n').slice(0, 4).join(' | ')); process.exit(1); });
