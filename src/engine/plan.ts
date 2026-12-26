// 分配演算引擎（規格書「六」）：時間模擬，只產出「建議」，不改變真實狀態。
import { hospitalInfoState } from '../types';
import type {
  Cap,
  Hospital,
  HospitalRuntime,
  Patient,
  Settings,
  TransportColor,
  TravelEntry,
  Vehicle,
} from '../types';
import { RED_CLASS_ORDER, holdUnlocked } from '../types';
import { MAX_PATIENTS_PER_CAR } from './loading';
import { ambulanceSpeed, timeFactor } from '../travel/traffic';
import { bonusApplies, missingRequirements, type CombinedRules } from './rules';
import { WEIGHTS, type FitClass } from './weights';

export interface PlanInput {
  now: number;
  patients: Patient[];
  vehicles: Vehicle[];
  hospitals: Hospital[];
  runtime: Record<string, HospitalRuntime>;
  travel: Record<string, TravelEntry>;
  settings: Settings;
  rules: CombinedRules;
  /** 事發轄區（在地常送醫院用） */
  area?: string;
  /** 指定病人時只回傳醫院排序（後送官自選病人與車輛，系統建議醫院） */
  rankFor?: string[];
}

export interface RankedHospital {
  hospitalId: string;
  score: number;
  goMin: number;
  backMin: number;
  /** 縣市內、級別適合（第一層） */
  preferred: boolean;
  /** 剩餘量能足夠 */
  fits: boolean;
  /** 推薦原因（級別、最近、在地常送、跨縣市、負荷） */
  reasons: string[];
}

export type WarningKind =
  | 'diverted' // 滿載轉向
  | 'longHaul' // 長程後送
  | 'crossCounty' // 跨縣市
  | 'hazmatHospital'; // 化災責任醫院

export interface Warning {
  kind: WarningKind;
  text: string;
}

export interface Suggestion {
  key: string;
  color: TransportColor;
  patientIds: string[];
  vehicleId: string;
  tripNo: number; // 第 N 趟（含已完成趟次）
  hospitalId: string;
  idealHospitalId: string;
  availableMin: number; // 車輛可用（距今分鐘）
  departMin: number;
  arriveMin: number;
  returnMin: number;
  goMin: number;
  backMin: number;
  score: number;
  confirmable: boolean;
  /** 車輛應已到場但狀態尚未改為待命 */
  needsArrivalMark: boolean;
  warnings: Warning[];
}

export type UnassignedReason = 'noVehicle' | 'noCapacity' | 'needsDecon' | 'trapped';

export interface Unassigned {
  patientIds: string[];
  color: TransportColor;
  reason: UnassignedReason;
  detail: string;
}

export interface Plan {
  suggestions: Suggestion[];
  unassigned: Unassigned[];
  /** 預計第 1 輛到場、到場後留守的車 */
  pendingHoldId: string | null;
  /** rankFor 時的醫院建議排序（最適合在前） */
  ranking?: RankedHospital[];
  /** 被保留（不可抽調）的車 */
  reservedVehicleIds: string[];
  availableNow: number;
  clearMin: number | null; // 預估現場清空（最後一位出發）距今分鐘
  needReinforcement: boolean;
  /** 模擬量能（真實已用 + 建議中） */
  simulatedUse: Record<string, Cap>;
}

// ---------- 計分 ----------

export function capacityOf(h: Hospital, rt: HospitalRuntime | undefined, night: boolean): Cap {
  if (rt?.capacityOverride) return rt.capacityOverride;
  return night && h.capacityNight ? h.capacityNight : h.capacity;
}

/** 實際使用的上限：未啟用收治上限時不限（僅保留「不收此色」＝0 的能力限制） */
export function effectiveCap(h: Hospital, rt: HospitalRuntime | undefined, settings: Settings): Cap {
  const cap = capacityOf(h, rt, settings.nightMode);
  if (settings.useCapacity) return cap;
  const base = settings.nightMode && h.capacityNight ? h.capacityNight : h.capacity;
  const open = (c: TransportColor) => (base[c] > 0 || cap[c] > 0 ? 999 : 0);
  return { R: open('R'), Y: open('Y'), G: open('G') };
}

export function fitClass(h: Hospital, color: TransportColor, trauma: boolean): FitClass {
  if (color === 'R' && trauma) {
    if (h.level === 'heavy') return 'heavy';
    if (h.traumaLevel === 'heavy') return WEIGHTS.redTraumaUsesTraumaLevel ? 'heavy' : 'mediumTraumaHeavy';
    if (h.traumaLevel === 'medium') return 'medium';
    return h.level === 'medium' ? 'medium' : 'general';
  }
  if (h.level === 'heavy') return 'heavy';
  if (h.level === 'medium') return trauma && h.traumaLevel === 'heavy' ? 'mediumTraumaHeavy' : 'medium';
  return 'general';
}

export function fitScore(h: Hospital, color: TransportColor, trauma: boolean): number {
  const cls = fitClass(h, color, trauma);
  if (color === 'Y' && cls === 'general' && trauma && h.traumaLevel === 'medium') {
    return WEIGHTS.yellowGeneralTraumaMedium;
  }
  return WEIGHTS.fit[color][cls];
}

/** 特殊加分：事件規則包與燒傷取最大值（不相加）；兒童、孕婦另計 */
export function specialBonus(
  h: Hospital,
  color: TransportColor,
  tags: string[],
  rules: CombinedRules,
): number {
  let maxPool = 0;
  for (const r of rules.bonuses) {
    if (bonusApplies(r, color, tags, h)) maxPool = Math.max(maxPool, r.value);
  }
  if (tags.includes('burn') && h.tags.includes('burn')) maxPool = Math.max(maxPool, WEIGHTS.burnTag);
  let extra = 0;
  if (tags.includes('peds')) {
    if (rules.trauma) {
      // 兒童創傷送創傷醫院（外傷重度級），不因兒科標籤加分；兒科醫院只看兒童內科
      if (h.traumaLevel === 'heavy') extra += WEIGHTS.pedsTrauma;
    } else if (h.tags.includes('peds')) extra += WEIGHTS.pedsTag;
    else if (h.level === 'heavy') extra += WEIGHTS.pedsHeavyNoTag;
  }
  if (tags.includes('pregnant')) {
    if (h.level === 'heavy') extra += WEIGHTS.pregnantHeavy;
    if (h.tags.includes('obstetric')) extra += WEIGHTS.pregnantObstetric;
  }
  return maxPool + extra;
}

export interface EffectiveTravel {
  /** 這台車到醫院（分） */
  go: number;
  /** 回程（分） */
  back: number;
  /** 一般行車時間（分）：醫院之間比較遠近用，不受車速設定影響 */
  road: number;
}

/** 車程：一般行車時間 ÷ 車速倍數 ＋ 人工修正。speed 預設為救護車；勤務車、巴士等一般車輛傳 1 */
export function effectiveTravel(
  t: TravelEntry | undefined,
  rt: HospitalRuntime | undefined,
  settings: Settings,
  speed = ambulanceSpeed(settings),
): EffectiveTravel | null {
  if (!t) return null;
  // 離線：依當下時段或手動倍率；即時：已含路況
  const factor = t.source === 'online' ? 1 : timeFactor(new Date(), settings.trafficAuto ? 0 : settings.trafficFactor);
  const adj = rt?.travelAdjustMin ?? 0;
  return {
    go: Math.max(1, (t.go * factor) / speed + adj),
    back: Math.max(1, (t.back * factor) / speed + adj),
    road: Math.max(1, t.go * factor + adj),
  };
}

/** 化災時車輛每趟後是否需除污（預設否，可在設定開啟） */
export function vehicleNeedsDecon(rules: CombinedRules, settings: Settings): boolean {
  return rules.vehicleAfterTransport === 'decon' && settings.hazmatVehicleDecon;
}

// ---------- 車輛可用時間 ----------

export function vehicleAvailableMin(v: Vehicle, now: number): number | null {
  switch (v.status) {
    case 'standby':
      return 0;
    case 'enroute': {
      const elapsed = (now - v.addedAt) / 60000;
      return Math.max(0, (v.etaToSceneMin ?? 15) - elapsed);
    }
    case 'transport':
      // 化災：返場後須除污，模擬中不再可用
      if (v.contaminated) return null;
      return Math.max(0, ((v.returnAt ?? now) - now) / 60000);
    default:
      return null;
  }
}

// ---------- 主流程 ----------

interface Job {
  /** 主要顏色（決定醫院級別與計分） */
  color: TransportColor;
  patients: Patient[];
  tags: string[];
  /** 各色人數（量能檢查用） */
  need: Cap;
}

function makeJob(color: TransportColor, ps: Patient[]): Job {
  const need = { R: 0, Y: 0, G: 0 };
  for (const p of ps) need[p.color as TransportColor] += 1;
  return { color, patients: ps, tags: Array.from(new Set(ps.flatMap((p) => p.tags))), need };
}

interface SimVehicle {
  v: Vehicle;
  avail: number;
  trips: number;
  simTrips: number;
}

const COLOR_ORDER: Record<string, number> = { R: 0, Y: 1, G: 2 };

export function computePlan(input: PlanInput): Plan {
  const { now, patients, vehicles, hospitals, runtime, travel, settings, rules, area } = input;
  const areaRules = (area && WEIGHTS.areaPreferred[area]) || [];
  /** 在地常送醫院加分 */
  const areaBonus = (hid: string, c: TransportColor) =>
    Math.max(
      0,
      ...areaRules
        .filter((r) => r.hospitals.includes(hid) && (!r.colors || r.colors.includes(c)))
        .map((r) => r.bonus?.[c] ?? WEIGHTS.areaPreferredBonus[c]),
    );
  const deconAfter = vehicleNeedsDecon(rules, settings);
  /** 紅傷可收（外傷能力中度以上） */
  const redEligible = (h: Hospital) => fitClass(h, 'R', rules.trauma) !== 'general';
  const redHeavy = (h: Hospital) => {
    const cls = fitClass(h, 'R', rules.trauma);
    return cls === 'heavy' || cls === 'mediumTraumaHeavy';
  };
  /** 最近的紅傷可收醫院（一般行車時間；開放、有紅傷量能） */
  const minRedGo = Math.min(
    Infinity,
    ...hospitals
      .filter((h) => redEligible(h) && !runtime[h.id]?.bypass && effectiveCap(h, runtime[h.id], settings).R > 0)
      .map((h) => effectiveTravel(travel[h.id], runtime[h.id], settings)?.road ?? Infinity),
  );
  /** 重度級且車程在最近適合醫院 +10 分內 */
  const heavyNear = (h: Hospital, road: number) => redHeavy(h) && road <= minRedGo + WEIGHTS.redHeavyWithinMin;

  // 1. 待送、非黑色，依紅→黃→綠、建立順序
  const waiting = patients
    .filter((p) => p.status === 'waiting' && p.color !== 'K')
    .sort(
      (a, b) =>
        COLOR_ORDER[a.color] - COLOR_ORDER[b.color] ||
        // 同色中，已回報「處置完成、可後送」者優先
        Number(!a.readyAt) - Number(!b.readyAt) ||
        (a.color === 'R' ? (RED_CLASS_ORDER[a.redClass ?? ''] ?? 4) - (RED_CLASS_ORDER[b.redClass ?? ''] ?? 4) : 0) ||
        a.seq - b.seq,
    );

  const unassigned: Unassigned[] = [];

  // 2. dispatchRequires 未滿足 → 待處置
  const dispatchable: Patient[] = [];
  for (const p of waiting) {
    if (p.trapped) {
      unassigned.push({ patientIds: [p.id], color: p.color as TransportColor, reason: 'trapped', detail: '受困中，脫困後才可派車' });
      continue;
    }
    const miss = missingRequirements(p, rules);
    if (miss.length) {
      unassigned.push({
        patientIds: [p.id],
        color: p.color as TransportColor,
        reason: 'needsDecon',
        detail: miss.includes('decontaminated') ? '未除污，不可派車' : `缺少：${miss.join('、')}`,
      });
    } else dispatchable.push(p);
  }

  // 3. 組車：紅傷單獨；黃傷併載一位綠傷；其餘綠傷依每車人數分組
  const jobs: Job[] = [];
  const greens = dispatchable.filter((p) => p.color === 'G');
  // 兩人一車效率較高：紅傷可加 1 名綠傷、黃傷可加 1 名綠傷；紅黃不同車；一車最多 3 名
  for (const p of dispatchable) {
    if (p.color === 'R') {
      const g = settings.redPlusGreen ? greens.shift() : undefined;
      jobs.push(makeJob('R', g ? [p, g] : [p]));
    } else if (p.color === 'Y') {
      const g = settings.yellowPlusGreen ? greens.shift() : undefined;
      jobs.push(makeJob('Y', g ? [p, g] : [p]));
    }
  }
  const perCar = Math.max(1, Math.min(MAX_PATIENTS_PER_CAR, settings.greensPerVehicle));
  for (let i = 0; i < greens.length; i += perCar) {
    jobs.push(makeJob('G', greens.slice(i, i + perCar)));
  }

  // 4. 車輛可用時間、保留車數
  let pool: SimVehicle[] = [];
  // 留守車：剩最後 2 位傷患時可派去收尾；其他車同時可用時優先派其他車
  const holdOpen = holdUnlocked(patients);
  for (const v of vehicles) {
    if (v.held && !holdOpen) continue; // 留守現場
    const a = vehicleAvailableMin(v, now);
    if (a !== null) pool.push({ v, avail: a, trips: v.trips, simTrips: 0 });
  }
  let pendingHoldId: string | null = null;
  // 尚未有車到場時，預計第 1 輛到場的車將留守，不排入派遣
  if (settings.firstVehicleHold && !vehicles.some((v) => v.wasHeld)) {
    const first = pool
      .filter((s) => s.v.status === 'enroute' || s.v.status === 'standby')
      .sort((a, b) => a.avail - b.avail)[0];
    if (first) {
      pool = pool.filter((s) => s !== first);
      pendingHoldId = first.v.id;
    }
  }
  const reservedVehicleIds: string[] = [];
  if (settings.reserveVehicles > 0) {
    // 保留最晚可用的縣內車輛（優先保留尚未投入的）
    const county = pool
      .filter((s) => s.v.source === 'county')
      .sort((a, b) => b.avail - a.avail || a.trips - b.trips);
    for (const s of county.slice(0, settings.reserveVehicles)) reservedVehicleIds.push(s.v.id);
    pool = pool.filter((s) => !reservedVehicleIds.includes(s.v.id));
  }
  const availableNow = pool.filter((s) => s.avail <= WEIGHTS.onSceneToleranceMin && s.v.status === 'standby').length;

  // 8. 模擬量能（深拷貝）
  const simUsed: Record<string, Cap> = {};
  for (const h of hospitals) {
    const rt = runtime[h.id];
    simUsed[h.id] = {
      R: (rt?.used.R ?? 0) + (rt?.selfPresented.R ?? 0),
      Y: (rt?.used.Y ?? 0) + (rt?.selfPresented.Y ?? 0),
      G: (rt?.used.G ?? 0) + (rt?.selfPresented.G ?? 0),
    };
  }

  // 各院到院紀錄（距今分鐘），用於分散送醫
  const arrivals: Record<string, { at: number; color: TransportColor; n: number }[]> = {};
  for (const p of patients) {
    if (p.status !== 'sent' || !p.hospitalId || p.color === 'K') continue;
    const at = p.arriveAt ?? (p.sentAt ?? now) + 20 * 60000;
    (arrivals[p.hospitalId] ??= []).push({ at: (at - now) / 60000, color: p.color as TransportColor, n: 1 });
  }
  const surgePenalty = (hid: string, color: TransportColor, at: number): number => {
    let pen = 0;
    for (const a of arrivals[hid] ?? []) {
      if (Math.abs(a.at - at) >= WEIGHTS.surgeWindowMin) continue;
      pen += a.n * (a.color === color ? WEIGHTS.surgeSameColor[color] : WEIGHTS.surgeOtherColor);
    }
    return pen;
  };

  /** ignoreLoad：不考慮量能與分散（用來找「理想首選」） */
  const scoreHospital = (h: Hospital, job: Job, { go, road }: EffectiveTravel, departMin: number, ignoreLoad = false): number => {
    const c = job.color;
    const cap = effectiveCap(h, runtime[h.id], settings)[c];
    const loadRatio = ignoreLoad ? 0 : cap > 0 ? Math.min(1, simUsed[h.id][c] / cap) : 1;
    // 紅傷：中度以上依車程就近，重度級在 +10 分內加分（D3）；不以縣市計分（D5）
    const fit = c === 'R' ? (redEligible(h) ? WEIGHTS.redEligibleFit : WEIGHTS.redGeneralFit) : fitScore(h, c, rules.trauma);
    let s =
      fit -
      WEIGHTS.travel[c] * road -
      WEIGHTS.loadPenalty * loadRatio +
      specialBonus(h, c, job.tags, rules) +
      areaBonus(h.id, c) +
      (c === 'R' && heavyNear(h, road) ? WEIGHTS.redHeavyBonus : 0);
    if (road >= settings.longHaulMin) s -= WEIGHTS.longHaul[c];
    if (!ignoreLoad) {
      s -= surgePenalty(h.id, c, departMin + go);
      // 累積收治與負荷回報（護理人力、情緒）
      const u = simUsed[h.id];
      s -= WEIGHTS.cumulative[c] * u[c] + WEIGHTS.cumulativeOther * (u.R + u.Y + u.G - u[c]);
      s -= WEIGHTS.strainPenalty[runtime[h.id]?.strain ?? 0] ?? 0;
    }
    return s;
  };

  /**
   * 第一層：級別適合此顏色的醫院（不分縣市，D5）。紅傷＝外傷能力中度以上；黃綠＝適配分 ≥ localTierMinFit；
   * 在地常送規則指定者、燒傷病人送燒傷中心也列入。第一層都無量能時才開放第二層（不適合級別）。
   */
  const inTier1 = (h: Hospital, job: Job) => {
    if (areaRules.some((r) => r.tier1 && r.hospitals.includes(h.id) && (!r.colors || r.colors.includes(job.color)))) return true;
    if (job.tags.includes('burn') && h.tags.includes('burn')) return true;
    if (job.color === 'R') return redEligible(h);
    return fitScore(h, job.color, rules.trauma) >= WEIGHTS.localTierMinFit;
  };

  /** 推薦原因（顯示在醫院按鈕上） */
  const reasonsFor = (h: Hospital, job: Job, { road }: EffectiveTravel): string[] => {
    const r: string[] = [];
    const cls = fitClass(h, job.color, rules.trauma);
    r.push(cls === 'heavy' ? '重度級' : cls === 'mediumTraumaHeavy' ? '外傷重度' : cls === 'medium' ? '中度' : '一般級');
    if (job.color === 'R') {
      if (!redEligible(h)) r.push('一般級不建議紅傷');
      else if (road <= minRedGo + 0.5) r.push('最近');
      else if (heavyNear(h, road)) r.push(`重度多 ${Math.max(1, Math.round((road - minRedGo) / ambulanceSpeed(settings)))}′ 內`);
    }
    if (areaBonus(h.id, job.color) > 0) r.push('在地常送');
    if (!WEIGHTS.localCounties.includes(h.county)) r.push('跨縣市');
    const strain = runtime[h.id]?.strain ?? 0;
    if (strain) r.push(strain === 2 ? '滿載' : '吃緊');
    if (runtime[h.id]?.travelAdjustMin) r.push('車程人工修正');
    const info = hospitalInfoState(runtime[h.id], now);
    if (info === 'ok') r.push('已聯絡確認');
    else if (info === 'stale') r.push('收治資訊過期');
    return r;
  };

  /** 各色剩餘量能是否足夠 */
  const fits = (h: Hospital, job: Job) => {
    const cap = effectiveCap(h, runtime[h.id], settings);
    return (['R', 'Y', 'G'] as TransportColor[]).every((c) => !job.need[c] || cap[c] - simUsed[h.id][c] >= job.need[c]);
  };

  const pick = (job: Job, respectCapacity: boolean, departMin: number) =>
    pickIn(job, respectCapacity, departMin, (h) => inTier1(h, job)) ?? pickIn(job, respectCapacity, departMin, () => true);

  const pickIn = (job: Job, respectCapacity: boolean, departMin: number, allow: (h: Hospital) => boolean) => {
    let best: { h: Hospital; score: number; go: number; back: number; road: number } | null = null;
    for (const h of hospitals) {
      if (!allow(h)) continue;
      const rt = runtime[h.id];
      if (rt?.bypass) continue;
      const tr = effectiveTravel(travel[h.id], rt, settings);
      if (!tr) continue;
      if (respectCapacity) {
        if (!fits(h, job)) continue;
      } else if (effectiveCap(h, rt, settings)[job.color] <= 0) continue;
      const score = scoreHospital(h, job, tr, departMin, !respectCapacity);
      if (!best || score > best.score) best = { h, score, ...tr };
    }
    return best;
  };

  // 後送官自選病人：只排序醫院
  if (input.rankFor) {
    const chosen = patients.filter((p) => input.rankFor!.includes(p.id) && p.color !== 'K');
    const ranking: RankedHospital[] = [];
    if (chosen.length) {
      const order = ['R', 'Y', 'G'] as TransportColor[];
      const main = order.find((c) => chosen.some((p) => p.color === c))!;
      const job = makeJob(main, chosen);
      for (const h of hospitals) {
        const rt = runtime[h.id];
        if (rt?.bypass) continue;
        const tr = effectiveTravel(travel[h.id], rt, settings);
        if (!tr) continue;
        if (effectiveCap(h, rt, settings)[main] <= 0) continue;
        ranking.push({
          hospitalId: h.id,
          score: scoreHospital(h, job, tr, settings.loadMin),
          goMin: tr.go,
          backMin: tr.back,
          preferred: inTier1(h, job),
          fits: fits(h, job),
          reasons: reasonsFor(h, job, tr),
        });
      }
      ranking.sort(
        (a, b) => Number(b.fits && b.preferred) - Number(a.fits && a.preferred) || Number(b.fits) - Number(a.fits) || b.score - a.score,
      );
    }
    return { pendingHoldId, suggestions: [], unassigned, reservedVehicleIds, availableNow, clearMin: null, needReinforcement: false, simulatedUse: simUsed, ranking };
  }

  const suggestions: Suggestion[] = [];
  let needReinforcement = false;

  for (const job of jobs) {
    const ids = job.patients.map((p) => p.id);
    if (pool.length === 0) {
      unassigned.push({ patientIds: ids, color: job.color, reason: 'noVehicle', detail: '無可用車輛' });
      if (job.color === 'R') needReinforcement = true;
      continue;
    }
    // 5. 最早可用的車；同時可用時待命最久者優先，再來趟次少者
    const since = (s: SimVehicle) => (s.simTrips === 0 && s.v.status === 'standby' ? (s.v.standbySince ?? s.v.addedAt) : Infinity);
    // 留守車收尾：排序時視為晚 heldLastResortMin 分（其他車在這段時間內可用就先派其他車），實際出發時間不變
    const rank = (x: SimVehicle) => x.avail + (x.v.held ? WEIGHTS.heldLastResortMin : 0);
    pool.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (since(a) === since(b) ? 0 : since(a) - since(b)) ||
        a.trips + a.simTrips - (b.trips + b.simTrips),
    );
    const sv = pool[0];
    // 7. 時間
    const departMin = sv.avail + settings.loadMin;
    const chosen = pick(job, true, departMin);
    if (!chosen) {
      unassigned.push({ patientIds: ids, color: job.color, reason: 'noCapacity', detail: '無可收治醫院（量能不足或關閉）' });
      continue;
    }
    const ideal = pick(job, false, departMin);
    const arriveMin = departMin + chosen.go;
    const returnMin = arriveMin + settings.handoverMin + chosen.back;

    const h = chosen.h;
    const warnings: Warning[] = [];
    if (ideal && ideal.h.id !== h.id && !fits(ideal.h, job)) {
      warnings.push({ kind: 'diverted', text: `滿載轉向（原首選 ${ideal.h.short}）` });
    }
    if (chosen.road >= settings.longHaulMin) {
      warnings.push({ kind: 'longHaul', text: `長程後送：車離場約 ${Math.round(returnMin - departMin)} 分` });
    }
    if (h.county !== '新竹縣' && h.county !== '新竹市') warnings.push({ kind: 'crossCounty', text: `跨縣市（${h.county}）` });
    if (rules.hazmat && h.tags.includes('hazmat')) warnings.push({ kind: 'hazmatHospital', text: '化災責任醫院' });

    const onScene = sv.simTrips === 0 && sv.avail <= WEIGHTS.onSceneToleranceMin;
    suggestions.push({
      key: `${ids.join('+')}@${sv.v.id}#${sv.trips + sv.simTrips}`,
      color: job.color,
      patientIds: ids,
      vehicleId: sv.v.id,
      tripNo: sv.trips + sv.simTrips + 1,
      hospitalId: h.id,
      idealHospitalId: ideal?.h.id ?? h.id,
      availableMin: sv.avail,
      departMin,
      arriveMin,
      returnMin,
      goMin: chosen.go,
      backMin: chosen.back,
      score: chosen.score,
      confirmable: onScene && sv.v.status === 'standby',
      needsArrivalMark: sv.simTrips === 0 && sv.v.status === 'enroute',
      warnings,
    });

    for (const c of ['R', 'Y', 'G'] as TransportColor[]) {
      if (!job.need[c]) continue;
      simUsed[h.id][c] += job.need[c];
      (arrivals[h.id] ??= []).push({ at: arriveMin, color: c, n: job.need[c] });
    }
    sv.simTrips += 1;
    if (deconAfter) {
      // 化災：車輛返場後需除污，模擬中不再派用
      pool = pool.filter((x) => x !== sv);
    } else {
      sv.avail = returnMin;
    }
  }

  const clearMin = suggestions.length ? Math.max(...suggestions.map((s) => s.departMin)) : null;

  return {
    pendingHoldId,
    suggestions,
    unassigned,
    reservedVehicleIds,
    availableNow,
    clearMin,
    needReinforcement,
    simulatedUse: simUsed,
  };
}

/** 是否屬於「優先顯示」：新竹縣市醫院，或該轄區在地常送的外縣市醫院（如關西→桃園國軍） */
export function localTest<T extends { hospitalId: string; preferred?: boolean; fits?: boolean }>(hospitals: Hospital[], area?: string): (x: T) => boolean {
  const byId = new Map(hospitals.map((h) => [h.id, h]));
  const preferred = new Set(((area && WEIGHTS.areaPreferred[area]) || []).flatMap((r) => r.hospitals));
  // 只把「適合這位病人、還有量能」的新竹縣市醫院往前排；不適合的（如紅傷送一般級）不得排到適合的外縣市醫院前面
  return (x: T) => {
    const h = byId.get(x.hospitalId);
    if (!h || x.preferred === false || x.fits === false) return false;
    return WEIGHTS.localCounties.includes(h.county) || preferred.has(h.id);
  };
}

/** 醫院顯示順序：優先顯示的在前，其餘在後；同一組內維持原本建議順序 */
export function localFirst<T extends { hospitalId: string; preferred?: boolean; fits?: boolean }>(list: T[], hospitals: Hospital[], area?: string): T[] {
  const local = localTest<T>(hospitals, area);
  return [...list.filter(local), ...list.filter((x) => !local(x))];
}
