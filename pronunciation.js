/**
 * 多益單字通 — 同形異音字（Heteronym）發音替換字典
 *
 * 使用說明：
 * - Key 格式固定為：「小寫單字::詞性」，例如 "resume::n."、"live::adj."
 * - Value 為送給瀏覽器 speechSynthesis 朗讀的引導拼法，不會影響卡片畫面顯示的原文。
 * - 日後刷單字若發現其他唸錯的同形異音字，只要依照相同格式新增一筆即可。
 */

export const PRONUNCIATION_OVERRIDES = {
  // resume：名詞「履歷表」(/ˈrez.ə.meɪ/) vs 動詞「恢復」(/rɪˈzuːm/)
  "resume::n.": "résumé",
  "resume::v.": "resume",

  // lead：名詞「金屬鉛」(/lɛd/) vs 動詞「帶領」(/liːd/)
  // （註：若遇到名詞釋義為「領先／線索」，可依需求調整或維持原拼法）
  "lead::n.": "led",
  "lead::v.": "leed",

  // live：動詞「居住」(/lɪv/) vs 形容詞「現場／活的」(/laɪv/)
  "live::v.": "liv",
  "live::adj.": "lyve",

  // minute：名詞「分鐘」(/ˈmɪn.ɪt/) vs 形容詞「微小的」(/maɪˈnjuːt/)
  "minute::n.": "minit",
  "minute::adj.": "my-noot",

  // tear：名詞「眼淚」(/tɪər/) vs 動詞「撕破」(/teər/)
  "tear::n.": "teer",
  "tear::v.": "tare",

  // record：名詞「紀錄」重音在第一音節 vs 動詞「記錄／錄音」重音在第二音節
  "record::n.": "reckord",
  "record::v.": "re-cord",

  // 以下為多益其他常見重音或讀音差異字，可依實際聽感微調或增刪
  "present::n.": "prezzent",
  "present::adj.": "prezzent",
  "present::v.": "pree-zent",
  "object::n.": "obb-ject",
  "object::v.": "ob-ject",
  "contract::n.": "kon-tract",
  "contract::v.": "kun-tract",
  "project::n.": "proj-ect",
  "project::v.": "pruh-ject",
  "permit::n.": "per-mit",
  "permit::v.": "per-mitt",
  "close::adj.": "klohss",
  "close::adv.": "klohss",
  "close::v.": "kloze",
  "wind::n.": "winnd",
  "wind::v.": "wynd",
  "bow::n.": "boh",
  "bow::v.": "bough",
};

/**
 * 例句語境安全替換表（僅放標準正寫拼法，避免在完整句子中破壞自然語調）
 * 例如英文例句中的 "resume" 改為 "résumé" 可讓 TTS 在句中也能正確唸成「履歷表」。
 */
const EXAMPLE_CONTEXT_OVERRIDES = {
  "resume::n.": "résumé",
};

/**
 * 將資料表中的詞性字串正規化為候選清單，以利查表：
 * 例如 "n." -> ["n."]；"vt." / "vi." -> ["vt.", "v."]；"n., v." -> ["n., v.", "n."]
 */
function extractPosCandidates(rawPos) {
  const cleaned = (rawPos || "").trim().toLowerCase();
  if (!cleaned) return [];

  const candidates = [cleaned];
  // 拆解複合詞性（例如 "n., v." 或 "n./v."），優先取第一個主要詞性
  const primary = cleaned.split(/[,/、\s]+/).filter(Boolean)[0];
  if (primary && !candidates.includes(primary)) {
    candidates.push(primary);
  }

  // 補上結尾點號與及物／不及物動詞對應
  for (const token of [...candidates]) {
    const withDot = token.endsWith(".") ? token : `${token}.`;
    if (!candidates.includes(withDot)) candidates.push(withDot);

    if (token === "vt." || token === "vi." || token === "vt" || token === "vi") {
      if (!candidates.includes("v.")) candidates.push("v.");
    }
    if (token === "a." || token === "a") {
      if (!candidates.includes("adj.")) candidates.push("adj.");
    }
  }

  return candidates;
}

/**
 * 取得「孤立單字朗讀」要送進 SpeechSynthesisUtterance 的文字。
 * 畫面顯示仍維持原本的 word，不在此函式做任何 UI 修改。
 */
export function resolveWordPronunciation(word, pos) {
  const cleanWord = (word || "").trim();
  if (!cleanWord) return "";

  const lowerWord = cleanWord.toLowerCase();
  const posCandidates = extractPosCandidates(pos);

  for (const p of posCandidates) {
    const key = `${lowerWord}::${p}`;
    if (Object.prototype.hasOwnProperty.call(PRONUNCIATION_OVERRIDES, key)) {
      return PRONUNCIATION_OVERRIDES[key];
    }
  }

  return cleanWord;
}

/**
 * 取得「例句朗讀」要送進 SpeechSynthesisUtterance 的文字。
 * 大多數同形異音字在完整句子中可由 TTS 依語境自動判斷，
 * 僅針對標準拼寫即可修正語境誤讀的字（如 resume -> résumé）進行替換。
 */
export function resolveExamplePronunciation(exampleText, word, pos) {
  const cleanExample = (exampleText || "").trim();
  const cleanWord = (word || "").trim();
  if (!cleanExample || !cleanWord) return cleanExample;

  const lowerWord = cleanWord.toLowerCase();
  const posCandidates = extractPosCandidates(pos);

  for (const p of posCandidates) {
    const key = `${lowerWord}::${p}`;
    if (Object.prototype.hasOwnProperty.call(EXAMPLE_CONTEXT_OVERRIDES, key)) {
      const replacement = EXAMPLE_CONTEXT_OVERRIDES[key];
      const escaped = lowerWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return cleanExample.replace(new RegExp(`\\b${escaped}\\b`, "gi"), replacement);
    }
  }

  return cleanExample;
}
