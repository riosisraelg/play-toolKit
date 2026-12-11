export const DEFAULT_GUION_PLAYBACK_RATE = 0.85;

export const GUION_SPEED_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0.75, label: '0.75×' },
  { value: 0.85, label: '0.85×' },
  { value: 0.95, label: '0.95×' },
  { value: 1.0, label: '1.0×' },
  { value: 1.15, label: '1.15×' },
];

export interface YouTubeSyncAnchor {
  mediaTime: number;
  perfNow: number;
  lastRawYtTime: number;
}

const MAX_YT_EXTRAPOLATION_SEC = 0.22;
const MAX_YT_JITTER_BACKSTEP_SEC = 0.5;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function applyAudioPlaybackRate(audio: HTMLAudioElement, rate: number): void {
  if (!audio) return;
  const rawRate =
    typeof rate === 'number' && Number.isFinite(rate) && rate > 0
      ? rate
      : DEFAULT_GUION_PLAYBACK_RATE;
  const safeRate = clamp(rawRate, 0.5, 2.0);

  audio.defaultPlaybackRate = safeRate;
  audio.playbackRate = safeRate;
  audio.preservesPitch = true;

  const media = audio as HTMLAudioElement & {
    webkitPreservesPitch?: boolean;
    mozPreservesPitch?: boolean;
  };
  if ('webkitPreservesPitch' in media) {
    media.webkitPreservesPitch = true;
  }
  if ('mozPreservesPitch' in media) {
    media.mozPreservesPitch = true;
  }
}

export function reconcileYouTubeSync(
  anchor: YouTubeSyncAnchor | null,
  rawYtTime: number,
  nowPerf: number,
  isPlaying: boolean
): {
  displayTime: number;
  nextAnchor: YouTubeSyncAnchor;
  driftCorrected: boolean;
} {
  const safeNow = typeof nowPerf === 'number' && Number.isFinite(nowPerf) ? nowPerf : 0;

  if (typeof rawYtTime !== 'number' || !Number.isFinite(rawYtTime)) {
    const held = anchor && Number.isFinite(anchor.mediaTime) ? Math.max(0, anchor.mediaTime) : 0;
    return {
      displayTime: held,
      nextAnchor: anchor ?? {
        mediaTime: held,
        perfNow: safeNow,
        lastRawYtTime: held,
      },
      driftCorrected: false,
    };
  }

  const safeRawYt = Math.max(0, rawYtTime);

  if (!isPlaying) {
    const driftCorrected = anchor ? Math.abs(safeRawYt - anchor.mediaTime) > 0.001 : false;
    return {
      displayTime: safeRawYt,
      nextAnchor: {
        mediaTime: safeRawYt,
        perfNow: safeNow,
        lastRawYtTime: safeRawYt,
      },
      driftCorrected,
    };
  }

  if (!anchor) {
    return {
      displayTime: safeRawYt,
      nextAnchor: {
        mediaTime: safeRawYt,
        perfNow: safeNow,
        lastRawYtTime: safeRawYt,
      },
      driftCorrected: false,
    };
  }

  const dtSec = Math.max(0, (safeNow - anchor.perfNow) / 1000);
  const predicted = anchor.mediaTime + Math.min(MAX_YT_EXTRAPOLATION_SEC, dtSec);

  if (safeRawYt !== anchor.lastRawYtTime) {
    // While playing, a small step BACKWARD is YouTube getCurrentTime() jitter, not a seek:
    // hold the last shown time so the karaoke line never flickers back. Real seeks (bigger
    // jumps) still pass through, and user seeks reset the anchor anyway.
    const backstep = anchor.mediaTime - safeRawYt;
    if (backstep > 0 && backstep <= MAX_YT_JITTER_BACKSTEP_SEC) {
      return {
        displayTime: anchor.mediaTime,
        nextAnchor: {
          mediaTime: anchor.mediaTime,
          perfNow: safeNow,
          lastRawYtTime: safeRawYt,
        },
        driftCorrected: true,
      };
    }
    const driftCorrected =
      safeRawYt < predicted - 0.02 || Math.abs(safeRawYt - predicted) > 0.12;
    return {
      displayTime: safeRawYt,
      nextAnchor: {
        mediaTime: safeRawYt,
        perfNow: safeNow,
        lastRawYtTime: safeRawYt,
      },
      driftCorrected,
    };
  }

  const extrapolated = anchor.mediaTime + Math.min(MAX_YT_EXTRAPOLATION_SEC, dtSec);
  const displayTime = Math.min(extrapolated, safeRawYt + MAX_YT_EXTRAPOLATION_SEC);
  return {
    displayTime,
    nextAnchor: anchor,
    driftCorrected: dtSec > MAX_YT_EXTRAPOLATION_SEC,
  };
}

export function reconcileMediaElementTime(
  audio: HTMLAudioElement,
  currentDisplayedTime: number,
  maxDriftSec = 0.2
): {
  mediaTime: number;
  corrected: boolean;
} {
  if (!audio || typeof audio.currentTime !== 'number' || !Number.isFinite(audio.currentTime)) {
    const fallback =
      typeof currentDisplayedTime === 'number' && Number.isFinite(currentDisplayedTime)
        ? Math.max(0, currentDisplayedTime)
        : 0;
    return { mediaTime: fallback, corrected: false };
  }

  let rawTime = Math.max(0, audio.currentTime);
  if (typeof audio.duration === 'number' && Number.isFinite(audio.duration) && audio.duration > 0) {
    rawTime = Math.min(audio.duration, rawTime);
  }

  const safeMaxDrift =
    typeof maxDriftSec === 'number' && Number.isFinite(maxDriftSec) && maxDriftSec >= 0
      ? maxDriftSec
      : 0.2;

  if (typeof currentDisplayedTime !== 'number' || !Number.isFinite(currentDisplayedTime)) {
    return { mediaTime: rawTime, corrected: true };
  }

  const drift = Math.abs(rawTime - currentDisplayedTime);
  return {
    mediaTime: rawTime,
    corrected: drift > safeMaxDrift,
  };
}

export function attachMediaSyncListeners(
  audio: HTMLAudioElement,
  onReconcile: (time: number, reason: string) => void
): () => void {
  if (!audio || typeof audio.addEventListener !== 'function' || typeof onReconcile !== 'function') {
    return () => {};
  }

  const readSafeTime = (): number => {
    const t = audio.currentTime;
    if (typeof t !== 'number' || !Number.isFinite(t)) return 0;
    const clamped = Math.max(0, t);
    if (typeof audio.duration === 'number' && Number.isFinite(audio.duration) && audio.duration > 0) {
      return Math.min(audio.duration, clamped);
    }
    return clamped;
  };

  const events = [
    'timeupdate',
    'seeking',
    'seeked',
    'waiting',
    'stalled',
    'playing',
    'pause',
    'ratechange',
    'loadedmetadata',
  ];

  const handlers: Array<{ event: string; fn: () => void }> = [];
  for (let i = 0; i < events.length; i++) {
    const eventName = events[i];
    const fn = () => {
      onReconcile(readSafeTime(), eventName);
    };
    audio.addEventListener(eventName, fn);
    handlers.push({ event: eventName, fn });
  }

  let visibilityFn: (() => void) | null = null;
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    visibilityFn = () => {
      if (document.visibilityState !== 'hidden') {
        onReconcile(readSafeTime(), 'visibilitychange');
      }
    };
    document.addEventListener('visibilitychange', visibilityFn);
  }

  let cleanedUp = false;
  return () => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (let i = 0; i < handlers.length; i++) {
      const h = handlers[i];
      if (typeof audio.removeEventListener === 'function') {
        audio.removeEventListener(h.event, h.fn);
      }
    }
    if (
      visibilityFn &&
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', visibilityFn);
    }
  };
}
