// 產生 docs/jurisdiction/22-村里層級.png：依「村里對照表.csv」上色的轄區圖
// 用法：node tools/build-jurisdiction-map.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// playwright 不在專案相依中，改用全域安裝的版本
import { createRequire } from 'node:module';
const require_ = createRequire(import.meta.url);
const { chromium } = require_(require_.resolve('playwright', { paths: ['/opt/node22/lib/node_modules', process.cwd()] }));

const base = new URL('../', import.meta.url);
const villages = JSON.parse(readFileSync(new URL('src/data/hsinchu-villages.json', base))).villages;
// 直接從 places.ts 讀分隊座標，不另外維護一份
const units = [...readFileSync(new URL('src/data/places.ts', base), 'utf8')
  .matchAll(/\{ name: '([^']+)',[^}]*?lat: ([\d.]+), lng: ([\d.]+)/g)]
  .map((m) => ({ name: m[1], lat: +m[2], lng: +m[3] }));
const rows = readFileSync(new URL('docs/jurisdiction/村里對照表.csv', base), 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const by = new Map(rows.map((r) => [`${r[0]}/${r[1]}`, (r[3]?.trim() || r[2]).trim()]));
const filled = rows.filter((r) => r[3]?.trim()).length;
const names = [...new Set(units.map((u) => u.name))];

let X = [999, -999], Y = [999, -999];
for (const v of villages) for (const p of v.polygons) for (const [x, y] of p[0]) { X = [Math.min(X[0], x), Math.max(X[1], x)]; Y = [Math.min(Y[0], y), Math.max(Y[1], y)]; }
const W = 1000, pad = 20, k = Math.cos((24.8 * Math.PI) / 180);
const sc = (W - 2 * pad) / ((X[1] - X[0]) * k);
const H = Math.round((Y[1] - Y[0]) * sc + 2 * pad);
const px = (x, y) => [pad + (x - X[0]) * k * sc, H - pad - (y - Y[0]) * sc];
const col = (i) => `hsl(${(i * 47) % 360} 62% ${i % 2 ? 72 : 58}%)`;
const d = (v) => v.polygons.map((p) => p.map((r) => 'M' + r.map(([x, y]) => px(x, y).map((n) => n.toFixed(1)).join(' ')).join('L') + 'Z').join('')).join('');

const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Noto Sans CJK TC, sans-serif"><rect width="${W}" height="${H}" fill="#fff"/>`];
for (const v of villages) svg.push(`<path d="${d(v)}" fill="${col(names.indexOf(by.get(`${v.township}/${v.name}`) ?? '?'))}" stroke="#fff" stroke-width="0.6"/>`);
for (const u of units) { const [x, y] = px(u.lng, u.lat);
  svg.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#111" stroke="#fff" stroke-width="2"/><text x="${x.toFixed(1)}" y="${(y - 8).toFixed(1)}" font-size="13" font-weight="700" text-anchor="middle" stroke="#fff" stroke-width="3" paint-order="stroke">${u.name}</text>`); }
svg.push(`<text x="${pad}" y="22" font-size="17" font-weight="800">新竹縣消防局　救護轄區（村里層級）</text>`,
  `<text x="${pad}" y="${H - 8}" font-size="11" fill="#666">底色＝轄區分隊；對照表已校正 ${filled}/${rows.length} 個村里，其餘為系統推算。村里界線：內政部開放資料</text></svg>`);

const b = await chromium.launch();
const pg = await (await b.newContext({ deviceScaleFactor: 2 })).newPage();
await pg.setContent('<style>body{margin:0}</style>' + svg.join(''));
await (await pg.$('svg')).screenshot({ path: fileURLToPath(new URL('docs/jurisdiction/22-村里層級.png', base)) });
await b.close();
console.log(`已校正 ${filled}/${rows.length}`);
