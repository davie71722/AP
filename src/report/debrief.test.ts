import { describe, expect, it } from 'vitest';
import { debriefLines, debriefStats, type TrackSample } from './debrief';
import type { Patient } from '../types';

const M = 60000;
describe('事後檢討數據', () => {
  it('紅黃待送且無可派車的累計時間、派車趟數、紅傷等待；註明 AI 計算僅供參考', () => {
    const track: TrackSample[] = [
      [0, 1, 1, 2, 0, 3],
      [5 * M, 0, 1, 1, 0, 3], // 0 可派、紅 1 → 計時
      [12 * M, 1, 1, 0, 0, 3],
      [20 * M, 0, 1, 0, 0, 0],
    ];
    const ps = [
      { id: 'a', color: 'R', label: '紅1-A', status: 'sent', vehicleId: 'v1', sentAt: 3 * M, history: [{ at: 0, action: '' }] },
      { id: 'g', color: 'G', label: '綠1', status: 'sent', vehicleId: 'v1', sentAt: 3 * M, history: [{ at: 0, action: '' }] },
      { id: 'b', color: 'R', label: '紅2-B', status: 'sent', vehicleId: 'v2', sentAt: 12 * M, history: [{ at: 0, action: '' }] },
    ] as unknown as Patient[];
    const s = debriefStats(track, ps, 30 * M);
    expect(s.noCarMin).toBe(7);
    expect(s.trips.map((t) => t.colors.join(''))).toEqual(['RG', 'R']);
    const lines = debriefLines(track, ps, 30 * M).join('\n');
    expect(lines).toContain('AI 系統依案件紀錄自動產生與計算，僅供參考');
    expect(lines).toContain('派車：2 趟（紅 2、黃 0、綠 1 人次）');
    expect(lines).toContain('紅傷現場等待：平均 8 分、最久 12 分（紅2-B）');
    expect(lines).toContain('累計 7 分');
    expect(lines).not.toMatch(/良好|不佳|應該|建議|太慢|很好/);
  });
});
