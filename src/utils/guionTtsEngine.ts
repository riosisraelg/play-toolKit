import { PLAY } from '../data/playConfig';
import { PRIMARY_SONG } from '../data/songData';
import type { GuionTtsScene, GuionTtsSegment } from '../data/guionTtsManifest';

export const AUDIO_CACHE_NAME = `${PLAY.storagePrefix}-tts-audio-v1`;
export const SONG_AUDIO_URL = PRIMARY_SONG.audioUrl;
export const FULL_GUION_AUDIO_URL = '/tts/guion-completo.mp3';
export const AUTO_LOCAL_AUDIO_URLS = [SONG_AUDIO_URL, FULL_GUION_AUDIO_URL] as const;

const SESSION_OBJECT_URL_CACHE = new Map<string, string>();
const IN_FLIGHT_ASSET_DOWNLOADS = new Map<string, Promise<boolean>>();

export type TtsEngineMode = 'polly-online' | 'polly-offline' | 'web-speech-fallback';

function normalizeAudioBlob(blob: Blob, headerContentType?: string | null): Blob {
  const rawType = (blob.type || headerContentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!rawType || rawType === 'application/octet-stream' || !rawType.startsWith('audio/')) {
    return new Blob([blob], { type: 'audio/mpeg' });
  }
  return blob.type === rawType ? blob : new Blob([blob], { type: rawType });
}

async function hasValidAudioCacheEntry(cache: Cache, url: string): Promise<Response | null> {
  const match = await cache.match(url, { ignoreSearch: true });
  return match && match.ok && match.status === 200 ? match : null;
}

/**
 * Checks whether any audio URL is already stored in Cache Storage API.
 */
export async function isAudioUrlCachedOffline(url: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window) || !url) return false;
  try {
    const cache = await window.caches.open(AUDIO_CACHE_NAME);
    return Boolean(await hasValidAudioCacheEntry(cache, url));
  } catch {
    return false;
  }
}

/**
 * Checks whether a specific scene's Neural MP3 is already stored in Cache Storage API.
 */
export async function isSceneCachedOffline(audioUrl: string): Promise<boolean> {
  return isAudioUrlCachedOffline(audioUrl);
}

/**
 * Checks whether the primary song MP3 is cached locally for offline playback.
 */
export async function isSongCachedOffline(): Promise<boolean> {
  return isAudioUrlCachedOffline(SONG_AUDIO_URL);
}

/**
 * Checks whether the continuous full-length Pastorela Guion MP3 is cached locally.
 */
export async function isFullGuionCachedOffline(): Promise<boolean> {
  return isAudioUrlCachedOffline(FULL_GUION_AUDIO_URL);
}

/**
 * Generic streaming downloader into Cache Storage (`<storagePrefix>-tts-audio-v1`) with byte progress
 * and in-flight deduplication so parallel callers never download twice.
 */
export async function downloadAudioAssetToCache(
  url: string,
  onProgress?: (loadedBytes: number, totalBytes: number) => void
): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window) || !url) return false;

  const existingFlight = IN_FLIGHT_ASSET_DOWNLOADS.get(url);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async () => {
    try {
      const cache = await window.caches.open(AUDIO_CACHE_NAME);
      const existing = await hasValidAudioCacheEntry(cache, url);
      if (existing) {
        let existingSize = Number(existing.headers.get('content-length') || 0);
        if (!Number.isFinite(existingSize) || existingSize <= 0) {
          existingSize = (await existing.clone().blob()).size;
        }
        if (existingSize > 0) {
          onProgress?.(existingSize, existingSize);
          return true;
        }
      }

      const res = await fetch(url, { cache: 'reload' });
      if (!res.ok) return false;

      const headerTotal = Number(res.headers.get('content-length') || 0);
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let loadedBytes = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            chunks.push(new Uint8Array(value));
            loadedBytes += value.byteLength;
            const totalBytes = headerTotal > 0 ? Math.max(headerTotal, loadedBytes) : loadedBytes;
            onProgress?.(loadedBytes, totalBytes);
          }
        }

        if (loadedBytes === 0) return false;

        const blob = new Blob(chunks, { type: 'audio/mpeg' });
        await cache.put(
          url,
          new Response(blob, {
            status: 200,
            headers: {
              'Content-Type': 'audio/mpeg',
              'Content-Length': String(blob.size),
            },
          })
        );
        const finalTotal = headerTotal > 0 ? Math.max(headerTotal, loadedBytes) : loadedBytes;
        onProgress?.(loadedBytes, finalTotal);
        return true;
      }

      const rawBlob = await res.blob();
      if (!rawBlob || rawBlob.size === 0) return false;
      const normalized = normalizeAudioBlob(rawBlob, res.headers.get('content-type'));
      onProgress?.(normalized.size, normalized.size);
      await cache.put(
        url,
        new Response(normalized, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': String(normalized.size),
          },
        })
      );
      return true;
    } catch {
      return false;
    } finally {
      IN_FLIGHT_ASSET_DOWNLOADS.delete(url);
    }
  })();

  IN_FLIGHT_ASSET_DOWNLOADS.set(url, task);
  return task;
}

/**
 * Automatically downloads and caches both the Song MP3 and the Full Guion MP3
 * into local Cache Storage so playback runs 100% locally with zero network streaming.
 */
export async function ensureAllPrimaryAudioCached(
  onProgress?: (loadedBytes: number, totalBytes: number) => void
): Promise<{ songCached: boolean; guionCached: boolean }> {
  const approxSong = 3_400_000;
  const approxGuion = 11_630_000;
  let songLoaded = 0;
  let songTotal = approxSong;
  let guionLoaded = 0;
  let guionTotal = approxGuion;

  const report = () => {
    onProgress?.(songLoaded + guionLoaded, Math.max(1, songTotal + guionTotal));
  };

  const songCached = await downloadAudioAssetToCache(SONG_AUDIO_URL, (l, t) => {
    songLoaded = l;
    if (t > 0) songTotal = t;
    report();
  });

  const guionCached = await downloadAudioAssetToCache(FULL_GUION_AUDIO_URL, (l, t) => {
    guionLoaded = l;
    if (t > 0) guionTotal = t;
    report();
  });

  return { songCached, guionCached };
}

/**
 * Counts how many of the Pastorela scenes have their Neural MP3 cached locally.
 */
export async function countCachedScenes(scenes: GuionTtsScene[]): Promise<number> {
  if (typeof window === 'undefined' || !('caches' in window)) return 0;
  try {
    const cache = await window.caches.open(AUDIO_CACHE_NAME);
    let count = 0;
    for (const sc of scenes) {
      if (await hasValidAudioCacheEntry(cache, sc.audioUrl)) count++;
    }
    return count;
  } catch {
    return 0;
  }
}

/**
 * Downloads and caches the primary song MP3 into Cache Storage API
 * with streaming byte progress, avoiding duplicate cache.put if SW already cached it.
 */
export async function downloadSongForOffline(
  onProgress?: (loadedBytes: number, totalBytes: number) => void
): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const cache = await window.caches.open(AUDIO_CACHE_NAME);
    const existing = await hasValidAudioCacheEntry(cache, SONG_AUDIO_URL);
    if (existing) {
      let existingSize = Number(existing.headers.get('content-length') || 0);
      if (!Number.isFinite(existingSize) || existingSize <= 0) {
        existingSize = (await existing.clone().blob()).size;
      }
      if (existingSize > 0) {
        onProgress?.(existingSize, existingSize);
        return true;
      }
    }

    const res = await fetch(SONG_AUDIO_URL, { cache: 'reload' });
    if (!res.ok) return false;

    const headerTotal = Number(res.headers.get('content-length') || 0);
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let loadedBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(new Uint8Array(value));
          loadedBytes += value.byteLength;
          const totalBytes = headerTotal > 0 ? Math.max(headerTotal, loadedBytes) : loadedBytes;
          onProgress?.(loadedBytes, totalBytes);
        }
      }

      if (loadedBytes === 0) return false;

      const cachedBySw = await hasValidAudioCacheEntry(cache, SONG_AUDIO_URL);
      const swCt = (cachedBySw?.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!cachedBySw || !swCt.startsWith('audio/')) {
        const blob = new Blob(chunks, { type: 'audio/mpeg' });
        await cache.put(
          SONG_AUDIO_URL,
          new Response(blob, {
            status: 200,
            headers: {
              'Content-Type': 'audio/mpeg',
              'Content-Length': String(blob.size),
            },
          })
        );
      }

      const finalTotal = headerTotal > 0 ? Math.max(headerTotal, loadedBytes) : loadedBytes;
      onProgress?.(loadedBytes, finalTotal);
      return true;
    }

    const rawBlob = await res.blob();
    if (!rawBlob || rawBlob.size === 0) return false;
    const normalized = normalizeAudioBlob(rawBlob, res.headers.get('content-type'));
    onProgress?.(normalized.size, normalized.size);

    const cachedBySw = await hasValidAudioCacheEntry(cache, SONG_AUDIO_URL);
    const swCt = (cachedBySw?.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!cachedBySw || !swCt.startsWith('audio/')) {
      await cache.put(
        SONG_AUDIO_URL,
        new Response(normalized, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': String(normalized.size),
          },
        })
      );
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Downloads and stores all 11 Pastorela scene MP3s into Cache Storage API
 * so the actor has 100% of the Amazon Polly Neural voices available in Airplane Mode.
 */
export async function downloadAllScenesForOffline(
  scenes: GuionTtsScene[],
  onProgress?: (completed: number, total: number) => void
): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const cache = await window.caches.open(AUDIO_CACHE_NAME);
    const total = scenes.length;
    let completed = 0;
    onProgress?.(0, total);

    for (const sc of scenes) {
      const existing = await hasValidAudioCacheEntry(cache, sc.audioUrl);
      if (!existing) {
        const res = await fetch(sc.audioUrl, { cache: 'reload' });
        if (!res.ok) throw new Error(`Failed to fetch ${sc.audioUrl}`);
        const cachedBySw = await hasValidAudioCacheEntry(cache, sc.audioUrl);
        const swCt = (cachedBySw?.headers.get('content-type') || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (!cachedBySw || !swCt.startsWith('audio/')) {
          const normalized = normalizeAudioBlob(await res.blob(), res.headers.get('content-type'));
          await cache.put(
            sc.audioUrl,
            new Response(normalized, {
              status: 200,
              headers: {
                'Content-Type': 'audio/mpeg',
                'Content-Length': String(normalized.size),
              },
            })
          );
        } else {
          try {
            await res.body?.cancel();
          } catch {
            // Ignore stream cancellation error
          }
        }
      }
      completed++;
      onProgress?.(completed, total);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves an audio URL to a memoized Cache Storage Blob ObjectURL when cached locally,
 * ensuring zero-streaming playback and rock-solid iOS Safari background/Lock Screen seeking.
 */
export async function resolvePlayableAudioUrl(
  url: string
): Promise<{ src: string; revoke: () => void; fromCache: boolean }> {
  const noop = () => {};
  if (
    typeof window === 'undefined' ||
    !('caches' in window) ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    !url
  ) {
    return { src: url, revoke: noop, fromCache: false };
  }

  const memoized = SESSION_OBJECT_URL_CACHE.get(url);
  if (memoized) {
    return { src: memoized, revoke: noop, fromCache: true };
  }

  try {
    const cache = await window.caches.open(AUDIO_CACHE_NAME);
    const cached = await hasValidAudioCacheEntry(cache, url);
    if (!cached) {
      return { src: url, revoke: noop, fromCache: false };
    }

    const rawBlob = await cached.blob();
    if (!rawBlob || rawBlob.size === 0) {
      return { src: url, revoke: noop, fromCache: false };
    }

    const playableBlob = normalizeAudioBlob(rawBlob, cached.headers.get('content-type'));
    const objectUrl = URL.createObjectURL(playableBlob);
    SESSION_OBJECT_URL_CACHE.set(url, objectUrl);
    return { src: objectUrl, revoke: noop, fromCache: true };
  } catch {
    return { src: url, revoke: noop, fromCache: false };
  }
}

export function revokeAllCachedObjectUrls(): void {
  for (const objUrl of SESSION_OBJECT_URL_CACHE.values()) {
    try {
      URL.revokeObjectURL(objUrl);
    } catch {}
  }
  SESSION_OBJECT_URL_CACHE.clear();
}

/**
 * Binary search O(log n) to find the active segment within a scene at `sceneTimeSec`.
 */
export function findSegmentAtSceneTime(
  segments: GuionTtsSegment[],
  sceneTimeSec: number
): { segment: GuionTtsSegment; index: number } | null {
  if (!segments.length) return null;
  let lo = 0;
  let hi = segments.length - 1;
  let best = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].sceneStart <= sceneTimeSec + 0.04) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { segment: segments[best], index: best };
}

/**
 * Selects the best local Spanish voice installed on iOS/macOS Safari or Android/Desktop Chrome
 * when operating in Hybrid / Web Speech API Fallback mode.
 */
export function selectBestNativeSpanishVoice(preferMale: boolean): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const esVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('es'));
  if (!esVoices.length) return voices[0] || null;

  const preferredNames = preferMale
    ? ['jorge', 'juan', 'diego', 'carlos', 'andrés', 'andres', 'google español de estados unidos']
    : ['paulina', 'mónica', 'monica', 'angelica', 'angélica', 'lupe', 'google español'];

  for (const kw of preferredNames) {
    const found = esVoices.find((v) => v.name.toLowerCase().includes(kw));
    if (found) return found;
  }

  const mxVoice = esVoices.find((v) => v.lang.toLowerCase().includes('mx'));
  return mxVoice || esVoices[0];
}

/**
 * Computes word-by-word animation state for a GuionTtsWord (`start`, `end` in scene seconds).
 */
export function computeGuionWordState(
  wordStart: number,
  wordEnd: number,
  sceneTimeSec: number
): {
  status: 'upcoming' | 'active' | 'sung';
  fillPct: number;
  scale: number;
} {
  if (sceneTimeSec < wordStart) {
    return { status: 'upcoming', fillPct: 0, scale: 1 };
  }
  if (sceneTimeSec >= wordEnd) {
    return { status: 'sung', fillPct: 100, scale: 1 };
  }
  const dur = Math.max(0.05, wordEnd - wordStart);
  const progress = Math.min(1, Math.max(0, (sceneTimeSec - wordStart) / dur));
  const swell = Math.sin(progress * Math.PI);
  return {
    status: 'active',
    fillPct: progress * 100,
    scale: 1 + 0.085 * swell,
  };
}
