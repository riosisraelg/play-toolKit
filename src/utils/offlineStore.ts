import { PLAY } from '../data/playConfig';
import { GUION_ITEMS, GuionItem } from '../data/guionData';
import { PRIMARY_SONG_LYRICS, TimedLyricLine } from '../data/songData';
import { DEFAULT_ROLE_ID, getRoleInfo } from './guionRoles';
import { SONG_AUDIO_URL, isSongCachedOffline } from './guionTtsEngine';
import { DEFAULT_GUION_PLAYBACK_RATE } from './playbackSync';

export interface RehearsalSessionState {
  activePane: 'cancion' | 'guion';
  selectedRole?: string;
  guionGlobalTime?: number;
  onlyJoaquinFilter: boolean;
  activeGuionLineIdx: number;
  guionScrollTop: number;
  songCurrentTime: number;
  autoScroll: boolean;
  guionPlaybackRate?: number;
  muteJoaquinRole?: boolean;
  skipStageDirections?: boolean;
  updatedAt: number;
}

export interface OfflineContentBundle {
  lyrics: TimedLyricLine[];
  guion: GuionItem[];
}

export const DEFAULT_REHEARSAL_STATE: RehearsalSessionState = {
  activePane: 'cancion',
  selectedRole: DEFAULT_ROLE_ID,
  guionGlobalTime: 0,
  onlyJoaquinFilter: false,
  activeGuionLineIdx: 0,
  guionScrollTop: 0,
  songCurrentTime: 0,
  autoScroll: true,
  updatedAt: 0,
};

const DB_NAME = `${PLAY.storagePrefix}-offline-db`;
const DB_VERSION = 1;
const STORE_CONTENT = 'content';
const STORE_SESSION = 'rehearsalState';
const SESSION_KEY = 'joaquin-session';

const LS_SESSION_KEY = `${PLAY.storagePrefix}-rehearsal-state-v1`;
const LS_SONG_AUDIO_KEY = `${PLAY.storagePrefix}-song-audio-meta-v1`;
const CONTENT_KEY_SONG_AUDIO_META = 'songAudioMeta';

let dbPromise: Promise<IDBDatabase | null> | null = null;
let pendingSessionState: RehearsalSessionState | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleListenersAttached = false;

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!isBrowser() || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CONTENT)) {
          db.createObjectStore(STORE_CONTENT);
        }
        if (!db.objectStoreNames.contains(STORE_SESSION)) {
          db.createObjectStore(STORE_SESSION);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openOfflineDb();
  if (!db) return undefined;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function idbPut<T>(storeName: string, key: string, value: T): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function safeLsGet(key: string): string | null {
  if (!isBrowser()) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLsSet(key: string, value: string): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore Safari Private Mode / quota errors
  }
}

/**
 * Requests durable storage from Safari (15.2+) and Chrome so IndexedDB & Cache Storage
 * are protected from 7-day ITP script-writable storage eviction.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (!isBrowser() || !navigator.storage?.persist) return false;
  try {
    const already = await navigator.storage.persisted?.();
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/**
 * Eagerly stores full song lyrics + timestamps and Pastorela script into IndexedDB,
 * and warms `/offline-bundle.json` when available.
 */
export async function warmOfflineData(): Promise<{
  persistedInIdb: boolean;
}> {
  if (!isBrowser()) {
    return { persistedInIdb: false };
  }

  // 1. Immediately persist compiled-in lyrics & guion so 100% of text is saved even offline
  const wroteLyrics = await idbPut(STORE_CONTENT, 'lyrics', PRIMARY_SONG_LYRICS);
  const wroteGuion = await idbPut(STORE_CONTENT, 'guion', GUION_ITEMS);
  await idbPut(STORE_CONTENT, 'meta', { savedAt: Date.now(), version: 1 });

  // 2. If online (or cached by Service Worker), warm `/offline-bundle.json`
  try {
    const res = await fetch('/offline-bundle.json', { cache: 'no-cache' });
    if (res.ok) {
      const bundle = await res.json();
      if (Array.isArray(bundle?.song?.lyrics)) {
        await idbPut(STORE_CONTENT, 'lyrics', bundle.song.lyrics);
      }
      if (Array.isArray(bundle?.guion?.items)) {
        await idbPut(STORE_CONTENT, 'guion', bundle.guion.items);
      }
    }
  } catch {
    // Offline — compiled & IndexedDB copies are already intact
  }

  return {
    persistedInIdb: wroteLyrics && wroteGuion,
  };
}

export async function loadOfflineContent(): Promise<OfflineContentBundle> {
  const [idbLyrics, idbGuion] = await Promise.all([
    idbGet<TimedLyricLine[]>(STORE_CONTENT, 'lyrics'),
    idbGet<GuionItem[]>(STORE_CONTENT, 'guion'),
  ]);

  return {
    lyrics:
      Array.isArray(idbLyrics) && idbLyrics.length > 0
        ? idbLyrics
        : PRIMARY_SONG_LYRICS,
    guion:
      Array.isArray(idbGuion) && idbGuion.length > 0 ? idbGuion : GUION_ITEMS,
  };
}

function sanitizeSessionState(raw: unknown): RehearsalSessionState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<RehearsalSessionState>;
  const activePane = r.activePane === 'guion' ? 'guion' : 'cancion';
  const normalizedRole =
    typeof r.selectedRole === 'string' && r.selectedRole.trim()
      ? getRoleInfo(r.selectedRole.trim()).id
      : DEFAULT_ROLE_ID;
  return {
    activePane,
    selectedRole: normalizedRole,
    guionGlobalTime:
      typeof r.guionGlobalTime === 'number' && Number.isFinite(r.guionGlobalTime)
        ? Math.max(0, r.guionGlobalTime)
        : 0,
    onlyJoaquinFilter: Boolean(r.onlyJoaquinFilter),
    activeGuionLineIdx:
      typeof r.activeGuionLineIdx === 'number' && Number.isFinite(r.activeGuionLineIdx)
        ? Math.max(0, Math.floor(r.activeGuionLineIdx))
        : 0,
    guionScrollTop:
      typeof r.guionScrollTop === 'number' && Number.isFinite(r.guionScrollTop)
        ? Math.max(0, r.guionScrollTop)
        : 0,
    songCurrentTime:
      typeof r.songCurrentTime === 'number' && Number.isFinite(r.songCurrentTime)
        ? Math.max(0, r.songCurrentTime)
        : 0,
    autoScroll: typeof r.autoScroll === 'boolean' ? r.autoScroll : true,
    guionPlaybackRate:
      typeof r.guionPlaybackRate === 'number' && Number.isFinite(r.guionPlaybackRate) && r.guionPlaybackRate >= 0.5 && r.guionPlaybackRate <= 2
        ? r.guionPlaybackRate
        : DEFAULT_GUION_PLAYBACK_RATE,
    muteJoaquinRole: Boolean(r.muteJoaquinRole),
    skipStageDirections: Boolean(r.skipStageDirections),
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0,
  };
}

export function readRehearsalStateSync(): RehearsalSessionState {
  if (pendingSessionState) return pendingSessionState;
  const raw = safeLsGet(LS_SESSION_KEY);
  if (raw) {
    try {
      const parsed = sanitizeSessionState(JSON.parse(raw));
      if (parsed) {
        pendingSessionState = parsed;
        return parsed;
      }
    } catch {
      // Ignore malformed JSON
    }
  }
  return { ...DEFAULT_REHEARSAL_STATE };
}

export async function loadRehearsalState(): Promise<RehearsalSessionState> {
  const lsState = readRehearsalStateSync();
  const idbRaw = await idbGet<RehearsalSessionState>(STORE_SESSION, SESSION_KEY);
  const idbState = sanitizeSessionState(idbRaw);

  if (idbState && idbState.updatedAt >= lsState.updatedAt) {
    pendingSessionState = idbState;
    safeLsSet(LS_SESSION_KEY, JSON.stringify(idbState));
    return idbState;
  }

  pendingSessionState = lsState;
  return lsState;
}

export function flushRehearsalStateNow(): void {
  if (!isBrowser() || !pendingSessionState) return;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const snapshot: RehearsalSessionState = {
    ...pendingSessionState,
    updatedAt: Date.now(),
  };
  pendingSessionState = snapshot;
  safeLsSet(LS_SESSION_KEY, JSON.stringify(snapshot));
  void idbPut(STORE_SESSION, SESSION_KEY, snapshot);
}

export function saveRehearsalStateDebounced(
  patch: Partial<Omit<RehearsalSessionState, 'updatedAt'>>,
  delayMs = 260
): void {
  if (!isBrowser()) return;
  const base = pendingSessionState ?? readRehearsalStateSync();
  pendingSessionState = {
    ...base,
    ...patch,
    updatedAt: Date.now(),
  };

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    flushRehearsalStateNow();
  }, delayMs);
}

/**
 * Ensures Safari (iOS/macOS) and Chrome flush rehearsal scroll & playback state
 * immediately on app switch, lock-screen, or tab close (`visibilitychange` + `pagehide`).
 */
export function attachLifecyclePersistenceFlush(): void {
  if (!isBrowser() || lifecycleListenersAttached) return;
  lifecycleListenersAttached = true;

  window.addEventListener('pagehide', () => {
    flushRehearsalStateNow();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushRehearsalStateNow();
    }
  });
}

export interface SongAudioOfflineMeta {
  cached: boolean;
  url: string;
  byteSize?: number;
  updatedAt: number;
}

function sanitizeSongAudioOfflineMeta(raw: unknown): SongAudioOfflineMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<SongAudioOfflineMeta>;
  if (typeof r.cached !== 'boolean') return null;
  const byteSize =
    typeof r.byteSize === 'number' && Number.isFinite(r.byteSize) && r.byteSize > 0
      ? r.byteSize
      : undefined;
  return {
    cached: r.cached,
    url: typeof r.url === 'string' && r.url ? r.url : SONG_AUDIO_URL,
    ...(byteSize !== undefined ? { byteSize } : {}),
    updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
  };
}

export async function readSongAudioOfflineMeta(): Promise<SongAudioOfflineMeta | null> {
  if (!isBrowser()) return null;
  const idbMeta = sanitizeSongAudioOfflineMeta(
    await idbGet<SongAudioOfflineMeta>(STORE_CONTENT, CONTENT_KEY_SONG_AUDIO_META)
  );
  if (idbMeta) return idbMeta;

  const lsRaw = safeLsGet(LS_SONG_AUDIO_KEY);
  if (!lsRaw) return null;
  try {
    return sanitizeSongAudioOfflineMeta(JSON.parse(lsRaw));
  } catch {
    return null;
  }
}

export async function writeSongAudioOfflineMeta(meta: SongAudioOfflineMeta): Promise<void> {
  if (!isBrowser()) return;
  const clean: SongAudioOfflineMeta = {
    cached: Boolean(meta.cached),
    url: meta.url || SONG_AUDIO_URL,
    ...(typeof meta.byteSize === 'number' && Number.isFinite(meta.byteSize) && meta.byteSize > 0
      ? { byteSize: meta.byteSize }
      : {}),
    updatedAt: typeof meta.updatedAt === 'number' && Number.isFinite(meta.updatedAt)
      ? meta.updatedAt
      : Date.now(),
  };
  safeLsSet(LS_SONG_AUDIO_KEY, JSON.stringify(clean));
  await idbPut(STORE_CONTENT, CONTENT_KEY_SONG_AUDIO_META, clean);
}

export async function getSongAudioOfflineStatus(): Promise<{
  cached: boolean;
  meta: SongAudioOfflineMeta | null;
}> {
  if (!isBrowser()) {
    return { cached: false, meta: null };
  }
  const [cached, meta] = await Promise.all([
    isSongCachedOffline(),
    readSongAudioOfflineMeta(),
  ]);

  if (cached && !meta?.cached) {
    const nextMeta: SongAudioOfflineMeta = {
      cached: true,
      url: SONG_AUDIO_URL,
      ...(meta?.byteSize !== undefined ? { byteSize: meta.byteSize } : {}),
      updatedAt: Date.now(),
    };
    await writeSongAudioOfflineMeta(nextMeta);
    return { cached: true, meta: nextMeta };
  }

  if (!cached && meta?.cached) {
    const nextMeta: SongAudioOfflineMeta = {
      ...meta,
      cached: false,
      updatedAt: Date.now(),
    };
    await writeSongAudioOfflineMeta(nextMeta);
    return { cached: false, meta: nextMeta };
  }

  return { cached, meta };
}
