import { describe, expect, it } from 'vitest';
import { cleanEid, eidHash, validEid, validName } from './consent';

describe('操作人員姓名檢查', () => {
  it('中文全名可、純數字與特殊符號不可', () => {
    expect(validName('王小明')).toBe(true);
    expect(validName('歐陽 娜娜')).toBe(true);
    expect(validName('Wang Xiaoming')).toBe(true);
    expect(validName('')).toBe(false);
    expect(validName('王')).toBe(false);
    expect(validName('12345')).toBe(false);
    expect(validName('王小明!')).toBe(false);
    expect(validName('@@')).toBe(false);
  });
});

describe('員工編號', () => {
  it('2–20 個英文字母或數字；全形、空白、大小寫視為相同', () => {
    for (const x of ['A12345', '1234', 'hc-0912', ' Ａ1001 ']) expect(validEid(x), x).toBe(true);
    for (const x of ['', '1', '員編', 'A123!', '-12', 'A'.repeat(21)]) expect(validEid(x), x).toBe(false);
    expect(cleanEid(' ａ 1001')).toBe('A1001');
    expect(eidHash('王大維', 'a1001')).toBe(eidHash('王 大維', 'Ａ1001'));
  });
  it('比對碼不含員編原文，員編不同就不同', () => {
    expect(eidHash('王大維', 'A1001')).not.toContain('1001');
    const all = new Set(Array.from({ length: 5000 }, (_, i) => eidHash('王大維', `A${i}`)));
    expect(all.size).toBe(5000);
  });
});
