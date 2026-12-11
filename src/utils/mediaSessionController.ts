export interface MediaSessionSyncInput {
  kind: 'guion' | 'cancion';
  title: string;
  artist: string;
  album: string;
  isPlaying: boolean;
  duration: number;
  position: number;
  playbackRate: number;
}

/**
 * No ±seconds skip on purpose: iOS Safari shows ⏪15 / 15⏩ for `seekbackward`/`seekforward`
 * and fires them unexpectedly when the screen turns off, jumping playback ±15 s.
 * Instead ⏮ / ⏭ (`previoustrack` / `nexttrack`) step to the previous / next line.
 */
export interface MediaSessionHandlers {
  onPlay: () => void;
  onPause: () => void;
  onSeekTo: (timeSec: number) => void;
  onPreviousTrack?: () => void;
  onNextTrack?: () => void;
}

function safeSetHandler(
  ms: MediaSession,
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
): void {
  try {
    ms.setActionHandler(action, handler);
  } catch {
    // Action unsupported on older browser versions
  }
}

/**
 * Returns 0 when media has finished (or is within 0.2s of its end) so tapping Play
 * on iPhone Lock Screen, Control Center, or in-app restarts cleanly from 0:00.
 */
export function computeRestartOrResumeTime(
  currentTime: number,
  duration: number,
  ended = false
): number {
  if (ended) return 0;
  const safePos = typeof currentTime === 'number' && Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    if (safePos >= duration - 0.2) {
      return 0;
    }
    return Math.min(duration, safePos);
  }
  return safePos;
}

const lastMetadataKeyBySession = new WeakMap<MediaSession, string>();

function resolveArtworkSrc(relPath: string): string {
  if (typeof window !== 'undefined' && window.location && /^https?:$/.test(window.location.protocol)) {
    try {
      return new URL(relPath, window.location.origin).href;
    } catch {
      return relPath;
    }
  }
  return relPath;
}

/**
 * Declares iOS 16.4+ Safari / Standalone PWA Audio Session as `'playback'`
 * so iOS keeps `<audio>` alive on Lock Screen and ignores the physical Silent switch.
 */
export function ensurePlaybackAudioSession(
  navOverride?: { audioSession?: { type: string } }
): boolean {
  const nav =
    navOverride ??
    (typeof navigator !== 'undefined'
      ? (navigator as Navigator & { audioSession?: { type: string } })
      : undefined);
  const session = nav?.audioSession;
  if (!session) return false;
  try {
    if (session.type !== 'playback') {
      session.type = 'playback';
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Lightweight position-only update for `navigator.mediaSession.setPositionState`
 * without recreating `MediaMetadata` or re-registering action handlers.
 */
export function updateMediaSessionPosition(
  duration: number,
  position: number,
  playbackRate: number,
  navOverride?: { mediaSession?: MediaSession }
): void {
  const nav =
    navOverride ??
    (typeof navigator !== 'undefined' ? (navigator as Navigator) : undefined);
  const ms = nav?.mediaSession;
  if (
    !ms ||
    typeof ms.setPositionState !== 'function' ||
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return;
  }
  const safeRate =
    typeof playbackRate === 'number' && Number.isFinite(playbackRate) && playbackRate > 0
      ? playbackRate
      : 1;
  const rawPos =
    typeof position === 'number' && Number.isFinite(position) ? position : 0;
  const clampedPosition = Math.max(0, Math.min(duration, rawPos));
  try {
    ms.setPositionState({
      duration,
      playbackRate: safeRate,
      position: clampedPosition,
    });
  } catch {
    // WebKit can reject transient NaN/Infinity; safe ignore
  }
}

/**
 * Synchronizes iOS / Android / macOS system Lock Screen & Control Center (`navigator.mediaSession`)
 * with either the full-length guion or the primary song.
 */
export function syncSystemMediaSession(
  input: MediaSessionSyncInput,
  handlers: MediaSessionHandlers,
  navOverride?: { mediaSession?: MediaSession }
): void {
  const nav =
    navOverride ??
    (typeof navigator !== 'undefined' ? (navigator as Navigator) : undefined);
  const ms = nav?.mediaSession;
  if (!ms) return;

  if (input.isPlaying) {
    ensurePlaybackAudioSession();
  }

  try {
    if (typeof MediaMetadata !== 'undefined') {
      const metaKey = `${input.kind}|${input.title}|${input.artist}|${input.album}`;
      if (!ms.metadata || lastMetadataKeyBySession.get(ms) !== metaKey) {
        ms.metadata = new MediaMetadata({
          title: input.title,
          artist: input.artist,
          album: input.album,
          artwork: [
            { src: resolveArtworkSrc('/icons/icon-192.png'), sizes: '192x192', type: 'image/png' },
            { src: resolveArtworkSrc('/icons/icon-512.png'), sizes: '512x512', type: 'image/png' },
            { src: resolveArtworkSrc('/apple-touch-icon.png'), sizes: '180x180', type: 'image/png' },
          ],
        });
        lastMetadataKeyBySession.set(ms, metaKey);
      }
    }
  } catch {
    // Ignore MediaMetadata errors in headless environments
  }

  try {
    ms.playbackState = input.isPlaying ? 'playing' : 'paused';
  } catch {}

  safeSetHandler(ms, 'play', () => {
    handlers.onPlay();
  });

  safeSetHandler(ms, 'pause', () => {
    handlers.onPause();
  });

  safeSetHandler(ms, 'seekto', (details) => {
    if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
      handlers.onSeekTo(Math.max(0, details.seekTime));
    }
  });

  // Explicitly clear the ±15 s skip so iOS shows ⏮ / ⏭ (line navigation) instead
  safeSetHandler(ms, 'seekbackward', null);
  safeSetHandler(ms, 'seekforward', null);

  safeSetHandler(
    ms,
    'previoustrack',
    handlers.onPreviousTrack ? () => handlers.onPreviousTrack!() : null
  );

  safeSetHandler(
    ms,
    'nexttrack',
    handlers.onNextTrack ? () => handlers.onNextTrack!() : null
  );

  updateMediaSessionPosition(input.duration, input.position, input.playbackRate, navOverride);
}
