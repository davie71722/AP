import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { useStore } from './store';
import { listArchives } from './db';

describe('案件存檔', () => {
  it('案件結束自動存檔、清除前存檔、可載入', async () => {
    const st = useStore.getState();
    st.setCaseInfo({ name: '測試案件', drill: false });
    st.addPatient('R', 'A');
    st.addPatient('Y');
    const startAt = useStore.getState().incident.startAt!;
    useStore.getState().endIncident();
    await new Promise((r) => setTimeout(r, 50));
    let rows = await listArchives();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(`case-${startAt}`);
    expect(rows[0].total).toBe(2);
    expect(rows[0].endAt).not.toBeNull();

    // 重新開啟後再加人，清除事件 → 覆寫同一筆
    useStore.getState().reopenIncident();
    useStore.getState().addPatient('G');
    useStore.getState().clearIncident(); useStore.getState().setCaseInfo({ name: '測試案件', drill: false });
    await new Promise((r) => setTimeout(r, 50));
    rows = await listArchives();
    expect(rows).toHaveLength(1);
    expect(rows[0].total).toBe(3);
    expect(useStore.getState().patients).toHaveLength(0);

    // 載入為目前案件
    expect(await useStore.getState().loadArchive(rows[0].id)).toBe(true);
    expect(useStore.getState().patients.map((p) => p.label)).toEqual(['紅1-A', '黃1', '綠1']);
    expect(useStore.getState().incident.startAt).toBe(startAt);
  });
});

describe('留守車', () => {
  it('剩最後 2 位傷患才可派', () => {
    const st = useStore.getState();
    st.clearIncident(); useStore.getState().setCaseInfo({ name: '測試案件', drill: false });
    st.updateSettings({ firstVehicleHold: true });
    st.addVehicle('竹北', 91, 1, 1);
    const held = useStore.getState().vehicles[0];
    expect(held.held).toBe(true);
    for (let i = 0; i < 3; i++) useStore.getState().addPatient('Y');
    const ids = useStore.getState().patients.map((p) => p.id);
    useStore.getState().dispatchManual([ids[0]], held.id, 'tungyuan');
    expect(useStore.getState().patients[0].status).toBe('waiting');
    useStore.getState().releaseHold(held.id);
    expect(useStore.getState().vehicles[0].held).toBe(true);
    useStore.getState().deletePatient(ids[2]);
    useStore.getState().dispatchManual([ids[0]], held.id, 'tungyuan');
    expect(useStore.getState().patients[0].status).toBe('sent');
  });
});

describe('其他車輛（限綠牌）', () => {
  it('民間救護車載綠牌；紅黃不適用', () => {
    useStore.getState().clearIncident(); useStore.getState().setCaseInfo({ name: '測試案件', drill: false });
    useStore.getState().addPatient('G');
    useStore.getState().addPatient('Y');
    const [g, y] = useStore.getState().patients;
    useStore.getState().otherTransport([g.id, y.id], 'tungyuan', '民間救護車');
    const [g2, y2] = useStore.getState().patients;
    expect(g2.status).toBe('sent');
    expect(g2.byKind).toBe('民間救護車');
    expect(y2.status).toBe('waiting');
    useStore.getState().undo();
    expect(useStore.getState().patients[0].status).toBe('waiting');
  });
});

describe('個案照片', () => {
  it('上限 2 張；刪除歷史案件時一併刪除', async () => {
    const { addPhoto, listPhotos, putArchive, deleteArchive } = await import('./db');
    expect(await addPhoto('pp1', 'data:image/jpeg;base64,AAAA')).toBe(true);
    expect(await addPhoto('pp1', 'data:image/jpeg;base64,BBBB')).toBe(true);
    expect(await addPhoto('pp1', 'data:image/jpeg;base64,CCCC')).toBe(false);
    expect(await listPhotos('pp1')).toHaveLength(2);
    await putArchive({ id: 'case-x', savedAt: 1, startAt: 1, endAt: null, title: '', total: 1, data: { patients: [{ id: 'pp1' }] } });
    await deleteArchive('case-x');
    expect(await listPhotos('pp1')).toHaveLength(0);
  });
});

describe('合成照片保存', () => {
  it('存入案件，刪除歷史案件時一併刪除', async () => {
    const { putComposite, listComposites, putArchive, deleteArchive } = await import('./db');
    await putComposite({ patientId: 'cp1', at: 1, key: 'k', dataUrl: 'data:image/jpeg;base64,AAAA' });
    expect(await listComposites(['cp1', 'nope'])).toHaveLength(1);
    await putArchive({ id: 'case-y', savedAt: 1, startAt: 2, endAt: null, title: '', total: 1, data: { patients: [{ id: 'cp1' }] } });
    await deleteArchive('case-y');
    expect(await listComposites(['cp1'])).toHaveLength(0);
  });
});

describe('刪除所有演練案件', () => {
  it('刪除歷史中的演練案件與目前演練案件，正式案件保留', async () => {
    const { listArchives, addPhoto, listPhotos } = await import('./db');
    const wait = () => new Promise((r) => setTimeout(r, 60));
    const s = () => useStore.getState();
    // 先清掉前面測試留下的案件與存檔
    s().clearIncident(); useStore.getState().setCaseInfo({ name: '測試案件', drill: false }); await wait();
    for (const a of await listArchives()) await (await import('./db')).deleteArchive(a.id);
    // 演練案件 1：結束後自動存檔
    s().addPatient('R', 'A'); s().setDrill(true);
    const drillPid = s().patients[0].id;
    await addPhoto(drillPid, 'data:image/jpeg;base64,AAAA');
    s().endIncident(); await wait();
    // 正式案件
    s().clearIncident(); useStore.getState().setCaseInfo({ name: '測試案件', drill: false }); await wait();
    await new Promise((r) => setTimeout(r, 5));
    s().addPatient('Y'); s().endIncident(); await wait();
    // 目前：演練案件 2（未存檔）
    s().clearIncident(); useStore.getState().setCaseInfo({ name: '測試案件', drill: false }); await wait();
    await new Promise((r) => setTimeout(r, 5));
    s().addPatient('G'); s().setDrill(true);
    expect((await listArchives()).length).toBe(2);
    const n = await s().deleteAllDrills();
    expect(n).toBe(2);
    const left = await listArchives();
    expect(left).toHaveLength(1);
    expect(left[0].drill).toBe(false);
    expect(s().patients).toHaveLength(0);
    expect(await listPhotos(drillPid)).toHaveLength(0);
  });
});

describe('案件設定', () => {
  it('未設定名稱或真實／演練時不能開始事件、不能新增傷患', () => {
    const s = () => useStore.getState();
    s().clearIncident();
    useStore.setState((st) => ({ incident: { ...st.incident, name: '', drill: undefined } }));
    expect(s().startIncident(false)).toBe(false);
    s().addPatient('Y');
    expect(s().patients).toHaveLength(0);
    s().setCaseInfo({ name: '國1竹北段追撞' });
    expect(s().startIncident(false)).toBe(false);
    s().setCaseInfo({ drill: true });
    s().addPatient('Y');
    expect(s().patients).toHaveLength(1);
    expect(s().incident.startAt).not.toBeNull();
    expect(s().incident.log[0].text).toContain('事件開始：【演練】國1竹北段追撞');
  });
});

describe('留守車最後才走（鐵律）', () => {
  it('待送多於 2 位時留守車不能派、也不能解除；剩 2 位才開放', () => {
    const s = () => useStore.getState();
    s().clearIncident(); s().setCaseInfo({ name: '測試案件', drill: false });
    s().updateSettings({ firstVehicleHold: true });
    s().addVehicle('竹北', 91, 1, 1);
    for (let i = 0; i < 4; i++) s().addPatient('R', 'A');
    const v = s().vehicles[0];
    expect(v.held).toBe(true);
    s().dispatchManual([s().patients[0].id], v.id, 'tungyuan');
    expect(s().patients[0].status).toBe('waiting');
    s().releaseHold(v.id);
    expect(s().vehicles[0].held).toBe(true);
    s().deletePatient(s().patients[3].id);
    s().deletePatient(s().patients[2].id);
    s().dispatchManual([s().patients[0].id], v.id, 'tungyuan');
    expect(s().patients[0].status).toBe('sent');
  });
});

describe('照片保存期限（D15）', () => {
  it('案件結束逾期刪除照片與合成照片，案件紀錄保留；未到期與未結束不刪', async () => {
    const db = await import('./db');
    const now = Date.now();
    for (const a of await db.listArchives()) await db.deleteArchive(a.id);
    await db.putArchive({ id: 'old', savedAt: 1, startAt: 1, endAt: now - 31 * 86400000, title: '', total: 1, data: { patients: [{ id: 'po' }] } });
    await db.putArchive({ id: 'new', savedAt: 1, startAt: 2, endAt: now - 2 * 86400000, title: '', total: 1, data: { patients: [{ id: 'pn' }] } });
    await db.putArchive({ id: 'open', savedAt: 1, startAt: 3, endAt: null, title: '', total: 1, data: { patients: [{ id: 'pp' }] } });
    for (const id of ['po', 'pn', 'pp']) {
      await db.addPhoto(id, 'data:image/jpeg;base64,AA');
      await db.putComposite({ patientId: id, at: 1, key: 'k', dataUrl: 'x' });
    }
    expect(await db.purgeOldPhotos(30, now)).toBe(1);
    expect(await db.listPhotos('po')).toHaveLength(0);
    expect(await db.listComposites(['po'])).toHaveLength(0);
    expect(await db.listPhotos('pn')).toHaveLength(1);
    expect(await db.listPhotos('pp')).toHaveLength(1);
    expect((await db.listArchives()).map((a) => a.id).sort()).toEqual(['new', 'old', 'open']);
    expect(await db.purgeOldPhotos(30, now)).toBe(0);
  });
});

describe('大隊抵達時間可修改', () => {
  it('改成指定時間並記入案件經過；格式錯誤不改', async () => {
    const { useStore } = await import('./store');
    const st = useStore.getState();
    st.markMilestone('大隊抵達');
    const old = useStore.getState().incident.milestones!['大隊抵達'];
    const d = new Date(old - 20 * 60000);
    const hh = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    useStore.getState().setMilestoneTime('大隊抵達', hh);
    const at = useStore.getState().incident.milestones!['大隊抵達'];
    expect(Math.round((old - at) / 60000)).toBeGreaterThanOrEqual(19);
    expect(useStore.getState().incident.log.at(-1)!.text).toContain('大隊抵達 時間修改');
    useStore.getState().setMilestoneTime('大隊抵達', 'abc');
    expect(useStore.getState().incident.milestones!['大隊抵達']).toBe(at);
  });
});

describe('大量傷病患成立（緊急醫療救護法施行細則第 2 條）', () => {
  it('達 15 人自動成立並開啟收治上限；未達時可宣告，特殊重大事件須填同意長官', async () => {
    const { useStore } = await import('./store');
    const st = () => useStore.getState();
    st().clearIncident();
    st().setCaseInfo({ name: '測試', date: '2026-12-24', drill: true });
    st().updateSettings({ useCapacity: false });
    for (let i = 0; i < 14; i++) st().addPatient('G');
    expect(st().patients).toHaveLength(14);
    expect(st().incident.mci).toBeUndefined();
    st().declareMci('special', ' ');
    expect(st().incident.mci).toBeUndefined();
    st().declareMci('special', '大隊長 王大明');
    expect(st().incident.mci).toMatchObject({ by: 'special', approver: '大隊長 王大明' });
    expect(st().incident.settings.useCapacity).toBe(true);
    st().cancelMci();
    expect(st().incident.mci).toBeUndefined();
    st().addPatient('R');
    expect(st().incident.mci?.by).toBe('count');
    st().cancelMci();
    expect(st().incident.mci?.by).toBe('count');
    expect(st().incident.log.map((l) => l.text).some((t) => t.includes('緊急醫療救護法施行細則第 2 條'))).toBe(true);
  });
});

describe('核定 5 人，第 6 人須後送官確認', () => {
  it('2 名隨車＋4 名綠：未確認不能派；確認後可派並記入案件經過；7 人不可', () => {
    const s = () => useStore.getState();
    s().clearIncident(); s().setCaseInfo({ name: '測試', drill: true });
    s().updateSettings({ firstVehicleHold: false });
    s().addVehicle('竹北', 91, 0, 2);
    for (let i = 0; i < 5; i++) s().addPatient('G');
    const v = s().vehicles[0];
    const g = s().patients.map((p) => p.id);
    s().dispatchManual(g.slice(0, 5), v.id, 'tungyuan', { sixth: true });
    expect(s().patients.filter((p) => p.status === 'sent')).toHaveLength(0);
    s().dispatchManual(g.slice(0, 4), v.id, 'tungyuan');
    expect(s().patients.filter((p) => p.status === 'sent')).toHaveLength(0);
    s().dispatchManual(g.slice(0, 4), v.id, 'tungyuan', { sixth: true });
    expect(s().patients.filter((p) => p.status === 'sent')).toHaveLength(4);
    expect(s().incident.log.map((l) => l.text).some((t) => t.includes('超過核定 5 人），後送官確認加入第 6 人'))).toBe(true);
  });
});

describe('三人車留 1 人協助、出發當下人數、黑牌派車', () => {
  it('三人車留 1 人後以 2 人計：3 名綠傷不需確認；記錄出發當下隨車人數；協助人員可歸隊', () => {
    const s = () => useStore.getState();
    s().clearIncident(); s().setCaseInfo({ name: '測試', drill: true });
    s().updateSettings({ firstVehicleHold: false });
    s().addVehicle('竹北', 91, 1, 2); // 3 人
    for (let i = 0; i < 4; i++) s().addPatient('G');
    const v = () => s().vehicles[0];
    const g = s().patients.map((p) => p.id);
    // 3 人＋3 名綠＝6 人：未確認不能派
    s().dispatchManual(g.slice(0, 3), v().id, 'tungyuan');
    expect(s().patients.filter((p) => p.status === 'sent')).toHaveLength(0);
    s().leaveHelper(v().id);
    expect(v().emt2).toBe(1);
    expect(s().incident.helpers).toHaveLength(1);
    s().dispatchManual(g.slice(0, 3), v().id, 'tungyuan');
    const sent = s().patients.filter((p) => p.status === 'sent');
    expect(sent).toHaveLength(3);
    expect(sent[0].crewAtSent).toBe(2);
    // 車返場後協助人員歸隊
    s().setVehicleStatus(v().id, 'standby');
    s().returnHelper(s().incident.helpers![0].id, v().id);
    expect(v().emt2).toBe(2);
    expect(s().incident.helpers).toHaveLength(0);
  });
  it('黑牌：單獨一車可派、不計入醫院量能；不可與傷患同車', () => {
    const s = () => useStore.getState();
    s().clearIncident(); s().setCaseInfo({ name: '測試', drill: true });
    s().updateSettings({ firstVehicleHold: false });
    s().addVehicle('竹北', 91, 0, 2);
    s().addPatient('K');
    s().addPatient('G');
    const [k, g] = s().patients;
    s().dispatchManual([k.id, g.id], s().vehicles[0].id, 'tungyuan');
    expect(s().patients.filter((p) => p.status === 'sent')).toHaveLength(0);
    s().dispatchManual([k.id], s().vehicles[0].id, 'tungyuan');
    expect(s().patients.find((p) => p.id === k.id)!.status).toBe('sent');
    expect(s().runtime['tungyuan'].used).toEqual({ R: 0, Y: 0, G: 0 });
  });
});
