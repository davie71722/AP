import { beforeEach, describe, expect, it } from 'vitest';
import { HOSPITALS } from '../data/hospitals';
import { useStore } from '../store/store';
import { onestopCsv, onestopJson, onestopSheet, parseColor, parseImport, parseVehicle, planImport, readTextFile, temsisTime } from './onestop';

const st = () => useStore.getState();
const plan = (text: string) => planImport(parseImport(text), st().patients, st().vehicles, st().incident);
const run = (text: string) => st().importList(plan(text));
const by = (no: string) => st().patients.find((p) => p.personal?.patNo === no)!;

beforeEach(() => {
  st().clearIncident();
  st().setCaseInfo({ drill: true, name: '一站通測試' });
  useStore.setState((s) => ({ incident: { ...s.incident, location: { kind: 'township', label: '竹北', lat: 24.8383, lng: 121.0077, township: '竹北' } as never, startAt: Date.now() } }));
});

describe('讀名單', () => {
  it('Excel 貼上（Tab）、CSV、空白分隔、沒有標題列都讀得到', () => {
    const want = [['A0123', 'R', '男', '45'], ['A0124', 'Y', '女', undefined]];
    const got = (t: string) => parseImport(t).rows.map((r) => [r.tagNo, r.color, r.sex, r.age]);
    expect(got('傷票編號\t檢傷分級\t性別\t年齡\nA0123\t紅\t男\t45\nA0124\t黃色\t女\t')).toEqual(want);
    expect(got('檢傷顏色,拍拍尺號碼,年齡,性別\r\n紅傷,A0123,45歲,男性\r\nYELLOW,A0124,,F\r\n')).toEqual(want);
    expect(got('A0123 紅 男 45歲\nA0124　黃　女')).toEqual(want);
    expect(got('tagNo,sceneColor,patientGender,patientAge\nA0123,R,106001,45\nA0124,Y,106002,')).toEqual(want);
  });
  it('純數字的號碼不會被當成年齡；QR 內容是網址也能取出號碼', () => {
    expect(parseImport('100123 綠 女 8').rows[0]).toMatchObject({ tagNo: '100123', color: 'G', age: '8' });
    expect(parseImport('https://example.org/t?id=A0999 紅').rows[0].tagNo).toBe('A0999');
  });
  it('CSV 引號、欄內逗號與換行', () => {
    expect(parseImport('傷票號碼,檢傷,傷勢\nA1,紅,"右手骨折, 出血\n意識清楚"').rows[0].note).toBe('右手骨折, 出血\n意識清楚');
  });
  it('看不懂的列要列出原因，不默默漏掉；數字級數不猜', () => {
    const r = parseImport('傷票號碼,檢傷\nA1,紅\nA2,2\n,黃\nA4,\n');
    expect(r.rows.map((x) => x.tagNo)).toEqual(['A1']);
    expect(r.skipped.map((x) => [x.line, x.reason])).toEqual([[3, '看不懂檢傷「2」（只認紅黃綠黑）'], [4, '沒有拍拍尺號碼，無法對應是哪一位'], [5, '沒有檢傷顏色']]);
    expect(['1', '一級', '', '紅黃'].map(parseColor)).toEqual([null, null, null, null]);
  });
  it('姓名、電話、送醫資料有欄位也不匯入，並告訴使用者', () => {
    const r = parseImport('傷票號碼,姓名,電話,檢傷,送醫醫院\nA1,王小明,0912345678,紅,東元');
    expect(r.ignored).toEqual(['姓名、電話等個資', '送醫資料（派車以本系統登錄為準）']);
    expect(JSON.stringify(r)).not.toMatch(/王小明|0912345678|東元/);
  });
  it('車輛代號：可整串貼，認不得的不亂建', () => {
    expect(parseImport('新工91、湖口 92、竹北93').vehicles).toEqual(['新工91', '湖口92', '竹北93']);
    expect(parseImport('新工91 湖口92\nA1 紅').vehicles).toEqual(['新工91', '湖口92']);
    expect(parseImport('出勤車輛代號\n新工91\n火星99').skipped[0].reason).toContain('火星99');
    expect([parseVehicle('新工分隊91'), parseVehicle('新竹市1'), parseVehicle('ABC-1234')]).toEqual(['新工91', '新竹市1', null]);
  });
  it('壞掉的檔案不會當機', () => {
    for (const t of ['', '   \n\n', '{', '[]', '{"patients":5}', '[null,1,"a"]', '"""', ',,,\n,,,', '\t\t\n', '傷票號碼', '{"patients":[{"tagNo":{"a":1}}]}']) expect(() => plan(t)).not.toThrow();
  });
  it('Big5 的 CSV 也讀得到', async () => {
    // 「紅」的 Big5 編碼是 AC F5
    const blob = new Blob([new Uint8Array([0x41, 0x31, 0x20, 0xac, 0xf5])]);
    expect(parseImport(await readTextFile(blob)).rows[0]).toMatchObject({ tagNo: 'A1', color: 'R' });
  });
});

describe('比對與寫入', () => {
  it('新增傷患與趕赴中車輛；同一份再匯入一次不會重複', () => {
    const list = 'A1 紅 男 45\nA2 黃\nA3 綠\n新工91、湖口92';
    run(list);
    expect(st().patients.map((p) => p.label)).toEqual(['紅1', '黃1', '綠1']);
    expect(st().vehicles.map((v) => [v.name, v.status, v.unk])).toEqual([['新工91', 'enroute', 2], ['湖口92', 'enroute', 2]]);
    const again = plan(list);
    expect(again.items.map((x) => x.kind)).toEqual(['same', 'same', 'same']);
    expect(again.vehicles).toEqual([]);
    st().addPatient('R', 'A');
    expect(st().patients.at(-1)?.label).toBe('紅2-A');
  });
  it('已有的傷患：變重預設改、變輕或黑牌要自己勾、已送出不動；不蓋掉現場填的資料', () => {
    run('A1 黃\nA2 紅\nA3 綠 女\nA4 黃');
    st().setPatientNote(by('A3').id, '現場註解');
    useStore.setState((s) => ({ patients: s.patients.map((p) => (p.personal?.patNo === 'A4' ? { ...p, status: 'sent' as const } : p)) }));
    const pl = plan('a1 紅\nA2 黃\nA3 綠 男 30 名單註解\nA4 紅');
    expect(pl.items.map((x) => [x.kind, 'worse' in x ? x.worse : undefined])).toEqual([['color', true], ['color', false], ['fill', undefined], ['done', undefined]]);
    st().importList({ items: pl.items.filter((x) => !(x.kind === 'color' && !x.worse)), vehicles: [] });
    expect([by('A1').color, by('A2').color, by('A4').color]).toEqual(['R', 'R', 'Y']);
    expect([by('A3').personal?.sex, by('A3').personal?.age, by('A3').note]).toEqual(['女', '30', '現場註解']);
    expect(plan('A1 黑').items[0]).toMatchObject({ kind: 'color', worse: false });
  });
  it('名單內號碼重複：以最後一筆為準並提醒', () => {
    const p = plan('A1 黃\nA1 紅');
    expect([p.items.length, p.items[0].row.color, p.repeated]).toEqual([1, 'R', ['A1']]);
  });
  it('匯入達 15 人自動成立大量傷病患；案件結束後不能匯入', () => {
    run(Array.from({ length: 15 }, (_, i) => `B${100 + i} 綠`).join('\n'));
    expect(st().incident.mci?.by).toBe('count');
    st().endIncident();
    run('C1 紅');
    expect(st().patients.length).toBe(15);
  });
});

describe('匯出', () => {
  const setup = () => {
    st().setCaseNo('1160101-0001');
    st().addVehicle('新工', 91, 0, 0, 0, 2);
    st().addVehicle('湖口', 91, 1, 1);
    run('A1 紅 男 45\nA2 黃');
    st().setPersonal(by('A1').id, { name: '王小明', phone: '0912345678' });
    st().dispatchManual([by('A1').id], st().vehicles.find((v) => v.name === '湖口91')!.id, 'tungyuan');
  };
  it('時間用 TEMSIS 格式（台灣時區）', () => expect(temsisTime(Date.UTC(2016, 6, 4, 12, 36, 35))).toBe('2016-07-04T20:36:35+08:00'));
  it('三種匯出都不含姓名、電話；醫院代碼開頭的 0 保留', () => {
    setup();
    const { incident, patients, vehicles } = st();
    const csv = onestopCsv(incident, patients, vehicles);
    const json = JSON.stringify(onestopJson(incident, patients, vehicles));
    const sheet = onestopSheet(incident, patients, vehicles);
    for (const t of [csv, json, sheet]) {
      expect(t).not.toMatch(/王小明|0912345678/);
      for (const w of ['A1', '1160101-0001', '湖口91', '0933050018']) expect(t).toContain(w);
    }
    expect(sheet).not.toMatch(/男|45/);
    expect(sheet).toContain('還沒送出 1 位');
  });
  it('交換檔用 TEMSIS 代碼；預估到院不冒充實際到院時間', () => {
    setup();
    const j = onestopJson(st().incident, st().patients, st().vehicles);
    expect(j.patients[0]).toMatchObject({ tagNo: 'A1', sceneColor: 'R', patientGender: '106001', patientAge: 45, patientAgeUnit: '107001', EMSUnit: '湖口91', destinationId: '0933050018', patientDisposition: '128001' });
    expect(JSON.stringify(j)).not.toContain('arriveHospitalDateTime');
    expect(j.patients[1]).not.toHaveProperty('EMSUnit');
  });
  it('匯出的 CSV、交換檔再匯入另一台：傷患、顏色、年齡性別、案號都一致', () => {
    setup();
    const { incident, patients, vehicles } = st();
    const files = [onestopCsv(incident, patients, vehicles), JSON.stringify(onestopJson(incident, patients, vehicles))];
    for (const f of files) {
      st().clearIncident();
      st().setCaseInfo({ drill: true, name: '另一台' });
      useStore.setState((s) => ({ incident: { ...s.incident, startAt: Date.now() } }));
      expect(parseImport(f).skipped).toEqual([]);
      run(f);
      expect(st().patients.map((p) => [p.personal?.patNo, p.color, p.personal?.sex, p.personal?.age, p.status])).toEqual([['A1', 'R', '男', '45', 'waiting'], ['A2', 'Y', undefined, undefined, 'waiting']]);
      expect(st().incident.caseNo).toBe('1160101-0001');
    }
  });
  it('試算表公式開頭的文字不會被 Excel 執行', () => {
    run('A1 紅');
    st().setPatientNote(by('A1').id, '=HYPERLINK("x")');
    expect(onestopCsv(st().incident, st().patients, [])).toContain(`"'=HYPERLINK(""x"")`);
  });
  it('26 家醫院都有 10 碼醫事機構代碼', () => {
    expect(HOSPITALS.every((h) => /^\d{10}$/.test(h.nhiCode ?? ''))).toBe(true);
  });
});
