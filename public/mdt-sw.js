/*
 * FireSight 서비스워커 — 통신이 끊겨도 앱 화면과 마지막 사건 상태를 다시 열 수 있게.
 * 네트워크 우선: 연결되어 있으면 항상 새로 받고(받은 것을 저장), 끊기면 저장본을 보여 준다.
 * 저장 대상: 같은 출처의 GET 화면·스크립트·스타일, 사건 상태(/api/incident), 병원 목록(/api/mdt/hospitals).
 * 저장하지 않음: 다른 API, 업로드, 음성, 웹소켓.
 */
const CACHE = 'firesight-offline-v1';
const API_ALLOW = [/^\/api\/incident$/, /^\/api\/mdt\/hospitals$/];
const MAX_ENTRIES = 400;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/'])).catch(() => undefined));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function cacheable(req) {
  if (req.method !== 'GET') return false;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/')) return API_ALLOW.some((re) => re.test(url.pathname));
  if (url.pathname.startsWith('/.')) return false;
  return true;
}

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_ENTRIES) await Promise.all(keys.slice(0, keys.length - MAX_ENTRIES).map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!cacheable(req)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res.ok && (res.type === 'basic' || res.type === 'default')) {
          cache.put(req, res.clone()).then(() => trim(cache)).catch(() => undefined);
        }
        return res;
      } catch (err) {
        const hit = await cache.match(req);
        if (hit) return hit;
        if (req.mode === 'navigate') {
          const shell = await cache.match('/');
          if (shell) return shell;
        }
        throw err;
      }
    })()
  );
});
