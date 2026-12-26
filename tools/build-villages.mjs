// 產生 src/data/hsinchu-villages.json：新竹縣 192 個村里界線
// 來源：taiwan-atlas villages-10t（MIT；內政部國土測繪中心村里界線開放資料）
// 用法：npm i -D taiwan-atlas topojson-client && node tools/build-villages.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { feature } from 'topojson-client';

const TOL = 0.0002; // 約 22 公尺；判斷事故點落在哪個村里足夠
const r = (n) => Math.round(n * 1e4) / 1e4;

const topo = JSON.parse(readFileSync(new URL('../node_modules/taiwan-atlas/villages-10t.json', import.meta.url)));
const all = feature(topo, topo.objects.villages).features.filter((f) => f.properties.COUNTYNAME === '新竹縣');

/** 去掉過近的點；至少保留 4 點並封閉 */
function thin(ring) {
  const out = [];
  let last = null;
  for (const p of ring) {
    const q = [r(p[0]), r(p[1])];
    if (!last || Math.abs(q[0] - last[0]) > TOL || Math.abs(q[1] - last[1]) > TOL) {
      out.push(q);
      last = q;
    }
  }
  if (out.length < 4) return ring.map((p) => [r(p[0]), r(p[1])]);
  out.push(out[0]);
  return out;
}

const villages = all
  .map((f) => {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    return {
      township: f.properties.TOWNNAME.replace(/[鄉鎮市區]$/, ''),
      name: f.properties.VILLNAME,
      polygons: polys.map((p) => p.map(thin)),
    };
  })
  .sort((a, b) => a.township.localeCompare(b.township, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant'));

const pts = villages.reduce((a, v) => a + v.polygons.reduce((b, p) => b + p.reduce((c, ring) => c + ring.length, 0), 0), 0);
writeFileSync(new URL('../src/data/hsinchu-villages.json', import.meta.url), JSON.stringify({
  source: 'taiwan-atlas villages-10t（MIT；內政部國土測繪中心村里界線開放資料）',
  villages,
}));
console.log(`${villages.length} 個村里、${pts} 個點`);
