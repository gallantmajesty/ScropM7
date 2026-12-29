/* ToxicVein Host service worker
 * Caches the app shell for fast installable PWA launch.
 * Never caches Supabase API calls or cross-origin requests.
 */
"use strict";

var CACHE_NAME = "toxicvein-shell-v24";
var SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./gridscan.js",
  "./app.js",
  "./config.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.addAll(SHELL_ASSETS);
    }).then(function() {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.filter(function(key) {
          return key !== CACHE_NAME;
        }).map(function(key) {
          return caches.delete(key);
        })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function(event) {
  var req = event.request;
  if (req.method !== "GET") return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Only handle same-origin requests; never intercept Supabase/external APIs
  if (url.origin !== self.location.origin) return;

  // Never cache APK downloads or version checks (always fetch fresh)
  if (/\.apk$/i.test(url.pathname) || /\/version\.json$/i.test(url.pathname)) return;

  // Navigation requests: network-first, fall back to cached shell offline
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then(function(res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function(cache) { cache.put("./index.html", copy); });
        }
        return res;
      }).catch(function() {
        return caches.match("./index.html");
      })
    );
    return;
  }

  // Static icons: cache-first
  if (/\.(png|svg|ico|webp)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(function(cached) {
        if (cached) return cached;
        return fetch(req).then(function(res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE_NAME).then(function(cache) { cache.put(req, copy); });
          }
          return res;
        });
      })
    );
    return;
  }

  // HTML/CSS/JS/config/manifest: network-first so updates arrive right away
  event.respondWith(
    fetch(req).then(function(res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function(cache) { cache.put(req, copy); });
      }
      return res;
    }).catch(function() {
      return caches.match(req);
    })
  );
});
