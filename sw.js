// ════════════════════════════════════════════════════════════
//  sw.js: Pathfinder offline
//
//  Network first, the cache second: online, every page, script and style
//  comes from the server as it always did (a deploy is live on the next
//  load, never a version behind), and a copy of each is kept; offline, the
//  kept copy answers, so the app, the maps in this browser and the doc
//  pages open with no connection. Nothing here touches a map: maps live in
//  localStorage, which the page reads and writes itself.
//
//  Registered by js/offline.js on https only, never on localhost (make dev
//  stays a plain server) and never in an embed.
// ════════════════════════════════════════════════════════════

const CACHE = 'pathfinder-offline-v1'
// Enough to open the app offline after one visit; the rest of its modules
// are kept as the first load asks for them.
const CORE = ['./', 'index.html', 'css/style.css', 'js/app.js', 'favicon.svg', 'favicon.ico', 'site.webmanifest',
  'tutorial.html', 'examples.html', 'trace.html', '404.html']
// Hosts whose files the pages load (the header and footer kits, fonts, the
// YAML reader on the trace page); kept the same way. Nothing else leaves
// through here: counters and sign-in are never cached.
const KEEP_HOSTS = new Set(['cdn.neorgon.org', 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net'])

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.allSettled(CORE.map(u => c.add(new Request(u, { cache: 'reload' })))))
    .then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('pathfinder-offline-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  const own = url.origin === self.location.origin
  if (!own && !KEEP_HOSTS.has(url.hostname)) return
  e.respondWith(fromNetwork(req, own).catch(() => fromCache(req)))
})

async function fromNetwork(req, own) {
  const res = await fetch(req)
  // Only whole answers are kept: a 404 or a partial range is not the file.
  if (res.status === 200 || (!own && res.type === 'opaque')) {
    const copy = res.clone()
    caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {})
  }
  return res
}

async function fromCache(req) {
  const c = await caches.open(CACHE)
  // A share link (#z=) or ?src= is the same page: the hash never reaches
  // here, the query is ignored for pages.
  const hit = await c.match(req, { ignoreSearch: req.mode === 'navigate' })
  if (hit) return hit
  if (req.mode === 'navigate') return (await c.match('index.html')) || (await c.match('./')) || Response.error()
  return Response.error()
}
