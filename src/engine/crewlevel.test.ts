// 116/1 演練回饋：人員等級未知／已知、未檢傷以預估人數啟動大傷、紅黃同車只提示
import { beforeEach, describe, expect, it } from 'vitest';
import { crewKnown, crewLine, crewShort, crewTotal, DEFAULT_SETTINGS, type Incident } from '../types';
import { buildReport, buildTransportReport } from '../report/report';
import { initialRuntimes } from '../data/hospitals';
import { useStore } from '../store/store';
import { computeNotices } from './notices';
import { crewOf, loadCaution, loadProblem } from './loading';

const st = () => useStore.getState();
const veh = (name: string) => st().vehicles.find((v) => v.name === name)!;

beforeEach(() => {
  st().clearIncident();
  st().setCaseInfo({ drill: true, name: '等級測試' });
  useStore.setState((s) => ({ incident: { ...s.incident, location: { kind: 'township', label: '竹北', lat: 24.8383, lng: 121.0077, township: '竹北' } as never, startAt: Date.now() } }));
});

describe('人員等級未知／已知', () => {
  it('等級未知：只登錄人數，座位照算、不寫成 TP 或 T2', () => {
    st().addVehicle('新工', 91, 0, 0, 0, 2);
    const v = veh('新工91');
    expect([crewOf(v), crewTotal(v), crewKnown(v), crewShort(v), crewLine(v)]).toEqual([2, 2, false, '2人', '等級未知×2']);
    expect(st().incident.log.at(-1)?.text).toContain('新工91 到場（2 人，等級未知）');
    expect(buildReport(st().incident, [], st().vehicles, initialRuntimes(), Date.now())).toContain('現場現有人力：等級未知 2');
  });

  it('之後知道等級：先從未知的人認定，總人數不變；認完才是多來的人', () => {
    st().addVehicle('新工', 91, 0, 0, 0, 2);
    const id = veh('新工91').id;
    st().adjustCrew(id, 'emtp', 1);
    expect([veh('新工91').emtp, veh('新工91').unk, crewTotal(veh('新工91'))]).toEqual([1, 1, 2]);
    st().adjustCrew(id, 'emt2', 1);
    st().adjustCrew(id, 'aux', 1);
    expect([crewShort(veh('新工91')), crewTotal(veh('新工91'))]).toEqual(['TP＋T2＋義消/役男', 3]);
    st().crewToUnknown(id);
    expect([crewShort(veh('新工91')), crewTotal(veh('新工91'))]).toEqual(['3人', 3]);
  });

  it('等級未知的 3 人車可以留 1 人在現場，也能歸隊', () => {
    st().addVehicle('新工', 91, 0, 0, 0, 3);
    st().leaveHelper(veh('新工91').id);
    expect([veh('新工91').unk, st().incident.helpers?.[0].kind]).toEqual([2, 'unk']);
    st().returnHelper(st().incident.helpers![0].id);
    expect(veh('新工91').unk).toBe(3);
  });

  it('出車後報告寫「等級未知」，之後補登等級不會改到已出發的那一趟', () => {
    st().addVehicle('新工', 91, 0, 0, 0, 2);
    st().addVehicle('湖口', 91, 0, 0, 0, 2);
    st().addPatient('R', 'A');
    const p = st().patients[0];
    st().dispatchManual([p.id], veh('湖口91').id, 'tungyuan');
    st().adjustCrew(veh('湖口91').id, 'emtp', 1);
    expect(st().patients[0].crewSent).toMatchObject({ unk: 2, emtp: 0 });
    expect(buildTransportReport(st().patients, st().vehicles)).toContain('湖口91（等級未知×2）');
  });
});

describe('紅黃同車', () => {
  const c = (...xs: string[]) => xs.map((color) => ({ color }));
  it('只提示、可以出發，並記入案件經過', () => {
    expect(loadProblem(c('R', 'Y'))).toBeNull();
    expect(loadCaution(c('R', 'Y'))).toContain('紅傷和黃傷同車');
    expect(loadCaution(c('R', 'G'))).toBe('');
    st().addVehicle('新工', 91, 0, 0, 0, 2);
    st().addVehicle('湖口', 91, 0, 0, 0, 2);
    st().addPatient('R', 'A');
    st().addPatient('Y');
    st().dispatchManual(st().patients.map((p) => p.id), veh('湖口91').id, 'tungyuan');
    expect(st().patients.every((p) => p.status === 'sent')).toBe(true);
    expect(st().incident.log.some((l) => l.text.includes('湖口91 紅傷與黃傷同車'))).toBe(true);
  });
  it('有紅傷的車最多再加 1 名；兩名紅傷仍不能同車', () => {
    expect(loadProblem(c('R', 'Y', 'G'))).toBe('有紅傷的車最多再加 1 名傷患');
    expect(loadProblem(c('R', 'R'))).toBe('紅傷一車一名');
  });
});

describe('未檢傷以預估人數啟動大傷', () => {
  it('0 位檢傷也能啟動；預估達 EOC 門檻就提醒通報', () => {
    st().declareMci('predicted', '', 20);
    const due = () => computeNotices(st().incident, st().patients, initialRuntimes(), false).filter((n) => n.due).map((n) => n.id);
    expect(st().incident.mci).toMatchObject({ by: 'predicted', estimate: 20 });
    expect(due()).toEqual(['health']);
    st().setMciEstimate(30);
    expect(due()).toEqual(['health', 'eoc']);
    expect(buildReport(st().incident, [], [], initialRuntimes(), Date.now())).toMatch(/大量傷病患：\d\d:\d\d 成立（.*預估 30 人）/);
  });
  it('沒有預估人數的舊案件照舊', () => {
    const inc = { types: [], location: null, startAt: 1, settings: DEFAULT_SETTINGS, log: [], mci: { at: 1, by: 'special' } } as unknown as Incident;
    expect(computeNotices(inc, [], initialRuntimes(), false).find((n) => n.id === 'eoc')?.due).toBe(false);
  });
});
