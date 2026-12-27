// 三方合併：base＝上次同步時的內容、mine＝本機、theirs＝伺服器目前。
// 只把「本機改過的項目」寫進伺服器版本，兩人改同一位傷患（或同一台車）的不同項目時都保留。
import type { HospitalRuntime, Patient, Vehicle } from '../types';

type Obj = Record<string, unknown>;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);

export function changedKeys(base: object, mine: object): string[] {
  const x = base as Obj, y = mine as Obj;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !same(x[k], y[k]));
}

function put(out: Obj, k: string, v: unknown) {
  if (v === undefined) delete out[k];
  else out[k] = v;
}

/** 物件逐鍵合併；有 id 的陣列（如現場協助人員）逐筆合併；其他以本機為準 */
export function mergeValue(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out: Obj = { ...theirs };
    for (const k of changedKeys(b, mine)) put(out, k, mine[k]);
    return out;
  }
  const ids = (x: unknown): x is { id: string }[] => Array.isArray(x) && x.every((i) => isObj(i) && typeof i.id === 'string');
  if (ids(mine) && ids(theirs) && (mine.length || theirs.length)) {
    const b = new Map((ids(base) ? base : []).map((x) => [x.id, x]));
    const m = new Map(mine.map((x) => [x.id, x]));
    const out = theirs.filter((x) => !(b.has(x.id) && !m.has(x.id))).map((x) => (m.has(x.id) && !same(b.get(x.id), m.get(x.id)) ? m.get(x.id)! : x));
    for (const x of mine) if (!b.has(x.id) && !out.some((o) => o.id === x.id)) out.push(x);
    return out;
  }
  return mine;
}

/** 一趟車的核心欄位：一起變、一起合併 */
const TRIP = ['status', 'vehicleId', 'hospitalId', 'sentAt', 'byDuty', 'byKind', 'crewAtSent', 'crewSent', 'corrected'] as const;
/** 跟著這一趟的附屬欄位：只有還是同一趟時才套用 */
const TRIP_EXTRA = ['arriveAt', 'etaSource', 'sharedAt'] as const;
/** 檢傷代碼：一起變 */
const LABEL = ['color', 'num', 'redClass', 'label', 'prevLabels'] as const;

export function sameTrip(a: Patient, b: Patient): boolean {
  return a.status === b.status && a.sentAt === b.sentAt && a.vehicleId === b.vehicleId && a.hospitalId === b.hospitalId;
}

export function mergePatient(base: Patient, mine: Patient, theirs: Patient): Patient {
  const b = base as unknown as Obj, m = mine as unknown as Obj;
  const out = { ...theirs } as unknown as Obj;
  const ch = new Set(changedKeys(base, mine));
  const special = new Set<string>([...TRIP, ...TRIP_EXTRA, ...LABEL, 'history', 'personal']);
  for (const k of ch) if (!special.has(k)) put(out, k, m[k]);
  if (LABEL.some((k) => ch.has(k))) for (const k of LABEL) put(out, k, m[k]);
  // 別人已經派出的，不會被本機的「自行離開」等修改拉回來
  const theyDispatched = theirs.status === 'sent' && base.status !== 'sent' && mine.status !== 'sent';
  const tripMine = TRIP.some((k) => ch.has(k)) && !theyDispatched;
  if (tripMine) for (const k of [...TRIP, ...TRIP_EXTRA]) put(out, k, m[k]);
  else if (sameTrip(mine, out as unknown as Patient)) for (const k of TRIP_EXTRA) if (ch.has(k)) put(out, k, m[k]);
  if (ch.has('personal')) put(out, 'personal', mergeValue(b.personal, m.personal, theirs.personal ?? {}));
  if (ch.has('history')) {
    const key = (h: { at: number; action: string }) => `${h.at}|${h.action}`;
    const had = new Set(theirs.history.map(key));
    out.history = [...theirs.history, ...mine.history.filter((h) => !had.has(key(h)))].sort((x, y) => x.at - y.at);
  }
  // 已經送出的不會是受困中（一人標受困、另一人同時派車）
  if (out.status === 'sent' && out.trapped) out.trapped = false;
  return out as unknown as Patient;
}

/** 車輛動態：一起變、一起合併（趟數由傷患資料重算） */
const MOVE = ['status', 'returnAt', 'outAt', 'standbySince', 'held', 'wasHeld', 'lastHospitalId', 'contaminated'] as const;

export function mergeVehicle(base: Vehicle, mine: Vehicle, theirs: Vehicle): Vehicle {
  const m = mine as unknown as Obj;
  const out = { ...theirs } as unknown as Obj;
  const ch = new Set(changedKeys(base, mine));
  for (const k of ch) if (!(MOVE as readonly string[]).includes(k)) put(out, k, m[k]);
  if (MOVE.some((k) => ch.has(k))) for (const k of MOVE) put(out, k, m[k]);
  return out as unknown as Vehicle;
}

export function mergeRuntime(base: HospitalRuntime, mine: HospitalRuntime, theirs: HospitalRuntime): HospitalRuntime {
  const out = mergeValue(base, mine, theirs) as HospitalRuntime;
  return { ...out, selfPresented: mergeValue(base.selfPresented, mine.selfPresented, theirs.selfPresented) as HospitalRuntime['selfPresented'] };
}

/** 派車被退回時：這一趟的欄位還原成同步前（原本沒有就是待送），其他修改保留 */
export function dropTrip(mine: Patient, base?: Patient | null): Patient {
  const out = { ...mine } as unknown as Obj;
  for (const k of [...TRIP, ...TRIP_EXTRA]) put(out, k, (base as unknown as Obj | undefined)?.[k]);
  if (!base) out.status = 'waiting';
  return out as unknown as Patient;
}
export function dropMove(mine: Vehicle, base?: Vehicle | null): Vehicle {
  const out = { ...mine } as unknown as Obj;
  for (const k of MOVE) put(out, k, (base as unknown as Obj | undefined)?.[k]);
  if (!base) Object.assign(out, { status: 'standby', standbySince: mine.addedAt, wasHeld: mine.wasHeld });
  return out as unknown as Vehicle;
}

/**
 * 車輛和傷患對齊（合併後各裝置算法一致）：趟數由傷患資料重算；
 * 這一趟已被撤銷的車改回待命；有新的一趟、狀態卻停在出發前的車改為運送中。
 */
export function alignVehicles(vehicles: Vehicle[], patients: Patient[], opt: { loadMin: number; handoverMin: number }): Vehicle[] {
  const trips = new Map<string, Map<number, Patient>>();
  for (const p of patients) {
    if (p.status !== 'sent' || !p.vehicleId || !p.sentAt) continue;
    if (!trips.has(p.vehicleId)) trips.set(p.vehicleId, new Map());
    trips.get(p.vehicleId)!.set(p.sentAt, p);
  }
  let changed = false;
  const out = vehicles.map((v) => {
    const mine = trips.get(v.id) ?? new Map<number, Patient>();
    const last = Math.max(0, ...mine.keys());
    const goOut = (): Partial<Vehicle> => {
      const p = mine.get(last)!;
      const arrive = p.arriveAt ?? last + 30 * 60000;
      return { status: 'transport', outAt: last, held: false, standbySince: undefined, lastHospitalId: p.hospitalId, returnAt: arrive + opt.handoverMin * 60000 + Math.max(60000, arrive - last - opt.loadMin * 60000) };
    };
    let fix: Partial<Vehicle> = {};
    if (v.status === 'transport' && (v.outAt !== undefined ? !mine.has(v.outAt) : !mine.size))
      fix = last > (v.outAt ?? 0) ? goOut() : { status: 'standby', returnAt: undefined, outAt: undefined, standbySince: v.outAt ?? v.addedAt };
    else if (v.status === 'standby' && last > (v.standbySince ?? v.addedAt)) fix = goOut();
    if (v.trips !== mine.size) fix.trips = mine.size;
    if (!Object.keys(fix).length) return v;
    changed = true;
    return { ...v, ...fix };
  });
  return changed ? out : vehicles;
}
