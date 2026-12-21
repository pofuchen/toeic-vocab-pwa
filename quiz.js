/**
 * 多益單字通 — 單元測驗引擎模組（V2）
 *
 * 支援：
 * - 三種出題範圍：all（全部）、starred（標註星號）、unfamiliar（熟練度 < 3）
 * - 四種題型：cloze（克漏字 4 選 1）、zh2en（中→英 4 選 1）、en2zh（英→中 4 選 1）、dictation（聽音拼字挑戰）
 * - Fisher-Yates 洗牌演算法（上限 20 題、同回合不重複）
 * - 克漏字自動字形變化挖空（失敗時自動退回中→英題型）
 * - 干擾項優先由「該單元全部單字」挑選（不足 4 字再由全字庫補足）
 */

export const MAX_QUIZ_COUNT = 20;

/** Fisher-Yates 洗牌（回傳新陣列，不修改原陣列） */
export function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSingleTokenPattern(word) {
  const lower = word.toLowerCase();
  const variants = new Set([escapeRegExp(lower)]);
  if (lower.length >= 3) {
    variants.add(`${escapeRegExp(lower)}(?:s|es|ed|d|ing|er|est|ly|al|tion|ment|ness)?`);
    if (lower.endsWith("e") && lower.length >= 4) {
      const stem = escapeRegExp(lower.slice(0, -1));
      variants.add(`${stem}(?:e|ed|es|ing|er|est|ation|ion|able|al)?`);
    }
    if (lower.endsWith("y") && lower.length >= 4) {
      const stem = escapeRegExp(lower.slice(0, -1));
      variants.add(`${stem}(?:y|ies|ied|ier|iest|ily)`);
    }
    const lastChar = lower[lower.length - 1];
    if (/[bcdfghjklmnpqrstvwxz]/.test(lastChar)) {
      variants.add(`${escapeRegExp(lower)}${escapeRegExp(lastChar)}(?:ed|ing|er|est)`);
    }
  }
  return Array.from(variants).join("|");
}

/**
 * 將英文例句中的目標單字／片語（含常見字形變化）挖空為 ______。
 * 若無例句或無法成功挖空，回傳 null（由呼叫端自動退回中→英題型）。
 */
export function makeClozeSentence(exampleEn, targetWord) {
  const sentence = (exampleEn || "").trim();
  const cleaned = (targetWord || "").trim();
  if (!sentence || !cleaned) return null;

  const tokens = cleaned.split(/\s+/);
  const regexes = [];

  if (tokens.length > 1) {
    const exactBody = tokens.map(escapeRegExp).join("[\\s-]+");
    regexes.push(new RegExp(`(?<![A-Za-z0-9])(${exactBody})(?![A-Za-z0-9])`, "gi"));

    const first = buildSingleTokenPattern(tokens[0]);
    const rest = tokens.slice(1).map(escapeRegExp).join("[\\s-]+");
    regexes.push(new RegExp(`(?<![A-Za-z0-9])((?:${first})[\\s-]+${rest})(?![A-Za-z0-9])`, "gi"));
  } else {
    const pattern = buildSingleTokenPattern(cleaned);
    regexes.push(new RegExp(`\\b(?:${pattern})\\b`, "gi"));
  }

  for (const rx of regexes) {
    if (rx.test(sentence)) {
      rx.lastIndex = 0;
      const blanked = sentence.replace(rx, "______");
      if (blanked !== sentence && blanked.includes("______")) {
        return blanked;
      }
    }
  }
  return null;
}

/** 依出題範圍與難度區間篩選符合條件的卡片 */
export function filterCardsByScope(unitCards, scope, level = "all") {
  let list = [...unitCards];
  if (level && level !== "all") {
    list = list.filter((c) => String(c.level || "800") === String(level));
  }
  if (scope === "starred") {
    return list.filter((c) => c.starred);
  }
  if (scope === "unfamiliar") {
    return list.filter((c) => (c.proficiency ?? (c.mastered ? 3 : 0)) < 3);
  }
  return list;
}

/**
 * 挑選 3 個干擾項（優先從該單元全部單字挑選，不足再從全字庫補足），
 * 回傳洗牌後的 4 個選項陣列：[{ label, isCorrect, cardId }]
 */
function buildFourOptions(targetCard, unitCards, allCards, field) {
  const correctLabel = (targetCard[field] || "").trim();
  const seenLabels = new Set([correctLabel.toLowerCase()]);
  const distractors = [];

  const pickFromPool = (pool) => {
    const shuffled = shuffleArray(pool);
    for (const c of shuffled) {
      if (distractors.length >= 3) break;
      if (c.id === targetCard.id) continue;
      const val = (c[field] || "").trim();
      if (!val) continue;
      const key = val.toLowerCase();
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      distractors.push({ label: val, isCorrect: false, cardId: c.id });
    }
  };

  pickFromPool(unitCards);
  if (distractors.length < 3 && Array.isArray(allCards) && allCards.length > 0) {
    pickFromPool(allCards);
  }

  const options = [{ label: correctLabel, isCorrect: true, cardId: targetCard.id }, ...distractors];
  return shuffleArray(options);
}

/**
 * 產生一整回合的測驗題目陣列（上限 20 題、同回合不重複）
 */
export function buildQuizSession({
  unitCards,
  allCards = [],
  scope = "all",
  level = "all",
  quizType = "cloze",
  maxCount = MAX_QUIZ_COUNT,
}) {
  const eligible = filterCardsByScope(unitCards, scope, level);
  const picked = shuffleArray(eligible).slice(0, Math.min(maxCount, eligible.length));

  const questions = picked.map((card, idx) => {
    if (quizType === "dictation") {
      return {
        index: idx,
        card,
        requestedType: "dictation",
        actualType: "dictation",
        fallbackUsed: false,
        promptMain: card.meaning_zh || "請聽音拼出正確英文單字",
        promptSub: card.pos || "",
        answerText: card.word,
        options: [],
      };
    }

    if (quizType === "en2zh") {
      return {
        index: idx,
        card,
        requestedType: "en2zh",
        actualType: "en2zh",
        fallbackUsed: false,
        promptMain: card.word,
        promptSub: card.pos || "",
        answerText: card.meaning_zh,
        options: buildFourOptions(card, unitCards, allCards, "meaning_zh"),
      };
    }

    if (quizType === "cloze") {
      const blanked = makeClozeSentence(card.example_en, card.word);
      if (blanked) {
        return {
          index: idx,
          card,
          requestedType: "cloze",
          actualType: "cloze",
          fallbackUsed: false,
          promptMain: blanked,
          promptSub: card.example_zh || card.meaning_zh || "",
          answerText: card.word,
          options: buildFourOptions(card, unitCards, allCards, "word"),
        };
      }
      // 無例句或無法成功挖空時，自動退回「中 → 英」題型
      return {
        index: idx,
        card,
        requestedType: "cloze",
        actualType: "zh2en",
        fallbackUsed: true,
        promptMain: card.meaning_zh || "（請選出對應英文）",
        promptSub: card.pos || "",
        answerText: card.word,
        options: buildFourOptions(card, unitCards, allCards, "word"),
      };
    }

    // 預設 zh2en（中 → 英）
    return {
      index: idx,
      card,
      requestedType: "zh2en",
      actualType: "zh2en",
      fallbackUsed: false,
      promptMain: card.meaning_zh || "（請選出對應英文）",
      promptSub: card.pos || "",
      answerText: card.word,
      options: buildFourOptions(card, unitCards, allCards, "word"),
    };
  });

  return {
    eligibleCount: eligible.length,
    questions,
  };
}

/**
 * 計算選擇題（克漏字、中→英、英→中）答題後的熟練度、已掌握與自動加星號更新
 */
export function evaluateChoiceOutcome(card, isCorrect) {
  const prevProf = typeof card.proficiency === "number" ? card.proficiency : card.mastered ? 3 : 0;
  const prevWrong = typeof card.wrongCount === "number" ? card.wrongCount : 0;

  if (isCorrect) {
    const nextProf = Math.min(3, prevProf + 1);
    const nextMastered = nextProf >= 3 ? true : Boolean(card.mastered);
    return {
      patch: {
        proficiency: nextProf,
        mastered: nextMastered,
      },
      autoStarredNow: false,
    };
  }

  const nextProf = Math.max(0, prevProf - 1);
  const nextWrong = prevWrong + 1;
  const shouldAutoStar = nextWrong >= 3 && !card.starred;

  return {
    patch: {
      proficiency: nextProf,
      mastered: false,
      wrongCount: nextWrong,
      starred: shouldAutoStar ? true : Boolean(card.starred),
    },
    autoStarredNow: shouldAutoStar,
  };
}

/** 聽音拼字比對（忽略大小寫與前後空白，並容忍多餘連續空白） */
export function checkDictationAnswer(input, targetWord) {
  const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(input) === norm(targetWord);
}
