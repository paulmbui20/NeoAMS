/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />

import { base, build, files, version } from "$service-worker";

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE_NAME = `neoams-assets-${version}`;
const ASSETS = [...build, ...files];
const ASSET_PATHS = new Set(
  ASSETS.map((asset) => new URL(asset, sw.location.origin).pathname),
);
const OFFLINE_PAGE = `${base}/offline.html`;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(ASSETS);
      await sw.skipWaiting();
    })(),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter(
            (cacheName) =>
              cacheName.startsWith("neoams-assets-") &&
              cacheName !== CACHE_NAME,
          )
          .map((cacheName) => caches.delete(cacheName)),
      );
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;

  const isApiRequest =
    url.pathname.startsWith(`${base}/api/`) ||
    url.pathname.startsWith(`${base}/uploads/`) ||
    url.pathname === `${base}/reference` ||
    url.pathname.startsWith(`${base}/reference/`);
  if (isApiRequest) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          const cachedPage = await caches.match(OFFLINE_PAGE);
          return (
            cachedPage ??
            new Response("You are offline. Reconnect and try again.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        }
      })(),
    );
    return;
  }

  if (!ASSET_PATHS.has(url.pathname)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(request)) ?? fetch(request);
    })(),
  );
});
