// 共同操作人員：同一案件每支可操作的裝置登記姓名與員工編號代碼。
// - 同名、員編相同：同一個人的另一支裝置，照常使用
// - 同名、員編不同：後來的人不能用這個姓名加入（使用者決定，2026/12/27）
// 比對範圍是同一案件；沒有人員名單可核對，所以是「分辨」，不是身分驗證（能不能操作由交接 QR Code 決定）。
export interface OperatorEntry {
  name: string;
  /** 加入時間：先加入者優先 */
  at: number;
  /** 員工編號的比對碼（不存員編原文）；舊版手機沒有 */
  idh?: string;
}
/** 鍵為裝置代碼 */
export type Operators = Record<string, OperatorEntry>;

/** 比對姓名用：全形半形、空白、大小寫視為相同 */
export function nameKey(name: string): string {
  return name.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
}

const byTime = (a: [string, OperatorEntry], b: [string, OperatorEntry]) => a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1);

/** 同名的「人」，依加入順序；員編相同的裝置算同一人，沒有員編的舊版裝置各算一人 */
function people(ops: Operators | undefined, name: string): string[] {
  const k = nameKey(name);
  const out: string[] = [];
  for (const [id, o] of Object.entries(ops ?? {}).filter(([, o]) => nameKey(o.name) === k).sort(byTime)) {
    const who = o.idh ?? id;
    if (!out.includes(who)) out.push(who);
  }
  return out;
}

/** 紀錄上顯示的姓名：第一人照填；之後同名而無法確認是同一人的為「王大維(2)」 */
export function operatorLabel(ops: Operators | undefined, device: string, name: string): string {
  const i = people(ops, name).indexOf(ops?.[device]?.idh ?? device);
  return i > 0 ? `${name}(${i + 1})` : name;
}

/** 這支裝置是不是「後來才加入、無法確認是同一人的同名者」（要提醒的對象） */
export function isDuplicateName(ops: Operators | undefined, device: string, name: string): boolean {
  return people(ops, name).indexOf(ops?.[device]?.idh ?? device) > 0;
}

/** 這個姓名已經有員編不同的人先用了：不能加入。自己先登記的不受影響 */
export function nameTaken(ops: Operators | undefined, device: string, name: string, idh: string): boolean {
  if (!name || !idh) return false;
  const k = nameKey(name);
  const me = ops?.[device];
  const mine = me && nameKey(me.name) === k && me.idh === idh ? me : undefined;
  return Object.entries(ops ?? {}).some(
    ([id, o]) => id !== device && nameKey(o.name) === k && !!o.idh && o.idh !== idh && (!mine || byTime([id, o], [device, mine]) < 0),
  );
}

/** 登記自己；已登記且內容相同時回傳原物件（不產生多餘的同步）。姓名沒變時保留原本的加入時間 */
export function withOperator(ops: Operators | undefined, device: string, name: string, now: number, idh?: string): Operators {
  const cur = ops?.[device];
  if (ops && cur?.name === name && cur.idh === idh) return ops;
  return { ...ops, [device]: { name, at: cur?.name === name ? cur.at : now, ...(idh ? { idh } : {}) } };
}

/** 顯示用名單，依加入順序；同一人多支裝置只列一次 */
export function operatorList(ops: Operators | undefined): string[] {
  const n = new Map<string, number>();
  for (const [id, o] of Object.entries(ops ?? {}).sort(byTime)) {
    const label = operatorLabel(ops, id, o.name);
    n.set(label, (n.get(label) ?? 0) + 1);
  }
  return [...n].map(([label, c]) => (c > 1 ? `${label}（${c} 支裝置）` : label));
}
