// 由 docs/jurisdiction/村里對照表.csv 產生 src/data/jurisdiction.ts
// 用法：node tools/build-jurisdiction.mjs
// CSV 欄位：鄉鎮,村里,系統推算,正確分隊（最後一欄留空＝沿用推算）
import { readFileSync, writeFileSync } from 'node:fs';

const csv = readFileSync(new URL('../docs/jurisdiction/村里對照表.csv', import.meta.url), 'utf8');
const rows = csv.trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const entries = rows.filter((r) => r[3]?.trim()).map((r) => [`${r[0].trim()}/${r[1].trim()}`, r[3].trim()]);
entries.sort(([a], [b]) => a.localeCompare(b, 'zh-Hant'));

writeFileSync(new URL('../src/data/jurisdiction.ts', import.meta.url), `// 救護轄區：村里 → 分隊。本檔由 tools/build-jurisdiction.mjs 依
// docs/jurisdiction/村里對照表.csv 產生，請勿手動編輯。
//
// 消防局的正式救難轄區以村里為單位，界線不照鄉鎮走
// （例如山崎分隊管到新豐鄉、新工分隊管到湖口鄉）。
// 本表有的村里以本表為準；沒有的退回「鄉鎮內最近分隊」推算。

/** 鍵為「鄉鎮/村里」，值為分隊名 */
export const VILLAGE_UNIT: Record<string, string> = {
${entries.map(([k, v]) => `  '${k}': '${v}',`).join('\n')}
};
`);
console.log(`已填 ${entries.length} / ${rows.length} 個村里`);
