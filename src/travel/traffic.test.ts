import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../types';
import { ambulanceSpeed, rushFactor, timeFactor } from './traffic';

const at = (day: number, h: number, m = 0) => new Date(2026, 10, 16 + day, h, m); // 2026-11-16 為週一

describe('時段與救護車走路肩', () => {
  it('平日上下班尖峰 ×1.3、夜間 ×0.9、週末 ×1.0', () => {
    expect(rushFactor(at(0, 8))).toBe(1.3);
    expect(rushFactor(at(0, 18, 30))).toBe(1.3);
    expect(rushFactor(at(0, 9, 15))).toBe(1.15);
    expect(rushFactor(at(0, 23))).toBe(0.9);
    expect(rushFactor(at(5, 8))).toBe(1.0);
    expect(rushFactor(at(0, 13))).toBe(1.0);
  });
  it('一般行車時間依時段調整；手動倍率優先', () => {
    expect(timeFactor(at(0, 8))).toBeCloseTo(1.3);
    expect(timeFactor(at(0, 13))).toBe(1);
    expect(timeFactor(at(0, 8), 1.6)).toBe(1.6);
  });
  it('救護車速度：預設 1.5 倍，沒有設定的舊案件也用 1.5', () => {
    expect(ambulanceSpeed({ ambulanceSpeed: 1.25 })).toBe(1.25);
    expect(ambulanceSpeed({})).toBe(1.5);
    expect(DEFAULT_SETTINGS.ambulanceSpeed).toBe(1.5);
  });
});
