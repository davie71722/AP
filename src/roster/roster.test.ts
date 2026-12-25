import { describe, expect, it } from 'vitest';
import { areaOf, dialable, directorMessage, smsUrl, type RosterItem } from './roster';
import { DEFAULT_SETTINGS, type Incident, type Patient } from '../types';

const it0 = (p: Partial<RosterItem>): RosterItem => ({ cat: '指導醫師', name: '測試', title: '醫師', org: '', area: '', phone: '', note: '', ...p });

describe('指導醫師名冊', () => {
  it('區域：有填用填的；沒填依醫院縣市；縣府單位歸竹縣', () => {
    expect(areaOf(it0({ org: '竹北東元' }))).toBe('竹縣');
    expect(areaOf(it0({ org: '新竹馬偕' }))).toBe('竹市');
    expect(areaOf(it0({ org: '新竹縣政府衛生局' }))).toBe('竹縣');
    expect(areaOf(it0({ org: '新竹馬偕', area: '竹縣' }))).toBe('竹縣');
    expect(areaOf(it0({ org: '' }))).toBe('');
  });
  it('電話與簡訊連結', () => {
    expect(dialable('0912-345 678')).toBe('0912345678');
    expect(smsUrl('0912-345678', '請回電 A&B')).toBe('sms:0912345678?&body=%E8%AB%8B%E5%9B%9E%E9%9B%BB%20A%26B');
  });
  it('訊息不含病人姓名、電話；帶代碼、檢傷與傷勢', () => {
    const inc = { types: [], location: { kind: 'pin', label: '竹北體育場', lat: 0, lng: 0 }, startAt: 1, name: '看台倒塌', date: '2026-12-25', drill: true, settings: DEFAULT_SETTINGS, log: [] } as unknown as Incident;
    const p = {
      id: 'p1', color: 'R', label: '紅1-A', status: 'waiting', tags: [], history: [], prevLabels: [],
      personal: { name: '王大明', phone: '0911222333', age: '45' },
      trauma: [{ id: 'r-head', name: '重度頭部外傷', acts: ['意識不清'] }],
    } as unknown as Patient;
    const g = directorMessage('guidance', inc, [p], [], '王小明', Date.now(), p);
    expect(g).toContain('紅1-A');
    expect(g).toContain('重度頭外傷併意識不清');
    expect(g).toContain('後送官：王小明');
    expect(g).not.toContain('王大明');
    expect(g).not.toContain('0911222333');
    const m = directorMessage('mci', inc, [p], [], '王小明', Date.now());
    expect(m).toContain('傷患：1 人');
    expect(m).not.toContain('王大明');
  });
});

describe('名冊醫院名稱比對（台／臺、簡稱）', () => {
  const it2 = (org: string) => areaOf({ cat: '指導醫師', name: 'x', title: '', org, area: '', phone: '', note: '' });
  it.each([
    ['台大新竹生醫', '竹縣'],
    ['生醫台大', '竹縣'],
    ['竹東台大', '竹縣'],
    ['台大新竹分院', '竹市'],
    ['新竹台大', '竹市'],
    ['竹北東元', '竹縣'],
    ['新竹馬偕', '竹市'],
    ['新竹縣衛生局', '竹縣'],
  ])('%s → %s', (org, area) => expect(it2(org)).toBe(area));
});

describe('業務單位指定的醫院簡稱', () => {
  const area = (org: string) => areaOf({ cat: '指導醫師', name: 'x', title: '', org, area: '', phone: '', note: '' });
  it('竹縣 6 家、竹市 6 家都正確分區', () => {
    for (const o of ['竹北東元', '生醫台大', '新竹中國', '竹東台大', '新竹北榮', '湖口仁慈']) expect(area(o)).toBe('竹縣');
    for (const o of ['新竹台大', '新竹馬偕', '新竹兒醫', '新竹國泰', '新竹國軍', '新竹南門']) expect(area(o)).toBe('竹市');
  });
});
