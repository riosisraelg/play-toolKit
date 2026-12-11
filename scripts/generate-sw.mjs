#!/usr/bin/env node
/**
 * Post-build Offline Bundle & Service Worker Generator for Next.js `output: 'export'`.
 *
 * Includes dedicated `<storagePrefix>-tts-audio-v1` Cache Storage + HTTP 206 Partial Content
 * Range request slicing so Apple Safari (iOS/iPadOS/macOS) and Google Chrome
 * play and scrub cached Neural TTS MP3 files 100% offline.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'out');

if (!fs.existsSync(OUT_DIR)) {
  console.error(`[generate-sw] Error: '${OUT_DIR}' does not exist. Run 'next build' first.`);
  process.exit(1);
}

function loadTsModule(relPath, moduleCache = new Map()) {
  const fullPath = path.resolve(ROOT_DIR, relPath);
  if (moduleCache.has(fullPath)) {
    return moduleCache.get(fullPath).exports;
  }

  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  moduleCache.set(fullPath, moduleObj);

  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const baseDir = path.dirname(fullPath);
      const candidates = ['', '.ts', '.tsx', '.js', '.mjs'];
      for (const ext of candidates) {
        const candidate = path.resolve(baseDir, specifier + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return loadTsModule(path.relative(ROOT_DIR, candidate), moduleCache);
        }
      }
      throw new Error(`[generate-sw] Cannot resolve relative module '${specifier}' from '${relPath}'`);
    }
    return {};
  };

  const sandbox = {
    exports: exportsObj,
    module: moduleObj,
    require: localRequire,
    TextEncoder,
    Uint8Array,
    Uint32Array,
    DataView,
    console,
  };
  vm.runInNewContext(transpiled.outputText, sandbox, { filename: fullPath });
  return moduleObj.exports;
}

// 1. Build `out/offline-bundle.json` and the static EPUB
const moduleCache = new Map();
const songModule = loadTsModule('src/data/songData.ts', moduleCache);
const guionModule = loadTsModule('src/data/guionData.ts', moduleCache);
const manifestModule = loadTsModule('src/data/guionTtsManifest.ts', moduleCache);
const epubModule = loadTsModule('src/utils/epubGenerator.ts', moduleCache);
const { PLAY } = loadTsModule('src/data/playConfig.ts', moduleCache);
const PRIMARY_SONG = songModule.PRIMARY_SONG;

const offlineBundle = {
  schemaVersion: 4,
  title: `${PLAY.title} — Elenco`,
  songs: songModule.SONGS,
  song: {
    videoId: songModule.YOUTUBE_VIDEO_ID,
    youtubeUrl: songModule.YOUTUBE_URL,
    audioUrl: PRIMARY_SONG.audioUrl,
    durationSeconds: songModule.SONG_DURATION_SECONDS,
    lyrics: songModule.PRIMARY_SONG_LYRICS,
  },
  guion: {
    fullAudioUrl: manifestModule.GUION_TTS_MANIFEST.fullAudioUrl || '/tts/guion-completo.mp3',
    totalDuration: manifestModule.GUION_TTS_MANIFEST.totalDuration,
    items: guionModule.GUION_ITEMS,
  },
  epub: {
    publicPath: epubModule.EPUB_PUBLIC_PATH,
    filename: epubModule.EPUB_FILENAME,
  },
};

const offlineBundlePath = path.join(OUT_DIR, 'offline-bundle.json');
fs.writeFileSync(offlineBundlePath, JSON.stringify(offlineBundle));

const epubBytes = epubModule.buildPlayEpub(guionModule.GUION_ITEMS, epubModule.playEpubSongs());
const epubOutRel = epubModule.EPUB_PUBLIC_PATH.replace(/^\//, '');
const epubOutPath = path.join(OUT_DIR, epubOutRel);
fs.writeFileSync(epubOutPath, Buffer.from(epubBytes));

// 2. Walk `out/` and separate instant App-Shell precache files from large `/tts/*.mp3` and `/audio/*.mp3` streams
const EXCLUDED_FILES = new Set(['sw.js', '.DS_Store']);

function walkDir(dir, baseDir = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (EXCLUDED_FILES.has(entry.name) || entry.name.endsWith('.map')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(full, baseDir));
    } else if (entry.isFile()) {
      const rel = '/' + path.relative(baseDir, full).split(path.sep).join('/');
      results.push({ rel, full });
    }
  }
  return results;
}

const allFiles = walkDir(OUT_DIR).sort((a, b) => a.rel.localeCompare(b.rel));
// Keep SW install fast (<150ms): precache shell, JS/CSS, icons, .epub, and /tts/guion-tts-manifest.json;
// MP3 streams (/tts/*.mp3 and /audio/*.mp3) are cached in the `<storagePrefix>-tts-audio-v1` cache on play or explicit offline download.
const precacheFiles = allFiles.filter(
  (f) => !(f.rel.endsWith('.mp3') && (f.rel.startsWith('/tts/') || f.rel.startsWith('/audio/')))
);

const hash = crypto.createHash('sha256');
for (const file of precacheFiles) {
  const fileDigest = crypto
    .createHash('sha256')
    .update(fs.readFileSync(file.full))
    .digest('hex');
  hash.update(`${file.rel}:${fileDigest}\n`);
}
const CACHE_VERSION = hash.digest('hex').slice(0, 12);

const precacheSet = new Set(['/']);
for (const file of precacheFiles) {
  precacheSet.add(file.rel);
}
const PRECACHE_URLS = Array.from(precacheSet);

// 3. Emit production `out/sw.js` with Safari iOS HTTP 206 Range support for cached MP3s
const swSource = `/* Auto-generated by scripts/generate-sw.mjs — DO NOT EDIT MANUALLY */
const CACHE_VERSION = ${JSON.stringify(CACHE_VERSION)};
const CACHE_PREFIX = ${JSON.stringify(PLAY.storagePrefix + '-cache-')};
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const AUDIO_CACHE_NAME = ${JSON.stringify(PLAY.storagePrefix + '-tts-audio-v1')};

const PRECACHE_URLS = ${JSON.stringify(PRECACHE_URLS, null, 2)};

const YOUTUBE_HOST_SUFFIXES = [
  'youtube.com',
  'youtube-nocookie.com',
  'youtu.be',
  'ytimg.com',
  'googlevideo.com',
  'ggpht.com',
];

function isYouTubeOrExternalMedia(url) {
  const host = url.hostname.toLowerCase();
  return YOUTUBE_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith('.' + suffix)
  );
}

async function sanitizeResponse(response) {
  if (!response || !response.redirected) return response;
  const body = await response.blob();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
}

/**
 * Serves cached MP3 blobs with full HTTP 206 Partial Content byte-range support
 * required by Apple Safari (iOS/macOS) <audio> elements for playback and timeline scrubbing.
 */
async function serveCachedAudioWithRange(request, cachedResponse) {
  const rangeHeader = request.headers.get('range');
  const rawType = (cachedResponse.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const contentType =
    !rawType || rawType === 'application/octet-stream' || !rawType.startsWith('audio/')
      ? 'audio/mpeg'
      : rawType;

  const blob = await cachedResponse.blob();
  const total = blob.size;

  if (!rangeHeader) {
    const bodyBlob = blob.type === contentType ? blob : blob.slice(0, total, contentType);
    return new Response(bodyBlob, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
      },
    });
  }

  const unsatisfiable = () =>
    new Response(null, {
      status: 416,
      statusText: 'Range Not Satisfiable',
      headers: {
        'Content-Range': 'bytes */' + total,
        'Accept-Ranges': 'bytes',
      },
    });

  const match = /^bytes=(\\d*)-(\\d*)$/i.exec(rangeHeader.trim());
  if (!match || (!match[1] && !match[2]) || total === 0) {
    return unsatisfiable();
  }

  let start;
  let end;
  if (!match[1]) {
    const suffixLen = parseInt(match[2], 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
      return unsatisfiable();
    }
    start = Math.max(0, total - suffixLen);
    end = total - 1;
  } else {
    start = parseInt(match[1], 10);
    end = match[2] ? parseInt(match[2], 10) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return unsatisfiable();
    }
    if (end >= total) {
      end = total - 1;
    }
  }

  if (start < 0 || start >= total || start > end) {
    return unsatisfiable();
  }

  const sliced = blob.slice(start, end + 1, contentType);
  return new Response(sliced, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(sliced.size),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
      'Accept-Ranges': 'bytes',
    },
  });
}

async function notifyClientsReady() {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({
      type: 'SW_OFFLINE_READY',
      version: CACHE_VERSION,
      cachedCount: PRECACHE_URLS.length,
    });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        PRECACHE_URLS.map(async (urlPath) => {
          const req = new Request(urlPath, { cache: 'reload' });
          let res;
          try {
            res = await fetch(req);
          } catch {
            res = await fetch(urlPath);
          }
          if (!res || !res.ok) {
            throw new Error('Failed to precache: ' + urlPath + ' (' + (res && res.status) + ')');
          }
          const clean = await sanitizeResponse(res);
          await cache.put(urlPath, clean.clone());
          if (urlPath === '/index.html') {
            await cache.put('/', clean.clone());
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      );
      await self.clients.claim();
      await notifyClientsReady();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data && event.data.type === 'PING_STATUS') {
    notifyClientsReady();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (url.origin !== self.location.origin || isYouTubeOrExternalMedia(url)) {
    return;
  }

  if (url.pathname === '/sw.js') {
    return;
  }

  // Dedicated Offline MP3 Audio Cache (/tts/*.mp3 & /audio/*.mp3) + Safari 206 Byte-Range handler
  if (
    url.pathname.endsWith('.mp3') &&
    (url.pathname.startsWith('/tts/') || url.pathname.startsWith('/audio/'))
  ) {
    event.respondWith(
      (async () => {
        const audioCache = await caches.open(AUDIO_CACHE_NAME);
        const cached = await audioCache.match(url.pathname, { ignoreSearch: true });
        if (cached) {
          return serveCachedAudioWithRange(request, cached);
        }

        // Not cached yet: fetch full MP3 once to populate offline cache, then serve Range
        try {
          const fetchReq =
            request.cache === 'reload'
              ? new Request(url.pathname, { cache: 'reload' })
              : url.pathname;
          const fullRes = await fetch(fetchReq);
          if (fullRes && fullRes.ok && fullRes.status === 200) {
            const clean = await sanitizeResponse(fullRes);
            const rawCt = (clean.headers.get('content-type') || '')
              .split(';')[0]
              .trim()
              .toLowerCase();
            let cacheable = clean;
            if (!rawCt || rawCt === 'application/octet-stream' || !rawCt.startsWith('audio/')) {
              const bodyBlob = await clean.blob();
              const headers = new Headers(clean.headers);
              headers.set('Content-Type', 'audio/mpeg');
              headers.set('Content-Length', String(bodyBlob.size));
              cacheable = new Response(bodyBlob, {
                status: 200,
                statusText: clean.statusText || 'OK',
                headers,
              });
            }
            await audioCache.put(url.pathname, cacheable.clone());
            return serveCachedAudioWithRange(request, cacheable);
          }
          return fetch(request);
        } catch {
          return new Response('Offline audio unavailable', { status: 503 });
        }
      })()
    );
    return;
  }

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        // Network-first with fast 1800ms timeout so online reloads ALWAYS get latest build immediately,
        // while Airplane Mode / offline falls back instantaneously to Cache Storage!
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 1800);
          const netRes = await fetch(request, { cache: 'no-store', signal: ctrl.signal });
          clearTimeout(timer);
          if (netRes && netRes.ok) {
            const clean = await sanitizeResponse(netRes);
            await cache.put(url.pathname, clean.clone());
            if (url.pathname === '/' || url.pathname === '/index.html') {
              await cache.put('/index.html', clean.clone());
              await cache.put('/', clean.clone());
            }
            return clean;
          }
        } catch {}

        const cachedNav =
          (await cache.match(url.pathname, { ignoreSearch: true })) ||
          (await cache.match('/index.html')) ||
          (await cache.match('/'));

        if (cachedNav) {
          return sanitizeResponse(cachedNav);
        }

        return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      })()
    );
    return;
  }

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached =
          (await cache.match(request)) ||
          (await cache.match(url.pathname, { ignoreSearch: true }));
        if (cached) return cached;

        const netRes = await fetch(request);
        if (netRes && netRes.ok) {
          await cache.put(url.pathname, netRes.clone());
        }
        return netRes;
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match(request)) ||
        (await cache.match(url.pathname, { ignoreSearch: true }));

      const refreshPromise = (async () => {
        try {
          const fresh = await fetch(request);
          if (fresh && fresh.ok) {
            const clean = await sanitizeResponse(fresh);
            await cache.put(url.pathname, clean.clone());
            return clean;
          }
        } catch {}
        return null;
      })();

      if (cached) {
        event.waitUntil(refreshPromise);
        return cached;
      }

      const fresh = await refreshPromise;
      if (fresh) return fresh;

      return new Response('Offline resource unavailable', { status: 503 });
    })()
  );
});
`;

const swOutPath = path.join(OUT_DIR, 'sw.js');
fs.writeFileSync(swOutPath, swSource, 'utf8');

console.log(
  `[generate-sw] Generated out/offline-bundle.json (${(
    fs.statSync(offlineBundlePath).size / 1024
  ).toFixed(1)} KB), out/${epubOutRel} (${(
    fs.statSync(epubOutPath).size / 1024
  ).toFixed(1)} KB) and out/sw.js (version=${CACHE_VERSION}, precached=${PRECACHE_URLS.length} URLs)`
);
