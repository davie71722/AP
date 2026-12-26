// 救護轄區：村里 → 分隊。
//
// 消防局的正式救難轄區圖以村里為單位，界線不照鄉鎮走
// （例如山崎分隊管到新豐鄉、新工分隊管到湖口鄉）。
// 本表填入後即以本表為準；未填的村里退回「鄉鎮內最近分隊」推算，
// 並由 src/data/places.ts 的 jurisdiction() 使用。
//
// 維護方式：docs/jurisdiction/村里對照表.csv 由業務單位校正後，
// 以 tools/build-jurisdiction.mjs 重新產生本檔。

/** 鍵為「鄉鎮/村里」，值為分隊名；空表＝全部沿用推算 */
export const VILLAGE_UNIT: Record<string, string> = {
  // 例：'新豐/忠孝村': '山崎',
};

/** 本表涵蓋率（已填 / 全部村里），畫面上用來提醒資料尚未完整 */
export function coverage(total: number): { filled: number; total: number } {
  return { filled: Object.keys(VILLAGE_UNIT).length, total };
}
