/**
 * 多益單字通 — 前端核心應用程式（原生 ES Module，無框架）
 */

import {
  createDefaultSm2,
  exportBackup,
  getAllCardStates,
  getAllCustomCards,
  getAllDailyStats,
  getDailyStats,
  getMeta,
  getTodayKey,
  importBackup,
  migrateCardStatesTo13Categories,
  normalizeCardId,
  putCardState,
  putCustomCardsBulk,
  recordCardSeenToday,
  setMeta,
} from "./db.js";
import {
  resolveExamplePronunciation,
  resolveWordPronunciation,
} from "./pronunciation.js";
import {
  isSm2Due,
  previewSm2Buttons,
  scheduleSm2,
} from "./sm2.js";
import {
  MAX_QUIZ_COUNT,
  buildQuizSession,
  checkDictationAnswer,
  evaluateChoiceOutcome,
  filterCardsByScope,
} from "./quiz.js";
import { planCsvSmartMerge } from "./csv_import.js";

const DEFAULT_DAILY_GOAL = 30;
const UNDO_TIMEOUT_MS = 3000;
const APP_CACHE_VERSION = "toeic-vocab-pass-v2.1.0";
const APP_VERSION_LABEL = "v2.1.0";

function formatLevelLabel(level) {
  if (String(level) === "700") return "700以下";
  if (String(level) === "900") return "900+";
  return "800";
}
const DAY_PAGE_SIZE = 10;
const DAY_PAGE_KEY = "toeic_pref_day_page";
const LAST_BACKUP_KEY = "toeic_last_backup_at";
const LAST_BACKUP_FILE_KEY = "toeic_last_backup_file";
const BACKUP_SNOOZE_KEY = "toeic_backup_snooze_date";
const ONBOARDING_KEY = "toeic_onboarding_done";
const AUTO_SNAPSHOT_KEY = "toeic_auto_snapshot_v1";
const BACKUP_REMIND_DAYS = 7;

/** Day 顯示名稱與副標題對照表（僅用於介面顯示，不影響底層 day::word ID 與 JSON 檔名） */
const DAY_META = {
  "01": { title: "雇用", subtitle: "擺脫失業" },
  "02": { title: "規則、法律", subtitle: "服裝規定" },
  "03": { title: "一般工作（1）", subtitle: "工作達人" },
  "04": { title: "一般工作（2）", subtitle: "工作祕訣" },
  "05": { title: "一般工作（3）", subtitle: "秘密武器" },
  "06": { title: "休閒、社交", subtitle: "假日休息" },
  "07": { title: "行銷（1）", subtitle: "銷售策略" },
  "08": { title: "行銷（2）", subtitle: "國際行銷" },
  "09": { title: "經濟", subtitle: "挽救經濟" },
  "10": { title: "購物", subtitle: "購物高手" },
  "11": { title: "產品開發", subtitle: "新產品上市" },
  "12": { title: "生產", subtitle: "工廠自動化" },
  "13": { title: "顧客服務", subtitle: "顧客至上" },
  "14": { title: "旅遊、機場", subtitle: "出差的目的" },
  "15": { title: "契約", subtitle: "談判的鬼才" },
  "16": { title: "商業", subtitle: "貿易協定" },
  "17": { title: "貿易、貨運", subtitle: "限時配送" },
  "18": { title: "住宿、餐廳", subtitle: "特別料理" },
  "19": { title: "收益", subtitle: "獎金呢？" },
  "20": { title: "會計", subtitle: "節省經費" },
  "21": { title: "公司動向", subtitle: "辦公室氣氛" },
  "22": { title: "會議", subtitle: "緊急會議" },
  "23": { title: "員工福利", subtitle: "將心比心" },
  "24": { title: "人事異動", subtitle: "升遷第一天" },
  "25": { title: "交通", subtitle: "開車" },
  "26": { title: "銀行", subtitle: "存款與盡孝" },
  "27": { title: "投資", subtitle: "友情與投資" },
  "28": { title: "建築、住宅", subtitle: "古典風味？" },
  "29": { title: "環境", subtitle: "天氣預報" },
  "30": { title: "健康", subtitle: "重大疾病" },
  "31": { title: "健身管理", subtitle: "Fitness Management" },
  "32": { title: "職場生存", subtitle: "Workplace Survival" },
  "33": { title: "家庭關係", subtitle: "Family Relationships" },
  "34": { title: "音樂欣賞", subtitle: "Music Appreciation" },
  "35": { title: "料理挑戰", subtitle: "Cooking Challenge" },
  "36": { title: "攝影探索", subtitle: "Photographic Exploration" },
  "37": { title: "藝術文化", subtitle: "Art & Culture" },
  "38": { title: "國際旅行", subtitle: "International Travel" },
  "39": { title: "人生理念", subtitle: "Life Philosophy" },
  "40": { title: "補充單字", subtitle: "情境分類" },
};

/** 依 unitKey / code 取得介面顯示資訊（優先從 data/index.json 的 13 大分類中繼資料讀取） */
function getDayMetaInfo(dayKeyOrLabel) {
  const raw = String(dayKeyOrLabel || "").trim();
  if (state.indexData && Array.isArray(state.indexData.days)) {
    const found = state.indexData.days.find(
      (d) => d.key === raw || d.code === raw || d.day === raw
    );
    if (found && found.title) {
      const code = found.code || found.day || raw;
      return {
        code,
        titleOnly: found.title,
        mainTitle: `${code}｜${found.title}`,
        subtitle: found.subtitle || "",
        fullText: found.subtitle
          ? `${code}｜${found.title}（${found.subtitle}）`
          : `${code}｜${found.title}`,
      };
    }
  }
  const match = raw.match(/(\d+)/);
  if (!match) {
    return { code: raw, titleOnly: "", mainTitle: raw, subtitle: "", fullText: raw };
  }
  const num = match[1].padStart(2, "0");
  const code = `UNIT ${parseInt(num, 10)}`;
  const meta = DAY_META[num];
  if (!meta) {
    return { code, titleOnly: "", mainTitle: code, subtitle: "", fullText: code };
  }
  return {
    code,
    titleOnly: meta.title,
    mainTitle: `${code}｜${meta.title}`,
    subtitle: meta.subtitle,
    fullText: `${code}｜${meta.title}（${meta.subtitle}）`,
  };
}

const PREF_KEYS = {
  theme: "toeic_pref_theme",
  palette: "toeic_pref_palette",
  listLayout: "toeic_pref_list_layout",
  density: "toeic_pref_density",
  hand: "toeic_pref_hand",
  accent: "toeic_pref_accent",
  speechRate: "toeic_pref_speech_rate",
  phoneticMode: "toeic_pref_phonetic_mode",
  autoPlayMode: "toeic_pref_autoplay_mode",
  unitFilterPref: "toeic_pref_unit_filter",
  lastFilterMode: "toeic_pref_last_filter_mode",
  dailyGoal: "toeic_pref_daily_goal",
  undoSec: "toeic_pref_undo_sec",
  quizCount: "toeic_pref_quiz_count",
};

// 頂部狀態列與系統導覽列背景色：跟隨目前配色主題與深淺色模式的底色無縫融合
const PALETTE_THEME_COLORS = {
  classic: { dark: "#0f1013", light: "#f6f4ec" },
  tech: { dark: "#08101e", light: "#eef5fc" },
  forest: { dark: "#0c1611", light: "#f3f3ea" },
  contrast: { dark: "#000000", light: "#ffffff" },
};

/** 應用程式執行期狀態 */
const state = {
  indexData: null,           // 合併靜態 data/index.json 與 IndexedDB customCards 後的索引
  staticIndexDays: [],       // 原始 data/index.json 的靜態單元清單副本
  dayCache: new Map(),       // Map<dayKey, BaseCard[]>
  allDaysLoaded: false,
  cardStates: new Map(),     // Map<cardId, SavedState>
  customCards: new Map(),    // Map<cardId, CustomCard>（來自匯入新 CSV 智慧合併）
  todaySeenIds: [],
  dailyStatsMap: new Map(),  // Map<YYYY-MM-DD, string[]>（計算 Streak 用）
  lastSession: null,

  // 偏好設定（存於 localStorage）
  theme: "dark",
  palette: "classic",       // 'classic' | 'tech' | 'forest' | 'contrast'
  listLayout: "detailed",   // 'detailed' | 'compact'
  density: "standard",      // 'standard' | 'commute'
  hand: "right",
  accent: "en-US",
  speechRate: 1.0,           // 朗讀語速（0.8 / 1 / 1.2）
  phoneticMode: "kk",        // 'kk' | 'ipa' | 'both' | 'off'
  autoPlayMode: "off",       // 'off' | 'word_only' | 'word_example'
  unitFilterPref: "all",     // 'all' | 'unmastered' | 'remember'
  dailyGoal: DEFAULT_DAILY_GOAL,
  undoSec: 3,               // Undo 提示秒數（3 / 5 / 8）
  quizCount: 20,            // 每次測驗題數（10 / 15 / 20）
  autoPlayActive: false,
  autoPlayRunId: 0,
  autoPlayTimer: null,
  dayFilter: "all",         // 首頁單元清單篩選
  dayPage: null,
  swReloaded: false,
  pendingReload: false,

  // 當前視圖與學習牌組狀態
  view: "home",              // 'home' | 'units' | 'unitDetail' | 'study' | 'anki' | 'quiz' | 'fix'
  searchScope: "all",        // 'all' | 'word' | 'example' | 'meaning'
  studyMode: "day",          // 'day' | 'starred' | 'mastered'
  currentDayKey: null,
  filterMode: "all",         // 'all' | 'unmastered' | 'starred'
  studyLevelFilter: "all",   // 'all' | '700' | '800' | '900'
  unitDetailOrder: "az",     // 'az' | 'za'（預設 A → Z）
  unitDetailFilter: "all",   // 'all' | 'unmastered' | 'starred'
  unitDetailLevel: "all",    // 'all' | '700' | '800' | '900'
  unitDetailHideMeaning: false,
  deck: [],                  // 當前顯示的合併後卡片清單
  currentIndex: 0,
  isFlipped: false,

  // V2：Anki 模式狀態
  anki: {
    dayKey: null,
    queue: [],
    isFlipped: false,
    completedCount: 0,
    initialTotal: 0,
  },

  // V2：單元測驗狀態
  quiz: {
    dayKey: null,
    scope: "all",            // 'all' | 'starred' | 'unfamiliar'
    level: "all",            // 'all' | '700' | '800' | '900'
    quizType: "cloze",       // 'cloze' | 'zh2en' | 'en2zh' | 'dictation'
    questions: [],
    currentIndex: 0,
    answered: false,
    correctCount: 0,
    wrongCards: [],
  },

  // 編輯與 Undo 暫存
  editingCard: null,
  editingReturnToDay: false,
  editingNoteOnly: false,
  toastTimer: null,
  toastQueue: [],
  toastActive: false,
  undoPayload: null,
};

/** DOM 參照集中管理 */
const el = {
  btnBackHome: document.getElementById("btnBackHome"),
  brandTitle: document.getElementById("brandTitle"),
  btnThemeToggle: document.getElementById("btnThemeToggle"),
  btnSettings: document.getElementById("btnSettings"),

  viewHome: document.getElementById("viewHome"),
  viewUnits: document.getElementById("viewUnits"),
  viewUnitDetail: document.getElementById("viewUnitDetail"),
  viewStudy: document.getElementById("viewStudy"),
  viewAnki: document.getElementById("viewAnki"),
  viewQuiz: document.getElementById("viewQuiz"),
  viewFixQueue: document.getElementById("viewFixQueue"),
  topQuickNav: document.getElementById("topQuickNav"),
  tabHome: document.getElementById("tabHome"),
  tabUnits: document.getElementById("tabUnits"),
  homeUnitsBadge: document.getElementById("homeUnitsBadge"),

  // 獨立單元單字清單頁（WordUp 風格）
  unitDetailTitle: document.getElementById("unitDetailTitle"),
  unitDetailSub: document.getElementById("unitDetailSub"),
  unitDetailCount: document.getElementById("unitDetailCount"),
  unitDetailToolbar: document.getElementById("unitDetailToolbar"),
  btnToggleUnitOrder: document.getElementById("btnToggleUnitOrder"),
  unitLevelFilterBar: document.getElementById("unitLevelFilterBar"),
  btnToggleListMeaning: document.getElementById("btnToggleListMeaning"),
  unitWordList: document.getElementById("unitWordList"),
  btnStartFlashcards: document.getElementById("btnStartFlashcards"),

  // 首頁
  globalSearchInput: document.getElementById("globalSearchInput"),
  btnClearSearch: document.getElementById("btnClearSearch"),
  searchScopeBar: document.getElementById("searchScopeBar"),
  searchResultsPanel: document.getElementById("searchResultsPanel"),
  btnResumeProgress: document.getElementById("btnResumeProgress"),
  resumeSubtext: document.getElementById("resumeSubtext"),
  statCardMastered: document.getElementById("statCardMastered"),
  statCardStarred: document.getElementById("statCardStarred"),
  statMastered: document.getElementById("statMastered"),
  statMasteredSub: document.getElementById("statMasteredSub"),
  statStarred: document.getElementById("statStarred"),
  statToday: document.getElementById("statToday"),
  statTodayBar: document.getElementById("statTodayBar"),
  statStreak: document.getElementById("statStreak"),
  btnOpenFixQueue: document.getElementById("btnOpenFixQueue"),
  fixQueueBadge: document.getElementById("fixQueueBadge"),
  btnImportBackup: document.getElementById("btnImportBackup"),
  importFileInput: document.getElementById("importFileInput"),
  totalWordsBadge: document.getElementById("totalWordsBadge"),
  dayList: document.getElementById("dayList"),
  dayFilterBar: document.getElementById("dayFilterBar"),
  btnTodayReview: document.getElementById("btnTodayReview"),
  todayReviewBadge: document.getElementById("todayReviewBadge"),
  backupReminder: document.getElementById("backupReminder"),
  backupReminderText: document.getElementById("backupReminderText"),
  btnReminderBackup: document.getElementById("btnReminderBackup"),
  btnReminderSnooze: document.getElementById("btnReminderSnooze"),
  onboardingTip: document.getElementById("onboardingTip"),
  btnOnboardingDone: document.getElementById("btnOnboardingDone"),
  weekChart: document.getElementById("weekChart"),
  lastBackupText: document.getElementById("lastBackupText"),
  undoSecGroup: document.getElementById("undoSecGroup"),
  btnQuizRetryWrong: document.getElementById("btnQuizRetryWrong"),

  // 閃卡頁（含 V2 模式入口）
  unitModeBar: document.getElementById("unitModeBar"),
  btnOpenAnki: document.getElementById("btnOpenAnki"),
  ankiDueBadge: document.getElementById("ankiDueBadge"),
  btnOpenQuiz: document.getElementById("btnOpenQuiz"),
  studyTitle: document.getElementById("studyTitle"),
  studyCounter: document.getElementById("studyCounter"),
  studyProgressBar: document.getElementById("studyProgressBar"),
  btnAutoPlay: document.getElementById("btnAutoPlay"),
  btnLevelFilter: document.getElementById("btnLevelFilter"),
  btnFilterMode: document.getElementById("btnFilterMode"),
  btnAccentToggle: document.getElementById("btnAccentToggle"),
  cardStatusPills: document.getElementById("cardStatusPills"),
  btnEditCard: document.getElementById("btnEditCard"),
  btnMoveToFix: document.getElementById("btnMoveToFix"),
  cardStage: document.getElementById("cardStage"),
  flashcard: document.getElementById("flashcard"),
  frontDayTag: document.getElementById("frontDayTag"),
  frontWord: document.getElementById("frontWord"),
  frontPhonetic: document.getElementById("frontPhonetic"),
  frontPos: document.getElementById("frontPos"),
  btnSpeakWordFront: document.getElementById("btnSpeakWordFront"),
  backWord: document.getElementById("backWord"),
  backPos: document.getElementById("backPos"),
  btnSpeakWordBack: document.getElementById("btnSpeakWordBack"),
  btnSpeakExample: document.getElementById("btnSpeakExample"),
  backMeaning: document.getElementById("backMeaning"),
  exampleBlock: document.getElementById("exampleBlock"),
  backExampleEn: document.getElementById("backExampleEn"),
  backExampleZh: document.getElementById("backExampleZh"),
  noteBlock: document.getElementById("noteBlock"),
  backNote: document.getElementById("backNote"),
  btnPrevCard: document.getElementById("btnPrevCard"),
  btnFlipCard: document.getElementById("btnFlipCard"),
  btnNextCard: document.getElementById("btnNextCard"),
  btnMarkStar: document.getElementById("btnMarkStar"),
  btnMarkMastered: document.getElementById("btnMarkMastered"),

  // V2：Anki 模式元素
  ankiTitle: document.getElementById("ankiTitle"),
  ankiCounter: document.getElementById("ankiCounter"),
  ankiProgressBar: document.getElementById("ankiProgressBar"),
  btnAnkiBackUnit: document.getElementById("btnAnkiBackUnit"),
  ankiEmptyState: document.getElementById("ankiEmptyState"),
  btnAnkiReturnFromEmpty: document.getElementById("btnAnkiReturnFromEmpty"),
  ankiStage: document.getElementById("ankiStage"),
  ankiCard: document.getElementById("ankiCard"),
  ankiFrontTag: document.getElementById("ankiFrontTag"),
  ankiFrontWord: document.getElementById("ankiFrontWord"),
  ankiFrontPhonetic: document.getElementById("ankiFrontPhonetic"),
  ankiFrontPos: document.getElementById("ankiFrontPos"),
  ankiScheduleInfo: document.getElementById("ankiScheduleInfo"),
  btnAnkiSpeakWordFront: document.getElementById("btnAnkiSpeakWordFront"),
  ankiBackWord: document.getElementById("ankiBackWord"),
  ankiBackPos: document.getElementById("ankiBackPos"),
  btnAnkiSpeakWordBack: document.getElementById("btnAnkiSpeakWordBack"),
  btnAnkiSpeakExample: document.getElementById("btnAnkiSpeakExample"),
  ankiBackMeaning: document.getElementById("ankiBackMeaning"),
  ankiExampleBlock: document.getElementById("ankiExampleBlock"),
  ankiBackExampleEn: document.getElementById("ankiBackExampleEn"),
  ankiBackExampleZh: document.getElementById("ankiBackExampleZh"),
  ankiNoteBlock: document.getElementById("ankiNoteBlock"),
  ankiBackNote: document.getElementById("ankiBackNote"),
  ankiBottomDock: document.getElementById("ankiBottomDock"),
  btnAnkiReveal: document.getElementById("btnAnkiReveal"),
  ankiRatingGrid: document.getElementById("ankiRatingGrid"),
  sm2PrevAgain: document.getElementById("sm2PrevAgain"),
  sm2PrevHard: document.getElementById("sm2PrevHard"),
  sm2PrevGood: document.getElementById("sm2PrevGood"),
  sm2PrevEasy: document.getElementById("sm2PrevEasy"),

  // V2：測驗模式元素
  quizHeaderTitle: document.getElementById("quizHeaderTitle"),
  quizHeaderSub: document.getElementById("quizHeaderSub"),
  btnQuizBackUnit: document.getElementById("btnQuizBackUnit"),
  quizSetupPanel: document.getElementById("quizSetupPanel"),
  quizScopeGroup: document.getElementById("quizScopeGroup"),
  quizLevelGroup: document.getElementById("quizLevelGroup"),
  quizTypeGroup: document.getElementById("quizTypeGroup"),
  quizCountGroup: document.getElementById("quizCountGroup"),
  quizEligibilityNotice: document.getElementById("quizEligibilityNotice"),
  btnStartQuiz: document.getElementById("btnStartQuiz"),
  quizPlayPanel: document.getElementById("quizPlayPanel"),
  quizProgressBar: document.getElementById("quizProgressBar"),
  quizTypeBadge: document.getElementById("quizTypeBadge"),
  quizFallbackBadge: document.getElementById("quizFallbackBadge"),
  quizPromptMain: document.getElementById("quizPromptMain"),
  quizPromptSub: document.getElementById("quizPromptSub"),
  quizDictationBox: document.getElementById("quizDictationBox"),
  btnDictReplay: document.getElementById("btnDictReplay"),
  btnDictHint: document.getElementById("btnDictHint"),
  btnDictGiveUp: document.getElementById("btnDictGiveUp"),
  dictHintText: document.getElementById("dictHintText"),
  dictForm: document.getElementById("dictForm"),
  dictInput: document.getElementById("dictInput"),
  btnDictSubmit: document.getElementById("btnDictSubmit"),
  quizOptionsList: document.getElementById("quizOptionsList"),
  quizFeedbackBox: document.getElementById("quizFeedbackBox"),
  quizFeedbackText: document.getElementById("quizFeedbackText"),
  btnQuizNext: document.getElementById("btnQuizNext"),
  quizResultPanel: document.getElementById("quizResultPanel"),
  resCorrectCount: document.getElementById("resCorrectCount"),
  resAccuracy: document.getElementById("resAccuracy"),
  resUnitMastery: document.getElementById("resUnitMastery"),
  resWrongSection: document.getElementById("resWrongSection"),
  btnStarAllWrong: document.getElementById("btnStarAllWrong"),
  resWrongList: document.getElementById("resWrongList"),
  btnQuizRetry: document.getElementById("btnQuizRetry"),
  btnQuizDoneBack: document.getElementById("btnQuizDoneBack"),

  // 待修正區
  fixQueueCountText: document.getElementById("fixQueueCountText"),
  fixQueueList: document.getElementById("fixQueueList"),

  // 彈窗
  editModal: document.getElementById("editModal"),
  editModalTitle: document.getElementById("editModalTitle"),
  editCardForm: document.getElementById("editCardForm"),
  editDictFields: document.getElementById("editDictFields"),
  editWord: document.getElementById("editWord"),
  editPos: document.getElementById("editPos"),
  editMeaning: document.getElementById("editMeaning"),
  editExampleEn: document.getElementById("editExampleEn"),
  editExampleZh: document.getElementById("editExampleZh"),
  editNote: document.getElementById("editNote"),
  btnSaveEdit: document.getElementById("btnSaveEdit"),

  settingsModal: document.getElementById("settingsModal"),
  optThemeDark: document.getElementById("optThemeDark"),
  optThemeLight: document.getElementById("optThemeLight"),
  optPaletteClassic: document.getElementById("optPaletteClassic"),
  optPaletteTech: document.getElementById("optPaletteTech"),
  optPaletteForest: document.getElementById("optPaletteForest"),
  optPaletteContrast: document.getElementById("optPaletteContrast"),
  optListDetailed: document.getElementById("optListDetailed"),
  optListCompact: document.getElementById("optListCompact"),
  optDensityStandard: document.getElementById("optDensityStandard"),
  optDensityCommute: document.getElementById("optDensityCommute"),
  optHandRight: document.getElementById("optHandRight"),
  optHandLeft: document.getElementById("optHandLeft"),
  dailyGoalGroup: document.getElementById("dailyGoalGroup"),
  optAccentUS: document.getElementById("optAccentUS"),
  optAccentGB: document.getElementById("optAccentGB"),
  speechRateGroup: document.getElementById("speechRateGroup"),
  phoneticModeGroup: document.getElementById("phoneticModeGroup"),
  autoPlayModeGroup: document.getElementById("autoPlayModeGroup"),
  unitFilterPrefGroup: document.getElementById("unitFilterPrefGroup"),
  btnShareBackup: document.getElementById("btnShareBackup"),
  lastBackupInfo: document.getElementById("lastBackupInfo"),
  btnCheckAppUpdate: document.getElementById("btnCheckAppUpdate"),
  appVersionText: document.getElementById("appVersionText"),
  btnRestoreSnapshot: document.getElementById("btnRestoreSnapshot"),
  persistStatusText: document.getElementById("persistStatusText"),
  swStatusText: document.getElementById("swStatusText"),

  // Toast
  toast: document.getElementById("toast"),
  toastMessage: document.getElementById("toastMessage"),
  btnToastUndo: document.getElementById("btnToastUndo"),
};

/* =========================================================
   偏好設定（localStorage）
   ========================================================= */
/** 正規化發音口音值，未設定或舊版未知格式一律預設為美式（en-US） */
function normalizeAccent(raw) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "en-gb" || val === "gb" || val === "uk") {
    return "en-GB";
  }
  return "en-US";
}

function loadPreferences() {
  state.theme = localStorage.getItem(PREF_KEYS.theme) || "dark";
  state.palette = localStorage.getItem(PREF_KEYS.palette) || "classic";
  state.listLayout = localStorage.getItem(PREF_KEYS.listLayout) || "detailed";
  state.density = localStorage.getItem(PREF_KEYS.density) || "standard";
  state.hand = localStorage.getItem(PREF_KEYS.hand) || "right";
  state.accent = normalizeAccent(localStorage.getItem(PREF_KEYS.accent));
  const rawRate = parseFloat(localStorage.getItem(PREF_KEYS.speechRate) || "1");
  state.speechRate = [0.8, 1, 1.2].includes(rawRate) ? rawRate : 1;
  const rawPhonetic = localStorage.getItem(PREF_KEYS.phoneticMode) || "kk";
  state.phoneticMode = ["kk", "ipa", "both", "off"].includes(rawPhonetic) ? rawPhonetic : "kk";
  const rawAuto = localStorage.getItem(PREF_KEYS.autoPlayMode) || "off";
  state.autoPlayMode = ["off", "word_only", "word_example"].includes(rawAuto) ? rawAuto : "off";
  const rawUnitFilter = localStorage.getItem(PREF_KEYS.unitFilterPref) || "all";
  state.unitFilterPref = ["all", "unmastered", "remember"].includes(rawUnitFilter) ? rawUnitFilter : "all";
  const rawGoal = parseInt(localStorage.getItem(PREF_KEYS.dailyGoal) || "", 10);
  state.dailyGoal = Number.isFinite(rawGoal) && rawGoal >= 5 ? rawGoal : DEFAULT_DAILY_GOAL;
  const rawUndo = parseInt(localStorage.getItem(PREF_KEYS.undoSec) || "", 10);
  state.undoSec = [3, 5, 8].includes(rawUndo) ? rawUndo : 3;
  const rawQuizCount = parseInt(localStorage.getItem(PREF_KEYS.quizCount) || "", 10);
  state.quizCount = [10, 15, 20].includes(rawQuizCount) ? rawQuizCount : 20;
  applyPreferences();
}

function applyPreferences() {
  document.documentElement.setAttribute("data-theme", state.theme);
  document.documentElement.setAttribute("data-palette", state.palette);
  el.btnThemeToggle.textContent = state.theme === "dark" ? "☀️" : "🌙";

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    const colorPair = PALETTE_THEME_COLORS[state.palette] || PALETTE_THEME_COLORS.classic;
    metaTheme.setAttribute("content", colorPair[state.theme] || colorPair.dark);
  }

  document.body.classList.remove("hand-left", "list-compact", "density-commute");
  document.body.classList.add("hand-right");

  el.btnAccentToggle.textContent = state.accent === "en-GB" ? "🇬🇧 英式" : "🇺🇸 美式";

  // 同步設定彈窗按鈕高亮
  el.optThemeDark.classList.toggle("active", state.theme === "dark");
  el.optThemeLight.classList.toggle("active", state.theme === "light");
  el.optPaletteClassic.classList.toggle("active", state.palette === "classic");
  el.optPaletteTech.classList.toggle("active", state.palette === "tech");
  el.optPaletteForest.classList.toggle("active", state.palette === "forest");
  el.optPaletteContrast?.classList.toggle("active", state.palette === "contrast");
  el.optListDetailed?.classList.toggle("active", state.listLayout === "detailed");
  el.optListCompact?.classList.toggle("active", state.listLayout === "compact");
  el.optDensityStandard?.classList.toggle("active", state.density === "standard");
  el.optDensityCommute?.classList.toggle("active", state.density === "commute");
  el.optHandRight?.classList.toggle("active", state.hand === "right");
  el.optHandLeft?.classList.toggle("active", state.hand === "left");
  el.optAccentUS.classList.toggle("active", state.accent === "en-US");
  el.optAccentGB.classList.toggle("active", state.accent === "en-GB");
  el.dailyGoalGroup?.querySelectorAll("[data-daily-goal]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.getAttribute("data-daily-goal")) === state.dailyGoal);
  });
  el.undoSecGroup?.querySelectorAll("[data-undo-sec]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.getAttribute("data-undo-sec")) === state.undoSec);
  });
  el.speechRateGroup?.querySelectorAll("[data-speech-rate]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.getAttribute("data-speech-rate")) === state.speechRate);
  });
  el.phoneticModeGroup?.querySelectorAll("[data-phonetic-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-phonetic-mode") === state.phoneticMode);
  });
  el.autoPlayModeGroup?.querySelectorAll("[data-autoplay-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-autoplay-mode") === state.autoPlayMode);
  });
  el.unitFilterPrefGroup?.querySelectorAll("[data-unit-filter-pref]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-unit-filter-pref") === state.unitFilterPref);
  });
  if (el.btnAutoPlay) {
    el.btnAutoPlay.classList.toggle("hidden", state.autoPlayMode === "off");
    el.btnAutoPlay.classList.toggle("is-playing", state.autoPlayActive);
    el.btnAutoPlay.textContent = state.autoPlayActive ? "⏸ 暫停" : "🎧 連播";
  }
}

function setPreference(key, value) {
  let normalized = value;
  if (key === "accent") normalized = normalizeAccent(value);
  if (key === "speechRate") {
    const r = parseFloat(value);
    normalized = [0.8, 1, 1.2].includes(r) ? r : 1;
  }
  if (key === "phoneticMode") {
    normalized = ["kk", "ipa", "both", "off"].includes(value) ? value : "kk";
  }
  if (key === "autoPlayMode") {
    normalized = ["off", "word_only", "word_example"].includes(value) ? value : "off";
    if (normalized === "off") stopAutoPlay();
  }
  if (key === "unitFilterPref") {
    normalized = ["all", "unmastered", "remember"].includes(value) ? value : "all";
  }
  if (key === "dailyGoal") {
    const n = parseInt(value, 10);
    normalized = Number.isFinite(n) && n >= 5 ? n : DEFAULT_DAILY_GOAL;
  }
  if (key === "undoSec") {
    const n = parseInt(value, 10);
    normalized = [3, 5, 8].includes(n) ? n : 3;
  }
  if (key === "quizCount") {
    const n = parseInt(value, 10);
    normalized = [10, 15, 20].includes(n) ? n : 20;
  }
  state[key] = normalized;
  localStorage.setItem(PREF_KEYS[key], String(normalized));
  applyPreferences();
  if (key === "phoneticMode") {
    if (state.view === "study") renderCurrentCard();
    else if (state.view === "anki") renderAnkiCard();
  }
  if (key === "dailyGoal" && state.view === "home") {
    renderHome();
  }
}

/* =========================================================
   資料懶加載與狀態合併
   ========================================================= */
async function loadIndexData() {
  const res = await fetch("./data/index.json");
  if (!res.ok) throw new Error("無法載入 data/index.json");
  const json = await res.json();
  state.staticIndexDays = Array.isArray(json.days) ? json.days.map((d) => ({ ...d })) : [];
  state.indexData = {
    ...json,
    days: state.staticIndexDays.map((d) => ({ ...d })),
  };
}

/**
 * 將 IndexedDB customCards 中的新增單元（如 UNIT 41）與新增詞條合併進 state.indexData，
 * 確保重新整理後首頁單元清單、總字數與全域搜尋都能完整保留匯入的 CSV 內容。
 */
function syncIndexWithCustomCards() {
  if (!state.indexData) return;

  const dayMap = new Map();
  for (const d of state.staticIndexDays) {
    dayMap.set(d.key, { ...d });
  }

  // 依 dayKey 統計 customCards 中的新增詞條與新單元
  const customByDay = new Map();
  for (const card of state.customCards.values()) {
    if (!card || !card.dayKey) continue;
    if (!customByDay.has(card.dayKey)) customByDay.set(card.dayKey, []);
    customByDay.get(card.dayKey).push(card);
  }

  for (const [dk, cards] of customByDay.entries()) {
    if (!dayMap.has(dk)) {
      // 全新匯入的單元（例如 day41）
      const numMatch = dk.match(/(\d+)/);
      const dayLabel = numMatch ? `Day${numMatch[1].padStart(2, "0")}` : dk;
      dayMap.set(dk, {
        key: dk,
        day: dayLabel,
        file: "",
        count: cards.length,
      });
    } else {
      // 既有單元：補加上新增詞條數（兼容已匯入過但無 isNewCard 欄位的舊資料）
      const addedInUnit = cards.filter(
        (c) => c.isNewCard === true || (c.isNewCard === undefined && Number(c.order) >= 10000)
      ).length;
      if (addedInUnit > 0) {
        dayMap.get(dk).count += addedInUnit;
      }
    }
  }

  const finalDays = Array.from(dayMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  state.indexData.days = finalDays;
  state.indexData.totalWords = finalDays.reduce((sum, d) => sum + (Number(d.count) || 0), 0);
}

async function loadDayCards(dayKey) {
  if (state.dayCache.has(dayKey)) {
    return state.dayCache.get(dayKey);
  }
  const dayInfo = state.indexData.days.find((d) => d.key === dayKey);
  let baseItems = [];
  if (dayInfo && dayInfo.file) {
    const res = await fetch(`./${dayInfo.file}`);
    if (res.ok) {
      baseItems = await res.json();
    }
  }

  // 合併透過「匯入新 CSV」寫入 IndexedDB 的更新／新增詞條
  const mergedById = new Map();
  const ordered = [];
  for (const item of baseItems) {
    const id = normalizeCardId(item.id);
    const normalizedItem = { ...item, id };
    const custom = state.customCards.get(id);
    const finalItem = custom ? { ...normalizedItem, ...custom, id } : normalizedItem;
    mergedById.set(id, finalItem);
    ordered.push(finalItem);
  }

  for (const custom of state.customCards.values()) {
    if (custom.dayKey === dayKey && !mergedById.has(custom.id)) {
      mergedById.set(custom.id, custom);
      ordered.push(custom);
    }
  }

  state.dayCache.set(dayKey, ordered);
  return ordered;
}

async function ensureAllDaysLoaded() {
  if (state.allDaysLoaded) return;
  const tasks = state.indexData.days.map((d) => loadDayCards(d.key));
  await Promise.all(tasks);
  state.allDaysLoaded = true;
}

/** 合併原始 JSON 與 IndexedDB 內的狀態／編輯／備註／V2 熟練度與 SM-2 */
function mergeCard(baseCard) {
  const saved = state.cardStates.get(baseCard.id);
  const ov = saved?.overrides || {};
  const mastered = Boolean(saved?.mastered);
  const proficiency =
    typeof saved?.proficiency === "number" ? saved.proficiency : mastered ? 3 : 0;
  return {
    ...baseCard,
    word: ov.word !== undefined ? ov.word : baseCard.word,
    pos: ov.pos !== undefined ? ov.pos : baseCard.pos,
    meaning_zh: ov.meaning_zh !== undefined ? ov.meaning_zh : baseCard.meaning_zh,
    example_en: ov.example_en !== undefined ? ov.example_en : baseCard.example_en,
    example_zh: ov.example_zh !== undefined ? ov.example_zh : baseCard.example_zh,
    note: saved?.note || "",
    mastered,
    starred: Boolean(saved?.starred),
    needsFix: Boolean(saved?.needsFix),
    proficiency,
    wrongCount: typeof saved?.wrongCount === "number" ? saved.wrongCount : 0,
    sm2: saved?.sm2 || createDefaultSm2(),
  };
}

/** 取得或建立單字狀態紀錄並寫入 IndexedDB */
async function updateCardState(card, patch) {
  const prev = state.cardStates.get(card.id) || {
    id: card.id,
    day: card.day,
    dayKey: card.dayKey,
    mastered: false,
    starred: false,
    needsFix: false,
    note: "",
    overrides: {},
    proficiency: 0,
    wrongCount: 0,
    sm2: createDefaultSm2(),
  };

  const next = {
    ...prev,
    ...patch,
    overrides: patch.overrides !== undefined ? patch.overrides : prev.overrides,
    sm2: patch.sm2 !== undefined ? patch.sm2 : prev.sm2,
  };

  const saved = await putCardState(next);
  state.cardStates.set(card.id, saved);
  scheduleAutoSnapshot();
  return { prev, saved };
}

/* =========================================================
   例句字根模糊比對與亮色標記
   ========================================================= */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 依據單字或片語建立候選正則清單（依優先順序比對）：
 * 1. 多字片語／慣用語：
 *    - 第一優先：完整連續片語（不分大小寫，允許結尾緊接標點符號），將整段片語包在同一個高亮標籤內。
 *    - 第二優先：首字帶詞形變化的連續片語（例如 carry out -> carried out），完整包入高亮。
 *    - 若因中間插字而比對不到，維持原樣不誤塗其他單字。
 * 2. 單一單字：允許常見時態、複數、副詞、名詞化等字尾變化。
 */
function buildHighlightRegexes(targetWord) {
  const cleaned = (targetWord || "").trim();
  if (!cleaned) return [];

  const tokens = cleaned.split(/\s+/);
  if (tokens.length > 1) {
    const exactBody = tokens.map((t) => escapeRegExp(t)).join("[\\s-]+");
    const exactRegex = new RegExp(`(?<![A-Za-z0-9])(${exactBody})(?![A-Za-z0-9])`, "gi");

    const first = buildSingleTokenPattern(tokens[0]);
    const rest = tokens.slice(1).map((t) => escapeRegExp(t));
    // 用 (?:...) 包住首字候選，避免 | 優先權外洩導致只配對到第一個字
    const inflectedBody = `(?:${first})(?:[\\s-]+${rest.join("[\\s-]+")})`;
    const inflectedRegex = new RegExp(`(?<![A-Za-z0-9])(${inflectedBody})(?![A-Za-z0-9])`, "gi");

    return [exactRegex, inflectedRegex];
  }

  const pattern = buildSingleTokenPattern(cleaned);
  return [new RegExp(`\\b(?:${pattern})\\b`, "gi")];
}

function buildSingleTokenPattern(word) {
  const lower = word.toLowerCase();
  const variants = new Set([escapeRegExp(lower)]);

  // 去除常見字尾推算字根（例如 -e, -y, 重複子音）
  if (lower.length >= 4) {
    variants.add(`${escapeRegExp(lower)}(?:s|es|ed|d|ing|er|est|ly|al|tion|ment|ness)?`);
    if (lower.endsWith("e") && lower.length >= 4) {
      const stem = escapeRegExp(lower.slice(0, -1));
      variants.add(`${stem}(?:e|ed|es|ing|er|est|ation|ion|able|al)?`);
    }
    if (lower.endsWith("y") && lower.length >= 4) {
      const stem = escapeRegExp(lower.slice(0, -1));
      variants.add(`${stem}(?:y|ies|ied|ier|iest|ily)`);
    }
    // 重複尾字（如 plan -> planned / planning）
    const lastChar = lower[lower.length - 1];
    if (/[bcdfghjklmnpqrstvwxz]/.test(lastChar)) {
      variants.add(`${escapeRegExp(lower)}${escapeRegExp(lastChar)}(?:ed|ing|er|est)`);
    }
  }

  return Array.from(variants).join("|");
}

function renderHighlightedExample(exampleText, targetWord) {
  if (!exampleText) return "";
  const regexes = buildHighlightRegexes(targetWord);
  if (regexes.length === 0) return escapeHtml(exampleText);

  for (const regex of regexes) {
    regex.lastIndex = 0;
    let matched = false;
    let lastIndex = 0;
    let html = "";
    let m;

    while ((m = regex.exec(exampleText)) !== null) {
      matched = true;
      html += escapeHtml(exampleText.slice(lastIndex, m.index));
      html += `<mark class="word-highlight">${escapeHtml(m[0])}</mark>`;
      lastIndex = m.index + m[0].length;
      if (m[0].length === 0) break;
    }

    if (matched) {
      html += escapeHtml(exampleText.slice(lastIndex));
      return html;
    }
  }

  // 片語若中間插字導致比對不到，維持原樣不強制標記
  return escapeHtml(exampleText);
}

/* =========================================================
   獨立語音朗讀（Web Speech API，支援 0.8x / 1.0x / 1.2x 語速）
   ========================================================= */
function speakText(text, onEndCallback = null, accentOverride = null) {
  const content = (text || "").trim();
  if (!content) {
    if (typeof onEndCallback === "function") onEndCallback();
    return;
  }
  if (!("speechSynthesis" in window)) {
    showToast("目前瀏覽器不支援語音朗讀功能");
    if (typeof onEndCallback === "function") onEndCallback();
    return;
  }

  const targetLang = accentOverride || state.accent;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(content);
  utter.lang = targetLang;
  utter.rate = state.speechRate || 1.0;

  const voices = window.speechSynthesis.getVoices();
  const exactVoice =
    voices.find((v) => v.lang.replace("_", "-").toLowerCase() === targetLang.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.slice(0, 2).toLowerCase()));
  if (exactVoice) {
    utter.voice = exactVoice;
  }

  if (typeof onEndCallback === "function") {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      onEndCallback();
    };
    utter.onend = done;
    utter.onerror = done;
  }

  window.speechSynthesis.speak(utter);
}

/** 停止磨耳朵自動連播 */
function stopAutoPlay() {
  state.autoPlayActive = false;
  state.autoPlayRunId += 1;
  if (state.autoPlayTimer) {
    clearTimeout(state.autoPlayTimer);
    state.autoPlayTimer = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (el.btnAutoPlay) {
    el.btnAutoPlay.classList.remove("is-playing");
    el.btnAutoPlay.textContent = "🎧 連播";
  }
}

/** 執行磨耳朵自動連播單張循環 */
function runAutoPlayStep(runId) {
  if (!state.autoPlayActive || runId !== state.autoPlayRunId || state.view !== "study") return;
  if (state.deck.length === 0) {
    stopAutoPlay();
    return;
  }

  const card = state.deck[state.currentIndex];
  if (!card) {
    stopAutoPlay();
    return;
  }

  const scheduleNextCard = () => {
    if (!state.autoPlayActive || runId !== state.autoPlayRunId) return;
    state.autoPlayTimer = setTimeout(() => {
      if (!state.autoPlayActive || runId !== state.autoPlayRunId) return;
      if (state.currentIndex + 1 >= state.deck.length) {
        stopAutoPlay();
        showToast("🎧 已播放完畢本清單所有單字");
        return;
      }
      state.currentIndex += 1;
      state.isFlipped = false;
      renderCurrentCard();
      runAutoPlayStep(runId);
    }, 1600);
  };

  // 1. 先朗讀單字（套用同形異音字覆寫字典）
  speakText(resolveWordPronunciation(card.word, card.pos), () => {
    if (!state.autoPlayActive || runId !== state.autoPlayRunId) return;
    if (state.autoPlayMode === "word_example" && card.example_en) {
      // 2. 停頓 1.2 秒後翻面並朗讀例句
      state.autoPlayTimer = setTimeout(() => {
        if (!state.autoPlayActive || runId !== state.autoPlayRunId) return;
        state.isFlipped = true;
        el.flashcard.classList.add("is-flipped");
        speakText(resolveExamplePronunciation(card.example_en, card.word, card.pos), scheduleNextCard);
      }, 1200);
    } else {
      scheduleNextCard();
    }
  });
}

function toggleAutoPlay() {
  if (state.autoPlayActive) {
    stopAutoPlay();
    showToast("已暫停磨耳朵連播");
    return;
  }
  if (state.deck.length === 0) {
    showToast("目前清單沒有可播放的單字");
    return;
  }
  state.autoPlayActive = true;
  state.autoPlayRunId += 1;
  if (el.btnAutoPlay) {
    el.btnAutoPlay.classList.add("is-playing");
    el.btnAutoPlay.textContent = "⏸ 暫停";
  }
  showToast(state.autoPlayMode === "word_example" ? "🎧 開始連播（單字＋例句）" : "🎧 開始連播（僅單字）");
  runAutoPlayStep(state.autoPlayRunId);
}

/* =========================================================
   Toast 與 3 秒 Undo 提示（支援佇列依序顯示，避免多筆提示互相覆蓋）
   ========================================================= */
function displayToastItem({ message, undoCallback }) {
  state.toastActive = true;
  state.undoPayload = undoCallback || null;

  el.toastMessage.textContent = message;
  el.btnToastUndo.classList.toggle("hidden", !undoCallback);
  el.toast.classList.remove("hidden");

  const duration = undoCallback ? state.undoSec * 1000 : 2200;
  state.toastTimer = setTimeout(() => {
    hideToast();
  }, duration);
}

function showToast(message, undoCallback = null) {
  if (undoCallback) {
    // Undo 具時效互動性，立即顯示並保留先前佇列
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    displayToastItem({ message, undoCallback });
    return;
  }

  if (state.toastActive) {
    // 已有提示顯示中，排入佇列依序顯示（避免連續打卡與 Anki 畢業提示互相蓋掉）
    state.toastQueue.push({ message, undoCallback: null });
    return;
  }

  displayToastItem({ message, undoCallback: null });
}

function hideToast() {
  if (state.toastTimer) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
  state.undoPayload = null;

  if (state.toastQueue.length > 0) {
    const next = state.toastQueue.shift();
    displayToastItem(next);
    return;
  }

  state.toastActive = false;
  el.toast.classList.add("hidden");
}

/* =========================================================
   視圖切換（整合 History API，支援 Android／三星側邊返回手勢不跳出 APP）
   ========================================================= */
function showView(viewName, { fromPopState = false, skipScrollTop = false } = {}) {
  if (viewName !== "study" && state.autoPlayActive) {
    stopAutoPlay();
  }
  const prevView = state.view;
  state.view = viewName;

  el.viewHome.classList.toggle("hidden", viewName !== "home");
  el.viewUnits.classList.toggle("hidden", viewName !== "units");
  el.viewUnitDetail.classList.toggle("hidden", viewName !== "unitDetail");
  el.viewStudy.classList.toggle("hidden", viewName !== "study");
  el.viewAnki.classList.toggle("hidden", viewName !== "anki");
  el.viewQuiz.classList.toggle("hidden", viewName !== "quiz");
  el.viewFixQueue.classList.toggle("hidden", viewName !== "fix");

  // 頂部三格快捷導覽僅於「總覽／課程單元／待修正」顯示，不干擾閃卡／測驗操作
  const showQuickNav = viewName === "home" || viewName === "units" || viewName === "fix";
  el.topQuickNav?.classList.toggle("hidden", !showQuickNav);
  el.tabHome?.classList.toggle("active", viewName === "home");
  el.tabUnits?.classList.toggle("active", viewName === "units");
  el.btnOpenFixQueue?.classList.toggle("active", viewName === "fix");

  el.btnBackHome.classList.toggle("hidden", viewName === "home");

  // 推入瀏覽紀錄，讓 Android 系統返回手勢能逐層退回上一頁而非直接關閉 APP
  if (!fromPopState && viewName !== "home" && viewName !== prevView) {
    try {
      window.history.pushState({ view: viewName, dayKey: state.currentDayKey }, "");
    } catch {
      // 忽略少數受限環境
    }
  }

  if (viewName !== "study" && viewName !== "anki" && viewName !== "quiz" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (viewName === "home" || viewName === "units") {
    if (viewName === "home" && state.pendingReload) {
      location.reload();
      return;
    }
    renderHome();
  }
  // 切換視圖時回到頂端（若指定保留／定位至單字列則不強制回頂端）
  if (!skipScrollTop) {
    window.scrollTo(0, 0);
  }
}

/** 處理 Android／三星側邊返回手勢或硬體返回鍵 */
function handleSystemBack() {
  // 若有彈窗開啟，優先關閉彈窗並補回一筆 guard state 避免退出 APP
  if (!el.editModal.classList.contains("hidden")) {
    el.editModal.classList.add("hidden");
    window.history.pushState({ view: state.view }, "");
    return;
  }
  if (!el.settingsModal.classList.contains("hidden")) {
    el.settingsModal.classList.add("hidden");
    window.history.pushState({ view: state.view }, "");
    return;
  }

  if (state.view === "anki") {
    if (state.anki.dayKey) {
      openUnitDetail(state.anki.dayKey, { fromPopState: true });
    } else {
      showView("home", { fromPopState: true });
    }
    return;
  }
  if (state.view === "quiz") {
    if (state.quiz.dayKey) {
      openUnitDetail(state.quiz.dayKey, { fromPopState: true });
    } else {
      showView("home", { fromPopState: true });
    }
    return;
  }
  if (state.view === "study") {
    if (state.studyMode === "day" && state.currentDayKey) {
      const currentCardId = state.deck[state.currentIndex]?.id || null;
      openUnitDetail(state.currentDayKey, { fromPopState: true, scrollToCardId: currentCardId });
    } else {
      showView("home", { fromPopState: true });
    }
    return;
  }
  if (state.view === "unitDetail") {
    showView("units", { fromPopState: true });
    return;
  }
  if (state.view === "units" || state.view === "fix") {
    showView("home", { fromPopState: true });
  }
}

/* =========================================================
   激勵系統：連續打卡 Streak 與今日不重複字數追蹤
   ========================================================= */
function computeStreakDays() {
  const goal = state.dailyGoal || DEFAULT_DAILY_GOAL;
  const todayKey = getTodayKey(0);
  const todayCount = (state.dailyStatsMap.get(todayKey) || state.todaySeenIds || []).length;

  let streak = 0;
  let offset = todayCount >= goal ? 0 : -1;

  while (offset >= -3650) {
    const key = getTodayKey(offset);
    const seen = state.dailyStatsMap.get(key) || [];
    if (seen.length >= goal) {
      streak += 1;
      offset -= 1;
    } else {
      break;
    }
  }
  return streak;
}

async function trackSeenCardToday(cardId) {
  const beforeCount = state.todaySeenIds.length;
  const dailyRec = await recordCardSeenToday(cardId);
  state.todaySeenIds = dailyRec.seenIds;
  state.dailyStatsMap.set(dailyRec.date, dailyRec.seenIds);

  if (beforeCount < state.dailyGoal && state.todaySeenIds.length >= state.dailyGoal) {
    const streak = computeStreakDays();
    showToast(`🔥 達成今日 ${state.dailyGoal} 字目標！已連續打卡 ${streak} 天`);
  }
  return dailyRec;
}

/* =========================================================
   首頁渲染（數據卡、繼續上次進度、Day 清單）
   ========================================================= */
function computeGlobalStats() {
  let masteredTotal = 0;
  let starredTotal = 0;
  let fixTotal = 0;
  const masteredByDay = new Map();
  const starredByDay = new Map();
  const dueByDay = new Map();
  const touchedByDay = new Map();
  let dueTotal = 0;
  const todayKey = getTodayKey();

  for (const rec of state.cardStates.values()) {
    touchedByDay.set(rec.dayKey, (touchedByDay.get(rec.dayKey) || 0) + 1);
    if (rec.mastered) {
      masteredTotal++;
      masteredByDay.set(rec.dayKey, (masteredByDay.get(rec.dayKey) || 0) + 1);
    }
    if (rec.starred) {
      starredTotal++;
      starredByDay.set(rec.dayKey, (starredByDay.get(rec.dayKey) || 0) + 1);
      if (isSm2Due(rec.sm2, todayKey)) {
        dueTotal++;
        dueByDay.set(rec.dayKey, (dueByDay.get(rec.dayKey) || 0) + 1);
      }
    }
    if (rec.needsFix) fixTotal++;
  }

  return { masteredTotal, starredTotal, fixTotal, masteredByDay, starredByDay, dueByDay, touchedByDay, dueTotal };
}

function renderHome() {
  if (!state.indexData) return;

  const totalWords = state.indexData.totalWords;
  const { masteredTotal, starredTotal, fixTotal, masteredByDay, starredByDay, dueByDay, touchedByDay, dueTotal } =
    computeGlobalStats();

  // 三格數據卡
  el.statMastered.textContent = masteredTotal.toLocaleString("zh-TW");
  el.statMasteredSub.textContent = `/ ${totalWords.toLocaleString("zh-TW")} 字`;
  el.statStarred.textContent = starredTotal.toLocaleString("zh-TW");

  const todayCount = state.todaySeenIds.length;
  const goal = state.dailyGoal || DEFAULT_DAILY_GOAL;
  // 持續累積字數；達標（>= 目標）後在後方加上已達標圖示
  el.statToday.innerHTML =
    todayCount >= goal
      ? `${todayCount} <small>/ ${goal} ✅</small>`
      : `${todayCount} <small>/ ${goal}</small>`;
  const pctToday = Math.min(100, Math.round((todayCount / goal) * 100));
  el.statTodayBar.style.width = `${pctToday}%`;
  const streakDays = computeStreakDays();
  el.statStreak.textContent =
    todayCount >= goal
      ? `🔥 連續 ${streakDays} 天（今日已打卡）`
      : `🔥 連續 ${streakDays} 天`;

  // 待修正區角標
  el.fixQueueBadge.textContent = String(fixTotal);

  // 繼續上次進度按鈕文案
  if (state.lastSession && state.lastSession.dayKey) {
    const info = getDayMetaInfo(state.lastSession.dayKey);
    const wordHint = state.lastSession.word ? `・上次停在「${state.lastSession.word}」` : "";
    el.resumeSubtext.textContent = `${info.fullText}${wordHint}`;
  } else {
    const firstKey = state.indexData?.days?.[0]?.key || "unit01_01";
    const firstInfo = getDayMetaInfo(firstKey);
    el.resumeSubtext.textContent = `從 ${firstInfo.fullText} 開始學習`;
  }

  // 單元清單摘要（同步顯示於首頁入口與獨立單元頁）
  const unitsSummary = `共 ${state.indexData.days.length} 個單元・${totalWords.toLocaleString("zh-TW")} 字`;
  el.totalWordsBadge.textContent = unitsSummary;
  if (el.homeUnitsBadge) el.homeUnitsBadge.textContent = String(state.indexData.days.length);

  // 今日複習入口、備份提醒、首次引導、近 7 天圖表
  renderHomeExtras(dueTotal);

  // 篩選：依目前篩選條件取得單元子集合，再進行分頁
  const unitMetric = (d) => {
    const done = masteredByDay.get(d.key) || 0;
    return {
      done,
      starred: starredByDay.get(d.key) || 0,
      due: dueByDay.get(d.key) || 0,
      touched: touchedByDay.get(d.key) || 0,
    };
  };
  const filterDefs = [
    { id: "all", label: "全部", test: () => true },
    { id: "todo", label: "未開始", test: (d, m) => m.done === 0 && m.touched === 0 },
    { id: "doing", label: "學習中", test: (d, m) => m.done < d.count && (m.done > 0 || m.touched > 0) },
    { id: "done", label: "已完成", test: (d, m) => d.count > 0 && m.done >= d.count },
    { id: "starred", label: "有星號", test: (d, m) => m.starred > 0 },
    { id: "due", label: "有到期 Anki", test: (d, m) => m.due > 0 },
  ];
  const filterCounts = new Map(
    filterDefs.map((f) => [f.id, state.indexData.days.filter((d) => f.test(d, unitMetric(d))).length])
  );
  if (!filterDefs.some((f) => f.id === state.dayFilter)) state.dayFilter = "all";
  renderDayFilterBar(filterDefs, filterCounts);
  const activeFilter = filterDefs.find((f) => f.id === state.dayFilter);
  const allDays = state.indexData.days.filter((d) => activeFilter.test(d, unitMetric(d)));
  const pageCount = Math.max(1, Math.ceil(allDays.length / DAY_PAGE_SIZE));
  if (state.dayPage === null || state.dayPage === undefined) {
    const saved = parseInt(localStorage.getItem(DAY_PAGE_KEY) || "", 10);
    const lastIdx = state.lastSession?.dayKey
      ? allDays.findIndex((x) => x.key === state.lastSession.dayKey)
      : -1;
    state.dayPage = Number.isFinite(saved)
      ? saved
      : lastIdx >= 0
        ? Math.floor(lastIdx / DAY_PAGE_SIZE)
        : 0;
  }
  state.dayPage = Math.min(Math.max(0, state.dayPage), pageCount - 1);
  renderDayPager(allDays, pageCount, masteredByDay);
  if (allDays.length === 0) {
    el.dayList.innerHTML = `<div class="empty-state">目前沒有符合「${escapeHtml(activeFilter.label)}」的單元</div>`;
    return;
  }
  const pageDays = allDays.slice(state.dayPage * DAY_PAGE_SIZE, (state.dayPage + 1) * DAY_PAGE_SIZE);

  const fragment = document.createDocumentFragment();
  for (const d of pageDays) {
    const done = masteredByDay.get(d.key) || 0;
    const pct = d.count > 0 ? Math.round((done / d.count) * 100) : 0;
    const info = getDayMetaInfo(d.key);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "day-card";
    btn.innerHTML = `
      <div class="day-card-top">
        <span class="day-card-title"><span class="day-card-code">${escapeHtml(info.code)}</span></span>
        <span class="day-card-stats">已掌握 ${done} / ${d.count}（${pct}%）${(dueByDay.get(d.key) || 0) > 0 ? `<span class="day-due-badge" title="今日到期的 Anki 星號">🧠 ${dueByDay.get(d.key)}</span>` : ""}</span>
      </div>
      ${
        info.titleOnly || info.subtitle
          ? `<div class="day-card-meta-line">${info.titleOnly ? `<span class="day-card-topic">${escapeHtml(info.titleOnly)}</span>` : ""}${info.titleOnly && info.subtitle ? `<span class="day-card-sep">｜</span>` : ""}${info.subtitle ? `<span class="day-card-subtitle">${escapeHtml(info.subtitle)}</span>` : ""}</div>`
          : ""
      }
      <div class="day-progress-track">
        <div class="day-progress-fill" style="width:${pct}%"></div>
      </div>
    `;
    btn.addEventListener("click", () => openUnitDetail(d.key));
    fragment.appendChild(btn);
  }
  el.dayList.innerHTML = "";
  el.dayList.appendChild(fragment);
}

/** 單元清單篩選膠囊列 */
function renderDayFilterBar(filterDefs, filterCounts) {
  el.dayFilterBar.innerHTML = "";
  for (const f of filterDefs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "day-filter-chip" + (f.id === state.dayFilter ? " active" : "");
    btn.textContent = `${f.label} ${filterCounts.get(f.id) || 0}`;
    btn.setAttribute("aria-pressed", f.id === state.dayFilter ? "true" : "false");
    btn.addEventListener("click", () => {
      state.dayFilter = f.id;
      state.dayPage = 0;
      localStorage.setItem(DAY_PAGE_KEY, "0");
      renderHome();
    });
    el.dayFilterBar.appendChild(btn);
  }
}

function getLastBackupAt() {
  const n = parseInt(localStorage.getItem(LAST_BACKUP_KEY) || "", 10);
  return Number.isFinite(n) ? n : null;
}

/** 首頁提示區：今日複習、備份提醒、首次引導、近 7 天圖表 */
function renderHomeExtras(dueTotal) {
  // 今日複習
  el.btnTodayReview.classList.toggle("hidden", dueTotal <= 0);
  el.todayReviewBadge.textContent = String(dueTotal);

  // 備份提醒：有學習進度才提醒，超過 7 天或從未備份
  const last = getLastBackupAt();
  const daysSince = last ? Math.floor((Date.now() - last) / 86400000) : null;
  const needRemind =
    state.cardStates.size > 0 &&
    (daysSince === null || daysSince >= BACKUP_REMIND_DAYS) &&
    localStorage.getItem(BACKUP_SNOOZE_KEY) !== getTodayKey();
  el.backupReminder.classList.toggle("hidden", !needRemind);
  if (needRemind) {
    el.backupReminderText.textContent =
      daysSince === null
        ? "⚠️ 你的學習進度只存在這台裝置的瀏覽器中，尚未備份過。建議立即匯出備份。"
        : `⚠️ 已 ${daysSince} 天沒有備份，建議匯出一次 JSON 備份。`;
  }

  // 設定面板「上次備份」
  el.lastBackupText.textContent = last
    ? `${new Date(last).toLocaleString("zh-TW", { hour12: false })}（${daysSince} 天前）`
    : "從未備份";

  // 首次使用引導
  el.onboardingTip.classList.toggle("hidden", localStorage.getItem(ONBOARDING_KEY) === "1");

  renderWeekChart();
}

/** 近 7 天不重複刷字數長條圖（達標日以主顏色標示） */
function renderWeekChart() {
  const goal = state.dailyGoal || DEFAULT_DAILY_GOAL;
  const days = [];
  for (let off = -6; off <= 0; off++) {
    const key = getTodayKey(off);
    const count = (off === 0 ? state.todaySeenIds : state.dailyStatsMap.get(key) || []).length;
    const dt = new Date();
    dt.setDate(dt.getDate() + off);
    days.push({ count, label: off === 0 ? "今天" : `週${"日一二三四五六"[dt.getDay()]}`, isToday: off === 0 });
  }
  const maxVal = Math.max(goal, ...days.map((d) => d.count));
  el.weekChart.innerHTML = days
    .map((d) => {
      const h = Math.max(3, Math.round((d.count / maxVal) * 56));
      const hit = d.count >= goal;
      return `<div class="week-col${hit ? " hit" : ""}${d.isToday ? " today" : ""}" title="${d.label}：${d.count} 字"><span class="week-num">${d.count}</span><div class="week-bar" style="height:${h}px"></div><span class="week-label">${d.label}</span></div>`;
    })
    .join("");
}

/** 單元清單分頁列：每頁標示範圍與已完成單元數 */
function renderDayPager(allDays, pageCount, masteredByDay) {
  const pager = document.getElementById("dayPager");
  if (!pager) return;
  pager.classList.toggle("hidden", pageCount <= 1);
  pager.innerHTML = "";
  for (let p = 0; p < pageCount; p++) {
    const slice = allDays.slice(p * DAY_PAGE_SIZE, (p + 1) * DAY_PAGE_SIZE);
    const finished = slice.filter((d) => d.count > 0 && (masteredByDay.get(d.key) || 0) >= d.count).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "day-page-btn" + (p === state.dayPage ? " active" : "");
    btn.innerHTML = `${p * DAY_PAGE_SIZE + 1}–${p * DAY_PAGE_SIZE + slice.length}<small>${finished}/${slice.length} 完成</small>`;
    btn.addEventListener("click", () => {
      state.dayPage = p;
      localStorage.setItem(DAY_PAGE_KEY, String(p));
      renderHome();
    });
    pager.appendChild(btn);
  }
  pager.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "center" });
}

/* =========================================================
   全域搜尋（支援範圍切換：全部／單字／例句／中文解釋，含權重排序與關鍵字高亮）
   ========================================================= */
let searchDebounce = null;

/** 將搜尋結果中的命中關鍵字以高亮標籤標記出來 */
function highlightSearchTerm(text, query) {
  if (!text) return "";
  const q = (query || "").trim();
  if (!q) return escapeHtml(text);
  const regex = new RegExp(escapeRegExp(q), "gi");
  let lastIndex = 0;
  let out = "";
  let m;
  while ((m = regex.exec(text)) !== null) {
    out += escapeHtml(text.slice(lastIndex, m.index));
    out += `<mark class="search-highlight">${escapeHtml(m[0])}</mark>`;
    lastIndex = m.index + m[0].length;
    if (m[0].length === 0) break;
  }
  out += escapeHtml(text.slice(lastIndex));
  return out;
}

/**
 * 計算單筆卡片在目前搜尋範圍下的排序權重（數字越小越優先）；回傳 -1 代表未命中。
 * 權重順序（全部模式）：
 * 0: 完全符合單字 > 1: 單字開頭符合 > 2: 單字包含關鍵字 > 3: 中文解釋符合 > 4: 例句符合 > 5: 備註符合
 */
function scoreSearchCard(card, qLower, scope) {
  const wordL = (card.word || "").toLowerCase();
  const meaningL = (card.meaning_zh || "").toLowerCase();
  const exEnL = (card.example_en || "").toLowerCase();
  const exZhL = (card.example_zh || "").toLowerCase();
  const noteL = (card.note || "").toLowerCase();

  if (scope === "word") {
    if (wordL === qLower) return 0;
    if (wordL.startsWith(qLower)) return 1;
    if (wordL.includes(qLower)) return 2;
    return -1;
  }

  if (scope === "example") {
    if (exEnL.includes(qLower) || exZhL.includes(qLower)) return 4;
    return -1;
  }

  if (scope === "meaning") {
    if (meaningL.includes(qLower)) return 3;
    return -1;
  }

  // scope === "all"
  if (wordL === qLower) return 0;
  if (wordL.startsWith(qLower)) return 1;
  if (wordL.includes(qLower)) return 2;
  if (meaningL.includes(qLower)) return 3;
  if (exEnL.includes(qLower) || exZhL.includes(qLower)) return 4;
  if (noteL.includes(qLower)) return 5;
  return -1;
}

async function handleGlobalSearch(rawQuery) {
  const trimmed = rawQuery.trim();
  const q = trimmed.toLowerCase();
  el.btnClearSearch.classList.toggle("hidden", !q);

  if (!q) {
    el.searchResultsPanel.classList.add("hidden");
    el.searchResultsPanel.innerHTML = "";
    return;
  }

  el.searchResultsPanel.classList.remove("hidden");
  if (!state.allDaysLoaded) {
    el.searchResultsPanel.innerHTML = `<div class="search-empty">正在載入全部單字索引…</div>`;
    await ensureAllDaysLoaded();
  }

  const scope = state.searchScope || "all";
  const scored = [];
  let seq = 0;

  for (const d of state.indexData.days) {
    const list = state.dayCache.get(d.key) || [];
    for (const base of list) {
      const card = mergeCard(base);
      const rank = scoreSearchCard(card, q, scope);
      if (rank >= 0) {
        scored.push({ card, rank, seq: seq++ });
      }
    }
  }

  if (scored.length === 0) {
    const scopeNames = { all: "全部欄位", word: "單字", example: "例句", meaning: "中文解釋" };
    el.searchResultsPanel.innerHTML = `<div class="search-empty">在「${scopeNames[scope]}」中找不到符合「${escapeHtml(trimmed)}」的資料</div>`;
    return;
  }

  // 依權重排序，同權重維持原本 Day 與 CSV 順序
  scored.sort((a, b) => a.rank - b.rank || a.seq - b.seq);
  const topMatches = scored.slice(0, 60);
  const countNote = document.createElement("div");
  countNote.className = "search-count";
  countNote.textContent =
    scored.length > topMatches.length
      ? `共找到 ${scored.length} 筆，顯示前 ${topMatches.length} 筆`
      : `共找到 ${scored.length} 筆`;

  const highlightWord = scope === "all" || scope === "word";
  const highlightMeaning = scope === "all" || scope === "meaning";
  const highlightExample = scope === "all" || scope === "example";

  const frag = document.createDocumentFragment();
  frag.appendChild(countNote);
  for (const { card } of topMatches) {
    const info = getDayMetaInfo(card.dayKey || card.day);
    const wordHtml = highlightWord ? highlightSearchTerm(card.word, trimmed) : escapeHtml(card.word);
    const meaningHtml = highlightMeaning
      ? highlightSearchTerm(card.meaning_zh, trimmed)
      : escapeHtml(card.meaning_zh);

    // 決定顯示哪一段例句預覽（若中文例句命中則顯示中文例句，否則顯示英文例句）
    let exampleHtml = "";
    const exZhMatched = highlightExample && (card.example_zh || "").toLowerCase().includes(q);
    if (exZhMatched) {
      exampleHtml = `<div class="search-item-example">${highlightSearchTerm(card.example_zh, trimmed)}</div>`;
    } else if (card.example_en) {
      exampleHtml = `<div class="search-item-example">${
        highlightExample ? highlightSearchTerm(card.example_en, trimmed) : escapeHtml(card.example_en)
      }</div>`;
    }

    const item = document.createElement("button");
    item.type = "button";
    item.className = "search-item";
    item.innerHTML = `
      <div class="search-item-top">
        <span class="search-item-word">${wordHtml} ${card.pos ? `<small>(${escapeHtml(card.pos)})</small>` : ""}</span>
        <span class="search-item-day">
          <span>${escapeHtml(info.mainTitle)}</span>
          ${info.subtitle ? `<span class="day-chip-sub">${escapeHtml(info.subtitle)}</span>` : ""}
        </span>
      </div>
      <div class="search-item-meaning">${meaningHtml}</div>
      ${exampleHtml}
    `;
    item.addEventListener("click", () => {
      el.searchResultsPanel.classList.add("hidden");
      openDayStudy(card.dayKey, card.id);
    });
    frag.appendChild(item);
  }

  el.searchResultsPanel.innerHTML = "";
  el.searchResultsPanel.appendChild(frag);
}

/* =========================================================
   WordUp 風格：獨立單元單字清單頁（進入單元先瀏覽全部單字）
   ========================================================= */
async function openUnitDetail(dayKey, { fromPopState = false, scrollToCardId = null } = {}) {
  await loadDayCards(dayKey);
  state.currentDayKey = dayKey;
  showView("unitDetail", { fromPopState, skipScrollTop: Boolean(scrollToCardId) });
  renderUnitDetail();
  if (scrollToCardId) {
    const rows = el.unitWordList.querySelectorAll(".unit-word-row");
    for (const row of rows) {
      if (row.dataset.cardId === scrollToCardId) {
        row.scrollIntoView({ block: "center", behavior: "auto" });
        break;
      }
    }
  }
}

function renderUnitDetail() {
  const dayKey = state.currentDayKey;
  if (!dayKey) return;
  const rawCards = state.dayCache.get(dayKey) || [];
  const mergedAll = rawCards.map(mergeCard);

  const info = getDayMetaInfo(dayKey);
  el.unitDetailTitle.textContent = info.mainTitle;
  el.unitDetailSub.textContent = info.subtitle || "";
  el.unitDetailCount.textContent = `${mergedAll.length} 個單字`;

  // 更新本單元 Anki 到期星號數角標
  const dueStarCount = mergedAll.reduce(
    (acc, c) => acc + (c.starred && isSm2Due(c.sm2) ? 1 : 0),
    0
  );
  el.ankiDueBadge.textContent = String(dueStarCount);

  // 同步排序切換鍵、狀態篩選膠囊高亮與中文顯示按鈕文字
  if (el.btnToggleUnitOrder) {
    const isZa = state.unitDetailOrder === "za";
    // 預設 A → Z 時按鈕顯示「Z → A」；按下去切到 Z → A 後按鈕改顯示「A → Z」
    el.btnToggleUnitOrder.textContent = isZa ? "A → Z" : "Z → A";
    el.btnToggleUnitOrder.classList.toggle("active", isZa);
  }
  el.unitDetailToolbar.querySelectorAll("[data-unit-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-unit-filter") === state.unitDetailFilter);
  });
  el.unitLevelFilterBar.querySelectorAll("[data-unit-level]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-unit-level") === state.unitDetailLevel);
  });
  el.btnToggleListMeaning.classList.toggle("active", state.unitDetailHideMeaning);
  el.btnToggleListMeaning.textContent = state.unitDetailHideMeaning ? "👁️ 顯示中文" : "👁️ 隱藏中文";

  // 依目前選項過濾（難度 + 狀態）與字母排序（預設 A → Z，可切換 Z → A）
  let list = [...mergedAll];
  if (state.unitDetailLevel !== "all") {
    list = list.filter((c) => String(c.level || "800") === state.unitDetailLevel);
  }
  if (state.unitDetailFilter === "unmastered") {
    list = list.filter((c) => !c.mastered);
  } else if (state.unitDetailFilter === "starred") {
    list = list.filter((c) => c.starred);
  }
  if (state.unitDetailOrder === "za") {
    list.sort((a, b) => b.word.localeCompare(a.word, "en", { sensitivity: "base" }));
  } else {
    list.sort((a, b) => a.word.localeCompare(b.word, "en", { sensitivity: "base" }));
  }

  if (list.length === 0) {
    el.unitWordList.innerHTML = `<div class="empty-state" style="border:none;">此篩選條件目前沒有單字</div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const card of list) {
    const prof = Math.max(0, Math.min(3, Number(card.proficiency ?? (card.mastered ? 3 : 0))));
    const dotClass = card.mastered || prof >= 3 ? "is-mastered" : prof > 0 ? "is-learning" : "";

    const lv = String(card.level || "800");
    const row = document.createElement("div");
    row.className = "unit-word-row";
    row.dataset.cardId = card.id;
    row.innerHTML = `
      <div class="unit-word-left">
        <span class="word-status-dot ${dotClass}" title="熟練度 ${prof}/3"></span>
        <div class="unit-word-text">
          <div class="unit-word-main">${escapeHtml(card.word)}${card.pos ? `<span class="unit-word-pos">${escapeHtml(card.pos)}</span>` : ""}<span class="level-badge lv-${lv}">${formatLevelLabel(lv)}</span></div>
          ${state.unitDetailHideMeaning ? "" : `<div class="unit-word-meaning">${escapeHtml(card.meaning_zh || "")}</div>`}
        </div>
      </div>
      <div class="unit-word-actions">
        <button type="button" class="row-icon-btn row-speak-us" aria-label="美式發音" title="美式發音">🇺🇸</button>
        <button type="button" class="row-icon-btn row-speak-gb" aria-label="英式發音" title="英式發音">🇬🇧</button>
        <button type="button" class="row-icon-btn row-star-btn${card.starred ? " is-starred" : ""}" aria-label="切換星號" title="切換星號">${card.starred ? "★" : "☆"}</button>
      </div>
    `;

    // 美式發音（獨立不觸發開卡）
    row.querySelector(".row-speak-us").addEventListener("click", (e) => {
      e.stopPropagation();
      speakText(resolveWordPronunciation(card.word, card.pos), null, "en-US");
    });

    // 英式發音（獨立不觸發開卡）
    row.querySelector(".row-speak-gb").addEventListener("click", (e) => {
      e.stopPropagation();
      speakText(resolveWordPronunciation(card.word, card.pos), null, "en-GB");
    });

    // 一鍵切換星號（獨立不觸發開卡）
    const starBtn = row.querySelector(".row-star-btn");
    starBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const latest = mergeCard(card);
      const nextStar = !latest.starred;
      const patch = nextStar
        ? { starred: true, mastered: false, proficiency: Math.min(2, latest.proficiency ?? 0) }
        : { starred: false };
      await updateCardState(latest, patch);
      renderUnitDetail();
      showToast(nextStar ? `★ 已加入星號「${latest.word}」` : `☆ 已取消「${latest.word}」星號`);
    });

    // 點擊該列直接跳到閃卡頁的這張卡片
    row.addEventListener("click", () => {
      openDayStudy(dayKey, card.id, "all");
    });

    frag.appendChild(row);
  }

  el.unitWordList.innerHTML = "";
  el.unitWordList.appendChild(frag);
}

/* =========================================================
   開啟學習模式（單一 Day / 星號待複習 / 已掌握複習）
   ========================================================= */
async function openDayStudy(dayKey, targetCardId = null, filterMode = null) {
  const rawCards = await loadDayCards(dayKey);
  state.studyMode = "day";
  state.currentDayKey = dayKey;

  if (filterMode) {
    state.filterMode = filterMode;
  } else if (targetCardId) {
    // 透過搜尋、待修正區或上次進度指定單字時，一律顯示全部以確保定位成功
    state.filterMode = "all";
  } else if (state.unitFilterPref === "unmastered") {
    state.filterMode = "unmastered";
  } else if (state.unitFilterPref === "remember") {
    const saved = localStorage.getItem(PREF_KEYS.lastFilterMode) || "all";
    state.filterMode = ["all", "unmastered", "starred"].includes(saved) ? saved : "all";
  } else {
    state.filterMode = "all";
  }

  rebuildStudyDeck(rawCards, targetCardId);
  showView("study");
  renderCurrentCard();
}

async function openSpecialDeck(mode) {
  await ensureAllDaysLoaded();
  const collected = [];
  for (const d of state.indexData.days) {
    const list = state.dayCache.get(d.key) || [];
    for (const base of list) {
      const merged = mergeCard(base);
      if (mode === "starred" && merged.starred) collected.push(merged);
      if (mode === "mastered" && merged.mastered) collected.push(merged);
    }
  }

  if (collected.length === 0) {
    showToast(mode === "starred" ? "目前沒有星號待複習單字" : "目前還沒有已掌握的單字");
    return;
  }

  state.studyMode = mode;
  state.currentDayKey = null;
  state.filterMode = "all";
  state.deck = collected;
  state.currentIndex = 0;
  state.isFlipped = false;

  showView("study");
  renderCurrentCard();
}

function rebuildStudyDeck(rawCards, targetCardId = null) {
  let mergedList = rawCards.map(mergeCard);

  if (!targetCardId && state.studyLevelFilter !== "all") {
    mergedList = mergedList.filter((c) => String(c.level || "800") === state.studyLevelFilter);
  }
  if (state.filterMode === "unmastered") {
    mergedList = mergedList.filter((c) => !c.mastered);
  } else if (state.filterMode === "starred") {
    mergedList = mergedList.filter((c) => c.starred);
  }

  state.deck = mergedList;
  state.isFlipped = false;

  if (targetCardId) {
    const foundIdx = mergedList.findIndex((c) => c.id === targetCardId);
    state.currentIndex = foundIdx >= 0 ? foundIdx : 0;
  } else if (state.currentIndex >= mergedList.length) {
    state.currentIndex = Math.max(0, mergedList.length - 1);
  }
}

/* =========================================================
   渲染當前閃卡
   ========================================================= */
/** 依使用者音標設定渲染字卡正面音標（僅單字顯示，片語自動隱藏） */
function renderPhoneticLine(targetEl, card) {
  if (!targetEl) return;
  const mode = state.phoneticMode || "kk";
  const word = String(card?.word || "").trim();
  const kk = String(card?.kk || "").trim();
  const ipa = String(card?.ipa || "").trim();

  if (mode === "off" || !word || word.includes(" ") || (!kk && !ipa)) {
    targetEl.innerHTML = "";
    targetEl.classList.add("hidden");
    return;
  }

  const parts = [];
  if (mode === "kk" && kk) {
    parts.push(`<span class="phonetic-item"><span class="phonetic-tag">KK</span>${escapeHtml(kk)}</span>`);
  } else if (mode === "ipa" && ipa) {
    parts.push(`<span class="phonetic-item"><span class="phonetic-tag">IPA</span>${escapeHtml(ipa)}</span>`);
  } else if (mode === "both") {
    if (kk) parts.push(`<span class="phonetic-item"><span class="phonetic-tag">KK</span>${escapeHtml(kk)}</span>`);
    if (ipa) parts.push(`<span class="phonetic-item"><span class="phonetic-tag">IPA</span>${escapeHtml(ipa)}</span>`);
  }

  if (parts.length === 0) {
    targetEl.innerHTML = "";
    targetEl.classList.add("hidden");
    return;
  }

  targetEl.innerHTML = parts.join("");
  targetEl.classList.remove("hidden");
}

function renderCurrentCard() {
  const filterLabels = { all: "全部", unmastered: "未熟記", starred: "星號" };
  const levelLabels = { all: "全難度", 700: "700以下", 800: "800", 900: "900+" };
  el.btnFilterMode.textContent = filterLabels[state.filterMode] || "全部";
  el.btnFilterMode.classList.toggle("hidden", state.studyMode !== "day");
  el.btnLevelFilter.textContent = levelLabels[state.studyLevelFilter] || "全難度";
  el.btnLevelFilter.classList.toggle("hidden", state.studyMode !== "day");

  if (state.studyMode === "day") {
    const info = getDayMetaInfo(state.currentDayKey);
    el.studyTitle.innerHTML = info.subtitle
      ? `${escapeHtml(info.mainTitle)} <span class="study-subtitle">${escapeHtml(info.subtitle)}</span>`
      : escapeHtml(info.mainTitle);
    // 顯示本單元 V2 模式入口並更新 Anki 到期星號數
    el.unitModeBar.classList.remove("hidden");
    const rawUnit = state.dayCache.get(state.currentDayKey) || [];
    const dueStarCount = rawUnit.reduce((acc, base) => {
      const merged = mergeCard(base);
      return acc + (merged.starred && isSm2Due(merged.sm2) ? 1 : 0);
    }, 0);
    el.ankiDueBadge.textContent = String(dueStarCount);
  } else if (state.studyMode === "starred") {
    el.studyTitle.textContent = "★ 星號待複習";
    el.unitModeBar.classList.add("hidden");
  } else {
    el.studyTitle.textContent = "✓ 已掌握複習";
    el.unitModeBar.classList.add("hidden");
  }

  const studyActionButtons = [
    el.btnSpeakWordFront,
    el.btnSpeakWordBack,
    el.btnSpeakExample,
    el.btnEditCard,
    el.btnMoveToFix,
    el.btnPrevCard,
    el.btnFlipCard,
    el.btnNextCard,
    el.btnMarkStar,
    el.btnMarkMastered,
  ];

  if (state.deck.length === 0) {
    el.studyCounter.textContent = "0 / 0";
    el.studyProgressBar.style.width = "100%";
    el.frontDayTag.innerHTML = el.studyTitle.innerHTML;
    el.frontWord.textContent = "此分類已全部完成！";
    renderPhoneticLine(el.frontPhonetic, null);
    el.frontPos.textContent = "🎉";
    el.cardStatusPills.innerHTML = "";
    // 清空背面殘留內容並停用所有單卡操作與底部按鈕
    el.backWord.textContent = "";
    el.backPos.textContent = "";
    el.backMeaning.textContent = "";
    el.backExampleEn.innerHTML = "";
    el.backExampleZh.textContent = "";
    el.backNote.textContent = "";
    el.exampleBlock.classList.add("hidden");
    el.noteBlock.classList.add("hidden");
    el.flashcard.classList.remove("is-flipped");
    el.viewStudy.classList.add("is-empty-deck");
    studyActionButtons.forEach((btn) => {
      if (btn) btn.disabled = true;
    });
    return;
  }

  el.viewStudy.classList.remove("is-empty-deck");
  studyActionButtons.forEach((btn) => {
    if (btn) btn.disabled = false;
  });

  const card = state.deck[state.currentIndex];
  const total = state.deck.length;

  el.studyCounter.textContent = `${state.currentIndex + 1} / ${total}`;
  el.studyProgressBar.style.width = `${Math.round(((state.currentIndex + 1) / total) * 100)}%`;

  // 狀態標籤（含分數難度徽章 + 3 顆熟練度進度小點，3/3 轉綠）
  const lv = String(card.level || "800");
  const prof = Math.max(0, Math.min(3, Number(card.proficiency ?? (card.mastered ? 3 : 0))));
  const dotsHtml = [1, 2, 3]
    .map((n) => `<span class="prof-dot${n <= prof ? " filled" : ""}"></span>`)
    .join("");
  const pills = [
    `<span class="pill pill-level lv-${lv}">${formatLevelLabel(lv)}</span>`,
    `<span class="pill pill-proficiency${prof >= 3 ? " is-max" : ""}" title="熟練度 ${prof} / 3">熟練<span class="prof-dots">${dotsHtml}</span></span>`,
  ];
  if (card.mastered) pills.push(`<span class="pill pill-mastered">✓ 已熟記</span>`);
  if (card.starred) pills.push(`<span class="pill pill-starred">★ 星號複習</span>`);
  if (card.needsFix) pills.push(`<span class="pill pill-fix">🛠️ 待修正</span>`);
  el.cardStatusPills.innerHTML = pills.join("");

  // 正面（單一單元模式下頂部標題已顯示 UNIT，隱藏重複標籤以騰出更多版面空間）
  const cardDayInfo = getDayMetaInfo(card.dayKey || card.day);
  el.frontDayTag.classList.toggle("hidden", state.studyMode === "day");
  el.frontDayTag.innerHTML = cardDayInfo.subtitle
    ? `${escapeHtml(cardDayInfo.mainTitle)} <span class="day-chip-sub">${escapeHtml(cardDayInfo.subtitle)}</span>`
    : escapeHtml(cardDayInfo.mainTitle);
  el.frontWord.textContent = card.word;
  renderPhoneticLine(el.frontPhonetic, card);
  el.frontPos.textContent = card.pos || "詞條";

  // 背面
  el.backWord.textContent = card.word;
  el.backPos.textContent = card.pos || "詞條";
  el.backMeaning.textContent = card.meaning_zh || "（無中文解釋）";

  const hasExample = Boolean(card.example_en || card.example_zh);
  el.exampleBlock.classList.toggle("hidden", !hasExample);
  el.btnSpeakExample.disabled = !card.example_en;
  if (hasExample) {
    el.backExampleEn.innerHTML = renderHighlightedExample(card.example_en, card.word);
    el.backExampleZh.textContent = card.example_zh || "";
  }

  const hasNote = Boolean(card.note && card.note.trim());
  el.noteBlock.classList.toggle("hidden", !hasNote);
  el.backNote.textContent = card.note || "";

  el.flashcard.classList.toggle("is-flipped", state.isFlipped);
  el.btnMarkStar.textContent = card.starred ? "☆ 取消星號" : "★ 不熟／加星號";
  el.btnEditCard.textContent = card.note && card.note.trim() ? "📝 註記 ✓" : "📝 註記";

  // 記錄上次進度（僅針對 Day 模式）
  if (state.studyMode === "day") {
    const session = {
      dayKey: card.dayKey,
      title: card.day,
      cardId: card.id,
      word: card.word,
      updatedAt: Date.now(),
    };
    state.lastSession = session;
    setMeta("lastSession", session).catch(() => {});
  }
}

function flipCurrentCard() {
  if (state.deck.length === 0) return;
  state.isFlipped = !state.isFlipped;
  el.flashcard.classList.toggle("is-flipped", state.isFlipped);
}

function goCard(delta) {
  if (state.deck.length === 0) return;
  if (state.autoPlayActive) stopAutoPlay();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  const next = state.currentIndex + delta;
  if (next < 0) {
    showToast("已經是第一張卡片了");
    return;
  }
  if (next >= state.deck.length) {
    showToast("已經是最後一張卡片了！");
    return;
  }
  state.currentIndex = next;
  state.isFlipped = false;
  renderCurrentCard();
}

/* =========================================================
   二元分類（已熟記 + 3 秒 Undo / 不熟加星號）
   ========================================================= */
async function markCurrentCard(action) {
  if (state.deck.length === 0) return;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();

  const card = state.deck[state.currentIndex];
  const cardIdxBefore = state.currentIndex;

  // 記錄今日不重複已刷字數與 Streak 打卡
  await trackSeenCardToday(card.id);

  if (action === "mastered") {
    const { prev } = await updateCardState(card, { mastered: true, starred: false, proficiency: 3 });
    state.deck[cardIdxBefore] = { ...card, mastered: true, starred: false, proficiency: 3 };

    // 若目前在「未熟記」或「星號」檢視，將已熟記的卡片移出當前牌組
    const removedFromDeck =
      (state.studyMode === "day" && (state.filterMode === "unmastered" || state.filterMode === "starred")) ||
      state.studyMode === "starred";

    if (removedFromDeck) {
      state.deck.splice(cardIdxBefore, 1);
      if (state.currentIndex >= state.deck.length) {
        state.currentIndex = Math.max(0, state.deck.length - 1);
      }
    } else if (state.currentIndex < state.deck.length - 1) {
      state.currentIndex += 1;
    }

    state.isFlipped = false;
    renderCurrentCard();

    // 3 秒 Undo 復原
    showToast(`「${card.word}」已移入已掌握區`, async () => {
      await putCardState(prev);
      state.cardStates.set(card.id, prev);
      if (state.studyMode === "day") {
        const rawCards = await loadDayCards(state.currentDayKey);
        rebuildStudyDeck(rawCards, card.id);
      } else {
        await openSpecialDeck(state.studyMode);
        const idx = state.deck.findIndex((c) => c.id === card.id);
        if (idx >= 0) state.currentIndex = idx;
      }
      state.isFlipped = false;
      renderCurrentCard();
      showToast(`已復原「${card.word}」`);
    });
  } else if (action === "star") {
    if (card.starred) {
      // 單純取消星號（不改為已熟記）
      await updateCardState(card, { starred: false });
      state.deck[cardIdxBefore] = { ...card, starred: false };

      const removedFromStarDeck =
        state.studyMode === "starred" ||
        (state.studyMode === "day" && state.filterMode === "starred");

      if (removedFromStarDeck) {
        state.deck.splice(cardIdxBefore, 1);
        if (state.currentIndex >= state.deck.length) {
          state.currentIndex = Math.max(0, state.deck.length - 1);
        }
        state.isFlipped = false;
      }

      renderCurrentCard();
      showToast(`☆ 已取消「${card.word}」的星號`);
      return;
    }

    const nextProf = Math.min(2, card.proficiency ?? 0);
    await updateCardState(card, { starred: true, mastered: false, proficiency: nextProf });
    state.deck[cardIdxBefore] = { ...card, starred: true, mastered: false, proficiency: nextProf };

    if (state.studyMode === "mastered") {
      state.deck.splice(cardIdxBefore, 1);
      if (state.currentIndex >= state.deck.length) {
        state.currentIndex = Math.max(0, state.deck.length - 1);
      }
      state.isFlipped = false;
    }

    // 加星號停留在原本這張單字卡，直到使用者主動按下一張或左右滑動切換
    renderCurrentCard();
    showToast(`★ 已將「${card.word}」加入星號待複習`);
  }
}

/* =========================================================
   個人註記（單字卡）與完整編輯（待修正區）
   ========================================================= */
function openEditModal(card, returnToOriginDay = false, noteOnly = false) {
  state.editingCard = card;
  state.editingReturnToDay = returnToOriginDay;
  state.editingNoteOnly = noteOnly;

  el.editDictFields.classList.toggle("hidden", noteOnly);
  el.editWord.required = !noteOnly;

  if (noteOnly) {
    el.editModalTitle.textContent = `📝 個人註記（${card.word}）`;
    el.btnSaveEdit.textContent = "儲存註記";
  } else {
    const info = getDayMetaInfo(card.dayKey || card.day);
    el.editModalTitle.textContent = returnToOriginDay
      ? `🛠️ 修正單字（${info.fullText}）`
      : `編輯單字與筆記（${info.fullText}）`;
    el.btnSaveEdit.textContent = returnToOriginDay ? "儲存並返回原單元" : "儲存修改";
  }

  el.editWord.value = card.word || "";
  el.editPos.value = card.pos || "";
  el.editMeaning.value = card.meaning_zh || "";
  el.editExampleEn.value = card.example_en || "";
  el.editExampleZh.value = card.example_zh || "";
  el.editNote.value = card.note || "";

  el.editModal.classList.remove("hidden");
  if (noteOnly) {
    setTimeout(() => el.editNote.focus(), 60);
  }
}

async function handleSaveEdit(event) {
  event.preventDefault();
  const card = state.editingCard;
  if (!card) return;

  const note = el.editNote.value.trim();

  if (state.editingNoteOnly) {
    // 單字卡內僅儲存個人筆記，不更動原單字／解釋／例句
    await updateCardState(card, { note });
    el.editModal.classList.add("hidden");
    if (state.view === "study") {
      state.deck[state.currentIndex] = { ...card, note };
      renderCurrentCard();
    }
    showToast(note ? "已儲存個人註記" : "已清除個人註記");
    return;
  }

  const overrides = {
    word: el.editWord.value.trim() || card.word,
    pos: el.editPos.value.trim(),
    meaning_zh: el.editMeaning.value.trim(),
    example_en: el.editExampleEn.value.trim(),
    example_zh: el.editExampleZh.value.trim(),
  };

  await updateCardState(card, {
    overrides,
    note,
    // 從待修正區儲存時，自動清除待修正標記
    needsFix: state.editingReturnToDay ? false : card.needsFix,
  });

  el.editModal.classList.add("hidden");

  if (state.editingReturnToDay) {
    showToast("已更新資料並返回原本的單元");
    await openDayStudy(card.dayKey, card.id, "all");
  } else if (state.view === "study") {
    // 立即更新當前畫面卡片
    const updated = { ...card, ...overrides, note };
    state.deck[state.currentIndex] = updated;
    renderCurrentCard();
    showToast("已儲存修改與個人備註");
  }
}

async function moveCurrentCardToFixQueue() {
  if (state.deck.length === 0) return;
  const card = state.deck[state.currentIndex];
  const nextFix = !card.needsFix;
  await updateCardState(card, { needsFix: nextFix });
  state.deck[state.currentIndex] = { ...card, needsFix: nextFix };
  renderCurrentCard();
  showToast(nextFix ? `已將「${card.word}」移至待修正區` : `已從待修正區移除「${card.word}」`);
}

async function openFixQueueView() {
  showView("fix");
  el.fixQueueList.innerHTML = `<div class="empty-state">載入待修正清單中…</div>`;

  const fixCards = [];
  const neededDays = new Set();
  for (const rec of state.cardStates.values()) {
    if (rec.needsFix && rec.dayKey) neededDays.add(rec.dayKey);
  }

  for (const dk of neededDays) {
    const list = await loadDayCards(dk);
    for (const base of list) {
      const merged = mergeCard(base);
      if (merged.needsFix) fixCards.push(merged);
    }
  }

  el.fixQueueCountText.textContent = `${fixCards.length} 筆待修正`;

  if (fixCards.length === 0) {
    el.fixQueueList.innerHTML = `<div class="empty-state">目前沒有待修正的單字 🎉</div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const card of fixCards) {
    const info = getDayMetaInfo(card.dayKey || card.day);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fix-item";
    btn.innerHTML = `
      <div class="fix-item-head">
        <span class="fix-item-word">${escapeHtml(card.word)} <small>${escapeHtml(card.pos)}</small></span>
        <span class="search-item-day">
          <span>${escapeHtml(info.mainTitle)}</span>
          ${info.subtitle ? `<span class="day-chip-sub">${escapeHtml(info.subtitle)}</span>` : ""}
        </span>
      </div>
      <div class="search-item-meaning">${escapeHtml(card.meaning_zh || "（尚未填寫解釋）")}</div>
    `;
    btn.addEventListener("click", () => openEditModal(card, true));
    frag.appendChild(btn);
  }
  el.fixQueueList.innerHTML = "";
  el.fixQueueList.appendChild(frag);
}

/* =========================================================
   V2：單元獨立 Anki 模式（4 鍵 SM-2 排程＋14 天畢業規則）
   ========================================================= */
async function openUnitAnki(dayKey) {
  const rawCards = await loadDayCards(dayKey);
  const dueStarred = rawCards
    .map(mergeCard)
    .filter((c) => c.starred && isSm2Due(c.sm2));

  state.anki = {
    dayKey,
    queue: dueStarred,
    isFlipped: false,
    completedCount: 0,
    initialTotal: dueStarred.length,
  };

  showView("anki");
  renderAnkiCard();
}

/** 今日複習：跨單元彙整所有到期的星號字（dayKey = null 表示跨單元模式） */
async function openTodayReview() {
  const todayKey = getTodayKey();
  const dueDayKeys = new Set();
  for (const rec of state.cardStates.values()) {
    if (rec.starred && isSm2Due(rec.sm2, todayKey)) dueDayKeys.add(rec.dayKey);
  }
  const queue = [];
  for (const d of state.indexData.days) {
    if (!dueDayKeys.has(d.key)) continue;
    const rawCards = await loadDayCards(d.key);
    for (const base of rawCards) {
      const c = mergeCard(base);
      if (c.starred && isSm2Due(c.sm2, todayKey)) queue.push(c);
    }
  }
  if (queue.length === 0) {
    showToast("目前沒有到期的星號字");
    return;
  }
  state.anki = {
    dayKey: null,
    queue,
    isFlipped: false,
    completedCount: 0,
    initialTotal: queue.length,
  };
  showView("anki");
  renderAnkiCard();
}

function renderAnkiCard() {
  const { dayKey, queue, isFlipped, completedCount, initialTotal } = state.anki;
  const isCrossUnit = !dayKey;
  const info = getDayMetaInfo(dayKey || queue?.[0]?.dayKey || state.indexData.days[0].key);
  el.ankiTitle.textContent = isCrossUnit ? "今日複習｜Anki 星號" : `${info.code}｜Anki 星號複習`;
  el.btnAnkiBackUnit.textContent = isCrossUnit ? "返回首頁" : "返回單元";
  el.btnAnkiReturnFromEmpty.textContent = isCrossUnit ? "返回首頁" : "返回本單元閃卡";
  const emptyHeading = el.ankiEmptyState.querySelector("p");
  if (emptyHeading) {
    emptyHeading.textContent = isCrossUnit
      ? "🎉 今日所有到期的星號單字已複習完畢！"
      : "🎉 本單元今日到期的星號單字已複習完畢！";
  }

  if (!queue || queue.length === 0) {
    el.ankiCounter.textContent = `${completedCount} / ${initialTotal}`;
    el.ankiProgressBar.style.width = "100%";
    el.ankiEmptyState.classList.remove("hidden");
    el.ankiStage.classList.add("hidden");
    el.ankiBottomDock.classList.add("hidden");
    return;
  }

  el.ankiEmptyState.classList.add("hidden");
  el.ankiStage.classList.remove("hidden");
  el.ankiBottomDock.classList.remove("hidden");

  const card = queue[0];
  const remaining = queue.length;
  el.ankiCounter.textContent = `剩餘 ${remaining} 張（已完成 ${completedCount}）`;
  const pct = initialTotal > 0 ? Math.min(100, Math.round((completedCount / initialTotal) * 100)) : 0;
  el.ankiProgressBar.style.width = `${pct}%`;

  const sm2 = card.sm2 || createDefaultSm2();
  const cardInfo = dayKey ? info : getDayMetaInfo(card.dayKey);
  el.ankiFrontTag.textContent = `${cardInfo.mainTitle}・星號複習`;
  el.ankiFrontWord.textContent = card.word;
  renderPhoneticLine(el.ankiFrontPhonetic, card);
  el.ankiFrontPos.textContent = card.pos || "詞條";
  el.ankiScheduleInfo.textContent = `間隔 ${sm2.intervalDays} 天・EF ${Number(sm2.easeFactor).toFixed(2)}・次數 ${sm2.reps}`;

  el.ankiBackWord.textContent = card.word;
  el.ankiBackPos.textContent = card.pos || "詞條";
  el.ankiBackMeaning.textContent = card.meaning_zh || "（無中文解釋）";

  const hasExample = Boolean(card.example_en || card.example_zh);
  el.ankiExampleBlock.classList.toggle("hidden", !hasExample);
  el.btnAnkiSpeakExample.disabled = !card.example_en;
  if (hasExample) {
    el.ankiBackExampleEn.innerHTML = renderHighlightedExample(card.example_en, card.word);
    el.ankiBackExampleZh.textContent = card.example_zh || "";
  }

  const hasNote = Boolean(card.note && card.note.trim());
  el.ankiNoteBlock.classList.toggle("hidden", !hasNote);
  el.ankiBackNote.textContent = card.note || "";

  el.ankiCard.classList.toggle("is-flipped", isFlipped);
  el.btnAnkiReveal.classList.toggle("hidden", isFlipped);
  el.ankiRatingGrid.classList.toggle("hidden", !isFlipped);

  const previews = previewSm2Buttons(sm2);
  el.sm2PrevAgain.textContent = previews.again;
  el.sm2PrevHard.textContent = previews.hard;
  el.sm2PrevGood.textContent = previews.good;
  el.sm2PrevEasy.textContent = previews.easy;
}

function flipAnkiCard() {
  if (!state.anki.queue.length) return;
  state.anki.isFlipped = !state.anki.isFlipped;
  el.ankiCard.classList.toggle("is-flipped", state.anki.isFlipped);
  el.btnAnkiReveal.classList.toggle("hidden", state.anki.isFlipped);
  el.ankiRatingGrid.classList.toggle("hidden", !state.anki.isFlipped);
}

async function handleAnkiRate(rating) {
  if (!state.anki.queue.length) return;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();

  const card = state.anki.queue.shift();
  const { sm2, graduated, nextLabel } = scheduleSm2(card.sm2, rating);

  await trackSeenCardToday(card.id);

  const patch = { sm2 };
  if (graduated) {
    // 畢業規則：intervalDays >= 14 天時自動取消星號，保留排程與學習紀錄
    patch.starred = false;
    patch.mastered = true;
    patch.proficiency = 3;
  }
  await updateCardState(card, patch);

  if (rating === "again") {
    // 重來：放回佇列尾端，本輪稍後再複習
    const updatedCard = mergeCard(card);
    state.anki.queue.push(updatedCard);
    showToast(`「${card.word}」已安排本輪重練`);
  } else {
    state.anki.completedCount += 1;
    if (graduated) {
      showToast(`🎓 「${card.word}」間隔達 ${sm2.intervalDays} 天，已畢業並自動取消星號！`);
    } else {
      showToast(`「${card.word}」下次複習：${nextLabel}`);
    }
  }

  state.anki.isFlipped = false;
  renderAnkiCard();
}

/* =========================================================
   V2：單元測驗模式（設定 / 作答 / 結算）
   ========================================================= */
async function openUnitQuiz(dayKey) {
  await loadDayCards(dayKey);
  state.quiz = {
    dayKey,
    scope: "all",
    level: "all",
    quizType: "cloze",
    maxCount: state.quizCount || 20,
    questions: [],
    currentIndex: 0,
    answered: false,
    correctCount: 0,
    wrongCards: [],
  };

  showView("quiz");
  showQuizPanel("setup");
  syncQuizSetupUI();
}

function showQuizPanel(stage) {
  el.quizSetupPanel.classList.toggle("hidden", stage !== "setup");
  el.quizPlayPanel.classList.toggle("hidden", stage !== "play");
  el.quizResultPanel.classList.toggle("hidden", stage !== "result");
}

function syncQuizSetupUI() {
  const info = getDayMetaInfo(state.quiz.dayKey);
  el.quizHeaderTitle.textContent = `${info.code}｜單元測驗`;
  el.quizHeaderSub.textContent = "設定出題條件";

  el.quizScopeGroup.querySelectorAll("[data-quiz-scope]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-quiz-scope") === state.quiz.scope);
  });
  el.quizLevelGroup.querySelectorAll("[data-quiz-level]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-quiz-level") === state.quiz.level);
  });
  el.quizTypeGroup.querySelectorAll("[data-quiz-type]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-quiz-type") === state.quiz.quizType);
  });
  el.quizCountGroup?.querySelectorAll("[data-quiz-count]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.getAttribute("data-quiz-count")) === state.quiz.maxCount);
  });

  const rawUnit = state.dayCache.get(state.quiz.dayKey) || [];
  const mergedUnit = rawUnit.map(mergeCard);
  const eligible = filterCardsByScope(mergedUnit, state.quiz.scope, state.quiz.level);

  // 聽音拼字依賴瀏覽器語音合成：不支援時停用該題型，避免出現無聲題目
  const speechOk = "speechSynthesis" in window;
  const dictChip = el.quizTypeGroup.querySelector('[data-quiz-type="dictation"]');
  if (dictChip) {
    dictChip.disabled = !speechOk;
    dictChip.title = speechOk ? "" : "此瀏覽器不支援語音合成";
  }
  if (!speechOk && state.quiz.quizType === "dictation") {
    state.quiz.quizType = "cloze";
    el.quizTypeGroup.querySelectorAll("[data-quiz-type]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-quiz-type") === "cloze");
    });
  }

  const targetCount = state.quiz.maxCount || MAX_QUIZ_COUNT;
  if (eligible.length === 0) {
    el.quizEligibilityNotice.textContent = "目前無符合條件的單字";
    el.quizEligibilityNotice.classList.add("is-empty");
    el.btnStartQuiz.disabled = true;
  } else if (eligible.length < targetCount) {
    el.quizEligibilityNotice.textContent = `符合條件共 ${eligible.length} 字，本次將抽出全部 ${eligible.length} 題（隨機洗牌）`;
    el.quizEligibilityNotice.classList.remove("is-empty");
    el.btnStartQuiz.disabled = false;
  } else {
    el.quizEligibilityNotice.textContent = `符合條件共 ${eligible.length} 字，本次將隨機抽出 ${targetCount} 題`;
    el.quizEligibilityNotice.classList.remove("is-empty");
    el.btnStartQuiz.disabled = false;
  }
}

async function startUnitQuiz() {
  const rawUnit = await loadDayCards(state.quiz.dayKey);
  const unitCards = rawUnit.map(mergeCard);

  // 若本單元不足 4 字且為四選一題型，預載全字庫以補足干擾項
  let allCards = [];
  if (unitCards.length < 4 && state.quiz.quizType !== "dictation") {
    await ensureAllDaysLoaded();
    for (const d of state.indexData.days) {
      const list = state.dayCache.get(d.key) || [];
      for (const b of list) allCards.push(mergeCard(b));
    }
  }

  const { questions } = buildQuizSession({
    unitCards,
    allCards,
    scope: state.quiz.scope,
    level: state.quiz.level,
    quizType: state.quiz.quizType,
    maxCount: state.quiz.maxCount || MAX_QUIZ_COUNT,
  });

  if (questions.length === 0) {
    showToast("目前無符合條件的單字");
    return;
  }

  state.quiz.questions = questions;
  state.quiz.currentIndex = 0;
  state.quiz.answered = false;
  state.quiz.correctCount = 0;
  state.quiz.wrongCards = [];

  showQuizPanel("play");
  renderQuizQuestion();
}

/** 只重測上一輪答錯的題目（沿用相同題型，干擾項仍優先取自本單元，不足 4 字自動由全字庫補足） */
async function startRetryWrongQuiz() {
  const wrongIds = new Set(state.quiz.wrongCards.map((c) => c.id));
  if (wrongIds.size === 0) return;
  const rawUnit = await loadDayCards(state.quiz.dayKey);
  const unitCards = rawUnit.map(mergeCard);
  const wrongCards = unitCards.filter((c) => wrongIds.has(c.id));

  let distractorPool = unitCards;
  if (unitCards.length < 4 && state.quiz.quizType !== "dictation") {
    await ensureAllDaysLoaded();
    const fullList = [...unitCards];
    for (const d of state.indexData.days) {
      if (d.key === state.quiz.dayKey) continue;
      const list = state.dayCache.get(d.key) || [];
      for (const b of list) fullList.push(mergeCard(b));
    }
    distractorPool = fullList;
  }

  const { questions } = buildQuizSession({
    unitCards: wrongCards,
    allCards: distractorPool,
    scope: "all",
    quizType: state.quiz.quizType,
    maxCount: MAX_QUIZ_COUNT,
  });
  if (questions.length === 0) {
    showToast("目前無符合條件的單字");
    return;
  }
  state.quiz.questions = questions;
  state.quiz.currentIndex = 0;
  state.quiz.answered = false;
  state.quiz.correctCount = 0;
  state.quiz.wrongCards = [];
  showQuizPanel("play");
  renderQuizQuestion();
}

function renderQuizQuestion() {
  const { questions, currentIndex } = state.quiz;
  const q = questions[currentIndex];
  const total = questions.length;

  el.quizHeaderSub.textContent = `第 ${currentIndex + 1} / ${total} 題`;
  el.quizProgressBar.style.width = `${Math.round(((currentIndex + 1) / total) * 100)}%`;

  const typeNames = {
    cloze: "克漏字",
    zh2en: "中 → 英",
    en2zh: "英 → 中",
    dictation: "🎧 聽音拼字",
  };
  el.quizTypeBadge.textContent = typeNames[q.actualType] || "測驗";
  el.quizFallbackBadge.classList.toggle("hidden", !q.fallbackUsed);

  el.quizFeedbackBox.classList.add("hidden");
  el.quizFeedbackBox.classList.remove("is-right", "is-wrong");
  state.quiz.answered = false;

  if (q.actualType === "dictation") {
    el.quizPromptMain.textContent = q.promptMain;
    el.quizPromptSub.textContent = q.promptSub ? `詞性：${q.promptSub}` : "";
    el.quizPromptSub.classList.toggle("hidden", !q.promptSub);
    el.quizOptionsList.innerHTML = "";
    el.quizOptionsList.classList.add("hidden");
    el.quizDictationBox.classList.remove("hidden");
    el.dictHintText.classList.add("hidden");
    el.dictHintText.textContent = "";
    el.dictInput.value = "";
    el.dictInput.disabled = false;
    el.btnDictSubmit.disabled = false;
    el.btnDictGiveUp.disabled = false;
    // 聽音拼字題自動播放一次發音（沿用同形異音字覆寫字典）
    speakText(resolveWordPronunciation(q.card.word, q.card.pos));
    setTimeout(() => el.dictInput.focus(), 60);
    return;
  }

  el.quizDictationBox.classList.add("hidden");
  el.quizOptionsList.classList.remove("hidden");
  el.quizPromptMain.textContent = q.promptMain;
  // 克漏字作答前不顯示中文翻譯，作答揭曉答案後才顯示以訓練閱讀語感
  if (q.actualType === "cloze") {
    el.quizPromptSub.textContent = "";
    el.quizPromptSub.classList.add("hidden");
  } else {
    el.quizPromptSub.textContent = q.promptSub || "";
    el.quizPromptSub.classList.toggle("hidden", !q.promptSub);
  }

  const keys = ["A", "B", "C", "D"];
  const frag = document.createDocumentFragment();
  q.options.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quiz-opt-btn";
    btn.innerHTML = `<span class="quiz-opt-key">${keys[idx] || idx + 1}</span><span>${escapeHtml(opt.label)}</span>`;
    btn.addEventListener("click", () => handleChoiceAnswer(idx));
    frag.appendChild(btn);
  });
  el.quizOptionsList.innerHTML = "";
  el.quizOptionsList.appendChild(frag);
}

async function handleChoiceAnswer(selectedIdx) {
  if (state.quiz.answered) return;
  state.quiz.answered = true;

  const q = state.quiz.questions[state.quiz.currentIndex];
  const chosen = q.options[selectedIdx];
  const isCorrect = Boolean(chosen?.isCorrect);

  // 更新選項高亮狀態
  const buttons = el.quizOptionsList.querySelectorAll(".quiz-opt-btn");
  buttons.forEach((btn, idx) => {
    btn.disabled = true;
    if (q.options[idx].isCorrect) btn.classList.add("is-correct");
    else if (idx === selectedIdx) btn.classList.add("is-wrong");
  });

  await trackSeenCardToday(q.card.id);

  // 選擇題計分：答對熟練度+1（達3已掌握）；答錯熟練度-1且 wrongCount+1，錯滿3次且未加星才自動加星
  const latestCard = mergeCard(q.card);
  const { patch, autoStarredNow } = evaluateChoiceOutcome(latestCard, isCorrect);
  await updateCardState(latestCard, patch);

  // 克漏字在作答後才揭曉例句中文翻譯
  if (q.actualType === "cloze" && q.promptSub) {
    el.quizPromptSub.textContent = q.promptSub;
    el.quizPromptSub.classList.remove("hidden");
  }

  if (isCorrect) {
    state.quiz.correctCount += 1;
    el.quizFeedbackBox.classList.add("is-right");
    el.quizFeedbackText.textContent = `✓ 答對了！正確答案：${q.answerText}（目前熟練度 ${patch.proficiency} / 3）`;
  } else {
    state.quiz.wrongCards.push(latestCard);
    el.quizFeedbackBox.classList.add("is-wrong");
    el.quizFeedbackText.textContent = `✕ 答錯了，正確答案是「${q.answerText}」（${q.card.meaning_zh}）`;
    if (autoStarredNow) {
      showToast(`「${q.card.word}」已累積錯 3 次，自動加入星號`);
    }
  }

  el.btnQuizNext.textContent =
    state.quiz.currentIndex + 1 >= state.quiz.questions.length ? "查看結算 ▶" : "下一題 ▶";
  el.quizFeedbackBox.classList.remove("hidden");
}

async function handleDictationSubmit(event) {
  event.preventDefault();
  if (state.quiz.answered) return;
  const userVal = el.dictInput.value;
  if (!userVal.trim()) return;

  state.quiz.answered = true;
  el.dictInput.disabled = true;
  el.btnDictSubmit.disabled = true;
  el.btnDictGiveUp.disabled = true;

  const q = state.quiz.questions[state.quiz.currentIndex];
  const isCorrect = checkDictationAnswer(userVal, q.answerText);

  await trackSeenCardToday(q.card.id);

  // 獨立聽音拼字挑戰：答錯「不自動加星號」
  // 克漏字在作答後才揭曉例句中文翻譯
  if (q.actualType === "cloze" && q.promptSub) {
    el.quizPromptSub.textContent = q.promptSub;
    el.quizPromptSub.classList.remove("hidden");
  }

  if (isCorrect) {
    state.quiz.correctCount += 1;
    el.quizFeedbackBox.classList.add("is-right");
    el.quizFeedbackText.textContent = `✓ 拼字正確！「${q.answerText}」`;
  } else {
    state.quiz.wrongCards.push(mergeCard(q.card));
    el.quizFeedbackBox.classList.add("is-wrong");
    el.quizFeedbackText.textContent = `✕ 拼字有誤，正確拼法為「${q.answerText}」（你的輸入：${userVal.trim()}）`;
  }

  el.btnQuizNext.textContent =
    state.quiz.currentIndex + 1 >= state.quiz.questions.length ? "查看結算 ▶" : "下一題 ▶";
  el.quizFeedbackBox.classList.remove("hidden");
}

async function handleDictationGiveUp() {
  if (state.quiz.answered) return;
  state.quiz.answered = true;
  el.dictInput.disabled = true;
  el.btnDictSubmit.disabled = true;
  el.btnDictGiveUp.disabled = true;

  const q = state.quiz.questions[state.quiz.currentIndex];
  await trackSeenCardToday(q.card.id);

  // 聽音拼字看答案：記為錯題但不自動加星號
  state.quiz.wrongCards.push(mergeCard(q.card));
  el.quizFeedbackBox.classList.add("is-wrong");
  el.quizFeedbackText.textContent = `🏳️ 正確拼法為「${q.answerText}」（${q.card.meaning_zh || ""}）`;

  el.btnQuizNext.textContent =
    state.quiz.currentIndex + 1 >= state.quiz.questions.length ? "查看結算 ▶" : "下一題 ▶";
  el.quizFeedbackBox.classList.remove("hidden");
}

function renderQuizResult() {
  showQuizPanel("result");
  const total = state.quiz.questions.length;
  const correct = state.quiz.correctCount;
  const acc = total > 0 ? Math.round((correct / total) * 100) : 0;

  const rawUnit = state.dayCache.get(state.quiz.dayKey) || [];
  const mergedUnit = rawUnit.map(mergeCard);
  const unitMastered = mergedUnit.filter((c) => c.mastered || c.proficiency >= 3).length;
  const unitPct = mergedUnit.length > 0 ? Math.round((unitMastered / mergedUnit.length) * 100) : 0;

  el.quizHeaderSub.textContent = "測驗完成";
  el.resCorrectCount.textContent = `${correct} / ${total}`;
  el.resAccuracy.textContent = `${acc}%`;
  el.resUnitMastery.textContent = `${unitPct}%`;

  const wrongs = state.quiz.wrongCards;
  el.btnQuizRetryWrong.classList.toggle("hidden", wrongs.length === 0);
  el.resWrongSection.classList.toggle("hidden", wrongs.length === 0);
  if (wrongs.length > 0) {
    const frag = document.createDocumentFragment();
    for (const c of wrongs) {
      const hasEx = Boolean(c.example_en || c.example_zh);
      const div = document.createElement("div");
      div.className = "res-wrong-item";
      div.innerHTML = `
        <div class="res-wrong-head">
          <strong>${escapeHtml(c.word)} ${c.pos ? `<small>(${escapeHtml(c.pos)})</small>` : ""}</strong>
          <button type="button" class="res-wrong-speak" aria-label="朗讀單字">🔊 發音</button>
        </div>
        <span>${escapeHtml(c.meaning_zh || "")}</span>
        ${hasEx ? `<span class="res-wrong-hint">點擊展開例句 ▾</span>` : ""}
        ${
          hasEx
            ? `<div class="res-wrong-example hidden">
                <div>${renderHighlightedExample(c.example_en, c.word)}</div>
                ${c.example_zh ? `<div class="muted-text">${escapeHtml(c.example_zh)}</div>` : ""}
                ${c.example_en ? `<button type="button" class="res-wrong-speak res-wrong-speak-ex" style="align-self:flex-start;margin-top:4px;">🗣️ 朗讀例句</button>` : ""}
              </div>`
            : ""
        }
      `;
      div.querySelector(".res-wrong-speak")?.addEventListener("click", (e) => {
        e.stopPropagation();
        speakText(resolveWordPronunciation(c.word, c.pos));
      });
      div.querySelector(".res-wrong-speak-ex")?.addEventListener("click", (e) => {
        e.stopPropagation();
        speakText(resolveExamplePronunciation(c.example_en, c.word, c.pos));
      });
      if (hasEx) {
        div.addEventListener("click", () => {
          const exBox = div.querySelector(".res-wrong-example");
          const hint = div.querySelector(".res-wrong-hint");
          if (!exBox) return;
          const willShow = exBox.classList.contains("hidden");
          exBox.classList.toggle("hidden", !willShow);
          if (hint) hint.textContent = willShow ? "點擊收合例句 ▴" : "點擊展開例句 ▾";
        });
      }
      frag.appendChild(div);
    }
    el.resWrongList.innerHTML = "";
    el.resWrongList.appendChild(frag);
  }
}

/* =========================================================
   V2：匯入新 CSV 智慧合併（保留手動編輯欄位與既有進度）
   ========================================================= */
async function handleImportCsv(file) {
  if (!file) return;
  try {
    showToast("正在分析並智慧合併 CSV…");
    await ensureAllDaysLoaded();

    const existingBaseMap = new Map();
    for (const list of state.dayCache.values()) {
      for (const item of list) {
        existingBaseMap.set(item.id, item);
      }
    }

    const csvText = await file.text();
    const plan = planCsvSmartMerge(csvText, existingBaseMap, state.cardStates);

    // 匯入前預覽：讓使用者確認新增與更新筆數後才寫入
    if (plan.cardsToSave.length > 0) {
      const ok = window.confirm(
        `CSV 預覽：將新增 ${plan.addedCount} 筆、更新 ${plan.updatedCount} 筆（保留 ${plan.preservedManualFieldCount} 項手動編輯）。\n星號、個人備註與學習進度不會被覆蓋。\n\n是否套用？`
      );
      if (!ok) {
        showToast("已取消 CSV 匯入");
        return;
      }
    }
    if (plan.cardsToSave.length > 0) {
      await putCustomCardsBulk(plan.cardsToSave);
      state.customCards = await getAllCustomCards();

      for (const dk of plan.affectedDayKeys) {
        state.dayCache.delete(dk);
      }
      state.allDaysLoaded = false;
      syncIndexWithCustomCards();
      renderHome();
    }

    showToast(
      `CSV 合併完成：新增 ${plan.addedCount} 筆、更新 ${plan.updatedCount} 筆（保留 ${plan.preservedManualFieldCount} 項手動編輯）`
    );
  } catch (err) {
    showToast(`CSV 匯入失敗：${err.message}`);
  } finally {
    el.importCsvInput.value = "";
  }
}

/* =========================================================
   匯出／匯入 JSON 備份
   ========================================================= */
async function buildBackupPayload() {
  return exportBackup({
    theme: state.theme,
    palette: state.palette,
    listLayout: state.listLayout,
    density: state.density,
    hand: state.hand,
    accent: state.accent,
    speechRate: state.speechRate,
    phoneticMode: state.phoneticMode,
    autoPlayMode: state.autoPlayMode,
    unitFilterPref: state.unitFilterPref,
    dailyGoal: state.dailyGoal,
    undoSec: state.undoSec,
  });
}

function updateLastBackupInfo() {
  if (!el.lastBackupInfo) return;
  const lastFile = localStorage.getItem(LAST_BACKUP_FILE_KEY);
  const lastAt = Number(localStorage.getItem(LAST_BACKUP_KEY) || 0);
  if (lastFile && lastAt) {
    const dt = new Date(lastAt);
    const timeStr = `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
    el.lastBackupInfo.textContent = `最近備份：${lastFile}（${timeStr}，位於「下載」資料夾）`;
  } else {
    el.lastBackupInfo.textContent = "尚未手動備份";
  }
}

function triggerBackupDownload(jsonText, filename) {
  const blob = new Blob([jsonText], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
  localStorage.setItem(LAST_BACKUP_FILE_KEY, filename);
  updateLastBackupInfo();
  if (state.view === "home") renderHome();
  else renderHomeExtras(computeGlobalStats().dueTotal);
}

async function handleExportBackup() {
  const backup = await buildBackupPayload();
  const filename = `toeic-vocab-backup-${getTodayKey()}.json`;
  triggerBackupDownload(JSON.stringify(backup, null, 2), filename);
  showToast("已匯出 JSON 備份檔");
}

/** 一鍵透過系統分享面板傳送 JSON 備份檔至 LINE / Google Drive（失敗或不支援時自動改為下載） */
async function handleShareBackup() {
  let jsonText = "";
  const filename = `toeic-vocab-backup-${getTodayKey()}.json`;
  try {
    const backup = await buildBackupPayload();
    jsonText = JSON.stringify(backup, null, 2);
  } catch (err) {
    showToast(`建立備份資料失敗：${err.message}`);
    return;
  }

  try {
    const file = new File([jsonText], filename, {
      type: "application/json",
    });

    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: "多益單字通學習備份",
        text: `多益單字通備份檔（${getTodayKey()}）`,
        files: [file],
      });
      localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
      renderHomeExtras(computeGlobalStats().dueTotal);
      showToast("已透過系統分享傳送備份檔");
      return;
    }
  } catch (err) {
    if (err && err.name === "AbortError") return;
    // Android / 三星 Chrome 針對 .json 檔或非同步後呼叫 share 可能回傳 NotAllowedError (Permission denied)，直接降級為下載
  }

  try {
    triggerBackupDownload(jsonText, filename);
    showToast(`已存至「下載」資料夾：${filename}`);
  } catch (err) {
    showToast(`下載備份檔失敗：${err.message}`);
  }
}

async function handleImportBackup(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const payload = JSON.parse(text);
    await importBackup(payload);

    if (payload.preferences) {
      if (payload.preferences.theme) setPreference("theme", payload.preferences.theme);
      if (payload.preferences.palette) setPreference("palette", payload.preferences.palette);
      if (payload.preferences.listLayout) setPreference("listLayout", payload.preferences.listLayout);
      if (payload.preferences.density) setPreference("density", payload.preferences.density);
      if (payload.preferences.hand) setPreference("hand", payload.preferences.hand);
      if (payload.preferences.dailyGoal) setPreference("dailyGoal", payload.preferences.dailyGoal);
      if (payload.preferences.undoSec) setPreference("undoSec", payload.preferences.undoSec);
      if (payload.preferences.speechRate) setPreference("speechRate", payload.preferences.speechRate);
      if (payload.preferences.phoneticMode) setPreference("phoneticMode", payload.preferences.phoneticMode);
      if (payload.preferences.autoPlayMode) setPreference("autoPlayMode", payload.preferences.autoPlayMode);
      if (payload.preferences.unitFilterPref) setPreference("unitFilterPref", payload.preferences.unitFilterPref);
      setPreference("accent", normalizeAccent(payload.preferences.accent));
    } else {
      // 匯入舊版無 preferences 的備份時，仍確保口音與偏好維持有效預設值
      applyPreferences();
    }

    await reloadRuntimeState();
    renderHome();
    showToast("備份檔匯入成功！");
  } catch (err) {
    showToast(`匯入失敗：${err.message}`);
  } finally {
    el.importFileInput.value = "";
  }
}

/* =========================================================
   本機自動保護快照 & 持久儲存申請（降低手動備份負擔）
   ========================================================= */
let autoSnapshotTimer = null;

function scheduleAutoSnapshot() {
  if (autoSnapshotTimer) return;
  autoSnapshotTimer = setTimeout(async () => {
    autoSnapshotTimer = null;
    await saveAutoSnapshotNow();
  }, 15000);
}

async function saveAutoSnapshotNow() {
  try {
    if (state.cardStates.size === 0 && state.customCards.size === 0) return;
    const payload = await buildBackupPayload();
    const raw = JSON.stringify(payload);
    // 僅在安全大小內寫入 localStorage 緊急快照（< 3MB）
    if (raw.length < 3_000_000) {
      localStorage.setItem(AUTO_SNAPSHOT_KEY, raw);
    }
  } catch {
    // 忽略容量上限錯誤
  }
}

async function handleRestoreAutoSnapshot() {
  const raw = localStorage.getItem(AUTO_SNAPSHOT_KEY);
  if (!raw) {
    showToast("目前尚未建立本機自動快照");
    return;
  }
  try {
    const payload = JSON.parse(raw);
    await importBackup(payload);
    await reloadRuntimeState();
    renderHome();
    showToast(`已從本機自動快照還原（${payload.cards?.length || 0} 筆進度）`);
  } catch (err) {
    showToast(`快照還原失敗：${err.message}`);
  }
}

/** 主動檢查遠端 GitHub Pages 是否有新版 sw.js，有則自動更新並重整 */
async function checkForAppUpdate() {
  if (!navigator.onLine) {
    showToast("目前處於離線狀態，無法檢查更新");
    return;
  }

  const btn = el.btnCheckAppUpdate;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ 檢查中…";
  }

  try {
    // 1. 先透過瀏覽器原生 Service Worker 機制檢查更新（不受舊版 SW fetch 快取干擾）
    let reg = null;
    if ("serviceWorker" in navigator) {
      reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
      }
    }

    // 若已偵測到正在安裝或等待接管的新版 SW，等待完成後重整
    const pendingSw = reg && (reg.installing || reg.waiting);
    if (pendingSw) {
      showToast("🔄 發現新版本，正在下載最新快取…");
      await new Promise((resolve) => {
        if (pendingSw.state === "activated") {
          resolve();
          return;
        }
        const timer = setTimeout(resolve, 15000);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        pendingSw.addEventListener("statechange", () => {
          if (pendingSw.state === "activated" || pendingSw.state === "redundant") done();
        });
        navigator.serviceWorker.addEventListener("controllerchange", done, { once: true });
      });
      window.location.reload();
      return;
    }

    // 2. 再比對遠端 sw.js 版本號（sw.js 已排除於快取攔截外）
    const res = await fetch(`./sw.js?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const swText = await res.text();
    const match = swText.match(/CACHE_NAME\s*=\s*["']([^"']+)["']/);
    const remoteCache = match ? match[1] : null;
    const remoteShort = remoteCache ? remoteCache.replace(/^.*-(v\d+(?:\.\d+)*)$/i, "$1") : "新版";

    if (remoteCache && remoteCache === APP_CACHE_VERSION) {
      showToast(`✅ 目前已經是最新版本（${APP_VERSION_LABEL}）`);
      return;
    }

    showToast(`🔄 發現新版本（${remoteShort}），正在更新快取…`);
    if (reg) {
      await reg.update();
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    window.location.reload();
  } catch (err) {
    showToast(`檢查更新失敗：${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔄 檢查更新";
    }
  }
}

async function requestPersistentStorage() {
  if (!navigator.storage || !navigator.storage.persist) {
    if (el.persistStatusText) el.persistStatusText.textContent = "標準本機儲存";
    return;
  }
  try {
    const already = await navigator.storage.persisted();
    const granted = already || (await navigator.storage.persist());
    if (el.persistStatusText) {
      el.persistStatusText.textContent = granted
        ? "已啟用持久保護（不易被系統清除）"
        : "標準本機儲存（建議偶爾分享備份）";
    }
  } catch {
    if (el.persistStatusText) el.persistStatusText.textContent = "標準本機儲存";
  }
}

/* =========================================================
   觸控左右滑動手勢（單手通勤換卡，避開側邊系統返回手勢熱區）
   ========================================================= */
function setupSwipeGestures() {
  let startX = 0;
  let startY = 0;
  let tracking = false;
  const EDGE_GUARD_PX = 28;

  el.cardStage.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      // 避開螢幕最左／最右 28px 邊緣，避免與 Android／三星系統返回手勢打架
      if (startX < EDGE_GUARD_PX || startX > window.innerWidth - EDGE_GUARD_PX) {
        tracking = false;
        return;
      }
      tracking = true;
    },
    { passive: true }
  );

  el.cardStage.addEventListener(
    "touchend",
    (e) => {
      if (!tracking || e.changedTouches.length !== 1) return;
      tracking = false;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      // 水平滑動距離足夠且明顯大於垂直滑動，才判定為切卡
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) goCard(1);
        else goCard(-1);
      }
    },
    { passive: true }
  );
}

/* =========================================================
   事件綁定與 PWA Service Worker 註冊
   ========================================================= */
function bindEvents() {
  el.btnBackHome.addEventListener("click", () => {
    if (state.view === "study" && state.studyMode === "day" && state.currentDayKey) {
      const currentCardId = state.deck[state.currentIndex]?.id || null;
      openUnitDetail(state.currentDayKey, { scrollToCardId: currentCardId });
    } else if (state.view === "unitDetail") {
      showView("units");
    } else if (state.view === "anki" && state.anki.dayKey) {
      openUnitDetail(state.anki.dayKey);
    } else if (state.view === "quiz" && state.quiz.dayKey) {
      openUnitDetail(state.quiz.dayKey);
    } else {
      showView("home");
    }
  });
  el.brandTitle.addEventListener("click", () => showView("home"));

  // 主題一鍵切換
  el.btnThemeToggle.addEventListener("click", () => {
    setPreference("theme", state.theme === "dark" ? "light" : "dark");
  });

  // 設定彈窗
  el.btnSettings.addEventListener("click", () => el.settingsModal.classList.remove("hidden"));
  el.optThemeDark.addEventListener("click", () => setPreference("theme", "dark"));
  el.optThemeLight.addEventListener("click", () => setPreference("theme", "light"));
  el.optPaletteClassic.addEventListener("click", () => setPreference("palette", "classic"));
  el.optPaletteTech.addEventListener("click", () => setPreference("palette", "tech"));
  el.optPaletteForest.addEventListener("click", () => setPreference("palette", "forest"));
  el.optPaletteContrast?.addEventListener("click", () => setPreference("palette", "contrast"));
  el.optListDetailed?.addEventListener("click", () => setPreference("listLayout", "detailed"));
  el.optListCompact?.addEventListener("click", () => setPreference("listLayout", "compact"));
  el.optDensityStandard?.addEventListener("click", () => setPreference("density", "standard"));
  el.optDensityCommute?.addEventListener("click", () => setPreference("density", "commute"));
  el.optHandRight?.addEventListener("click", () => setPreference("hand", "right"));
  el.optHandLeft?.addEventListener("click", () => setPreference("hand", "left"));
  el.optAccentUS.addEventListener("click", () => setPreference("accent", "en-US"));
  el.optAccentGB.addEventListener("click", () => setPreference("accent", "en-GB"));
  el.dailyGoalGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-daily-goal]");
    if (btn) setPreference("dailyGoal", btn.getAttribute("data-daily-goal"));
  });

  // 關閉任何彈窗
  document.querySelectorAll("[data-close]").forEach((node) => {
    node.addEventListener("click", () => {
      const targetId = node.getAttribute("data-close");
      document.getElementById(targetId)?.classList.add("hidden");
    });
  });

  // 全域搜尋與範圍切換
  el.globalSearchInput.addEventListener("input", (e) => {
    clearTimeout(searchDebounce);
    const val = e.target.value;
    searchDebounce = setTimeout(() => handleGlobalSearch(val), 180);
  });
  el.btnClearSearch.addEventListener("click", () => {
    el.globalSearchInput.value = "";
    handleGlobalSearch("");
    el.globalSearchInput.focus();
  });
  el.searchScopeBar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-search-scope]");
    if (!btn) return;
    const nextScope = btn.getAttribute("data-search-scope");
    if (!nextScope || nextScope === state.searchScope) return;
    state.searchScope = nextScope;
    el.searchScopeBar.querySelectorAll(".scope-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.getAttribute("data-search-scope") === nextScope);
    });
    if (el.globalSearchInput.value.trim()) {
      handleGlobalSearch(el.globalSearchInput.value);
    }
  });

  // 繼續上次進度
  el.btnResumeProgress.addEventListener("click", () => {
    if (state.lastSession && state.lastSession.dayKey) {
      openDayStudy(state.lastSession.dayKey, state.lastSession.cardId);
    } else if (state.indexData?.days?.length) {
      openDayStudy(state.indexData.days[0].key);
    }
  });

  // 數據卡點擊進入複習
  el.statCardStarred.addEventListener("click", () => openSpecialDeck("starred"));
  el.statCardMastered.addEventListener("click", () => openSpecialDeck("mastered"));

  // 工具列與設定備份
  el.btnOpenFixQueue.addEventListener("click", openFixQueueView);
  el.btnImportBackup.addEventListener("click", () => el.importFileInput.click());
  el.importFileInput.addEventListener("change", (e) => handleImportBackup(e.target.files?.[0]));

  // V2：單元 Anki 與 測驗入口
  el.btnOpenAnki.addEventListener("click", () => {
    if (state.currentDayKey) openUnitAnki(state.currentDayKey);
  });
  el.btnOpenQuiz.addEventListener("click", () => {
    if (state.currentDayKey) openUnitQuiz(state.currentDayKey);
  });

  // V2：Anki 視圖事件
  el.btnAnkiBackUnit.addEventListener("click", () =>
    state.anki.dayKey ? openUnitDetail(state.anki.dayKey) : showView("home")
  );
  el.btnAnkiReturnFromEmpty.addEventListener("click", () =>
    state.anki.dayKey ? openUnitDetail(state.anki.dayKey) : showView("home")
  );

  // WordUp 風格單元單字清單頁事件
  if (el.btnToggleUnitOrder) {
    el.btnToggleUnitOrder.addEventListener("click", () => {
      state.unitDetailOrder = state.unitDetailOrder === "az" ? "za" : "az";
      renderUnitDetail();
    });
  }
  el.unitDetailToolbar.addEventListener("click", (e) => {
    const filterBtn = e.target.closest("[data-unit-filter]");
    if (filterBtn) {
      const target = filterBtn.getAttribute("data-unit-filter");
      // 再按一次已選中的篩選鍵可取消篩選（回到全部）
      state.unitDetailFilter = state.unitDetailFilter === target ? "all" : target;
      renderUnitDetail();
    }
  });
  el.unitLevelFilterBar.addEventListener("click", (e) => {
    const lvBtn = e.target.closest("[data-unit-level]");
    if (lvBtn) {
      state.unitDetailLevel = lvBtn.getAttribute("data-unit-level");
      renderUnitDetail();
    }
  });
  el.btnToggleListMeaning.addEventListener("click", () => {
    state.unitDetailHideMeaning = !state.unitDetailHideMeaning;
    renderUnitDetail();
  });
  el.btnStartFlashcards.addEventListener("click", () => {
    if (state.currentDayKey) {
      state.studyLevelFilter = state.unitDetailLevel;
      openDayStudy(state.currentDayKey);
    }
  });

  // 首頁新功能：今日複習、備份提醒、首次引導、Undo 秒數、只重測錯題、Toast 點擊關閉
  el.btnTodayReview.addEventListener("click", openTodayReview);
  el.btnReminderBackup.addEventListener("click", handleShareBackup);
  el.btnReminderSnooze.addEventListener("click", () => {
    localStorage.setItem(BACKUP_SNOOZE_KEY, getTodayKey());
    renderHome();
  });
  el.btnOnboardingDone.addEventListener("click", () => {
    localStorage.setItem(ONBOARDING_KEY, "1");
    renderHome();
  });
  el.undoSecGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-undo-sec]");
    if (btn) setPreference("undoSec", btn.getAttribute("data-undo-sec"));
  });
  el.speechRateGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-speech-rate]");
    if (btn) setPreference("speechRate", btn.getAttribute("data-speech-rate"));
  });
  if (el.phoneticModeGroup) {
    el.phoneticModeGroup.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-phonetic-mode]");
      if (btn) setPreference("phoneticMode", btn.getAttribute("data-phonetic-mode"));
    });
  }
  if (el.frontPhonetic) {
    el.frontPhonetic.addEventListener("click", (e) => {
      e.stopPropagation();
      const card = state.deck[state.currentIndex];
      if (card) speakText(resolveWordPronunciation(card.word, card.pos));
    });
  }
  if (el.ankiFrontPhonetic) {
    el.ankiFrontPhonetic.addEventListener("click", (e) => {
      e.stopPropagation();
      const card = state.anki.queue[0];
      if (card) speakText(resolveWordPronunciation(card.word, card.pos));
    });
  }
  el.autoPlayModeGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-autoplay-mode]");
    if (btn) setPreference("autoPlayMode", btn.getAttribute("data-autoplay-mode"));
  });
  el.unitFilterPrefGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-unit-filter-pref]");
    if (btn) setPreference("unitFilterPref", btn.getAttribute("data-unit-filter-pref"));
  });
  el.btnShareBackup.addEventListener("click", handleShareBackup);
  el.btnCheckAppUpdate.addEventListener("click", checkForAppUpdate);
  el.btnRestoreSnapshot.addEventListener("click", handleRestoreAutoSnapshot);
  el.btnAutoPlay.addEventListener("click", toggleAutoPlay);
  el.btnDictGiveUp.addEventListener("click", handleDictationGiveUp);

  // 頂部三格快捷導覽（總覽／課程單元／待修正）
  el.tabHome?.addEventListener("click", () => showView("home"));
  el.tabUnits?.addEventListener("click", () => showView("units"));

  // 攔截 Android／三星側邊返回手勢，避免直接跳出 PWA
  window.addEventListener("popstate", handleSystemBack);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveAutoSnapshotNow();
  });
  el.btnQuizRetryWrong.addEventListener("click", startRetryWrongQuiz);
  el.toastMessage.addEventListener("click", () => {
    if (!state.undoPayload) hideToast();
  });
  el.ankiCard.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    flipAnkiCard();
  });
  el.btnAnkiReveal.addEventListener("click", flipAnkiCard);
  const ankiSpeakWord = (e) => {
    e.stopPropagation();
    const card = state.anki.queue[0];
    if (card) speakText(resolveWordPronunciation(card.word, card.pos));
  };
  el.btnAnkiSpeakWordFront.addEventListener("click", ankiSpeakWord);
  el.btnAnkiSpeakWordBack.addEventListener("click", ankiSpeakWord);
  el.btnAnkiSpeakExample.addEventListener("click", (e) => {
    e.stopPropagation();
    const card = state.anki.queue[0];
    if (card && card.example_en) {
      speakText(resolveExamplePronunciation(card.example_en, card.word, card.pos));
    }
  });
  el.ankiRatingGrid.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sm2]");
    if (btn) handleAnkiRate(btn.getAttribute("data-sm2"));
  });

  // V2：測驗視圖事件
  el.btnQuizBackUnit.addEventListener("click", () => openUnitDetail(state.quiz.dayKey));
  el.btnQuizDoneBack.addEventListener("click", () => openUnitDetail(state.quiz.dayKey));
  el.quizScopeGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quiz-scope]");
    if (!btn) return;
    state.quiz.scope = btn.getAttribute("data-quiz-scope");
    syncQuizSetupUI();
  });
  el.quizLevelGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quiz-level]");
    if (!btn) return;
    state.quiz.level = btn.getAttribute("data-quiz-level");
    syncQuizSetupUI();
  });
  el.quizTypeGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quiz-type]");
    if (!btn) return;
    state.quiz.quizType = btn.getAttribute("data-quiz-type");
    syncQuizSetupUI();
  });
  el.quizCountGroup?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quiz-count]");
    if (!btn) return;
    const count = parseInt(btn.getAttribute("data-quiz-count"), 10);
    state.quiz.maxCount = [10, 15, 20].includes(count) ? count : 20;
    setPreference("quizCount", state.quiz.maxCount);
    syncQuizSetupUI();
  });
  el.btnStartQuiz.addEventListener("click", startUnitQuiz);
  el.btnDictReplay.addEventListener("click", () => {
    const q = state.quiz.questions[state.quiz.currentIndex];
    if (q) speakText(resolveWordPronunciation(q.card.word, q.card.pos));
  });
  el.btnDictHint.addEventListener("click", () => {
    const q = state.quiz.questions[state.quiz.currentIndex];
    if (!q) return;
    const hint = q.answerText
      .split(/\s+/)
      .map((w) => (w.length > 1 ? w[0] + "_".repeat(w.length - 1) : w))
      .join("  ");
    el.dictHintText.textContent = `首字母提示：${hint}`;
    el.dictHintText.classList.remove("hidden");
  });
  el.dictForm.addEventListener("submit", handleDictationSubmit);
  el.btnQuizNext.addEventListener("click", () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (state.quiz.currentIndex + 1 >= state.quiz.questions.length) {
      renderQuizResult();
    } else {
      state.quiz.currentIndex += 1;
      renderQuizQuestion();
    }
  });
  el.btnStarAllWrong.addEventListener("click", async () => {
    let added = 0;
    for (const c of state.quiz.wrongCards) {
      const latest = mergeCard(c);
      if (!latest.starred) {
        await updateCardState(latest, { starred: true, mastered: false });
        added += 1;
      }
    }
    showToast(added > 0 ? `★ 已將 ${added} 個答錯單字加入星號` : "答錯單字皆已在星號清單中");
  });
  el.btnQuizRetry.addEventListener("click", () => {
    showQuizPanel("setup");
    syncQuizSetupUI();
  });

  // 閃卡翻轉（點空白處翻面，按鈕已 stopPropagation 不誤觸）
  el.flashcard.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    flipCurrentCard();
  });
  el.flashcard.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      flipCurrentCard();
    }
  });

  // 獨立發音按鈕（阻止冒泡避免觸發翻牌；畫面顯示與實際朗讀文字分離）
  const speakWordHandler = (e) => {
    e.stopPropagation();
    const card = state.deck[state.currentIndex];
    if (card) {
      const spokenText = resolveWordPronunciation(card.word, card.pos);
      speakText(spokenText);
    }
  };
  el.btnSpeakWordFront.addEventListener("click", speakWordHandler);
  el.btnSpeakWordBack.addEventListener("click", speakWordHandler);
  el.btnSpeakExample.addEventListener("click", (e) => {
    e.stopPropagation();
    const card = state.deck[state.currentIndex];
    if (card && card.example_en) {
      const spokenExample = resolveExamplePronunciation(card.example_en, card.word, card.pos);
      speakText(spokenExample);
    }
  });

  // 獨立口音與篩選切換
  el.btnAccentToggle.addEventListener("click", () => {
    setPreference("accent", state.accent === "en-US" ? "en-GB" : "en-US");
  });
  el.btnLevelFilter.addEventListener("click", async () => {
    if (state.studyMode !== "day") return;
    if (state.autoPlayActive) stopAutoPlay();
    const order = ["all", "700", "800", "900"];
    state.studyLevelFilter = order[(order.indexOf(state.studyLevelFilter) + 1) % order.length];
    const rawCards = await loadDayCards(state.currentDayKey);
    rebuildStudyDeck(rawCards);
    renderCurrentCard();
  });
  el.btnFilterMode.addEventListener("click", async () => {
    if (state.studyMode !== "day") return;
    if (state.autoPlayActive) stopAutoPlay();
    const order = ["all", "unmastered", "starred"];
    const nextMode = order[(order.indexOf(state.filterMode) + 1) % order.length];
    state.filterMode = nextMode;
    localStorage.setItem(PREF_KEYS.lastFilterMode, nextMode);
    const rawCards = await loadDayCards(state.currentDayKey);
    rebuildStudyDeck(rawCards);
    renderCurrentCard();
  });

  // 獨立個人註記與待修正按鈕（單字卡僅開啟註記模式；完整編輯留在待修正區）
  el.btnEditCard.addEventListener("click", () => {
    const card = state.deck[state.currentIndex];
    if (card) openEditModal(card, false, true);
  });
  el.btnMoveToFix.addEventListener("click", moveCurrentCardToFixQueue);
  el.editCardForm.addEventListener("submit", handleSaveEdit);

  // 底部導覽與二元分類按鈕
  el.btnPrevCard.addEventListener("click", () => goCard(-1));
  el.btnFlipCard.addEventListener("click", flipCurrentCard);
  el.btnNextCard.addEventListener("click", () => goCard(1));
  el.btnMarkStar.addEventListener("click", () => markCurrentCard("star"));
  el.btnMarkMastered.addEventListener("click", () => markCurrentCard("mastered"));

  // Undo 按鈕
  el.btnToastUndo.addEventListener("click", async () => {
    const fn = state.undoPayload;
    hideToast();
    if (typeof fn === "function") await fn();
  });

  // 鍵盤快速鍵（桌機測試方便）
  document.addEventListener("keydown", (e) => {
    if (state.view !== "study") return;
    if (!el.editModal.classList.contains("hidden") || !el.settingsModal.classList.contains("hidden")) {
      return;
    }
    if (e.key === "ArrowLeft") goCard(-1);
    else if (e.key === "ArrowRight") goCard(1);
    else if (e.key === " ") {
      e.preventDefault();
      flipCurrentCard();
    }
  });

  setupSwipeGestures();
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    el.swStatusText.textContent = "此瀏覽器不支援 Service Worker";
    return;
  }
  try {
    const hadController = !!navigator.serviceWorker.controller;
    const reg = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
    // 新版 SW 接管後：首頁自動重新載入，其他頁面則提示，避免打斷學習
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || state.swReloaded) return;
      state.swReloaded = true;
      if (state.view === "home") {
        location.reload();
      } else {
        showToast("已更新到新版本，回到首頁後將自動套用");
        state.pendingReload = true;
      }
    });
    reg.update().catch(() => {});
    const totalDays = state.indexData?.days?.length || 64;
    el.swStatusText.textContent = reg.active
      ? "已就緒（離線快取啟用中）"
      : `正在背景快取 ${totalDays} 個單元資料…`;
    navigator.serviceWorker.ready.then(() => {
      el.swStatusText.textContent = "已就緒（捷運離線可正常使用）";
    });
  } catch (err) {
    el.swStatusText.textContent = `未啟用（需 HTTPS 或 localhost）：${err.message}`;
  }
}

async function reloadRuntimeState() {
  const [cardStates, customCards, dailyStats, dailyStatsMap, lastSession] = await Promise.all([
    getAllCardStates(),
    getAllCustomCards(),
    getDailyStats(getTodayKey()),
    getAllDailyStats(),
    getMeta("lastSession"),
  ]);
  state.cardStates = cardStates;
  state.customCards = customCards;
  state.todaySeenIds = dailyStats.seenIds || [];
  state.dailyStatsMap = dailyStatsMap;
  state.lastSession = lastSession;
  state.dayCache.clear();
  state.allDaysLoaded = false;
  syncIndexWithCustomCards();
}

async function init() {
  loadPreferences();
  bindEvents();

  try {
    try {
      window.history.replaceState({ view: "home" }, "");
    } catch {
      // 忽略
    }
    await Promise.all([loadIndexData(), reloadRuntimeState()]);
    // 若本機仍有舊 40 單元的 IndexedDB 學習進度，自動無痛遷移至新 13 大分類子單元 ID
    if (state.cardStates.size > 0 && !(await getMeta("migratedTo13Cats"))) {
      try {
        const migRes = await fetch("./data/id_migration.json");
        if (migRes.ok) {
          const migMap = await migRes.json();
          const moved = await migrateCardStatesTo13Categories(migMap);
          await setMeta("migratedTo13Cats", true);
          if (moved > 0) {
            await reloadRuntimeState();
            showToast(`已自動將 ${moved} 筆舊學習進度無痛遷移至 13 大新分類`);
          }
        }
      } catch {
        // 離線或讀取失敗時略過，下次連線再自動補遷移
      }
    }
    // 確保靜態索引與 IndexedDB customCards 在首次載入時即完成合併
    syncIndexWithCustomCards();
    renderHome();
    if (el.appVersionText) el.appVersionText.textContent = APP_VERSION_LABEL;
    updateLastBackupInfo();
    requestPersistentStorage();
    registerServiceWorker();
  } catch (err) {
    console.error(err);
    el.dayList.innerHTML = `<div class="empty-state">初始化失敗：${escapeHtml(err.message)}<br>請確認已透過本機伺服器（localhost）開啟。</div>`;
  }
}

init();
