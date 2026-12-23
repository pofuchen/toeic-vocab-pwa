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

const IRREGULAR_VERB_FORMS = {
  be: ["be", "am", "is", "are", "was", "were", "been", "being"],
  have: ["have", "has", "had", "having"],
  do: ["do", "does", "did", "done", "doing"],
  go: ["go", "goes", "went", "gone", "going"],
  get: ["get", "gets", "got", "gotten", "getting"],
  make: ["make", "makes", "made", "making"],
  take: ["take", "takes", "took", "taken", "taking"],
  give: ["give", "gives", "gave", "given", "giving"],
  come: ["come", "comes", "came", "coming"],
  run: ["run", "runs", "ran", "running"],
  keep: ["keep", "keeps", "kept", "keeping"],
  hold: ["hold", "holds", "held", "holding"],
  fall: ["fall", "falls", "fell", "fallen", "falling"],
  pay: ["pay", "pays", "paid", "paying"],
  bring: ["bring", "brings", "brought", "bringing"],
  catch: ["catch", "catches", "caught", "catching"],
  break: ["break", "breaks", "broke", "broken", "breaking"],
  find: ["find", "finds", "found", "finding"],
  lose: ["lose", "loses", "lost", "losing"],
  leave: ["leave", "leaves", "left", "leaving"],
  meet: ["meet", "meets", "met", "meeting"],
  send: ["send", "sends", "sent", "sending"],
  spend: ["spend", "spends", "spent", "spending"],
  stand: ["stand", "stands", "stood", "standing"],
  win: ["win", "wins", "won", "winning"],
  write: ["write", "writes", "wrote", "written", "writing"],
  speak: ["speak", "speaks", "spoke", "spoken", "speaking"],
  draw: ["draw", "draws", "drew", "drawn", "drawing"],
  drive: ["drive", "drives", "drove", "driven", "driving"],
  grow: ["grow", "grows", "grew", "grown", "growing"],
  know: ["know", "knows", "knew", "known", "knowing"],
  see: ["see", "sees", "saw", "seen", "seeing"],
  show: ["show", "shows", "showed", "shown", "showing"],
  think: ["think", "thinks", "thought", "thinking"],
  tell: ["tell", "tells", "told", "telling"],
  sell: ["sell", "sells", "sold", "selling"],
  buy: ["buy", "buys", "bought", "buying"],
  build: ["build", "builds", "built", "building"],
  hear: ["hear", "hears", "heard", "hearing"],
  feel: ["feel", "feels", "felt", "feeling"],
  lead: ["lead", "leads", "led", "leading"],
  say: ["say", "says", "said", "saying"],
  sit: ["sit", "sits", "sat", "sitting"],
  begin: ["begin", "begins", "began", "begun", "beginning"],
  choose: ["choose", "chooses", "chose", "chosen", "choosing"],
  deal: ["deal", "deals", "dealt", "dealing"],
  forget: ["forget", "forgets", "forgot", "forgotten", "forgetting"],
  hang: ["hang", "hangs", "hung", "hanging"],
  lay: ["lay", "lays", "laid", "laying"],
  lie: ["lie", "lies", "lay", "lain", "lying"],
  mean: ["mean", "means", "meant", "meaning"],
  rise: ["rise", "rises", "rose", "risen", "rising"],
  stick: ["stick", "sticks", "stuck", "sticking"],
  strike: ["strike", "strikes", "struck", "striking"],
  tear: ["tear", "tears", "tore", "torn", "tearing"],
  throw: ["throw", "throws", "threw", "thrown", "throwing"],
  understand: ["understand", "understands", "understood", "understanding"],
  wear: ["wear", "wears", "wore", "worn", "wearing"],
  withdraw: ["withdraw", "withdraws", "withdrew", "withdrawn", "withdrawing"],
  blow: ["blow", "blows", "blew", "blown", "blowing"],
  bear: ["bear", "bears", "bore", "borne", "bearing"],
  cut: ["cut", "cuts", "cutting"],
  put: ["put", "puts", "putting"],
  set: ["set", "sets", "setting"],
};

function buildSingleTokenPattern(word) {
  const lower = word.toLowerCase();
  const variants = new Set([escapeRegExp(lower)]);
  if (IRREGULAR_VERB_FORMS[lower]) {
    for (const f of IRREGULAR_VERB_FORMS[lower]) {
      variants.add(escapeRegExp(f));
    }
  }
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
    if (lower.endsWith("ing") && lower.length >= 6) {
      const base = lower.slice(0, -3);
      variants.add(`${escapeRegExp(base)}(?:e|es|ed|ing)?`);
    }
    const lastChar = lower[lower.length - 1];
    if (/[bcdfghjklmnpqrstvwxz]/.test(lastChar)) {
      variants.add(`${escapeRegExp(lower)}${escapeRegExp(lastChar)}(?:ed|ing|er|est)`);
    }
  }
  return Array.from(variants).join("|");
}

/** 將片語中的佔位詞（one's、A、B、sb、sth）與動詞變化轉成彈性比對片段 */
function buildPhraseTokenPattern(token, idx, allTokens) {
  const raw = token.trim();
  const lower = raw.toLowerCase();
  if (lower === "one's" || lower === "ones") {
    return "(?:my|your|his|her|its|our|their|[A-Za-z]+['’]s)";
  }
  if (lower === "oneself") {
    return "(?:myself|yourself|himself|herself|itself|ourselves|yourselves|themselves)";
  }
  if (lower === "a" || lower === "an") {
    // 像 "count a in" 這種小寫 a 夾在片語中間當受詞佔位詞
    if (lower === "a" && idx > 0 && idx < allTokens.length - 1 && /^(in|out|up|down|off|away|over|back|through)$/i.test(allTokens[idx + 1])) {
      return "(?:[A-Za-z0-9'’-]+(?:\\s+[A-Za-z0-9'’-]+){0,2})";
    }
    return "(?:a|an)";
  }
  if (raw === "A" || raw === "B" || lower === "sb" || lower === "sth" || lower === "sb." || lower === "sth." || lower === "someone" || lower === "something") {
    return "(?:[A-Za-z0-9'’-]+(?:\\s+[A-Za-z0-9'’-]+){0,3})";
  }
  if (idx === 0 || idx === allTokens.length - 1) {
    return `(?:${buildSingleTokenPattern(raw)})`;
  }
  return escapeRegExp(raw);
}

/**
 * 將英文例句中的目標單字／片語（含常見字形變化、be 動詞、one's、A/B 受詞佔位）挖空為 ______。
 * 若無例句或無法成功挖空，回傳 null（由呼叫端自動退回中→英題型）。
 */
export function makeClozeSentence(exampleEn, targetWord) {
  const sentence = (exampleEn || "").trim();
  const cleaned = (targetWord || "").trim().replace(/[.?!]+$/, "");
  if (!sentence || !cleaned) return null;

  const rawTokens = cleaned.split(/\s+/);
  // 去除尾端的抽象佔位詞（do、-ing、ing、v-ing）以便精準比對例句主體片語
  let coreTokens = [...rawTokens];
  while (coreTokens.length > 2 && /^(?:do|-ing|ing|v-ing|n\.?|v\.?)$/i.test(coreTokens[coreTokens.length - 1])) {
    coreTokens.pop();
  }

  const regexes = [];

  if (rawTokens.length > 1) {
    // 1. 完整原字連續比對
    const exactBody = rawTokens.map(escapeRegExp).join("[\\s-]+");
    regexes.push(new RegExp(`(?<![A-Za-z0-9])(${exactBody})(?![A-Za-z0-9])`, "gi"));

    // 2. 支援首字詞形/不規則變化、be 動詞、one's、A/B 佔位詞
    const smartBody = coreTokens.map((t, i) => buildPhraseTokenPattern(t, i, coreTokens)).join("[\\s-]+");
    regexes.push(new RegExp(`(?<![A-Za-z0-9])(${smartBody})(?![A-Za-z0-9])`, "gi"));

    // 3. 若片語以 "be ..." 開頭且例句為疑問句倒裝（如 Are you up for...），退而比對去掉開頭 be 的核心片語
    if (coreTokens[0].toLowerCase() === "be" && coreTokens.length >= 2) {
      const withoutBe = coreTokens.slice(1).map((t, i) => buildPhraseTokenPattern(t, i + 1, coreTokens)).join("[\\s-]+");
      regexes.push(new RegExp(`(?<![A-Za-z0-9])(${withoutBe})(?![A-Za-z0-9])`, "gi"));
    }

    // 4. 允許片語中間插入 1 個修飾詞或代名詞（如 make a good impression、give it a go）
    if (coreTokens.length >= 2 && coreTokens.length <= 4) {
      const flexibleBody = coreTokens
        .map((t, i) => buildPhraseTokenPattern(t, i, coreTokens))
        .join("(?:[\\s-]+(?:[A-Za-z']+)?[\\s-]+|[\\s-]+)");
      regexes.push(new RegExp(`(?<![A-Za-z0-9])(${flexibleBody})(?![A-Za-z0-9])`, "gi"));
    }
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
