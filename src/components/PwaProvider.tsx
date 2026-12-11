'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  SONG_AUDIO_URL,
  downloadSongForOffline,
  ensureAllPrimaryAudioCached,
  isFullGuionCachedOffline,
} from '../utils/guionTtsEngine';
import {
  attachLifecyclePersistenceFlush,
  getSongAudioOfflineStatus,
  requestPersistentStorage,
  warmOfflineData,
  writeSongAudioOfflineMeta,
} from '../utils/offlineStore';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export type InstallHintPlatform =
  | 'prompt'
  | 'ios-safari'
  | 'macos-safari'
  | 'installed'
  | 'none';

export interface PwaContextValue {
  isOnline: boolean;
  offlineReady: boolean;
  storagePersisted: boolean;
  isStandalone: boolean;
  canInstallPrompt: boolean;
  installHintPlatform: InstallHintPlatform;
  triggerInstallPrompt: () => Promise<boolean>;
  songAudioCached: boolean;
  guionAudioCached: boolean;
  allLocalAudioReady: boolean;
  localAudioProgress: number | null;
  ensureLocalAudioNow: () => Promise<boolean>;
  songDownloadProgress: number | null;
  refreshSongAudioStatus: () => Promise<boolean>;
  downloadSongAudioOffline: () => Promise<boolean>;
}

const PwaContext = createContext<PwaContextValue>({
  isOnline: true,
  offlineReady: false,
  storagePersisted: false,
  isStandalone: false,
  canInstallPrompt: false,
  installHintPlatform: 'none',
  triggerInstallPrompt: async () => false,
  songAudioCached: false,
  guionAudioCached: false,
  allLocalAudioReady: false,
  localAudioProgress: null,
  ensureLocalAudioNow: async () => false,
  songDownloadProgress: null,
  refreshSongAudioStatus: async () => false,
  downloadSongAudioOffline: async () => false,
});

export function usePwa(): PwaContextValue {
  return useContext(PwaContext);
}

function detectApplePlatform(): 'ios-safari' | 'macos-safari' | 'none' {
  if (typeof window === 'undefined') return 'none';
  const ua = window.navigator.userAgent || '';
  const isTouchMac =
    window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || isTouchMac;

  if (isIOS) {
    return 'ios-safari';
  }

  const isMacSafari =
    /Macintosh/.test(ua) &&
    /Safari/.test(ua) &&
    !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua);

  if (isMacSafari) {
    return 'macos-safari';
  }

  return 'none';
}

function checkStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMq = window.matchMedia?.('(display-mode: standalone)').matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone
  );
  return Boolean(standaloneMq || iosStandalone);
}

export default function PwaProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [offlineReady, setOfflineReady] = useState<boolean>(false);
  const [storagePersisted, setStoragePersisted] = useState<boolean>(false);
  const [isStandalone, setIsStandalone] = useState<boolean>(false);
  const [canInstallPrompt, setCanInstallPrompt] = useState<boolean>(false);
  const [applePlatform, setApplePlatform] = useState<'ios-safari' | 'macos-safari' | 'none'>(
    'none'
  );
  const [songAudioCached, setSongAudioCached] = useState<boolean>(false);
  const [guionAudioCached, setGuionAudioCached] = useState<boolean>(false);
  const [localAudioProgress, setLocalAudioProgress] = useState<number | null>(null);
  const [songDownloadProgress, setSongDownloadProgress] = useState<number | null>(null);

  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const songDownloadInFlightRef = useRef<Promise<boolean> | null>(null);
  const localAudioInFlightRef = useRef<Promise<boolean> | null>(null);

  const refreshSongAudioStatus = useCallback(async (): Promise<boolean> => {
    try {
      const [status, guionCachedNow] = await Promise.all([
        getSongAudioOfflineStatus(),
        isFullGuionCachedOffline(),
      ]);
      setSongAudioCached(status.cached);
      setGuionAudioCached(guionCachedNow);
      return status.cached;
    } catch {
      return false;
    }
  }, []);

  const ensureLocalAudioNow = useCallback(async (): Promise<boolean> => {
    if (localAudioInFlightRef.current) {
      return localAudioInFlightRef.current;
    }
    const job = (async () => {
      try {
        setLocalAudioProgress(0);
        const { songCached, guionCached } = await ensureAllPrimaryAudioCached((loaded, total) => {
          setLocalAudioProgress(total > 0 ? Math.min(1, Math.max(0, loaded / total)) : 0);
        });
        if (songCached) {
          await writeSongAudioOfflineMeta({
            cached: true,
            url: SONG_AUDIO_URL,
            updatedAt: Date.now(),
          });
        }
        setSongAudioCached(songCached);
        setGuionAudioCached(guionCached);
        if (typeof window !== 'undefined' && (songCached || guionCached)) {
          window.dispatchEvent(
            new CustomEvent('play-local-audio-ready', {
              detail: { songCached, guionCached },
            })
          );
        }
        return songCached && guionCached;
      } catch {
        return false;
      } finally {
        setLocalAudioProgress(null);
        localAudioInFlightRef.current = null;
      }
    })();
    localAudioInFlightRef.current = job;
    return job;
  }, []);

  const downloadSongAudioOffline = useCallback(async (): Promise<boolean> => {
    if (songDownloadInFlightRef.current) {
      return songDownloadInFlightRef.current;
    }

    const task = (async () => {
      let lastLoadedBytes = 0;
      setSongDownloadProgress(0);
      try {
        const ok = await downloadSongForOffline((loaded, total) => {
          lastLoadedBytes = loaded;
          setSongDownloadProgress(total > 0 ? Math.min(1, Math.max(0, loaded / total)) : 0);
        });
        if (ok) {
          await writeSongAudioOfflineMeta({
            cached: true,
            url: SONG_AUDIO_URL,
            byteSize: lastLoadedBytes > 0 ? lastLoadedBytes : undefined,
            updatedAt: Date.now(),
          });
          setSongAudioCached(true);
          return true;
        }
        return await refreshSongAudioStatus();
      } catch {
        return await refreshSongAudioStatus();
      } finally {
        setSongDownloadProgress(null);
        songDownloadInFlightRef.current = null;
      }
    })();

    songDownloadInFlightRef.current = task;
    return task;
  }, [refreshSongAudioStatus]);

  useEffect(() => {
    setIsOnline(window.navigator.onLine);
    setIsStandalone(checkStandaloneMode());
    setApplePlatform(detectApplePlatform());
    attachLifecyclePersistenceFlush();

    const handleOnline = () => {
      setIsOnline(true);
      void refreshSongAudioStatus();
    };
    const handleOffline = () => {
      setIsOnline(false);
      void refreshSongAudioStatus();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const displayMq = window.matchMedia?.('(display-mode: standalone)');
    const handleDisplayChange = () => setIsStandalone(checkStandaloneMode());
    displayMq?.addEventListener?.('change', handleDisplayChange);

    // Chrome / Edge / Android native PWA install prompt
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      deferredPromptRef.current = e as BeforeInstallPromptEvent;
      setCanInstallPrompt(true);
    };

    const handleAppInstalled = () => {
      deferredPromptRef.current = null;
      setCanInstallPrompt(false);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    // 1. Request persistent storage & warm IndexedDB copy of Song + Guion
    let active = true;
    (async () => {
      const persisted = await requestPersistentStorage();
      if (active) setStoragePersisted(persisted);

      await warmOfflineData();
      if (active) {
        setOfflineReady(true);
      }

      const songCached = await refreshSongAudioStatus();
      if (active) {
        setSongAudioCached(songCached);
      }
    })();

    // 2. Register Service Worker for full offline asset & HTML shell caching
    //    with Safari PWA instant auto-update (`updateViaCache: 'none'` + `controllerchange` reload)
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'SW_OFFLINE_READY') {
        setOfflineReady(true);
        void refreshSongAudioStatus();
      }
    };

    let swReg: ServiceWorkerRegistration | null = null;
    let refreshingForSwUpdate = false;
    const hadInitialController =
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      Boolean(navigator.serviceWorker.controller);

    const onControllerChange = () => {
      if (!hadInitialController || refreshingForSwUpdate) return;
      refreshingForSwUpdate = true;
      window.location.reload();
    };

    const checkForSwUpdate = () => {
      if (!window.navigator.onLine || !swReg) return;
      swReg.update().catch(() => {});
    };

    const onVisibilityUpdate = () => {
      if (document.visibilityState === 'visible') {
        checkForSwUpdate();
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
      document.addEventListener('visibilitychange', onVisibilityUpdate);
      window.addEventListener('pageshow', checkForSwUpdate);
      window.addEventListener('online', checkForSwUpdate);

      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then((reg) => {
          swReg = reg;
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
          if (reg.active) {
            setOfflineReady(true);
            reg.active.postMessage({ type: 'PING_STATUS' });
          }
          // Immediately check for newer deploy on app launch (fixes Safari PWA stuck cache)
          if (window.navigator.onLine) {
            reg.update().catch(() => {});
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                installing.postMessage({ type: 'SKIP_WAITING' });
              }
              if (installing.state === 'activated') {
                setOfflineReady(true);
              }
            });
          });
        })
        .catch(() => {
          // Even if SW fails (e.g. restricted iframe), IndexedDB data remains ready
        });
    }

    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      displayMq?.removeEventListener?.('change', handleDisplayChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
        document.removeEventListener('visibilitychange', onVisibilityUpdate);
        window.removeEventListener('pageshow', checkForSwUpdate);
        window.removeEventListener('online', checkForSwUpdate);
      }
    };
  }, [refreshSongAudioStatus]);

  // 3. Auto-download Song MP3 + Full Guion MP3 into local Cache Storage immediately when online (zero streaming!)
  useEffect(() => {
    if (!isOnline) return;
    if (songAudioCached && guionAudioCached) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || !window.navigator.onLine) return;
      void ensureLocalAudioNow();
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOnline, songAudioCached, guionAudioCached, ensureLocalAudioNow]);

  const triggerInstallPrompt = useCallback(async (): Promise<boolean> => {
    const promptEvent = deferredPromptRef.current;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        deferredPromptRef.current = null;
        setCanInstallPrompt(false);
        return true;
      }
    } catch {
      // Prompt dismissed or already used
    }
    return false;
  }, []);

  const installHintPlatform: InstallHintPlatform = useMemo(() => {
    if (isStandalone) return 'installed';
    if (canInstallPrompt) return 'prompt';
    if (applePlatform !== 'none') return applePlatform;
    return 'none';
  }, [applePlatform, canInstallPrompt, isStandalone]);

  const allLocalAudioReady = songAudioCached && guionAudioCached;

  const value = useMemo<PwaContextValue>(
    () => ({
      isOnline,
      offlineReady,
      storagePersisted,
      isStandalone,
      canInstallPrompt,
      installHintPlatform,
      triggerInstallPrompt,
      songAudioCached,
      guionAudioCached,
      allLocalAudioReady,
      localAudioProgress,
      ensureLocalAudioNow,
      songDownloadProgress,
      refreshSongAudioStatus,
      downloadSongAudioOffline,
    }),
    [
      allLocalAudioReady,
      canInstallPrompt,
      downloadSongAudioOffline,
      ensureLocalAudioNow,
      guionAudioCached,
      installHintPlatform,
      isOnline,
      isStandalone,
      localAudioProgress,
      offlineReady,
      refreshSongAudioStatus,
      songAudioCached,
      songDownloadProgress,
      storagePersisted,
      triggerInstallPrompt,
    ]
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}
