import { crewOf, seatState } from './loading';
// 「確認出發」等改變真實狀態的動作（規格書 6.4），以純函式實作便於測試。
import type { CrewMix, HospitalRuntime, LogEntry, Patient, Settings, Vehicle, VehicleStatus } from '../types';
import { HOSPITAL_BY_ID } from '../data/hospitals';
import type { CombinedRules } from './rules';
import { vehicleNeedsDecon, type Suggestion } from './plan';

export interface DomainState {
  patients: Patient[];
  vehicles: Vehicle[];
  runtime: Record<string, HospitalRuntime>;
  log: LogEntry[];
}

export function fmtClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 車上目前的人力組成（出發時存進這一趟） */
const crewMix = (v: Vehicle): CrewMix => ({ emtp: v.emtp ?? 0, emt2: v.emt2 ?? 0, aux: v.aux ?? 0, ...(v.unk ? { unk: v.unk } : {}) });

export function confirmDispatch(
  s: DomainState,
  sug: Suggestion,
  now: number,
  settings: Settings,
  rules: CombinedRules,
): DomainState {
  const h = HOSPITAL_BY_ID[sug.hospitalId];
  const vehicle = s.vehicles.find((v) => v.id === sug.vehicleId);
  if (!h || !vehicle) return s;
  const ids = new Set(sug.patientIds);
  const totalMin = settings.loadMin + sug.goMin + settings.handoverMin + sug.backMin;
  const contaminate = vehicleNeedsDecon(rules, settings);

  const patients = s.patients.map((p) =>
    ids.has(p.id)
      ? {
          ...p,
          status: 'sent' as const,
          hospitalId: h.id,
          vehicleId: vehicle.id,
          sentAt: now,
          arriveAt: now + (settings.loadMin + sug.goMin) * 60000,
          // 座位以出發當下的隨車人數計算
          crewAtSent: crewOf(vehicle),
          crewSent: crewMix(vehicle),
          history: [...p.history, { at: now, action: `確認出發：${vehicle.name} ➔ ${h.short}` }],
        }
      : p,
  );
  const rt = s.runtime[h.id];
  const used = { ...rt.used };
  for (const p of s.patients) if (ids.has(p.id) && p.color !== 'K') used[p.color as 'R' | 'Y' | 'G'] += 1;
  const runtime = { ...s.runtime, [h.id]: { ...rt, used } };
  const vehicles = s.vehicles.map((v) =>
    v.id === vehicle.id
      ? {
          ...v,
          status: 'transport' as const,
          // 留守車收尾出發即解除留守
          held: false,
          returnAt: now + totalMin * 60000,
          outAt: now,
          trips: v.trips + 1,
          lastHospitalId: h.id,
          standbySince: undefined,
          contaminated: v.contaminated || contaminate,
        }
      : v,
  );
  const labels = s.patients.filter((p) => ids.has(p.id)).map((p) => p.label).join('、');
  const log = [
    ...s.log,
    {
      at: now,
      text: `派車 ${fmtClock(now)}：${vehicle.name}（第${vehicle.trips + 1}趟）載 ${labels} ➔ ${h.short}｜預估抵院 ${fmtClock(
        now + (settings.loadMin + sug.goMin) * 60000,
      )}、返場 ${fmtClock(now + totalMin * 60000)}${contaminate ? '｜返場後待除污' : ''}`,
    },
  ];
  return { patients, vehicles, runtime, log };
}

/** 變更車輛狀態。標示返場/待命時，若車輛已污染則自動轉為待除污。 */
export function setVehicleStatus(
  s: DomainState,
  vehicleId: string,
  status: VehicleStatus,
  now: number,
  holdFirst = false,
): DomainState {
  const v = s.vehicles.find((x) => x.id === vehicleId);
  if (!v) return s;
  let next: VehicleStatus = status;
  let contaminated = v.contaminated;
  let text = '';
  if (status === 'standby' && v.status === 'decon') {
    contaminated = false;
    text = `${v.name} 除污完成，現場待命`;
  } else if (status === 'standby' && v.contaminated) {
    next = 'decon';
    text = `${v.name} 返場，待除污`;
  } else {
    text = `${v.held && status === 'offline' ? '⚠ 留守車離線，請指定新的留守車：' : ''}${v.name} 狀態 → ${
      { enroute: '趕赴中', standby: '現場待命', transport: '運送中', decon: '待除污', offline: '離線' }[status]
    }`;
  }
  // 第 1 輛到場車留守（協助檢傷與指揮，直到指揮權轉移）
  const hold = holdFirst && next === 'standby' && v.status === 'enroute' && !s.vehicles.some((x) => x.wasHeld);
  if (hold) text = `${v.name} 第 1 輛到場：留守現場（指揮、協助檢傷）`;
  const vehicles = s.vehicles.map((x) =>
    x.id === vehicleId
      ? {
          ...x,
          status: next,
          contaminated,
          // 離線的車不可能還在現場留守
          ...(next === 'offline' && x.held ? { held: false } : {}),
          returnAt: next === 'transport' ? x.returnAt : undefined,
          outAt: next === 'transport' ? x.outAt : undefined,
          // 進入待命（到場、返場、除污完成、恢復）時記下待命起點；已在待命者不重設
          standbySince: next === 'standby' ? (x.status === 'standby' ? (x.standbySince ?? now) : now) : undefined,
          ...(hold ? { held: true, wasHeld: true } : {}),
        }
      : x,
  );
  return { ...s, vehicles, log: [...s.log, { at: now, text }] };
}

/** 加入化災後：已送出、未除污且送往無除污能力醫院者（規格 5.4） */
export function hazmatNotifyList(patients: Patient[], runtime: Record<string, HospitalRuntime>) {
  const byHospital: Record<string, string[]> = {};
  for (const p of patients) {
    if (p.status !== 'sent' || !p.hospitalId) continue;
    if (p.tags.includes('decontaminated')) continue;
    if (runtime[p.hospitalId]?.decon) continue;
    (byHospital[p.hospitalId] ??= []).push(p.label);
  }
  return Object.entries(byHospital).map(([hospitalId, labels]) => ({ hospitalId, labels }));
}

/** 綠傷由勤務車載走（不佔救護車）；hospitalId 為空表示載離現場未定醫院 */
export function dutyTransport(
  s: DomainState,
  patientId: string,
  hospitalId: string | undefined,
  goMin: number,
  now: number,
  how = '勤務車',
): DomainState {
  const p = s.patients.find((x) => x.id === patientId);
  if (!p || p.status !== 'waiting') return s;
  const h = hospitalId ? HOSPITAL_BY_ID[hospitalId] : undefined;
  const patients = s.patients.map((x) =>
    x.id === patientId
      ? {
          ...x,
          status: 'sent' as const,
          byDuty: true,
          byKind: how,
          hospitalId: h?.id,
          sentAt: now,
          arriveAt: h ? now + goMin * 60000 : undefined,
          history: [...x.history, { at: now, action: `${how}${h ? ` ➔ ${h.short}` : ''}` }],
        }
      : x,
  );
  let runtime = s.runtime;
  if (h && p.color !== 'K') {
    const rt = s.runtime[h.id];
    const c = p.color as 'R' | 'Y' | 'G';
    runtime = { ...s.runtime, [h.id]: { ...rt, used: { ...rt.used, [c]: rt.used[c] + 1 } } };
  }
  return { ...s, patients, runtime, log: [...s.log, { at: now, text: `${p.label} ${how}${h ? ` ➔ ${h.short}` : ''}` }] };
}

/** 傷患自行離開／恢復待送 */
export function setLeft(s: DomainState, patientId: string, left: boolean, now: number): DomainState {
  const p = s.patients.find((x) => x.id === patientId);
  if (!p) return s;
  if (left ? p.status !== 'waiting' : p.status !== 'left') return s;
  const text = left ? '自行離開' : '恢復待送';
  return {
    ...s,
    patients: s.patients.map((x) =>
      x.id === patientId
        ? { ...x, status: left ? ('left' as const) : ('waiting' as const), history: [...x.history, { at: now, action: text }] }
        : x,
    ),
    log: [...s.log, { at: now, text: `${p.label} ${text}` }],
  };
}

/** 受困／脫困：受困中不可派車；脫困時記錄時間 */
export function setTrapped(s: DomainState, patientId: string, trapped: boolean, now: number): DomainState {
  const p = s.patients.find((x) => x.id === patientId);
  if (!p || !!p.trapped === trapped) return s;
  const text = trapped ? '受困中' : `已脫困 ${fmtClock(now)}`;
  return {
    ...s,
    patients: s.patients.map((x) =>
      x.id === patientId
        ? {
            ...x,
            trapped,
            extricatedAt: trapped ? undefined : now,
            history: [...x.history, { at: now, action: text }],
          }
        : x,
    ),
    log: [...s.log, { at: now, text: `${p.label} ${text}` }],
  };
}

/** 黑牌移交（記錄對象與時間，預設警方）／改回待移交 */
export function setPolice(s: DomainState, patientId: string, handed: boolean, now: number, to = '警方'): DomainState {
  const p = s.patients.find((x) => x.id === patientId);
  if (!p || p.color !== 'K') return s;
  if (!handed && !p.policeAt) return s;
  if (handed && p.policeAt && p.handoverTo === to) return s;
  const text = handed ? `已移交${to} ${fmtClock(now)}` : '改回待移交';
  return {
    ...s,
    patients: s.patients.map((x) =>
      x.id === patientId
        ? { ...x, policeAt: handed ? now : undefined, handoverTo: handed ? to : undefined, history: [...x.history, { at: now, action: text }] }
        : x,
    ),
    log: [...s.log, { at: now, text: `${p.label} ${text}` }],
  };
}

/** 黑牌死亡確認（由權責人員確認後記錄） */
export function setDeathConfirmed(s: DomainState, patientId: string, confirmed: boolean, now: number): DomainState {
  const p = s.patients.find((x) => x.id === patientId);
  if (!p || p.color !== 'K' || !!p.deathConfirmed === confirmed) return s;
  const text = confirmed ? `死亡確認：已由權責人員確認 ${fmtClock(now)}` : '死亡確認：改為未確認';
  return {
    ...s,
    patients: s.patients.map((x) => (x.id === patientId ? { ...x, deathConfirmed: confirmed, history: [...x.history, { at: now, action: text }] } : x)),
    log: [...s.log, { at: now, text: `${p.label} ${text}` }],
  };
}

/** 再評估：記錄時間（病人紀錄與案件經過） */
export function markReassessed(s: DomainState, patientId: string, now: number): DomainState {
  const p = s.patients.find((x) => x.id === patientId);
  if (!p || p.status !== 'waiting') return s;
  const text = `再評估 ${fmtClock(now)}`;
  return {
    ...s,
    patients: s.patients.map((x) => (x.id === patientId ? { ...x, reassessedAt: now, history: [...x.history, { at: now, action: text }] } : x)),
    log: [...s.log, { at: now, text: `${p.label} ${text}` }],
  };
}

/** 由病人資料重算各院已送牌數（同步衝突或更正車趟後，避免多算） */
export function deriveUsed(runtime: Record<string, HospitalRuntime>, patients: Patient[]): Record<string, HospitalRuntime> {
  const count: Record<string, { R: number; Y: number; G: number }> = {};
  for (const p of patients) {
    if (p.status !== 'sent' || !p.hospitalId || p.color === 'K') continue;
    const c = (count[p.hospitalId] ??= { R: 0, Y: 0, G: 0 });
    c[p.color as 'R' | 'Y' | 'G'] += 1;
  }
  let changed = false;
  const out: Record<string, HospitalRuntime> = { ...runtime };
  for (const [hid, rt] of Object.entries(runtime)) {
    const c = count[hid] ?? { R: 0, Y: 0, G: 0 };
    if (rt.used.R !== c.R || rt.used.Y !== c.Y || rt.used.G !== c.G) {
      out[hid] = { ...rt, used: c };
      changed = true;
    }
  }
  return changed ? out : runtime;
}

/** 這台車有沒有出過車 */
export function hasTrips(patients: Patient[], vehicleId: string): boolean {
  return patients.some((p) => p.vehicleId === vehicleId);
}

/** 這台車最近一趟的出發時間（沒有出過車＝0） */
export function lastTripAt(patients: Patient[], vehicleId: string): number {
  return Math.max(0, ...patients.filter((p) => p.status === 'sent' && p.vehicleId === vehicleId).map((p) => p.sentAt ?? 0));
}

/** 撤銷一趟所需的紀錄：只記「哪幾位、哪個時間出發」與車輛出發前的狀態 */
export interface UndoTrip {
  label: string;
  ids: string[];
  sentAt: number;
  /** 出發前的車輛狀態（其他車輛載走則沒有） */
  car?: Pick<Vehicle, 'id' | 'held' | 'standbySince' | 'contaminated' | 'lastHospitalId'>;
}

/** 傷患回到待送：清掉這一趟的車、醫院、時間與標記，其他資料（註解、拍拍尺、傷勢…）不動 */
function backToWaiting(p: Patient, now: number, action: string): Patient {
  const {
    vehicleId: _v, hospitalId: _h, sentAt: _s, arriveAt: _a, crewAtSent: _c, crewSent: _m, etaSource: _e, sharedAt: _sh, corrected: _co, byDuty: _d, byKind: _k, ...rest
  } = p;
  return { ...rest, status: 'waiting', history: [...p.history, { at: now, action }] };
}

/**
 * 撤銷派車：只把「這一趟」的傷患和車輛退回來。
 * 派車之後新登錄的傷患、車輛、註解、其他車趟，以及別人同步進來的修改都保留。
 */
export function undoTrip(s: DomainState, u: UndoTrip, now: number): DomainState {
  const ids = new Set(u.ids);
  // 出發時間不同＝已被別人改派，不是同一趟
  const ps = s.patients.filter((p) => ids.has(p.id) && p.status === 'sent' && p.sentAt === u.sentAt);
  if (!ps.length) return { ...s, log: [...s.log, { at: now, text: `撤銷派車：${u.label}（這一趟已經不在，沒有變更）` }] };
  // 更正過車輛的，退回的是目前這台
  const vid = ps[0].vehicleId;
  const current = !!vid && lastTripAt(s.patients, vid) === u.sentAt;
  const back = new Set(ps.map((p) => p.id));
  const patients = s.patients.map((p) => (back.has(p.id) ? backToWaiting(p, now, '撤銷派車') : p));
  const vehicles = s.vehicles.map((v) => {
    if (v.id !== vid) return v;
    const trips = Math.max(0, v.trips - 1);
    // 已經返場或又出了別趟：只少算這一趟，不動目前狀態
    if (!current || v.status !== 'transport') return { ...v, trips };
    const was = u.car?.id === v.id ? u.car : undefined;
    return { ...v, trips, status: 'standby' as const, returnAt: undefined, outAt: undefined, held: was?.held ?? false, standbySince: was?.standbySince ?? now, contaminated: was ? was.contaminated : v.contaminated, lastHospitalId: was ? was.lastHospitalId : v.lastHospitalId };
  });
  return { patients, vehicles, runtime: deriveUsed(s.runtime, patients), log: [...s.log, { at: now, text: `撤銷派車：${ps.map((p) => p.label).join('、')}` }] };
}

/**
 * 更正車趟（R3）：改送醫院或改車，須有原因；病人紀錄與案件經過保留原內容。
 * 改車時：原車若仍在跑這一趟則改回現場待命；這一趟算起來還沒返場，新車才改為運送中。已跑完的舊車趟只改紀錄與趟數。
 */
export function correctTrip(
  s: DomainState,
  patientIds: string[],
  change: { hospitalId?: string; vehicleId?: string; arriveAt?: number; returnAt?: number },
  reason: string,
  now: number,
): DomainState {
  const ps = s.patients.filter((p) => patientIds.includes(p.id) && p.status === 'sent');
  if (!ps.length || !reason.trim()) return s;
  const p0 = ps[0];
  const oldV = p0.vehicleId ? s.vehicles.find((v) => v.id === p0.vehicleId) : undefined;
  const newV = change.vehicleId ? s.vehicles.find((v) => v.id === change.vehicleId) : oldV;
  const oldH = p0.hospitalId ? HOSPITAL_BY_ID[p0.hospitalId]?.short ?? '未定' : '未定';
  const newHid = change.hospitalId ?? p0.hospitalId;
  const newH = newHid ? HOSPITAL_BY_ID[newHid]?.short ?? '未定' : '未定';
  const vName = (v?: Vehicle) => v?.name ?? (p0.byDuty ? p0.byKind ?? '勤務車' : '—');
  if (newHid === p0.hospitalId && newV?.id === oldV?.id) return s;
  // 改車後連同隨車人員超過 6 人：不可能是這台車載的
  if (newV && newV.id !== oldV?.id && seatState(ps.length, crewOf(newV)) === 'over') return s;
  const text = `更正車趟：${ps.map((p) => p.label).join('、')} ${vName(oldV)} ➔ ${oldH} 改為 ${vName(newV)} ➔ ${newH}｜原因：${reason.trim()}`;
  const ids = new Set(ps.map((p) => p.id));
  const patients = s.patients.map((p) =>
    ids.has(p.id)
      ? {
          ...p,
          hospitalId: newHid,
          vehicleId: newV?.id ?? p.vehicleId,
          // 換車：隨車人力改為新車的
          ...(newV && newV.id !== oldV?.id ? { crewAtSent: crewOf(newV), crewSent: crewMix(newV) } : {}),
          arriveAt: change.arriveAt ?? p.arriveAt,
          // 醫院或車改了，先前分享的內容已不正確：改回未分享，提醒重新通報
          sharedAt: undefined,
          corrected: { at: now, from: `${vName(oldV)} ➔ ${oldH}`, reason: reason.trim() },
          history: [...p.history, { at: now, action: text }],
        }
      : p,
  );
  let vehicles = s.vehicles;
  if (oldV && newV && oldV.id !== newV.id) {
    const onThisTrip = oldV.status === 'transport' && lastTripAt(s.patients, oldV.id) === p0.sentAt;
    const back = change.returnAt ?? (onThisTrip ? oldV.returnAt : undefined);
    const stillOut = back !== undefined && back > now;
    vehicles = s.vehicles.map((v) => {
      if (v.id === oldV.id) {
        const trips = Math.max(0, v.trips - 1);
        return onThisTrip ? { ...v, status: 'standby' as const, returnAt: undefined, outAt: undefined, trips, standbySince: now } : { ...v, trips };
      }
      if (v.id === newV.id)
        return stillOut
          ? { ...v, status: 'transport' as const, returnAt: back, outAt: p0.sentAt, trips: v.trips + 1, lastHospitalId: newHid, standbySince: undefined }
          : // 舊的一趟早就跑完：待命時間從那趟返場後起算
            { ...v, trips: v.trips + 1, lastHospitalId: newHid, standbySince: v.status === 'standby' ? Math.max(v.standbySince ?? 0, back ?? now) : v.standbySince };
      return v;
    });
  } else if (newV && newHid !== p0.hospitalId) {
    vehicles = s.vehicles.map((v) =>
      v.id === newV.id ? { ...v, lastHospitalId: newHid, returnAt: v.status === 'transport' ? change.returnAt ?? v.returnAt : v.returnAt } : v,
    );
  }
  return { patients, vehicles, runtime: deriveUsed(s.runtime, patients), log: [...s.log, { at: now, text }] };
}
