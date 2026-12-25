import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { redactForView, VIEW_HIDDEN_PATIENT_FIELDS } from './redact';
import { buildReport, buildTransportReport } from '../report/report';
import type { Wire } from './wire';
import { useStore } from '../store/store';
import type { Patient } from '../types';

const p: Patient = {
  id: 'p1', color: 'R', label: '紅1-A', num: 1, redClass: 'A', prevLabels: [], seq: 1, tags: ['burn'], status: 'sent',
  hospitalId: 'tungyuan', vehicleId: 'v1', sentAt: Date.now(), note: '左大腿開放性骨折', history: [{ at: 1, action: '加標籤：燒傷' }],
  trauma: [{ id: 'tq', at: 1 } as never], wounds: [{ region: '左大腿', type: '撕裂傷', cm: 5, deg: '' } as never],
  personal: { name: '王大明', phone: '0912345678', patNo: 'A123' }, injury: { kind: 'known', at: 1 },
};
const wire = { patients: { p1: { v: p, t: 1, by: 'd' } }, vehicles: {}, runtime: {}, incident: {}, log: {}, counters: { R: 1, Y: 0, G: 0, K: 0 }, seq: 1 } as unknown as Wire;

describe('唯讀觀看者資料遮蔽', () => {
  it('移除傷勢、處置、註解、標籤、病人紀錄與個案備註；保留回報需要的欄位', () => {
    const v = redactForView(wire).patients.p1.v!;
    for (const f of VIEW_HIDDEN_PATIENT_FIELDS) if (f !== 'tags' && f !== 'history') expect(v).not.toHaveProperty(f);
    expect(v.tags).toEqual([]);
    expect(v.history).toEqual([]);
    expect(v.label).toBe('紅1-A');
    expect(v.hospitalId).toBe('tungyuan');
    expect(wire.patients.p1.v!.note).toBe('左大腿開放性骨折'); // 不改動原資料
  });
  it('遮蔽後的回報文字不含傷勢、處置與個資', () => {
    const v = redactForView(wire).patients.p1.v!;
    const txt = buildTransportReport([v], []) + buildReport(useStore.getState().incident, [v], [], {}, Date.now());
    for (const s of ['骨折', '撕裂', '止血帶', '王大明', '0912', 'A123', '燒傷']) expect(txt).not.toContain(s);
  });
  it('伺服器遮蔽欄位與 App 一致', () => {
    const gs = readFileSync(new URL('../../gas/Code.gs', import.meta.url), 'utf8');
    const m = gs.match(/var VIEW_HIDDEN_ = \[([^\]]+)\]/);
    expect(m).toBeTruthy();
    const fields = m![1].split(',').map((x) => x.trim().replace(/'/g, ''));
    expect(fields).toEqual([...VIEW_HIDDEN_PATIENT_FIELDS]);
  });
});
