import { describe, expect, it } from 'vitest';
import { HOSPITALS, HOSPITAL_BY_ID, initialRuntimes } from '../data/hospitals';
import { FIRE_UNITS, TOWNSHIPS } from '../data/places';
import { offlineTravel } from '../travel';
import { DEFAULT_SETTINGS, patientLabel, type Color, type IncidentLocation, type Patient, type Settings, type Vehicle } from '../types';
import { confirmDispatch, dutyTransport, hazmatNotifyList, setLeft, setVehicleStatus, type DomainState } from './actions';
import { computePlan, specialBonus, type PlanInput } from './plan';
import { combineRules } from './rules';

const NOW = 1_700_000_000_000;

function loc(t: string): IncidentLocation {
  const [lat, lng] = TOWNSHIPS[t];
  return { kind: 'township', label: t, lat, lng, township: t };
}

let seq = 0;
function patient(color: Color, tags: string[] = []): Patient {
  seq += 1;
  return { id: `p${seq}`, color, label: `${color}${seq}`, num: seq, prevLabels: [], seq, tags, status: 'waiting', history: [] };
}
function patients(spec: Partial<Record<Color, number>>, tags: string[] = []): Patient[] {
  const out: Patient[] = [];
  for (const c of ['R', 'Y', 'G', 'K'] as Color[]) for (let i = 0; i < (spec[c] ?? 0); i++) out.push(patient(c, tags));
  return out;
}
function vehicle(i: number, status: Vehicle['status'] = 'standby'): Vehicle {
  return {
    id: `v${i}`,
    name: `竹北${90 + i}`,
    unit: '竹北',
    source: 'county',
    originLat: 24.839,
    originLng: 121.004,
    status,
    addedAt: NOW,
    trips: 0,
    emt2: 2,
    emtp: 0,
  };
}
function vehicles(n: number): Vehicle[] {
  return Array.from({ length: n }, (_, i) => vehicle(i + 1));
}

function input(over: Partial<Omit<PlanInput, 'settings'>> & { types?: string[]; at?: string; settings?: Partial<Settings> }): PlanInput {
  return {
    now: NOW,
    patients: over.patients ?? [],
    vehicles: over.vehicles ?? vehicles(40),
    hospitals: HOSPITALS,
    runtime: over.runtime ?? initialRuntimes(),
    travel: over.travel ?? offlineTravel(loc(over.at ?? '竹北')),
    // 預設關閉「第 1 輛到場車留守」，該規則另有測試
    settings: { ...DEFAULT_SETTINGS, firstVehicleHold: false, useCapacity: true, trafficAuto: false, trafficFactor: 1, ...over.settings },
    rules: combineRules(over.types ?? ['traffic']),
    area: over.area ?? over.at ?? '竹北',
  };
}

const short = (id: string) => HOSPITAL_BY_ID[id].short;

describe('紅傷轉向順序', () => {
  // D3：紅傷就近送能輸血、基礎穩定的醫院（外傷能力中度以上），重度級多 10 分內優先；D5：不以縣市優先
  it('竹北：就近的外傷重度（中醫大 7′、東元 8′）優先，兩院輪流分散', () => {
    const hs = computePlan(input({ at: '竹北', patients: patients({ R: 4 }) })).suggestions.map((s) => short(s.hospitalId));
    expect(['新竹中國', '竹北東元']).toContain(hs[0]);
    expect(hs).toEqual(expect.arrayContaining(['新竹中國', '竹北東元']));
  });

  it('東元不可用時，送最近的中度以上醫院', () => {
    const runtime = initialRuntimes();
    runtime['tungyuan'].bypass = true;
    expect(short(computePlan(input({ at: '竹北', patients: patients({ R: 1 }), runtime })).suggestions[0].hospitalId)).toBe('新竹中國');
    // 竹東：最近的是新竹北榮（外傷中度，可輸血穩定）
    expect(short(computePlan(input({ at: '竹東', patients: patients({ R: 1 }), runtime })).suggestions[0].hospitalId)).toBe('新竹北榮');
    expect(['新竹馬偕', '新竹台大']).toContain(short(computePlan(input({ at: '寶山', patients: patients({ R: 1 }), runtime })).suggestions[0].hospitalId));
  });

  it('紅傷不送一般級：中度以上醫院量能用完前不會出現一般級', () => {
    const general = HOSPITALS.filter((h) => h.level === 'general' && h.traumaLevel === 'general').map((h) => h.short);
    const hs = computePlan(input({ patients: patients({ R: 20 }) })).suggestions.map((s) => short(s.hospitalId));
    expect(hs).toHaveLength(20);
    for (const h of hs) expect(general).not.toContain(h);
  });

  it('東元滿載後，竹北紅傷先送中醫大，之後依車程就近（含新竹市重度）', () => {
    const runtime = initialRuntimes();
    runtime['tungyuan'].used.R = 4; // 東元已滿
    const hs = computePlan(input({ patients: patients({ R: 6 }), runtime })).suggestions.map((s) => short(s.hospitalId));
    expect(hs[0]).toBe('新竹中國');
    expect(hs).not.toContain('竹北東元');
    expect(hs).toEqual(expect.arrayContaining(['新竹台大']));
  });

  it('中醫大新竹也滿時，下一位紅傷送新竹市重度級', () => {
    const runtime = initialRuntimes();
    runtime['tungyuan'].used.R = 4;
    runtime['cmuh-hc'].used.R = 3;
    const plan = computePlan(input({ patients: patients({ R: 1 }), runtime }));
    expect(['新竹台大', '新竹馬偕']).toContain(short(plan.suggestions[0].hospitalId));
    expect(plan.suggestions[0].warnings.map((w) => w.kind)).not.toContain('crossCounty');
  });

  it('竹北附近重度級都滿時，就近送中度級（生醫台大）並標示「滿載轉向」', () => {
    const runtime = initialRuntimes();
    runtime['tungyuan'].used.R = 4;
    runtime['cmuh-hc'].used.R = 3;
    runtime['ntu-hc'].used.R = 4;
    runtime['mackay-hc'].used.R = 4;
    const plan = computePlan(input({ patients: patients({ R: 1 }), runtime }));
    const s = plan.suggestions[0];
    expect(short(s.hospitalId)).toBe('生醫台大');
    expect(s.idealHospitalId).not.toBe(s.hospitalId);
    expect(s.warnings.map((w) => w.kind)).toContain('diverted');
  });

  it('醫院排名附推薦原因', () => {
    const ps = patients({ R: 1 });
    const ranking = computePlan({ ...input({ at: '關西', patients: ps }), rankFor: ps.map((p) => p.id) }).ranking!;
    expect(short(ranking[0].hospitalId)).toBe('桃園國軍');
    expect(ranking[0].reasons).toEqual(expect.arrayContaining(['中度', '在地常送', '跨縣市']));
  });
});

describe('化災事件', () => {
  it('黃傷優先東元、湖口仁慈', () => {
    const plan = computePlan(
      input({ types: ['hazmat'], at: '湖口', patients: patients({ Y: 4 }, ['decontaminated']) }),
    );
    const hs = plan.suggestions.map((s) => short(s.hospitalId));
    expect(hs).toHaveLength(4);
    for (const h of hs) expect(['竹北東元', '湖口仁慈']).toContain(h);
    expect(plan.suggestions[0].warnings.map((w) => w.kind)).toContain('hazmatHospital');
  });

  it('未除污傷患不出現在建議中', () => {
    const ps = [patient('Y'), patient('Y', ['decontaminated'])];
    const plan = computePlan(input({ types: ['hazmat', 'fire'], at: '湖口', patients: ps }));
    expect(plan.suggestions.flatMap((s) => s.patientIds)).toEqual([ps[1].id]);
    expect(plan.unassigned).toHaveLength(1);
    expect(plan.unassigned[0]).toMatchObject({ reason: 'needsDecon', patientIds: [ps[0].id] });
  });

  it('預設：化災運送後車輛不需除污，可折返多趟', () => {
    const rules = combineRules(['hazmat']);
    const ps = patients({ Y: 3 }, ['decontaminated']);
    const vs = [vehicle(1)];
    const inp = input({ types: ['hazmat'], at: '湖口', patients: ps, vehicles: vs });
    const plan = computePlan(inp);
    expect(plan.suggestions.map((s) => s.tripNo)).toEqual([1, 2, 3]);
    const st = confirmDispatch({ patients: ps, vehicles: vs, runtime: inp.runtime, log: [] }, plan.suggestions[0], NOW, inp.settings, rules);
    expect(st.vehicles[0].contaminated).toBeFalsy();
    expect(setVehicleStatus(st, 'v1', 'standby', NOW + 3600_000).vehicles[0].status).toBe('standby');
  });

  it('開啟「每趟需除污」：運送後車輛返場轉為待除污，解除後才可再用', () => {
    const rules = combineRules(['hazmat']);
    const ps = patients({ Y: 1 }, ['decontaminated']);
    const vs = [vehicle(1)];
    const inp = input({ types: ['hazmat'], at: '湖口', patients: ps, vehicles: vs, settings: { hazmatVehicleDecon: true } });
    const plan = computePlan(inp);
    expect(plan.suggestions[0].confirmable).toBe(true);
    let st: DomainState = { patients: ps, vehicles: vs, runtime: inp.runtime, log: [] };
    st = confirmDispatch(st, plan.suggestions[0], NOW, inp.settings, rules);
    expect(st.vehicles[0]).toMatchObject({ status: 'transport', contaminated: true, trips: 1 });
    expect(st.patients[0].status).toBe('sent');
    expect(st.runtime[plan.suggestions[0].hospitalId].used.Y).toBe(1);

    // 運送中、已污染：不列入可用
    const more = patients({ Y: 1 }, ['decontaminated']);
    const p2 = computePlan({ ...inp, patients: [...st.patients, ...more], vehicles: st.vehicles, runtime: st.runtime });
    expect(p2.suggestions).toHaveLength(0);
    expect(p2.unassigned[0].reason).toBe('noVehicle');

    st = setVehicleStatus(st, 'v1', 'standby', NOW + 3600_000);
    expect(st.vehicles[0].status).toBe('decon');
    st = setVehicleStatus(st, 'v1', 'standby', NOW + 3700_000);
    expect(st.vehicles[0]).toMatchObject({ status: 'standby', contaminated: false });
  });

  it('中途加入化災：標示已送出、未除污且送往無除污能力醫院者', () => {
    const runtime = initialRuntimes();
    const sent: Patient[] = [
      { ...patient('R'), status: 'sent', hospitalId: 'ntu-hc' },
      { ...patient('Y'), status: 'sent', hospitalId: 'tungyuan' }, // 東元預設具除污能力
    ];
    const list = hazmatNotifyList(sent, runtime);
    expect(list).toEqual([{ hospitalId: 'ntu-hc', labels: [sent[0].label] }]);
  });
});

describe('車輛折返', () => {
  it('3 台車、8 位傷患：產生第 2、3 趟折返', () => {
    const plan = computePlan(
      input({ patients: patients({ R: 2, Y: 3, G: 3 }), vehicles: vehicles(3), settings: { greensPerVehicle: 1, yellowPlusGreen: false, redPlusGreen: false } }),
    );
    expect(plan.suggestions).toHaveLength(8);
    const trips = plan.suggestions.map((s) => s.tripNo);
    expect(trips.filter((t) => t === 1)).toHaveLength(3);
    expect(trips).toContain(2);
    expect(trips).toContain(3);
    // 同一台車的下一趟出發時間 ≥ 上一趟返場
    for (const v of ['v1', 'v2', 'v3']) {
      const mine = plan.suggestions.filter((s) => s.vehicleId === v);
      for (let i = 1; i < mine.length; i++) {
        expect(mine[i].departMin).toBeGreaterThanOrEqual(mine[i - 1].returnMin + DEFAULT_SETTINGS.loadMin - 1e-9);
      }
    }
    // 只有第一趟可確認，其餘為預排
    expect(plan.suggestions.filter((s) => s.confirmable)).toHaveLength(3);
  });

  it('趕赴中車輛依 ETA 排入，到場前不可確認', () => {
    const v = { ...vehicle(1, 'enroute'), etaToSceneMin: 12 };
    const plan = computePlan(input({ patients: patients({ R: 1 }), vehicles: [v] }));
    expect(plan.suggestions[0].availableMin).toBeCloseTo(12);
    expect(plan.suggestions[0].confirmable).toBe(false);
  });

  it('保留車數不納入派遣', () => {
    const plan = computePlan(
      input({ patients: patients({ Y: 3 }), vehicles: vehicles(3), settings: { reserveVehicles: 1 } }),
    );
    expect(plan.reservedVehicleIds).toHaveLength(1);
    expect(new Set(plan.suggestions.map((s) => s.vehicleId)).size).toBe(2);
  });
});

describe('紅傷 ABCD 分類', () => {
  it('紅傷派遣順序 A → B → C → D → 未分類，同類依建立順序', () => {
    const mk = (cls?: 'A' | 'B' | 'C' | 'D') => ({ ...patient('R'), redClass: cls });
    const ps = [mk('D'), mk(), mk('C'), mk('A'), mk('B'), mk('A')];
    const plan = computePlan(input({ patients: ps }));
    const order = plan.suggestions.map((s) => ps.find((p) => p.id === s.patientIds[0])!.redClass ?? '-');
    expect(order).toEqual(['A', 'A', 'B', 'C', 'D', '-']);
    expect(plan.suggestions[0].patientIds[0]).toBe(ps[3].id);
  });

  it('代碼格式：START 紅3-A／黃2；TST P1-3-A／P2-2／黑牌-1', () => {
    expect(patientLabel('R', 3, 'A', 'START')).toBe('紅3-A');
    expect(patientLabel('Y', 2, undefined, 'START')).toBe('黃2');
    expect(patientLabel('Y', 2, 'A', 'START')).toBe('黃2');
    expect(patientLabel('R', 3, 'A', 'TST')).toBe('P1-3-A');
    expect(patientLabel('Y', 2, undefined, 'TST')).toBe('P2-2');
    expect(patientLabel('K', 1, undefined, 'TST')).toBe('黑牌-1');
  });
});

describe('分散送醫（發牌）', () => {
  it('同時有多台車時，紅傷輪流發給不同醫院，不集中在同一家', () => {
    const plan = computePlan(input({ patients: patients({ R: 4 }), vehicles: vehicles(4), area: '' }));
    const hs = plan.suggestions.map((s) => short(s.hospitalId));
    expect(new Set(hs).size).toBe(4);
  });

  it('已確認送往某院、即將抵達的傷患會計入，下一位改送他院', () => {
    const first = computePlan(input({ patients: patients({ R: 1 }) })).suggestions[0].hospitalId;
    const sent: Patient[] = [1, 2].map(() => ({ ...patient('R'), status: 'sent' as const, hospitalId: first, sentAt: NOW, arriveAt: NOW + 10 * 60000 }));
    const runtime = initialRuntimes();
    runtime[first].used.R = 2;
    const plan = computePlan(input({ patients: [...sent, ...patients({ R: 1 })], runtime }));
    expect(plan.suggestions[0].hospitalId).not.toBe(first);
  });

  it('隔了一段時間（超過分散時間窗）的下一波，不受前一波影響', () => {
    // 4 台車、8 位紅傷：第二波約 30 分鐘後抵達，可再送最適合的醫院
    const plan = computePlan(input({ patients: patients({ R: 8 }), vehicles: vehicles(4), area: '' }));
    const hs = plan.suggestions.map((s) => short(s.hospitalId));
    expect(new Set(hs.slice(0, 4)).size).toBe(4);
    expect(hs.slice(4)).toContain('竹北東元');
  });

  it('分散只是避免集中，不會因此把綠傷送重度級', () => {
    const plan = computePlan(input({ patients: patients({ G: 30 }), vehicles: vehicles(30), settings: { greensPerVehicle: 1 } }));
    for (const s of plan.suggestions) expect(HOSPITAL_BY_ID[s.hospitalId].level).not.toBe('heavy');
  });
});

describe('在地常送醫院', () => {
  it('寶山、二重轄區事故，紅傷先送新竹馬偕', () => {
    expect(short(computePlan(input({ at: '寶山', patients: patients({ R: 1 }) })).suggestions[0].hospitalId)).toBe('新竹馬偕');
    const u = FIRE_UNITS.find((x) => x.name === '二重')!;
    const erchong = { kind: 'pin' as const, label: '二重', lat: u.lat + 0.003, lng: u.lng - 0.002, township: '竹東', area: '二重' };
    const plan = computePlan({ ...input({ patients: patients({ R: 1 }) }), travel: offlineTravel(erchong), area: '二重' });
    expect(short(plan.suggestions[0].hospitalId)).toBe('新竹馬偕');
  });
});

describe('護理量能與發牌輪送', () => {
  it('紅傷嚴格輪送：每家輪到一位才輪下一輪', () => {
    const hs = computePlan(input({ patients: patients({ R: 12 }), vehicles: vehicles(12) })).suggestions.map((s) => s.hospitalId);
    for (let k = 0; k < 12; k += 4) expect(new Set(hs.slice(k, k + 4)).size).toBe(4);
  });

  it('醫院標記滿載時排序往後，吃緊時降低優先', () => {
    const base = computePlan(input({ patients: patients({ R: 1 }) })).suggestions[0].hospitalId;
    const runtime = initialRuntimes();
    runtime[base].strain = 2;
    expect(computePlan(input({ patients: patients({ R: 1 }), runtime })).suggestions[0].hospitalId).not.toBe(base);
  });

  it('床位還夠也會依累積收治人數分流', () => {
    const runtime = initialRuntimes();
    runtime['renci'].used.G = 8; // 仁慈已收 8 位綠傷，容量 10 還夠
    const hs = computePlan(input({ at: '湖口', patients: patients({ G: 2 }), runtime, settings: { greensPerVehicle: 1 } })).suggestions.map((s) => short(s.hospitalId));
    expect(hs).not.toEqual(['湖口仁慈', '湖口仁慈']);
  });
});

describe('第 1 輛到場車留守（大傷 SOP）', () => {
  it('尚無車到場時，預計第 1 輛到場的車不排入派遣', () => {
    const vs = [{ ...vehicle(1, 'enroute'), etaToSceneMin: 3 }, { ...vehicle(2, 'enroute'), etaToSceneMin: 8 }];
    const plan = computePlan(input({ patients: patients({ R: 1 }), vehicles: vs, settings: { firstVehicleHold: true } }));
    expect(plan.suggestions[0].vehicleId).toBe('v2');
  });
  it('第 1 輛到場即留守，解除前不派；第 2 輛起正常派遣', () => {
    const vs = [vehicle(1, 'enroute'), vehicle(2, 'enroute')];
    let st: DomainState = { patients: [], vehicles: vs, runtime: initialRuntimes(), log: [] };
    st = setVehicleStatus(st, 'v1', 'standby', NOW, true);
    st = setVehicleStatus(st, 'v2', 'standby', NOW, true);
    expect(st.vehicles.map((v) => !!v.held)).toEqual([true, false]);
    // 待送 3 人（>2）：留守車不派
    const plan = computePlan(input({ patients: patients({ R: 3 }), vehicles: st.vehicles, settings: { firstVehicleHold: true } }));
    expect(plan.suggestions.every((s) => s.vehicleId === 'v2')).toBe(true);
  });
  it('剩最後 2 位：留守車也列入建議收尾，但有其他車可用時先派其他車', () => {
    const vs = [vehicle(1, 'enroute'), vehicle(2, 'enroute')];
    let st: DomainState = { patients: [], vehicles: vs, runtime: initialRuntimes(), log: [] };
    st = setVehicleStatus(st, 'v1', 'standby', NOW, true);
    st = setVehicleStatus(st, 'v2', 'standby', NOW, true);
    const plan = computePlan(input({ patients: patients({ R: 2 }), vehicles: st.vehicles, settings: { firstVehicleHold: true } }));
    expect(plan.suggestions.map((s) => s.vehicleId)).toEqual(['v2', 'v1']);
    // 只剩留守車
    const only = computePlan(input({ patients: patients({ G: 1 }), vehicles: [st.vehicles[0]], settings: { firstVehicleHold: true } }));
    expect(only.suggestions[0]?.vehicleId).toBe('v1');
  });
});

describe('後送官自選病人：建議醫院', () => {
  it('紅傷建議以重度級／外傷重度醫院在前，已收病人較多者往後', () => {
    const ps = patients({ R: 1 });
    const r1 = computePlan({ ...input({ patients: ps }), rankFor: [ps[0].id] }).ranking!;
    expect(['竹北東元', '新竹中國']).toContain(short(r1[0].hospitalId));
    expect(r1[0].preferred && r1[0].fits).toBe(true);
    const runtime = initialRuntimes();
    runtime[r1[0].hospitalId].used.R = 2;
    const r2 = computePlan({ ...input({ patients: ps, runtime }), rankFor: [ps[0].id] }).ranking!;
    expect(r2[0].hospitalId).not.toBe(r1[0].hospitalId);
  });
  it('黃＋綠同車：兩色量能都要足夠', () => {
    const ps = patients({ Y: 1, G: 1 });
    const runtime = initialRuntimes();
    runtime['ntu-bio-zb'].used.G = 12; // 生醫綠傷已滿
    const r = computePlan({ ...input({ patients: ps, runtime }), rankFor: ps.map((p) => p.id) }).ranking!;
    expect(r.find((x) => x.hospitalId === 'ntu-bio-zb')?.fits).toBe(false);
    expect(r[0].fits).toBe(true);
  });
});

describe('組車順序', () => {
  it('兩人一車：紅傷加 1 綠、黃傷加 1 綠，其餘綠傷最多 3 位一車（紅黃不同車）', () => {
    const ps = patients({ R: 1, Y: 2, G: 4 });
    const plan = computePlan(input({ patients: ps, vehicles: vehicles(10) }));
    const colorsOf = (ids: string[]) => ids.map((id) => ps.find((p) => p.id === id)!.color).join('');
    expect(plan.suggestions.map((s) => colorsOf(s.patientIds))).toEqual(['RG', 'YG', 'YG', 'G']);
    const more = patients({ G: 7 });
    expect(computePlan(input({ patients: more, vehicles: vehicles(10) })).suggestions.map((s) => s.patientIds.length)).toEqual([3, 3, 1]);
    // 同車黃＋綠分別計入該院黃、綠量能
    const yg = plan.suggestions[1];
    expect(plan.simulatedUse[yg.hospitalId].G).toBeGreaterThanOrEqual(1);
  });

  it('確認黃＋綠同車時，醫院分別計入黃 1、綠 1', () => {
    const ps = patients({ Y: 1, G: 1 });
    const inp = input({ patients: ps, vehicles: vehicles(1) });
    const sug = computePlan(inp).suggestions[0];
    const st = confirmDispatch({ patients: ps, vehicles: inp.vehicles, runtime: inp.runtime, log: [] }, sug, NOW, inp.settings, inp.rules);
    expect(st.runtime[sug.hospitalId].used).toMatchObject({ Y: 1, G: 1 });
  });

  it('自行離開與勤務車載走的綠傷不再派救護車', () => {
    const ps = patients({ G: 3 });
    let st: DomainState = { patients: ps, vehicles: vehicles(3), runtime: initialRuntimes(), log: [] };
    st = setLeft(st, ps[0].id, true, NOW);
    st = dutyTransport(st, ps[1].id, 'renci', 10, NOW);
    expect(st.runtime['renci'].used.G).toBe(1);
    const plan = computePlan(input({ patients: st.patients, runtime: st.runtime, settings: { greensPerVehicle: 1 } }));
    expect(plan.suggestions.flatMap((s) => s.patientIds)).toEqual([ps[2].id]);
    st = setLeft(st, ps[0].id, false, NOW);
    expect(st.patients[0].status).toBe('waiting');
  });
});

describe('各分隊常送醫院', () => {
  const first = (at: string, c: Color, area?: string) =>
    short(computePlan(input({ at, area, patients: patients({ [c]: 1 }) })).suggestions[0].hospitalId);
  it('新豐、湖口、新工輕症送湖口仁慈', () => {
    expect(first('新豐', 'G')).toBe('湖口仁慈');
    expect(first('湖口', 'G')).toBe('湖口仁慈');
    expect(first('湖口', 'Y')).toBe('湖口仁慈');
  });
  it('竹北、新埔送竹北的醫院', () => {
    expect(['竹北東元', '新竹中國', '生醫台大']).toContain(first('竹北', 'Y'));
    expect(['竹北東元', '新竹中國', '生醫台大']).toContain(first('新埔', 'Y'));
  });
  it('關西：桃園國軍優先，其次東元、台大生醫竹北', () => {
    for (const c of ['R', 'Y', 'G'] as Color[]) expect(first('關西', c)).toBe('桃園國軍');
  });
  it('關西第 2 位紅傷（桃園國軍已收）改送東元或台大生醫', () => {
    const plan = computePlan(input({ at: '關西', patients: patients({ R: 2 }) }));
    expect(short(plan.suggestions[0].hospitalId)).toBe('桃園國軍');
    expect(['竹北東元', '生醫台大']).toContain(short(plan.suggestions[1].hospitalId));
  });
  it('竹東與山區：輕症送竹東兩院、重症送東元', () => {
    for (const at of ['竹東', '尖石', '五峰', '橫山']) {
      expect(['新竹北榮', '竹東台大']).toContain(first(at, 'G'));
      expect(first(at, 'R')).toBe('竹北東元');
    }
  });
});

describe('醫院關閉與綠傷', () => {
  it('醫院手動關閉後立即重算', () => {
    const ps = patients({ R: 1 });
    const before = computePlan(input({ patients: ps }));
    const first = before.suggestions[0].hospitalId;
    const runtime = initialRuntimes();
    runtime[first].bypass = true;
    const after = computePlan(input({ patients: ps, runtime }));
    expect(after.suggestions[0].hospitalId).not.toBe(first);
  });

  it('綠傷不會被分到重度級', () => {
    const plan = computePlan(input({ patients: patients({ G: 30 }), settings: { greensPerVehicle: 1 } }));
    for (const s of plan.suggestions) expect(HOSPITAL_BY_ID[s.hospitalId].level).not.toBe('heavy');
  });

  it('綠傷只有在其他醫院皆滿時才送重度級', () => {
    const runtime = initialRuntimes();
    for (const h of HOSPITALS) if (h.level !== 'heavy') runtime[h.id].bypass = true;
    const plan = computePlan(input({ patients: patients({ G: 1 }), runtime }));
    expect(HOSPITAL_BY_ID[plan.suggestions[0].hospitalId].level).toBe('heavy');
  });

  it('綠傷依每車人數分組送同一家', () => {
    const plan = computePlan(input({ patients: patients({ G: 5 }), settings: { greensPerVehicle: 2 } }));
    expect(plan.suggestions.map((s) => s.patientIds.length)).toEqual([2, 2, 1]);
  });

  it('自行到院人數扣除量能', () => {
    const runtime = initialRuntimes();
    runtime['renci'].selfPresented.G = 10;
    const plan = computePlan(input({ at: '湖口', patients: patients({ G: 2 }), runtime }));
    expect(plan.suggestions[0].hospitalId).not.toBe('renci');
  });

  it('黑色傷患不派遣', () => {
    const plan = computePlan(input({ patients: patients({ K: 2 }) }));
    expect(plan.suggestions).toHaveLength(0);
    expect(plan.unassigned).toHaveLength(0);
  });
});

describe('特殊族群', () => {
  it('兒童紅傷送外傷重度級醫院', () => {
    const plan = computePlan(input({ at: '寶山', patients: patients({ R: 1 }, ['peds']) }));
    expect(HOSPITAL_BY_ID[plan.suggestions[0].hospitalId].traumaLevel).toBe('heavy');
  });
  it('兒童創傷不因兒科標籤加分；非創傷（兒童內科）才加', () => {
    const peds = HOSPITALS.find((h) => h.tags.includes('peds'))!;
    const other = HOSPITALS.find((h) => !h.tags.includes('peds') && h.traumaLevel === 'heavy')!;
    expect(specialBonus(peds, 'Y', ['peds'], combineRules(['traffic']))).toBe(specialBonus(other, 'Y', ['peds'], combineRules(['traffic'])));
    expect(specialBonus(peds, 'Y', ['peds'], combineRules(['medical']))).toBeGreaterThan(specialBonus(other, 'Y', ['peds'], combineRules(['medical'])));
  });
});

describe('新竹縣市醫院優先出現', () => {
  it('外縣市醫院排在後面；轄區常送的外縣市醫院（關西→桃園國軍）視同在地', async () => {
    const { localFirst } = await import('./plan');
    const list = [{ hospitalId: 'af-ty' }, { hospitalId: 'weigong' }, { hospitalId: 'tungyuan' }, { hospitalId: 'mackay-hc' }];
    expect(localFirst(list, HOSPITALS, '湖口').map((x) => x.hospitalId)).toEqual(['tungyuan', 'mackay-hc', 'af-ty', 'weigong']);
    expect(localFirst(list, HOSPITALS, '關西').map((x) => x.hospitalId)).toEqual(['af-ty', 'tungyuan', 'mackay-hc', 'weigong']);
 
    // 不適合（preferred=false，如紅傷送一般級）或已滿的新竹縣市醫院不往前排
    const r = [{ hospitalId: 'weigong', preferred: true, fits: true }, { hospitalId: 'renci', preferred: false, fits: true }, { hospitalId: 'tungyuan', preferred: true, fits: false }];
    expect(localFirst(r, HOSPITALS, '竹北').map((x) => x.hospitalId)).toEqual(['weigong', 'renci', 'tungyuan']);
  });
});

describe('通報與啟動', () => {
  it('人數達門檻提醒衛生局／EOC；紅傷超過新竹縣市量能提醒外縣市醫院；車輛不足才提醒外縣市救護車', async () => {
    const { computeNotices } = await import('./notices');
    const { DEFAULT_SETTINGS } = await import('../types');
    const inc = { types: [], location: null, startAt: 1, settings: DEFAULT_SETTINGS, log: [] } as unknown as import('../types').Incident;
    const ps = (r: number, other: number) => [...patients({ R: r }), ...patients({ G: other })];
    const small = computeNotices(inc, ps(2, 8), initialRuntimes(), true, 0);
    expect(small.filter((n) => n.due).map((n) => n.id)).toEqual([]);
    const mid = computeNotices(inc, ps(5, 12), initialRuntimes(), true, 3);
    expect(mid.filter((n) => n.due).map((n) => n.id)).toEqual(['health', 'outambulance']);
    const big = computeNotices({ ...inc, notices: { health: { at: 5 } } }, ps(25, 10), initialRuntimes(), false, 10);
    expect(big.filter((n) => n.due).map((n) => n.id)).toEqual(['health', 'eoc', 'outbeds']);
    expect(big.find((n) => n.id === 'health')!.doneAt).toBe(5);
    expect(big.find((n) => n.id === 'outbeds')!.reason).toContain('紅傷待送 25');
  });
});

describe('上車規則', () => {
  it('座位：隨車人員＋傷患核定 5 人；第 6 人須確認；超過 6 人不可', async () => {
    const { seatState, crewOf } = await import('./loading');
    expect(seatState(3, 2)).toBe('ok');
    expect(seatState(4, 2)).toBe('sixth');
    expect(seatState(5, 2)).toBe('over');
    expect(seatState(2, 3)).toBe('ok');
    expect(seatState(3, 3)).toBe('sixth');
    expect(crewOf({ emtp: 1, emt2: 2 })).toBe(3);
    expect(crewOf({})).toBe(2); // 未登錄以 2 名計
  });
  it('紅傷一車一名、最多再加 1 名（黃傷只提示不擋）、黑牌單獨一車', async () => {
    const { loadProblem, loadCaution } = await import('./loading');
    const c = (s: string) => [...s].map((color) => ({ color }));
    expect(loadProblem(c('RG'))).toBeNull();
    expect(loadProblem(c('YG'))).toBeNull();
    expect(loadProblem(c('GGG'))).toBeNull();
    expect(loadProblem(c('YGG'))).toBeNull();
    expect(loadProblem(c('GGGG'))).toBeNull(); // 人數另由座位規則判斷
    expect(loadProblem(c('RY'))).toBeNull(); // 現場回饋：跳提示就好，不強制擋下
    expect(loadCaution(c('RY'))).toContain('紅傷和黃傷同車');
    expect(loadProblem(c('RR'))).toBe('紅傷一車一名');
    expect(loadProblem(c('RGG'))).toBe('有紅傷的車最多再加 1 名傷患');
    expect(loadProblem(c('K'))).toBeNull(); // 現場允許後可派車
    expect(loadProblem(c('KG'))).toBe('黑牌單獨一車，不與傷患同車');
  });
});
