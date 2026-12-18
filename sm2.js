/**
 * 多益單字通 — 4 鍵 SM-2 間隔重複排程演算法（Anki 模式）
 *
 * 評分等級：
 * - again（重來）：重置 reps = 0、intervalDays = 0（當日稍後重練），easeFactor - 0.20
 * - hard（困難）：低幅成長，easeFactor - 0.15
 * - good（良好）：標準 SM-2 間隔成長（1 天 -> 6 天 -> interval * EF）
 * - easy（簡單）：快速成長，easeFactor + 0.15
 *
 * 畢業規則：
 * 當 intervalDays >= 14 天時，標記 graduated = true，由主程式自動取消星號標記並保留排程紀錄。
 */

import { createDefaultSm2, getTodayKey } from "./db.js";

export const GRADUATION_INTERVAL_DAYS = 14;
const MIN_EASE_FACTOR = 1.3;

/** 計算今日加上指定天數後的 YYYY-MM-DD */
export function addDaysToDateKey(days, baseDateKey = getTodayKey()) {
  const [y, m, d] = baseDateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + Math.max(0, Math.round(days)));
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, "0");
  const nd = String(dt.getDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

/** 判斷卡片是否已到期（dueDate <= 今日） */
export function isSm2Due(sm2, todayKey = getTodayKey()) {
  if (!sm2 || !sm2.dueDate) return true;
  return sm2.dueDate <= todayKey;
}

/** 執行一次 4 鍵 SM-2 排程計算，回傳 { sm2, graduated, nextLabel } */
export function scheduleSm2(currentSm2, rating, todayKey = getTodayKey()) {
  const prev = currentSm2 ? { ...createDefaultSm2(todayKey), ...currentSm2 } : createDefaultSm2(todayKey);

  let ef = Math.max(MIN_EASE_FACTOR, Number(prev.easeFactor) || 2.5);
  let interval = Math.max(0, Math.round(Number(prev.intervalDays) || 0));
  let reps = Math.max(0, Math.round(Number(prev.reps) || 0));

  if (rating === "again") {
    reps = 0;
    interval = 0;
    ef = Math.max(MIN_EASE_FACTOR, +(ef - 0.2).toFixed(2));
  } else if (rating === "hard") {
    if (reps === 0) {
      interval = 1;
      reps = 1;
    } else if (reps === 1) {
      interval = 3;
      reps = 2;
    } else {
      interval = Math.max(interval + 1, Math.round(interval * 1.2));
      reps += 1;
    }
    ef = Math.max(MIN_EASE_FACTOR, +(ef - 0.15).toFixed(2));
  } else if (rating === "good") {
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 6;
    } else {
      interval = Math.max(interval + 1, Math.round(interval * ef));
    }
    reps += 1;
  } else if (rating === "easy") {
    if (reps === 0) {
      interval = 4;
    } else if (reps === 1) {
      interval = 10;
    } else {
      interval = Math.max(interval + 2, Math.round(interval * ef * 1.3));
    }
    reps += 1;
    ef = +(ef + 0.15).toFixed(2);
  }

  const dueDate = addDaysToDateKey(interval, todayKey);
  const graduated = interval >= GRADUATION_INTERVAL_DAYS;
  const nextLabel = interval === 0 ? "本輪重練" : `${interval} 天後`;

  return {
    sm2: {
      easeFactor: ef,
      intervalDays: interval,
      dueDate,
      reps,
    },
    graduated,
    nextLabel,
  };
}

/** 預覽 4 顆按鈕各自的預計下次間隔文案 */
export function previewSm2Buttons(currentSm2, todayKey = getTodayKey()) {
  return {
    again: scheduleSm2(currentSm2, "again", todayKey).nextLabel,
    hard: scheduleSm2(currentSm2, "hard", todayKey).nextLabel,
    good: scheduleSm2(currentSm2, "good", todayKey).nextLabel,
    easy: scheduleSm2(currentSm2, "easy", todayKey).nextLabel,
  };
}
