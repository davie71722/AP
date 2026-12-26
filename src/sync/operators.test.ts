import { describe, expect, it } from 'vitest';
import { isDuplicateName, operatorLabel, operatorList, withOperator } from './operators';
import { redactForView } from './redact';
import { emptyWire } from './wire';

describe('多人共同操作：同名分辨', () => {
  const a = withOperator(undefined, 'devA', '王大維', 100);
  const b = withOperator(a, 'devB', '王大維', 200);
  const c = withOperator(b, 'devC', '李晉緯', 300);
  it('先加入者照填、後加入的同名裝置加編號', () => {
    expect(operatorLabel(c, 'devA', '王大維')).toBe('王大維');
    expect(operatorLabel(c, 'devB', '王大維')).toBe('王大維(2)');
    expect(operatorLabel(c, 'devC', '李晉緯')).toBe('李晉緯');
    expect(operatorList(c)).toEqual(['王大維', '王大維(2)', '李晉緯']);
  });
  it('只提醒後加入的那一支', () => {
    expect(isDuplicateName(c, 'devA', '王大維')).toBe(false);
    expect(isDuplicateName(c, 'devB', '王大維')).toBe(true);
    expect(isDuplicateName(undefined, 'devA', '王大維')).toBe(false);
  });
  it('重複登記不產生新物件（不會一直觸發同步）；改名後更新', () => {
    expect(withOperator(c, 'devB', '王大維', 999)).toBe(c);
    const d = withOperator(c, 'devB', '陳小明', 400);
    expect(operatorList(d)).toEqual(['王大維', '李晉緯', '陳小明']);
  });
  it('沒有共享時照填姓名', () => expect(operatorLabel(undefined, 'x', '王大維')).toBe('王大維'));
  it('唯讀者收不到操作人員名單', () => {
    const w = { ...emptyWire(), incident: { operators: { u: 1, v: c }, name: { u: 1, v: '案件' } } };
    const r = redactForView(w);
    expect(r.incident.operators).toBeUndefined();
    expect(r.incident.name?.v).toBe('案件');
    expect(w.incident.operators.v).toBe(c);
  });
});
