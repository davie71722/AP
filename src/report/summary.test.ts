import { describe, expect, it } from 'vitest';
import { initialRuntimes } from '../data/hospitals';
import { DEFAULT_SETTINGS, type Incident, type Patient, type Vehicle } from '../types';
import { photoPanel, briefInjury, buildReport, buildSummary, buildTransportReport, dispatchShareText, morgueText, headcount, headcountText, hospitalNotice } from './report';

const T = (h: number, m: number) => new Date(2026, 10, 21, h, m).getTime();
const P = (id: string, color: Patient['color'], num: number, extra: Partial<Patient> = {}): Patient => ({
  id,
  color,
  label: `${{ R: '紅', Y: '黃', G: '綠', K: '黑' }[color]}${num}`,
  num,
  prevLabels: [],
  seq: num,
  tags: [],
  status: 'waiting',
  history: [],
  ...extra,
});

describe('案件總結', () => {
  it('條列、沒有的不寫，含傷患明細', () => {
    const incident: Incident = {
      types: ['traffic'],
      location: { kind: 'pin', label: '竹北 24.82, 121.02', lat: 24.82, lng: 121.02 },
      startAt: T(14, 0),
      endAt: T(15, 10),
      settings: DEFAULT_SETTINGS,
      log: [{ at: T(14, 5), text: '⚠ 特殊事件｜檢傷升級為紅傷：黃1 → 紅2-B' }],
      milestones: { 大隊抵達: T(14, 12) },
    };
    const v: Vehicle = { id: 'v1', name: '竹北91', unit: '竹北', source: 'county', originLat: 0, originLng: 0, status: 'transport', addedAt: T(14, 3), trips: 1, emt2: 2, emtp: 0 } as Vehicle;
    const patients = [
      P('a', 'R', 1, { redClass: 'A', label: '紅1-A', status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: T(14, 20), trauma: [{ id: 'r-pelvis', name: '不穩定骨盆骨折', acts: ['骨盆固定帶固定'] }] }),
      P('b', 'G', 1, { status: 'left' }),
      P('c', 'Y', 2),
    ];
    const s = buildSummary(incident, patients, [v], initialRuntimes(), T(15, 30));
    expect(s).toContain('• 結束時間：2026/11/21 15:10');
    expect(s).toContain('• 時間軸：開始 14:00、大隊抵達 14:12、首車出發 14:20、結束 15:10（歷時 70 分）');
    expect(s).toContain('• 傷患總數：3（1紅 1黃 1綠）');
    expect(s).toContain('• 自行離開：1（綠1）');
    expect(s).toContain('• 未後送：1（黃2）');
    expect(s).toContain('• 檢傷升級為紅傷：1 位（黃1 → 紅2-B）');
    expect(s).toContain('• 各院收治：竹北東元 1紅（紅1-A）');
    expect(s).toContain('• 救護車：1 台、共 1 趟（竹北91 1趟）');
    expect(s).toContain('紅1-A｜竹北91 14:20 ➔ 竹北東元｜不穩定骨盆骨折；處置予骨盆固定帶固定。');
    expect(s).not.toContain('關閉醫院');
    expect(s).not.toContain('其他車輛');
  });
});

describe('人數核對、受困、通報醫院', () => {
  const incident: Incident = { types: ['traffic'], location: null, startAt: T(14, 0), endAt: null, settings: DEFAULT_SETTINGS, log: [] };
  const v = { id: 'v1', name: '竹北91' } as Vehicle;
  const ps = [
    P('a', 'R', 1, { redClass: 'A', label: '紅1-A', status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: T(14, 20), arriveAt: T(14, 32), extricatedAt: T(14, 15) }),
    P('b', 'G', 1, { status: 'left' }),
    P('c', 'Y', 2, { trapped: true }),
    P('d', 'K', 1),
  ];
  it('總數＝已送＋離開＋待送＋黑', () => {
    expect(headcountText(ps)).toBe('4＝已送 1＋離開 1＋待送 1＋黑 1 ✔');
    expect(headcount(ps).ok).toBe(true);
  });
  it('回報與總結列出受困', () => {
    expect(buildReport(incident, ps, [v], initialRuntimes(), T(14, 40))).toContain('• 受困中：黃2');
    const s = buildSummary(incident, ps, [v], initialRuntimes(), T(14, 40));
    expect(s).toContain('• 受困：2（紅1-A 14:15 脫困、黃2 受困中）');
    expect(s).toContain('• 人數核對：4＝已送 1＋離開 1＋待送 1＋黑 1 ✔');
    expect(s).toContain('紅1-A｜竹北91 14:20 ➔ 竹北東元｜受困，14:15 脫困。');
  });
  it('每趟通報醫院文字', () => {
    const t = hospitalNotice([ps[0]], v, incident);
    expect(t).toBe(
      ['【MCI 後送通報｜竹北東元】', '• 車號：竹北91', '• 事件類型：車禍', '• 出發：14:20', '• 預估抵院：14:32', '• 人數：1（紅1）', '• 紅1-A：受困，14:15 脫困。'].join('\n'),
    );
  });
});

describe('後送病患傷情初步報告', () => {
  it('列出醫院、後送時間、由誰後送與傷情', () => {
    const v = { id: 'v1', name: '竹北91' } as Vehicle;
    const ps = [
      P('b', 'G', 1, { status: 'sent', byDuty: true, sentAt: T(14, 30) }),
      P('a', 'R', 1, { label: '紅1-A', status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: T(14, 20), trauma: [{ id: 'r-pelvis', name: '不穩定骨盆骨折', acts: ['骨盆固定帶固定'] }] }),
      P('c', 'Y', 2),
    ];
    expect(buildTransportReport(ps, [v])).toBe(
      ['【後送病患傷情初步報告】', '• 紅1-A｜拍拍尺未掃｜竹北東元｜14:20 竹北91後送｜不穩定骨盆骨折。', '• 綠1｜拍拍尺未掃｜未定醫院｜14:30 勤務車後送'].join('\n'),
    );
    expect(buildTransportReport([ps[2]], [v])).toBe('');
  });
});

describe('發車分享與黑牌區', () => {
  it('發車分享：車輛、醫院、ETA、檢傷與精簡傷勢', () => {
    const v = { id: 'v1', name: '竹北91' } as Vehicle;
    const p = P('a', 'R', 1, {
      label: '紅1-A', status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: T(14, 20), arriveAt: T(14, 32),
      trauma: [{ id: 'r-amp', name: '創傷性截肢', sides: ['右下肢'], acts: ['已上止血帶(14:10)', '已打雙線IV'] }],
    });
    expect(briefInjury(p)).toBe('創傷性截肢(右下肢)；止血帶 右下肢 14:10');
    expect(dispatchShareText([p], [v])).toBe('【發車】竹北91 ➔ 竹北東元｜ETA 14:32（14:20 出發）\n• 紅1-A：創傷性截肢(右下肢)；止血帶 右下肢 14:10');
  });
  it('黑牌區：待移交／已移交、暫置區、看守', () => {
    const inc: Incident = { types: [], location: null, startAt: T(14, 0), settings: DEFAULT_SETTINGS, log: [], morgue: { location: '收費站南側' } };
    const ks = [P('k1', 'K', 1, { policeAt: T(15, 0) }), P('k2', 'K', 2)];
    expect(morgueText(inc, ks)).toBe('黑 2（待移交 1、已移交 1）｜暫置區 收費站南側｜⚠ 無人看守');
    expect(buildSummary(inc, ks, [], initialRuntimes(), T(15, 10))).toContain('• 黑：2（黑1 15:00 移交警方、黑2 待移交）');
    expect(morgueText(inc, [])).toBe('');
  });
});

describe('個案備註不外流', () => {
  it('姓名、年齡、電話不出現在任何分享或回報文字', () => {
    const inc: Incident = { types: ['traffic'], location: null, startAt: T(14, 0), settings: DEFAULT_SETTINGS, log: [] };
    const v = { id: 'v1', name: '竹北91' } as Vehicle;
    const p = P('a', 'R', 1, {
      status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: T(14, 20), arriveAt: T(14, 32), note: '酒味',
      personal: { name: '王小明', age: '35', sex: '男', phone: '0912345678', patNo: 'PP-778' },
    });
    const texts = [
      dispatchShareText([p], [v]),
      hospitalNotice([p], v, inc),
      buildTransportReport([p], [v]),
      buildReport(inc, [p], [v], initialRuntimes(), T(14, 40)),
      buildSummary(inc, [p], [v], initialRuntimes(), T(14, 40)),
    ].join('\n');
    for (const x of ['王小明', '0912345678', '35 歲']) expect(texts).not.toContain(x);
    expect(texts).toContain('酒味');
    // 拍拍尺號碼隨發車分享與通報醫院
    expect(dispatchShareText([p], [v])).toContain('• 紅1（拍拍尺 PP-778）');
    expect(hospitalNotice([p], v, inc)).toContain('• 紅1（拍拍尺 PP-778）');
  });
});

describe('合成照片資訊欄', () => {
  it('牌色、性別、年齡、拍拍尺、醫院、送醫時間；不含姓名電話', () => {
    const v = { id: 'v1', name: '竹北91' } as Vehicle;
    const p = P('a', 'R', 1, {
      label: '紅1-A', status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: T(14, 20), arriveAt: T(14, 32), note: '酒味',
      trauma: [{ id: 'r-amp', name: '創傷性截肢', sides: ['右下肢'], acts: ['已上止血帶(14:10)'] }],
      personal: { name: '王小明', phone: '0912', sex: '男', age: '35', patNo: 'PP-0778' },
    });
    const panel = photoPanel(p, [v]);
    expect(panel).toEqual({
      color: 'R',
      badge: '紅牌 紅1-A',
      side: '男｜35 歲',
      rows: [
        ['拍拍尺', 'PP-0778'],
        ['醫院', '竹北東元'],
        ['送醫時間', '出發 14:20｜ETA 14:32'],
        ['車輛', '竹北91'],
        ['傷勢', '創傷性截肢(右下肢)；止血帶 右下肢 14:10。酒味'],
      ],
    });
    expect(JSON.stringify(panel)).not.toMatch(/王小明|0912/);
    expect(photoPanel(P('b', 'G', 1), [v]).rows[1]).toEqual(['醫院', '尚未送醫']);
  });
});

describe('案件名稱與演練標示', () => {
  it('發車分享、合成照片、回報帶案件名稱；演練加標示', () => {
    const inc: Incident = { types: [], location: null, startAt: T(14, 0), settings: DEFAULT_SETTINGS, log: [], name: '國1竹北段追撞', date: '2026-11-23', drill: true };
    const v = { id: 'v1', name: '竹北91' } as Vehicle;
    const p = P('a', 'R', 1, { status: 'sent', hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: T(14, 20), arriveAt: T(14, 32) });
    expect(dispatchShareText([p], [v], inc).split('\n')[0]).toBe('【演練】【發車】國1竹北段追撞｜竹北91 ➔ 竹北東元｜ETA 14:32（14:20 出發）');
    const panel = photoPanel(p, [v], inc);
    expect(panel.badge).toBe('演練｜紅牌 紅1');
    expect(panel.rows[0]).toEqual(['案件', '【演練】國1竹北段追撞（2026/11/23）']);
    expect(buildReport(inc, [p], [v], initialRuntimes(), T(14, 40))).toContain('• 案件：【演練】國1竹北段追撞（2026/11/23）');
    expect(hospitalNotice([p], v, inc).split('\n')[0]).toBe('【演練】【MCI 後送通報｜竹北東元】');
  });
});

describe('紅傷現場等待（事後檢討）', () => {
  it('檢傷到出發；受困從脫困起算；仍在現場算到統計時間', async () => {
    const { redWaitText } = await import('./report');
    const t = (m: number) => 1_000_000 + m * 60000;
    const ps = [
      { id: 'a', color: 'R', label: '紅1-A', status: 'sent', history: [{ at: t(0), action: '' }], sentAt: t(4) },
      { id: 'b', color: 'R', label: '紅2-C', status: 'sent', history: [{ at: t(0), action: '' }], extricatedAt: t(10), sentAt: t(16) },
      { id: 'c', color: 'R', label: '紅3-B', status: 'waiting', history: [{ at: t(2), action: '' }] },
    ] as unknown as import('../types').Patient[];
    expect(redWaitText(ps, t(20))).toBe('平均 9 分、最久 18 分（紅3-B）｜仍在現場 1 位');
  });
});
