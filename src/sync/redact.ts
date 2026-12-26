// 唯讀觀看者的資料遮蔽：只保留回報需要的資料，不含傷勢、處置、註解、標籤、病人紀錄與個案備註
// 伺服器（gas/Code.gs viewRedact_）回傳唯讀者前先遮蔽；App 收到後再遮蔽一次（雙重保護）
import type { Wire } from './wire';

/** 唯讀者看不到的病人欄位 */
export const VIEW_HIDDEN_PATIENT_FIELDS = ['note', 'wounds', 'trauma', 'history', 'injury', 'personal', 'tags', 'triageTagNo', 'reassessedAt', 'readyAt'] as const;

export function redactForView(w: Wire): Wire {
  const patients: Wire['patients'] = {};
  for (const [id, s] of Object.entries(w.patients ?? {})) {
    if (!s || !s.v) {
      patients[id] = s;
      continue;
    }
    const v = { ...s.v } as Record<string, unknown>;
    for (const f of VIEW_HIDDEN_PATIENT_FIELDS) delete v[f];
    v.tags = [];
    v.history = [];
    patients[id] = { ...s, v: v as unknown as typeof s.v };
  }
  // 唯讀者不需要知道操作人員名單
  const incident = { ...w.incident };
  delete incident.operators;
  delete incident.settingsSaved;
  return { ...w, patients, incident };
}
