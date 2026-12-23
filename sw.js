/**
 * 多益單字通 Service Worker：全站預快取策略（13 大分類 64 子單元）
 *
 * 安裝時會依 data/index.json 動態預快取所有核心檔案與全部單元 JSON，
 * 確保在 HTTPS 或 localhost 環境下，即使完全沒有網路也能開啟並使用。
 */

const CACHE_NAME = "toeic-vocab-pass-v2.1.0";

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
  "./data/id_migration.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      let unitAssets = [];

      try {
        const res = await fetch("./data/index.json", { cache: "no-cache" });
        if (res.ok) {
          const indexJson = await res.json();
          if (Array.isArray(indexJson.days) && indexJson.days.length > 0) {
            unitAssets = indexJson.days.map((d) => `./${d.file}`);
          }
        }
      } catch {
        // 離線或讀取失敗時維持核心檔案快取
      }

      const uniqueUrls = Array.from(new Set([...CORE_ASSETS, ...unitAssets]));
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
  // 絕不攔截或快取 sw.js 本身，避免「檢查更新」永遠讀到舊版快取
  if (url.pathname.endsWith("/sw.js")) return;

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
        if (req.mode === "navigate") {
          const fallback = await caches.match("./index.html");
          if (fallback) return fallback;
        }
        throw new Error("離線且無快取資料");
      }
    })()
  );
});
