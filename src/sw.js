/*
 * The service worker: the app shell offline.
 *
 * On install it fetches every file listed in PRECACHE (filled in by
 * scripts/build-sw.ts from the built site) into one Cache Storage cache
 * named after this build's VERSION. On a request for one of those files
 * it answers from that cache, and so does a navigation (the page itself):
 * cache first, the network only when nothing is cached (2026-11-23,
 * docs/proposals/weak-signal.md). Until then the page went to the network
 * first, and on weak signal a launch waited out the stalled request on a
 * blank screen. A new deploy still arrives as before: the browser checks
 * sw.js in the background and the Update toast offers it. Data files are never touched here: the app keeps
 * its own copies of those in IndexedDB, as of the basemaps, which live on the maps site (another origin, which
 * a service worker never sees; docs/proposals/maps-site.md).
 *
 * A new deploy means a new sw.js (the list or its hashes changed), which
 * the browser installs beside the old one. It waits until the page says
 * "SKIP_WAITING" (the Update toast), then activates, deletes the older
 * caches and takes over the open pages, which reload. (M7, 2026-11-07.)
 *
 * A cached page must name only files cached beside it (2026-12-01). The
 * install once fetched through the browser's HTTP cache, which GitHub
 * Pages lets keep a file for 10 minutes; after two deploys minutes apart
 * a new cache held the previous deploy's page beside the new deploy's
 * scripts, the page's own script was gone from the server, and the app
 * was a white screen on every launch. So the install fetches past the
 * HTTP cache, checks the page against what it stored, and refuses to
 * install if they disagree; a launch never serves a page that fails the
 * check; and a worker that finds the shell in use broken takes over at
 * once and reloads the open pages, which can't show the Update button.
 */

const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;
const CACHE = `japlanning-${VERSION}`;
const PASS_THROUGH = ["/data/"];

/** The hashed scripts and styles a page names ("/assets/index-AbC123.js"). */
function assetsNamedBy(html) {
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
}

/** True if `cache` has no page, or a page naming a script or style it doesn't hold: that shell loads white. */
async function isBroken(cache) {
  const page = await cache.match("/");
  if (!page) return true;
  for (const name of assetsNamedBy(await page.text())) {
    if (!(await cache.match(name))) return true;
  }
  return false;
}

/** Set when this worker found the shell in use broken, so activation reloads the open pages. */
let rescuing = false;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Past the HTTP cache: a page or script kept from an earlier deploy must never join this one.
      await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" })));
      if (await isBroken(cache)) {
        await caches.delete(CACHE);
        throw new Error("the page names files this deploy doesn't have; not installing");
      }
      // The shell in use can't load, so it can't offer the Update button either: take over now.
      for (const key of await caches.keys()) {
        if (key.startsWith("japlanning-") && key !== CACHE && (await isBroken(await caches.open(key)))) {
          rescuing = true;
          await self.skipWaiting();
          break;
        }
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("japlanning-") && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
      if (rescuing) {
        // The open pages are white and their scripts never ran; load them again from this cache.
        for (const client of await self.clients.matchAll({ type: "window" })) {
          try {
            await client.navigate(client.url);
          } catch {
            /* the next launch loads it anyway */
          }
        }
      }
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (PASS_THROUGH.some((p) => url.pathname.startsWith(p))) return;

  // The page: cache first, from this worker's own cache, so the page always
  // names the hashed assets cached beside it; that cache is only deleted when
  // a newer worker takes over, which reloads the page from the newer cache.
  // Nothing cached yet (a first visit) goes to the network.
  // A cached page that fails the check (it can't load) goes to the network instead, and falls back to itself.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const hit = await cache.match("/");
        if (hit && !(await isBroken(cache))) return hit;
        try {
          return await fetch(req);
        } catch (e) {
          if (hit) return hit;
          throw e;
        }
      })(),
    );
    return;
  }
  // Everything else precached: cache first; a miss (nothing we know about) goes to the network.
  event.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});
