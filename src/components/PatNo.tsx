// 拍拍尺：掃 QR Code 帶入號碼。派車面板、底部派車列、病人視窗、送醫進度共用
import { useState } from 'react';
import { useStore } from '../store/store';
import { patNoDuplicates, type Patient } from '../types';
import { decodeQrFromFile, patNoFromQr } from './qr';

/** 還沒有拍拍尺號碼（黑牌不使用拍拍尺） */
export function lacksPatNo(p: Patient): boolean {
  return p.color !== 'K' && !p.personal?.patNo?.trim();
}

/** 掃描鈕：開相機拍 QR，讀到就存入。onMsg 回報結果（空字串＝成功） */
export function ScanButton({ p, className = 'sm', children, onMsg }: { p: Patient; className?: string; children: React.ReactNode; onMsg?: (msg: string, text?: string) => void }) {
  const setPersonal = useStore((s) => s.setPersonal);
  const [busy, setBusy] = useState(false);
  const scan = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    onMsg?.('');
    try {
      const text = await decodeQrFromFile(f);
      if (!text) return onMsg?.(`${p.label} 讀不到 QR Code：靠近一點、對準再拍，或按「傷勢」手動輸入號碼`);
      setPersonal(p.id, { patNo: patNoFromQr(text) });
      onMsg?.('', text);
    } catch {
      onMsg?.(`${p.label} 照片讀取失敗，請再拍一次`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className={`btn scan-btn ${className} ${busy ? 'dim' : ''}`} onClick={(e) => e.stopPropagation()}>
      {busy ? '讀取中…' : children}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        disabled={busy}
        onChange={(e) => {
          void scan(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </label>
  );
}

/** 派車面板每位傷患的拍拍尺列：沒掃過顯示掃描鈕，掃過顯示號碼 */
export function PatNoLine({ p, onMsg }: { p: Patient; onMsg: (msg: string) => void }) {
  const patients = useStore((s) => s.patients);
  if (p.color === 'K') return null;
  const no = p.personal?.patNo?.trim();
  const dup = patNoDuplicates(patients, p);
  return (
    <div className={`patno-line span-all ${no ? 'ok' : ''}`}>
      <span className="small">{no ? <>✔ 拍拍尺 <b>{no}</b></> : '⚠ 拍拍尺未掃'}</span>
      <ScanButton p={p} className={no ? 'sm' : 'sm primary'} onMsg={onMsg}>
        📷 {no ? '重掃' : '掃拍拍尺'}
      </ScanButton>
      {dup.length > 0 && <span className="warn-line small-line dup">⚠ 和 {dup.join('、')} 號碼重複，請核對</span>}
    </div>
  );
}
