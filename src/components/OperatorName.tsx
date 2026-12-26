// 多人共同操作：同名提醒與操作人員名單
import { useState } from 'react';
import { deviceId, reenterName, useConsent } from '../security/consent';
import { useStore } from '../store/store';
import { useSync } from '../sync/client';
import { isDuplicateName, operatorLabel, operatorList } from '../sync/operators';

/** 後來加入的同名者看到：紀錄會怎麼標，也可以馬上改名 */
export function SameNameBanner() {
  const ops = useStore((s) => s.incident.operators);
  const role = useSync((s) => s.role);
  const name = useConsent((s) => s.operator?.name ?? '');
  const [ok, setOk] = useState('');
  if (role !== 'edit' || !name || ok === name || !isDuplicateName(ops, deviceId(), name)) return null;
  return (
    <div className="conflict-bar same-name" role="alert">
      <b>⚠ 這個案件已經有人用「{name}」操作</b>
      <div>你的操作紀錄會標成「{operatorLabel(ops, deviceId(), name)}」。如果你不是{name}，請改填自己的姓名。</div>
      <div className="grid g2">
        <button className="btn sm" onClick={() => setOk(name)}>是我的另一支裝置</button>
        <button className="btn sm primary" onClick={reenterName}>改填姓名</button>
      </div>
    </div>
  );
}

/** 交接區：目前有哪些人可以操作這個案件 */
export function OperatorNames() {
  const ops = useStore((s) => s.incident.operators);
  const role = useSync((s) => s.role);
  const names = operatorList(ops);
  if (role !== 'edit' || !names.length) return null;
  return (
    <p className="small op-names">
      👥 加入操作的人（{names.length}）：{names.join('、')}
      <span className="muted">｜有不認識的人：按「離開共享」再重新產生 QR Code，請夥伴重掃</span>
    </p>
  );
}
