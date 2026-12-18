/**
 * 多益單字通 — 瀏覽器端新 CSV 智慧合併模組（V2）
 *
 * 規則：
 * 1. 以 UnitXX::word（英文轉小寫、去前後空白）為唯一識別鍵；不同單元重複單字各自獨立。
 * 2. 若某筆單字曾被手動編輯（存在於 IndexedDB cards.overrides），
 *    匯入時保留使用者手動修改過的欄位，僅更新未被改過的欄位。
 * 3. 新增詞條直接加入 customCards store，完全不覆蓋既有星號、個人備註、SM-2 與熟練度。
 */

const MERGEABLE_FIELDS = ["word", "pos", "meaning_zh", "example_en", "example_zh"];

/** 標準 RFC 4180 CSV 解析器（支援 UTF-8 BOM、雙引號跳脫與欄位內逗號／換行） */
export function parseCsvText(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const objects = [];
  for (let r = 1; r < rows.length; r++) {
    const values = rows[r];
    if (!values || values.every((v) => !String(v || "").trim())) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (values[c] ?? "").trim();
    }
    objects.push(obj);
  }
  return objects;
}

/** 將 CSV 的 day/unit 欄位正規化為 { unitPrefix: "Unit01", dayLabel: "Day01", dayKey: "day01" } */
function normalizeUnitFromCsv(rawDay) {
  const cleaned = String(rawDay || "").trim();
  const match = cleaned.match(/^(?:day|unit)?\s*0*(\d+)$/i);
  if (match) {
    const num = String(parseInt(match[1], 10)).padStart(2, "0");
    return {
      unitPrefix: `Unit${num}`,
      dayLabel: `Day${num}`,
      dayKey: `day${num}`,
    };
  }
  const safe = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "custom";
  return {
    unitPrefix: cleaned || "UnitCustom",
    dayLabel: cleaned || "Custom",
    dayKey: safe,
  };
}

/**
 * 規劃並計算 CSV 智慧合併結果
 * @param {string} csvText 原始 CSV 文字內容
 * @param {Map<string, object>} existingBaseMap 現有全部基準卡片 Map<id, card>
 * @param {Map<string, object>} cardStatesMap 現有 IndexedDB 學習與手動編輯 Map<id, state>
 */
export function planCsvSmartMerge(csvText, existingBaseMap, cardStatesMap) {
  const parsedRows = parseCsvText(csvText);
  if (parsedRows.length === 0) {
    throw new Error("CSV 檔案為空或缺少標題列（需包含 day, word 欄位）。");
  }
  if (!("word" in parsedRows[0]) || !("day" in parsedRows[0])) {
    throw new Error("CSV 缺少必要欄位：請確認標題列包含 day 與 word。");
  }

  const cardsToSave = [];
  const seenBaseCounter = new Map();
  let addedCount = 0;
  let updatedCount = 0;
  let preservedManualFieldCount = 0;
  const affectedDayKeys = new Set();

  for (let i = 0; i < parsedRows.length; i++) {
    const r = parsedRows[i];
    const word = (r.word || "").trim();
    if (!word) continue;

    const { unitPrefix, dayLabel, dayKey } = normalizeUnitFromCsv(r.day);
    const baseId = `${unitPrefix}::${word.toLowerCase()}`;
    const count = (seenBaseCounter.get(baseId) || 0) + 1;
    seenBaseCounter.set(baseId, count);
    const id = count === 1 ? baseId : `${baseId}#${count}`;

    const existingBase = existingBaseMap.get(id);
    const savedState = cardStatesMap.get(id);
    const manualOverrides = savedState?.overrides || {};

    if (!existingBase) {
      // 全新詞條：直接新增（標記 isNewCard 供重啟時精準重算單元字數）
      cardsToSave.push({
        id,
        day: dayLabel,
        dayKey,
        word,
        pos: (r.pos || "").trim(),
        meaning_zh: (r.meaning_zh || "").trim(),
        example_en: (r.example_en || "").trim(),
        example_zh: (r.example_zh || "").trim(),
        source_ref: (r.source_ref || "").trim(),
        order: 10000 + i,
        isNewCard: true,
      });
      addedCount += 1;
      affectedDayKeys.add(dayKey);
    } else {
      // 已存在詞條：僅更新「未被手動編輯」且 CSV 有提供的欄位，保留手動修改的欄位
      const mergedCard = { ...existingBase, isNewCard: Boolean(existingBase.isNewCard) };
      let changed = false;

      for (const field of MERGEABLE_FIELDS) {
        const incomingVal = (r[field] || "").trim();
        const wasManuallyEdited =
          manualOverrides[field] !== undefined && String(manualOverrides[field]).trim() !== "";

        if (wasManuallyEdited) {
          preservedManualFieldCount += 1;
          continue;
        }
        if (incomingVal && incomingVal !== (existingBase[field] || "")) {
          mergedCard[field] = incomingVal;
          changed = true;
        }
      }

      if (changed) {
        cardsToSave.push(mergedCard);
        updatedCount += 1;
        affectedDayKeys.add(dayKey);
      }
    }
  }

  return {
    totalRows: parsedRows.length,
    cardsToSave,
    addedCount,
    updatedCount,
    preservedManualFieldCount,
    affectedDayKeys: Array.from(affectedDayKeys),
  };
}
