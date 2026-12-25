// 功能開關：與後送官無直接關係的功能先關閉，之後再開發（程式保留）
export const FEATURES = {
  /** 處置完成、可後送標示（需現場人員回報） */
  readyMark: false,
  /** 第二波傷患預告 */
  secondWave: false,
} as const;
