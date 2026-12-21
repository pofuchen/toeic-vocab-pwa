/**
 * 多益單字通 — IndexedDB 資料儲存模組（V2）
 *
 * - DB_VERSION = 2：
 *   1. 自動無痛遷移既有 V1 的 DayXX::word 主鍵與紀錄至 UnitXX::word。
 *   2. 新增 customCards store，支援瀏覽器端「匯入新 CSV 智慧合併」。
 *   3. 所有卡片狀態自動補齊 V2 預設欄位（proficiency、wrongCount、sm2）。
 *   4. 匯出／匯入 JSON 備份完全向下相容 V1（含舊 DayXX::word 與缺少 SM-2 欄位之備份）。
 */

const DB_NAME = "ToeicVocabPassDB";
const DB_VERSION = 2;

const STORE_CARDS = "cards";
const STORE_DAILY = "dailyStats";
const STORE_META = "meta";
const STORE_CUSTOM_CARDS = "customCards";

let dbPromise = null;

/** 取得今日當地日期字串（YYYY-MM-DD） */
export function getTodayKey(offsetDays = 0) {
  const dt = new Date();
  if (offsetDays !== 0) {
    dt.setDate(dt.getDate() + offsetDays);
  }
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 將舊版 DayXX::word 或新版 UnitXX-Y::word 正規化 */
export function normalizeCardId(rawId) {
  const str = String(rawId || "").trim();
  if (!str) return "";
  const match = str.match(/^(?:day|unit)\s*0*(\d+)(?:-(\d+))?::(.*)$/i);
  if (match) {
    const num = String(parseInt(match[1], 10)).padStart(2, "0");
    const sub = match[2] ? `-${parseInt(match[2], 10)}` : "";
    return `Unit${num}${sub}::${match[3].trim().toLowerCase()}`;
  }
  return str;
}

/** 建立預設 SM-2 排程物件 */
export function createDefaultSm2(todayKey = getTodayKey()) {
  return {
    easeFactor: 2.5,
    intervalDays: 0,
    dueDate: todayKey,
    reps: 0,
  };
}

/** 確保卡片狀態物件具備所有 V2 欄位（向下相容舊資料） */
export function ensureCardStateDefaults(rec) {
  if (!rec) return null;
  const id = normalizeCardId(rec.id);
  const mastered = Boolean(rec.mastered);
  const proficiency =
    typeof rec.proficiency === "number" && Number.isFinite(rec.proficiency)
      ? Math.max(0, Math.min(3, Math.round(rec.proficiency)))
      : mastered
      ? 3
      : 0;
  const wrongCount =
    typeof rec.wrongCount === "number" && Number.isFinite(rec.wrongCount)
      ? Math.max(0, Math.round(rec.wrongCount))
      : 0;

  const rawSm2 = rec.sm2 && typeof rec.sm2 === "object" ? rec.sm2 : {};
  const sm2 = {
    easeFactor:
      typeof rawSm2.easeFactor === "number" && Number.isFinite(rawSm2.easeFactor)
        ? Math.max(1.3, rawSm2.easeFactor)
        : 2.5,
    intervalDays:
      typeof rawSm2.intervalDays === "number" && Number.isFinite(rawSm2.intervalDays)
        ? Math.max(0, Math.round(rawSm2.intervalDays))
        : 0,
    dueDate: typeof rawSm2.dueDate === "string" && rawSm2.dueDate ? rawSm2.dueDate : getTodayKey(),
    reps:
      typeof rawSm2.reps === "number" && Number.isFinite(rawSm2.reps)
        ? Math.max(0, Math.round(rawSm2.reps))
        : 0,
  };

  return {
    ...rec,
    id,
    mastered,
    starred: Boolean(rec.starred),
    needsFix: Boolean(rec.needsFix),
    note: typeof rec.note === "string" ? rec.note : "",
    overrides: rec.overrides && typeof rec.overrides === "object" ? rec.overrides : {},
    proficiency,
    wrongCount,
    sm2,
  };
}

/** 在 DB v1 -> v2 升級交易內自動遷移既有 DayXX::word 主鍵至 UnitXX::word */
function migrateV1ToV2InTransaction(tx) {
  // 1. 遷移 cards store
  const cardStore = tx.objectStore(STORE_CARDS);
  const cardsReq = cardStore.getAll();
  cardsReq.onsuccess = () => {
    const allCards = cardsReq.result || [];
    for (const rec of allCards) {
      if (!rec || !rec.id) continue;
      const newId = normalizeCardId(rec.id);
      const upgraded = ensureCardStateDefaults({ ...rec, id: newId });
      if (newId !== rec.id) {
        cardStore.delete(rec.id);
      }
      cardStore.put(upgraded);
    }
  };

  // 2. 遷移 dailyStats.seenIds
  const dailyStore = tx.objectStore(STORE_DAILY);
  const dailyReq = dailyStore.getAll();
  dailyReq.onsuccess = () => {
    const allDaily = dailyReq.result || [];
    for (const rec of allDaily) {
      if (!rec || !Array.isArray(rec.seenIds)) continue;
      const migratedSet = new Set(rec.seenIds.map(normalizeCardId).filter(Boolean));
      dailyStore.put({ ...rec, seenIds: Array.from(migratedSet) });
    }
  };

  // 3. 遷移 meta.lastSession.cardId
  const metaStore = tx.objectStore(STORE_META);
  const sessionReq = metaStore.get("lastSession");
  sessionReq.onsuccess = () => {
    const rec = sessionReq.result;
    if (rec && rec.value && rec.value.cardId) {
      metaStore.put({
        key: "lastSession",
        value: {
          ...rec.value,
          cardId: normalizeCardId(rec.value.cardId),
        },
      });
    }
  };
}

/** 開啟或初始化 IndexedDB（自動執行 v1 -> v2 無痛遷移） */
export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      const tx = event.target.transaction;

      if (!db.objectStoreNames.contains(STORE_CARDS)) {
        const cardStore = db.createObjectStore(STORE_CARDS, { keyPath: "id" });
        cardStore.createIndex("dayKey", "dayKey", { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_DAILY)) {
        db.createObjectStore(STORE_DAILY, { keyPath: "date" });
      }

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }

      if (!db.objectStoreNames.contains(STORE_CUSTOM_CARDS)) {
        const customStore = db.createObjectStore(STORE_CUSTOM_CARDS, { keyPath: "id" });
        customStore.createIndex("dayKey", "dayKey", { unique: false });
      }

      // 若是從 V1 升級，自動遷移 DayXX::word -> UnitXX::word 並補齊 V2 預設欄位
      if (event.oldVersion > 0 && event.oldVersion < 2) {
        migrateV1ToV2InTransaction(tx);
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

/** 通用交易輔助函式 */
async function withStore(storeName, mode, callback) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = callback(store);

    if (req && typeof req === "object" && "onsuccess" in req) {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } else {
      tx.oncomplete = () => resolve(req);
      tx.onerror = () => reject(tx.error);
    }
  });
}

/** 讀取所有已存檔的單字狀態，回傳 Map<id, record>（自動補齊 V2 欄位） */
export async function getAllCardStates() {
  const list = await withStore(STORE_CARDS, "readonly", (s) => s.getAll());
  const map = new Map();
  for (const item of list) {
    const normalized = ensureCardStateDefaults(item);
    if (normalized) map.set(normalized.id, normalized);
  }
  return map;
}

/** 寫入單筆單字狀態／編輯／筆記／SM-2 排程 */
export async function putCardState(record) {
  const payload = ensureCardStateDefaults({
    ...record,
    updatedAt: Date.now(),
  });
  await withStore(STORE_CARDS, "readwrite", (s) => s.put(payload));
  return payload;
}

/** 讀取所有透過「匯入新 CSV」合併的自訂／新增單字，回傳 Map<id, card> */
export async function getAllCustomCards() {
  const list = await withStore(STORE_CUSTOM_CARDS, "readonly", (s) => s.getAll());
  const map = new Map();
  for (const item of list) {
    if (item && item.id) {
      const id = normalizeCardId(item.id);
      map.set(id, { ...item, id });
    }
  }
  return map;
}

/** 批次寫入 CSV 智慧合併後的自訂／更新單字 */
export async function putCustomCardsBulk(cardsList) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CUSTOM_CARDS, "readwrite");
    const store = tx.objectStore(STORE_CUSTOM_CARDS);
    for (const card of cardsList) {
      if (card && card.id) {
        store.put({ ...card, id: normalizeCardId(card.id) });
      }
    }
    tx.oncomplete = () => resolve(cardsList.length);
    tx.onerror = () => reject(tx.error);
  });
}

/** 讀取指定日期的已刷單字 ID 陣列 */
export async function getDailyStats(dateKey = getTodayKey()) {
  const rec = await withStore(STORE_DAILY, "readonly", (s) => s.get(dateKey));
  return rec || { date: dateKey, seenIds: [] };
}

/** 讀取所有歷史每日統計紀錄（用於計算 Streak 連續打卡天數） */
export async function getAllDailyStats() {
  const list = await withStore(STORE_DAILY, "readonly", (s) => s.getAll());
  const map = new Map();
  for (const rec of list) {
    if (rec && rec.date) {
      map.set(rec.date, Array.isArray(rec.seenIds) ? rec.seenIds : []);
    }
  }
  return map;
}

/** 記錄今日已刷過某張卡片（同一天同 ID 自動去重） */
export async function recordCardSeenToday(cardId) {
  const dateKey = getTodayKey();
  const normId = normalizeCardId(cardId);
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DAILY, "readwrite");
    const store = tx.objectStore(STORE_DAILY);
    const getReq = store.get(dateKey);

    getReq.onsuccess = () => {
      const rec = getReq.result || { date: dateKey, seenIds: [] };
      if (!rec.seenIds.includes(normId)) {
        rec.seenIds.push(normId);
        store.put(rec);
      }
      tx.oncomplete = () => resolve(rec);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.onerror = () => reject(tx.error);
  });
}

/** 讀取 meta 設定 */
export async function getMeta(key) {
  const rec = await withStore(STORE_META, "readonly", (s) => s.get(key));
  return rec ? rec.value : null;
}

/** 依 id_migration.json 對照表，將舊 40 單元學習進度無痛遷移至新 13 大分類子單元 ID */
export async function migrateCardStatesTo13Categories(migrationMap) {
  if (!migrationMap || typeof migrationMap !== "object") return 0;
  const db = await openDB();
  let migratedCount = 0;

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_CARDS, STORE_DAILY, STORE_META], "readwrite");
    const cardStore = tx.objectStore(STORE_CARDS);
    const dailyStore = tx.objectStore(STORE_DAILY);
    const metaStore = tx.objectStore(STORE_META);

    cardStore.getAll().onsuccess = (ev) => {
      const allCards = ev.target.result || [];
      for (const rec of allCards) {
        if (!rec || !rec.id) continue;
        const target = migrationMap[rec.id];
        if (target && target.id && target.id !== rec.id) {
          cardStore.delete(rec.id);
          cardStore.put(
            ensureCardStateDefaults({
              ...rec,
              id: target.id,
              dayKey: target.dayKey,
              day: target.day,
            })
          );
          migratedCount += 1;
        }
      }
    };

    dailyStore.getAll().onsuccess = (ev) => {
      const allDaily = ev.target.result || [];
      for (const rec of allDaily) {
        if (!rec || !Array.isArray(rec.seenIds)) continue;
        const nextSeen = Array.from(
          new Set(rec.seenIds.map((id) => migrationMap[id]?.id || id))
        );
        dailyStore.put({ ...rec, seenIds: nextSeen });
      }
    };

    metaStore.get("lastSession").onsuccess = (ev) => {
      const rec = ev.target.result;
      if (rec && rec.value && rec.value.cardId) {
        const target = migrationMap[rec.value.cardId];
        if (target) {
          metaStore.put({
            key: "lastSession",
            value: {
              ...rec.value,
              cardId: target.id,
              dayKey: target.dayKey,
              title: target.day,
            },
          });
        }
      }
    };

    tx.oncomplete = () => resolve(migratedCount);
    tx.onerror = () => reject(tx.error);
  });
}

/** 寫入 meta 設定 */
export async function setMeta(key, value) {
  await withStore(STORE_META, "readwrite", (s) => s.put({ key, value }));
}

/** 匯出所有 IndexedDB 資料與偏好設定為 JSON 物件 */
export async function exportBackup(preferences = {}) {
  const db = await openDB();
  const readAll = (name) =>
    new Promise((resolve, reject) => {
      const tx = db.transaction(name, "readonly");
      const req = tx.objectStore(name).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

  const [cards, dailyStats, meta, customCards] = await Promise.all([
    readAll(STORE_CARDS),
    readAll(STORE_DAILY),
    readAll(STORE_META),
    readAll(STORE_CUSTOM_CARDS),
  ]);

  return {
    app: "多益單字通",
    schemaVersion: DB_VERSION,
    exportedAt: new Date().toISOString(),
    preferences,
    cards,
    dailyStats,
    meta,
    customCards,
  };
}

/** 匯入 JSON 備份（完整向下相容 V1 DayXX::word 備份與缺少 SM-2 欄位之紀錄） */
export async function importBackup(payload) {
  if (!payload || payload.app !== "多益單字通" || !Array.isArray(payload.cards)) {
    throw new Error("備份檔格式不正確，請確認是否為『多益單字通』匯出的 JSON 檔案。");
  }

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORE_CARDS, STORE_DAILY, STORE_META, STORE_CUSTOM_CARDS],
      "readwrite"
    );
    const cardStore = tx.objectStore(STORE_CARDS);
    const dailyStore = tx.objectStore(STORE_DAILY);
    const metaStore = tx.objectStore(STORE_META);
    const customStore = tx.objectStore(STORE_CUSTOM_CARDS);

    cardStore.clear();
    dailyStore.clear();
    metaStore.clear();
    customStore.clear();

    for (const item of payload.cards) {
      if (item && item.id) {
        cardStore.put(ensureCardStateDefaults(item));
      }
    }

    if (Array.isArray(payload.dailyStats)) {
      for (const item of payload.dailyStats) {
        if (item && item.date) {
          const seen = Array.isArray(item.seenIds)
            ? Array.from(new Set(item.seenIds.map(normalizeCardId).filter(Boolean)))
            : [];
          dailyStore.put({ date: item.date, seenIds: seen });
        }
      }
    }

    if (Array.isArray(payload.meta)) {
      for (const item of payload.meta) {
        if (item && item.key) {
          if (item.key === "lastSession" && item.value && item.value.cardId) {
            metaStore.put({
              key: item.key,
              value: {
                ...item.value,
                cardId: normalizeCardId(item.value.cardId),
              },
            });
          } else {
            metaStore.put(item);
          }
        }
      }
    }

    if (Array.isArray(payload.customCards)) {
      for (const item of payload.customCards) {
        if (item && item.id) {
          customStore.put({ ...item, id: normalizeCardId(item.id) });
        }
      }
    }

    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
