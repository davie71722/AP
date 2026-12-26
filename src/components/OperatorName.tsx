// 多人共同操作：同名不同員編擋下、同名提醒與操作人員名單
import { useState } from 'react';
import { deviceId, eidHash, reenterName, useConsent } from '../security/consent';
import { useStore } from '../store/store';
import { leave, useSync } from '../sync/client';
import { isDuplicateName, nameTaken, operatorLabel, operatorList } from '../sync/operators';

/** 同名、員編不同：蓋住整個畫面，改填或離開才能繼續 */
export function IdentityBlock() {
  const ops = useStore((s) => s.incident.operators);
  const role = useSync((s) => s.role);
  const blocked = useSync((s) => s.blocked);
  const op = useConsent((s) => s.operator);
  // 加入前就擋下（blocked），或在案件中改填成別人的姓名
  const inRoom = role === 'edit' && !!op?.eid && nameTaken(ops, deviceId(), op.name, eidHash(op.name, op.eid));
  const name = blocked || (inRoom ? op!.name : '');
  if (!name) return null;
  return (
    <div className="identity-block" role="alertdialog" aria-modal="true">
      <div className="section">
        <h2>⛔ 不能用「{name}」操作這個案件</h2>
        <p>這個案件已經有另一位「{name}」，員工編號和你填的不同。</p>
        <ul>
          <li><b>填錯了</b>：按「改填姓名、員編」</li>
          <li><b>是你自己的另一支裝置</b>：兩支要填一樣的員編</li>
          <li><b>真的同名同姓</b>：姓名後面加上分隊，例如「{name}竹北」</li>
        </ul>
        <button className="btn go full" onClick={() => reenterName(true)}>改填姓名、員編</button>
        <button className="btn full" onClick={() => (blocked ? useSync.setState({ blocked: '' }) : leave())}>
          {blocked ? '不加入，回到本機' : '離開這個案件'}
        </button>
      </div>
    </div>
  );
}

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
        <button className="btn sm primary" onClick={() => reenterName(true)}>改填姓名、員編</button>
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
      <button className="btn sm fix-me" onClick={() => reenterName(true)}>改填我的姓名、員編</button>
      <span className="muted">有不認識的人：按「離開共享」再重新產生 QR Code，請夥伴重掃</span>
    </p>
  );
}
