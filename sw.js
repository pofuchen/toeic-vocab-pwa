/**
 * 多益單字通 Service Worker：全站預快取策略
 *
 * 安裝時會預先快取所有核心檔案與 data/ 內全部單元 JSON，
 * 確保在 HTTPS 或 localhost 環境下，即使完全沒有網路也能開啟並使用。
 */

const CACHE_NAME = "toeic-vocab-pass-v25";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./db.js",
  "./pronunciation.js",
  "./sm2.js",
  "./quiz.js",
  "./csv_import.js",
  "./app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./data/index.json",
];

// 預設 40 個單元清單（day01.json ～ day40.json），實際以 data/index.json 為準
const DEFAULT_DAY_ASSETS = Array.from({ length: 40 }, (_, idx) => {
  const num = String(idx + 1).padStart(2, "0");
  return `./data/day${num}.json`;
});

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      let dayAssets = DEFAULT_DAY_ASSETS;

      try {
        const res = await fetch("./data/index.json", { cache: "no-cache" });
        if (res.ok) {
          const indexJson = await res.json();
          if (Array.isArray(indexJson.days) && indexJson.days.length > 0) {
            dayAssets = indexJson.days.map((d) => `./${d.file}`);
          }
        }
      } catch {
        // 離線或讀取失敗時，改用預設清單
      }

      const uniqueUrls = Array.from(new Set([...CORE_ASSETS, ...dayAssets]));
      // 以 reload 重新向伺服器取檔，避免把瀏覽器 HTTP 快取中的舊檔寫進新版快取
      await Promise.all(
        uniqueUrls.map(async (url) => {
          const res = await fetch(url, { cache: "reload" });
          if (!res.ok) throw new Error(`預快取失敗：${url}`);
          await cache.put(url, res);
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Cache-First 策略：優先使用快取，沒有才走網路並寫入快取
  event.respondWith(
    (async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;

      try {
        const networkRes = await fetch(req);
        if (networkRes && networkRes.status === 200) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(req, networkRes.clone());
        }
        return networkRes;
      } catch {
        // 離線時導覽請求回退到 index.html
        if (req.mode === "navigate") {
          const fallback = await caches.match("./index.html");
          if (fallback) return fallback;
        }
        throw new Error("離線且無快取資料");
      }
    })()
  );
});
