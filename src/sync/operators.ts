// 共同操作人員：同一案件每支可操作的裝置登記姓名，用來分辨「同名但不同裝置」的操作紀錄。
// 只負責分辨與提醒，不是身分驗證（系統沒有帳號；能不能操作由交接 QR Code 決定）。
export interface OperatorEntry {
  name: string;
  /** 加入時間：同名時先加入者不加編號 */
  at: number;
}
/** 鍵為裝置代碼 */
export type Operators = Record<string, OperatorEntry>;

/** 同名的裝置，依加入順序 */
function sameName(ops: Operators | undefined, name: string): string[] {
  return Object.entries(ops ?? {})
    .filter(([, o]) => o.name === name)
    .sort((a, b) => a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1))
    .map(([id]) => id);
}

/** 紀錄上顯示的姓名：第一支照填，之後加入的同名裝置為「王大維(2)」 */
export function operatorLabel(ops: Operators | undefined, device: string, name: string): string {
  const i = sameName(ops, name).indexOf(device);
  return i > 0 ? `${name}(${i + 1})` : name;
}

/** 這支裝置是不是「後來才加入的同名者」（要提醒的對象） */
export function isDuplicateName(ops: Operators | undefined, device: string, name: string): boolean {
  return sameName(ops, name).indexOf(device) > 0;
}

/** 登記自己；已登記且姓名相同時回傳原物件（不產生多餘的同步） */
export function withOperator(ops: Operators | undefined, device: string, name: string, now: number): Operators {
  const cur = ops?.[device];
  if (ops && cur?.name === name) return ops;
  return { ...ops, [device]: { name, at: now } };
}

/** 顯示用名單，依加入順序 */
export function operatorList(ops: Operators | undefined): string[] {
  return Object.entries(ops ?? {})
    .sort((a, b) => a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1))
    .map(([id, o]) => operatorLabel(ops, id, o.name));
}
