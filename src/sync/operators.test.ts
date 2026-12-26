import { describe, expect, it } from 'vitest';
import { isDuplicateName, nameTaken, operatorLabel, operatorList, withOperator } from './operators';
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

describe('同名與員工編號', () => {
  const a = withOperator(undefined, 'devA', '王大維', 100, 'h1');
  it('同名、員編不同：後來的人不能加入；員編相同可以', () => {
    expect(nameTaken(a, 'devB', '王大維', 'h2')).toBe(true);
    expect(nameTaken(a, 'devB', '王 大維', 'h2')).toBe(true);
    expect(nameTaken(a, 'devB', '王大維', 'h1')).toBe(false);
    expect(nameTaken(a, 'devB', '李晉緯', 'h2')).toBe(false);
    expect(nameTaken(undefined, 'devB', '王大維', 'h2')).toBe(false);
  });
  it('兩支幾乎同時加入：先登記的留下，後登記的擋下', () => {
    const both = withOperator(a, 'devB', '王大維', 200, 'h2');
    expect(nameTaken(both, 'devA', '王大維', 'h1')).toBe(false);
    expect(nameTaken(both, 'devB', '王大維', 'h2')).toBe(true);
  });
  it('自己更正打錯的員編：不會被自己擋下，也保留先加入的順序', () => {
    expect(nameTaken(a, 'devA', '王大維', 'h9')).toBe(false);
    expect(withOperator(a, 'devA', '王大維', 500, 'h9').devA).toEqual({ name: '王大維', at: 100, idh: 'h9' });
  });
  it('同一人兩支裝置：紀錄不加編號、不提醒，名單列一次', () => {
    const two = withOperator(a, 'devB', '王大維', 200, 'h1');
    expect(operatorLabel(two, 'devB', '王大維')).toBe('王大維');
    expect(isDuplicateName(two, 'devB', '王大維')).toBe(false);
    expect(operatorList(two)).toEqual(['王大維（2 支裝置）']);
  });
  it('舊版手機沒有員編：不擋，維持提醒與編號', () => {
    const old = withOperator(a, 'devO', '王大維', 200);
    expect(nameTaken(old, 'devA', '王大維', 'h1')).toBe(false);
    expect(operatorLabel(old, 'devO', '王大維')).toBe('王大維(2)');
  });
});
