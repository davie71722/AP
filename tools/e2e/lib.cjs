// 共用：開瀏覽器、進系統、建演練案件、加車、加傷患
const { chromium, devices } = require('playwright');
const QR = require('qrcode');
const URL = process.env.APP_URL || 'http://localhost:4177/';
const SIZES = {
  se: { ...devices['iPhone SE'] }, i13: { ...devices['iPhone 13'] },
  ipad: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: devices['iPad (gen 7)'].userAgent },
  ipadL: { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: devices['iPad (gen 7)'].userAgent },
  pc: { viewport: { width: 1280, height: 800 } },
  laptop: { viewport: { width: 1366, height: 657 } },
  land: { ...devices['iPhone 13 landscape'] },
};
async function open(size = 'i13', { name = '王大維', eid = 'A1001', routes = true, onSync } = {}) {
  const b = await chromium.launch();
  const c = await b.newContext({ ...SIZES[size], deviceScaleFactor: 1, timezoneId: 'Asia/Taipei', permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], geolocation: { latitude: 24.8238, longitude: 121.0165, accuracy: 6 } });
  await c.route(/tile\.openstreetmap/, (r) => r.abort());
  await c.route(/macros\/s\//, async (r) => {
    const q = JSON.parse(r.request().postData() || '{}');
    if (q.origins) { if (!routes) return r.abort(); const o = []; q.origins.forEach((_, i) => q.destinations.forEach((_, j) => o.push({ originIndex: i, destinationIndex: j, duration: `${540 + j * 150}s`, staticDuration: `${540 + j * 150}s`, distanceMeters: 7000, condition: 'ROUTE_EXISTS' }))); return r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) }); }
    if (q.sync && onSync) return r.fulfill({ contentType: 'application/json', body: JSON.stringify(await onSync(q)) });
    return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
  });
  const pg = await c.newPage(); pg.setDefaultTimeout(6000);
  const errs = []; pg.on('pageerror', (e) => errs.push('pageerror ' + e.message));
  const click = async (s, n = 0) => { await (typeof s === 'string' ? pg.locator(s).nth(n) : s).click(); };
  const h = { b, c, pg, errs, click,
    enter: async (query = '') => { await pg.goto(URL + query); await pg.locator('.consent-field input').waitFor(); await pg.locator('.consent-field input').fill(name); await pg.waitForTimeout(60); if (await pg.locator('.consent-eid input').count()) await pg.locator('.consent-eid input').fill(eid); await pg.locator('.consent-check input').check(); await click('.consent-actions .btn.go'); },
    startCase: async () => { await h.enter(); await pg.locator('.case-setup input').first().fill('測試案件'); await click('.case-mode .btn:has-text("演練")'); await click(pg.getByText(/鄉鎮／國道/)); await click('.btn:has-text("國1 竹北－新竹")'); await pg.waitForTimeout(700); await click(pg.getByText('確認事件 ➔')); await pg.waitForTimeout(150); },
    /** crews：每台 [TP, T2, 義消]＝等級已知；null＝等級未知（預設 2 人，直接存） */
    car: async (unitIdx, crews) => { await click('.vehicle-add, button:has-text("＋救護車")'); await click('.sheet .grid.g3 .btn', unitIdx); for (let i = 0; i < crews.length; i++) await click('.sheet .grid.g4 .btn', i);
      for (let i = 0; i < crews.length; i++) if (crews[i]) await click(pg.locator('.crew-card').nth(i).getByText('等級已知'));
      for (let i = 0; i < crews.length; i++) if (crews[i]) for (let k = 0; k < 3; k++) for (let n = 0; n < (crews[i][k] ?? 0); n++) await pg.locator('.crew-card').nth(i).locator('.setrow').nth(k).locator('button').last().click();
      await click('.sheet .save-btn'); await pg.waitForTimeout(80); },
    triage: async (r = 0, y = 0, g = 0, k = 0) => { for (let i = 0; i < r; i++) await click('.triage-btn.R.abcd', i % 4); for (let i = 0; i < y; i++) await click('.triage-btn.Y'); for (let i = 0; i < g; i++) await click('.triage-btn.G'); for (let i = 0; i < k; i++) await click('.triage-btn.K'); await pg.waitForTimeout(80); },
    tab: async (t) => { await click(`.tabbar button:has-text("${t}")`); await pg.waitForTimeout(120); },
    pick: async (label) => { await click(pg.locator('.ptags .ptag', { hasText: label }).first()); await pg.waitForTimeout(120); },
    /** 掃拍拍尺：用真的 QR 圖片餵給目前的掃描鈕；不給號碼就依序產生 */
    scan: async (no = `PP-${++tagNo}`, sel) => { const root = sel ?? (await pg.locator('.dispatch-bar .scan-ask').count() ? '.dispatch-bar .scan-ask' : '.go-foot .scan-ask'); await pg.locator(`${root} .scan-btn input`).first().setInputFiles({ name: 'q.png', mimeType: 'image/png', buffer: await QR.toBuffer(no, { width: 400, margin: 4 }) }); await pg.waitForTimeout(350); return no; },
    /** 把已選的傷患都掃完 */
    scanAll: async () => { for (let i = 0; i < 12 && await pg.locator('.scan-ask').count(); i++) await h.scan(); },
    close: () => b.close() };
  let tagNo = 100;
  return h;
}
/** 模擬伺服器的共享房間（與 gas/Code.gs 的 sync_ 相同規則），給多支手機測同步用 */
function room() {
  let st = null, rev = 0;
  return (q) => {
    if (q.sync === 'create') { st = q.state; rev = 1; return { room: 'r1', editKey: 'E', viewKey: 'V', rev, role: 'edit', url: '' }; }
    if (!st) return { error: 'room_not_found' };
    const role = q.key === 'E' ? 'edit' : q.key === 'V' ? 'view' : '';
    if (!role) return { error: 'bad_key' };
    if (q.sync === 'put') { if (q.rev !== rev) return { conflict: true, rev, role, state: st }; st = q.state; rev++; return { rev, role }; }
    return { rev, role, url: '', keys: role === 'edit' ? { editKey: 'E', viewKey: 'V' } : {}, ...(q.rev === rev ? {} : { state: st }) };
  };
}
/** 檢查表：印出結果，有一項不過就回傳 1 */
function checks(title) {
  const rows = [];
  return { ok: (n, v, info = '') => rows.push([n, !!v, info]),
    end: (errs = []) => { console.log(`\n【${title}】`); rows.forEach(([n, v, i]) => console.log(v ? '  ✅' : '  ❌', n, v ? '' : i)); if (errs.length) console.log('  程式錯誤', errs.slice(0, 4)); return rows.some(([, v]) => !v) || errs.length ? 1 : 0; } };
}
module.exports = { open, SIZES, room, checks };
