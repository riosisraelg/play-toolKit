'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PRIMARY_SONG,
  PRIMARY_SONG_LYRICS,
  SONG_DURATION_SECONDS,
  TimedLyricLine,
  WordAnimState,
  YOUTUBE_VIDEO_ID,
  computeWordAnimState,
  formatTimestamp,
} from '../data/songData';
import { GUION_ITEMS, GuionItem } from '../data/guionData';
import { PLAY } from '../data/playConfig';
import {
  GUION_TTS_MANIFEST,
  GuionTtsScene,
  GuionTtsSegment,
} from '../data/guionTtsManifest';
import {
  FULL_GUION_AUDIO_URL,
  SONG_AUDIO_URL,
  TtsEngineMode,
  computeGuionWordState,
  countCachedScenes,
  downloadAllScenesForOffline,
  findSegmentAtSceneTime,
  isFullGuionCachedOffline,
  resolvePlayableAudioUrl,
  selectBestNativeSpanishVoice,
} from '../utils/guionTtsEngine';
import {
  DEFAULT_ROLE_ID,
  GUION_ROLES,
  doesItemInvolveRole,
  doesSpeakerMatchRole,
  doesStageTextMentionRole,
  getRoleInfo,
  shouldMuteSegmentForRole,
} from '../utils/guionRoles';
import {
  computeRestartOrResumeTime,
  ensurePlaybackAudioSession,
  syncSystemMediaSession,
  updateMediaSessionPosition,
} from '../utils/mediaSessionController';
import {
  EPUB_FILENAME,
  EPUB_PUBLIC_PATH,
  triggerEpubDownload,
} from '../utils/epubGenerator';
import {
  YouTubeSyncAnchor,
  DEFAULT_GUION_PLAYBACK_RATE,
  attachMediaSyncListeners,
  reconcileMediaElementTime,
  reconcileYouTubeSync,
} from '../utils/playbackSync';
import {
  buildAllTimelineSegments,
  buildGuionTimelineModel,
  findSegmentIndexAtTime,
  globalTimeToScenePosition,
  triggerTimelineHaptic,
  type GuionTimelineModel,
  type TimelineAllSegment,
} from '../utils/guionTimeline';
import GuionTimeline from './GuionTimeline';
import { usePwa } from './PwaProvider';
import {
  loadRehearsalState,
  saveRehearsalStateDebounced,
} from '../utils/offlineStore';

const NEURAL_VOICE_COUNT = new Set(
  Object.values(GUION_TTS_MANIFEST.voices ?? {}).map((voice) => voice[0])
).size;

const IDLE_UPCOMING_WORD_ANIM: WordAnimState = {
  status: 'upcoming',
  fillPct: 0,
  scale: 1,
  liftPx: 0,
  glow: 0,
  isHoldingSustain: false,
};

const IDLE_SUNG_WORD_ANIM: WordAnimState = {
  status: 'sung',
  fillPct: 100,
  scale: 1,
  liftPx: 0,
  glow: 0,
  isHoldingSustain: false,
};

const IDLE_UPCOMING_WORD_STYLE = {
  '--word-fill': '0.0%',
  '--word-scale': '1.000',
  '--word-lift': '0.00px',
  '--word-glow': '0.00',
} as React.CSSProperties;

const IDLE_SUNG_WORD_STYLE = {
  '--word-fill': '100.0%',
  '--word-scale': '1.000',
  '--word-lift': '0.00px',
  '--word-glow': '0.00',
} as React.CSSProperties;

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementId: string | HTMLElement,
        options: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
            onError?: (event: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
    };
    onYouTubeIframeAPIReady?: () => void;
    __setKaraokeTestTime?: (t: number | null) => void;
    __setGuionTestState?: (
      state: {
        sceneIndex?: number;
        sceneTime?: number;
        globalTime?: number;
        selectedRole?: string;
        muteRole?: boolean;
      } | null
    ) => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

export type ActivePane = 'cancion' | 'guion';
type CancionSourceMode = 'youtube' | 'mp3' | 'clock';

interface AppleMusicLyricsProps {
  initialPane?: ActivePane;
  autoPlayCancionSeq?: number;
  onClose: () => void;
  onSelectedRoleChange?: (roleId: string) => void;
}

interface PaletteDef {
  hues: number[];
  sat: [number, number];
  light: [number, number];
}

const NIGHT_PALETTES: PaletteDef[] = [
  { hues: [182, 199, 171], sat: [30, 45], light: [13, 22] },
  { hues: [179, 207, 150], sat: [30, 45], light: [13, 22] },
  { hues: [205, 227, 192], sat: [30, 45], light: [13, 22] },
  { hues: [43, 63, 20], sat: [28, 42], light: [13, 21] },
  { hues: [35, 56, 20], sat: [28, 42], light: [13, 21] },
  { hues: [193, 217, 176], sat: [30, 45], light: [13, 22] },
  { hues: [206, 223, 185], sat: [30, 45], light: [13, 22] },
  { hues: [29, 48, 14], sat: [28, 42], light: [13, 21] },
];

function generateGradientColors(): string[] {
  const palette = NIGHT_PALETTES[Math.floor(Math.random() * NIGHT_PALETTES.length)];
  return palette.hues.map((h) => {
    const s = palette.sat[0] + Math.random() * (palette.sat[1] - palette.sat[0]);
    const l = palette.light[0] + Math.random() * (palette.light[1] - palette.light[0]);
    const jitteredH = (h + Math.floor(Math.random() * 10 - 5) + 360) % 360;
    return `hsl(${jitteredH}, ${Math.round(s)}%, ${Math.round(l)}%)`;
  });
}

// ── Minimalist SF-Style Linear SVG Icons ──
const IconMusicNote = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </svg>
);

const IconScriptLines = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <line x1="4" y1="7" x2="20" y2="7" />
    <line x1="4" y1="12" x2="16" y2="12" />
    <line x1="4" y1="17" x2="18" y2="17" />
  </svg>
);

const IconChevronLeft = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="15 18 9 12 15 6" />
  </svg>
);

const IconChevronRight = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="9 18 15 12 9 6" />
  </svg>
);

const IconClose = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

const IconPlay = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
    <polygon points="6 4 20 12 6 20 6 4" />
  </svg>
);

const IconPause = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
    <rect x="6" y="4" width="4" height="16" rx="1" />
    <rect x="14" y="4" width="4" height="16" rx="1" />
  </svg>
);

const IconAutoScroll = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <line x1="4" y1="6" x2="15" y2="6" opacity="0.5" />
    <line x1="4" y1="12" x2="20" y2="12" />
    <line x1="4" y1="18" x2="13" y2="18" opacity="0.5" />
    <polyline points="17 16 19.5 18.5 22 16" />
  </svg>
);

const IconVideoPip = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="4" width="20" height="16" rx="3" />
    <rect x="12" y="11" width="8" height="6" rx="1.5" fill="currentColor" />
  </svg>
);

const IconDownload = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

interface ReadingAnchor {
  idx: number;
  progressWithinEl: number;
  viewportFrac: number;
  atTop: boolean;
}

function captureReadingAnchor(
  container: HTMLElement | null,
  attrName: string,
  viewportFrac = 0.28
): ReadingAnchor | null {
  if (!container) return null;
  if (container.scrollTop <= 4) {
    return { idx: 0, progressWithinEl: 0, viewportFrac, atTop: true };
  }
  const nodes = container.querySelectorAll<HTMLElement>(`[${attrName}]`);
  if (nodes.length === 0) return null;

  const anchorY = container.scrollTop + container.clientHeight * viewportFrac;
  let lo = 0;
  let hi = nodes.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid].offsetTop <= anchorY) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const el = nodes[best];
  const idx = Number(el.getAttribute(attrName));
  if (Number.isNaN(idx)) return null;
  const h = Math.max(1, el.offsetHeight);
  const progressWithinEl = Math.max(0, Math.min(1, (anchorY - el.offsetTop) / h));
  return { idx, progressWithinEl, viewportFrac, atTop: false };
}

function restoreReadingAnchor(
  container: HTMLElement | null,
  attrName: string,
  anchor: ReadingAnchor | null,
  lastScrollTopRef: React.MutableRefObject<number>
): boolean {
  if (!container || !anchor) return false;
  const prevBehavior = container.style.scrollBehavior;
  container.style.scrollBehavior = 'auto';
  try {
    if (anchor.atTop) {
      container.scrollTop = 0;
      lastScrollTopRef.current = 0;
      return true;
    }
    const el = container.querySelector<HTMLElement>(`[${attrName}="${anchor.idx}"]`);
    if (!el) return false;
    const rawTarget =
      el.offsetTop +
      el.offsetHeight * anchor.progressWithinEl -
      container.clientHeight * anchor.viewportFrac;
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const clamped = Math.max(0, Math.min(maxScroll, rawTarget));
    container.scrollTop = clamped;
    lastScrollTopRef.current = clamped;
    return true;
  } finally {
    container.style.scrollBehavior = prevBehavior;
  }
}

interface SongLyricRowProps {
  line: TimedLyricLine;
  idx: number;
  isActive: boolean;
  isPast: boolean;
  activeCurrentTime: number;
  onSeekToLine: (
    line: TimedLyricLine,
    idx: number,
    e: React.MouseEvent | React.KeyboardEvent
  ) => void;
}

const SongLyricRow = React.memo(function SongLyricRow({
  line,
  idx,
  isActive,
  isPast,
  activeCurrentTime,
  onSeekToLine,
}: SongLyricRowProps) {
  const lineDuration = Math.max(0.5, line.endTime - line.time);
  const lineProgress = isActive
    ? Math.min(100, Math.max(0, ((activeCurrentTime - line.time) / lineDuration) * 100))
    : isPast
    ? 100
    : 0;

  let lineClass = 'lyric-line timed-lyric-line';
  if (isActive) lineClass += ' active';
  else if (isPast) lineClass += ' sung';
  if (line.isChorus) lineClass += ' chorus-line';
  if (line.isInstrumental) lineClass += ' instrumental-line';

  return (
    <React.Fragment>
      {line.section && <div className="lyric-section-title">{line.section}</div>}
      <div data-lyric-idx={idx} className={lineClass}>
        <span className={`timestamp-whisper ${isActive ? 'active' : ''}`}>
          {formatTimestamp(line.time)}
        </span>
        <p className="lyric-line-text">
          <span
            className="lyric-clickable-text"
            role="button"
            tabIndex={0}
            onClick={(e) => onSeekToLine(line, idx, e)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSeekToLine(line, idx, e);
              }
            }}
            title={`Saltar a ${formatTimestamp(line.time)}`}
          >
            {line.words && !line.isInstrumental
              ? line.words.map((word, wIdx) => {
                  const anim = isActive
                    ? computeWordAnimState(word, activeCurrentTime)
                    : isPast
                    ? IDLE_SUNG_WORD_ANIM
                    : IDLE_UPCOMING_WORD_ANIM;

                  const wordStyle = isActive
                    ? ({
                        '--word-fill': `${anim.fillPct.toFixed(1)}%`,
                        '--word-scale': anim.scale.toFixed(3),
                        '--word-lift': `${anim.liftPx.toFixed(2)}px`,
                        '--word-glow': anim.glow.toFixed(2),
                      } as React.CSSProperties)
                    : isPast
                    ? IDLE_SUNG_WORD_STYLE
                    : IDLE_UPCOMING_WORD_STYLE;

                  return (
                    <React.Fragment key={wIdx}>
                      <span
                        className={`karaoke-word status-${anim.status}${
                          word.sustained ? ' is-sustained' : ''
                        }${anim.isHoldingSustain ? ' is-holding' : ''}`}
                        data-word-idx={wIdx}
                        data-word-status={anim.status}
                        data-sustained={word.sustained ? 'true' : 'false'}
                        data-holding={anim.isHoldingSustain ? 'true' : 'false'}
                        data-fill={Math.round(anim.fillPct)}
                        style={wordStyle}
                      >
                        {word.text}
                      </span>
                      {wIdx < line.words!.length - 1 ? ' ' : null}
                    </React.Fragment>
                  );
                })
              : line.text}
          </span>
        </p>
        {isActive && (
          <div className="lyric-line-progress-track">
            <div
              className="lyric-line-progress-fill"
              style={{ width: `${lineProgress}%` }}
            />
          </div>
        )}
      </div>
    </React.Fragment>
  );
});

interface GuionRowProps {
  item: GuionItem;
  idx: number;
  mappedSeg: { sceneIndex: number; segment: GuionTtsSegment } | undefined;
  isSelectedRoleLine: boolean;
  mentionsSelectedRole: boolean;
  isSongCue: boolean;
  isCurrentActive: boolean;
  isPlayingMutedSelf: boolean;
  activeSceneMatches: boolean;
  activeSceneTime: number;
  onCueTextClick: (
    idx: number,
    mappedSeg: { sceneIndex: number; segment: GuionTtsSegment } | undefined,
    e: React.MouseEvent | React.KeyboardEvent
  ) => void;
  onJumpToSong: (e: React.MouseEvent) => void;
}

const GuionRow = React.memo(function GuionRow({
  item,
  idx,
  mappedSeg,
  isSelectedRoleLine,
  mentionsSelectedRole,
  isSongCue,
  isCurrentActive,
  isPlayingMutedSelf,
  activeSceneMatches,
  activeSceneTime,
  onCueTextClick,
  onJumpToSong,
}: GuionRowProps) {
  if (item.type === 'section') {
    return (
      <div data-guion-idx={idx} className="lyric-section-title guion-scene-divider">
        {item.title}
      </div>
    );
  }

  if (item.type === 'narrator_heading') {
    return (
      <div data-guion-idx={idx} className="guion-speaker-tag">
        {item.text}
      </div>
    );
  }

  if (item.type === 'fin') {
    return (
      <div data-guion-idx={idx} className="guion-fin-banner">
        <span>✠</span>
        <h3>FIN</h3>
      </div>
    );
  }

  const renderSyncedWords = (fallbackText: string) => {
    if (
      !isCurrentActive ||
      !mappedSeg ||
      !activeSceneMatches ||
      !mappedSeg.segment.words.length
    ) {
      return fallbackText;
    }
    return mappedSeg.segment.words.map((w, wIdx) => {
      const st = computeGuionWordState(w.start, w.end, activeSceneTime);
      return (
        <React.Fragment key={wIdx}>
          <span
            className={`guion-karaoke-word status-${st.status}`}
            data-guion-word-idx={wIdx}
            data-word-status={st.status}
            data-fill={Math.round(st.fillPct)}
            style={
              {
                '--word-fill': `${st.fillPct.toFixed(1)}%`,
                '--word-scale': st.scale.toFixed(3),
              } as React.CSSProperties
            }
          >
            {w.text}
          </span>
          {wIdx < mappedSeg.segment.words.length - 1 ? ' ' : null}
        </React.Fragment>
      );
    });
  };

  const handleTextClick = (e: React.MouseEvent) => {
    onCueTextClick(idx, mappedSeg, e);
  };

  const handleTextKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onCueTextClick(idx, mappedSeg, e);
    }
  };

  if (item.type === 'poem') {
    return (
      <div
        data-guion-idx={idx}
        className={`guion-poem-block ${isSelectedRoleLine ? 'joaquin-highlight' : ''} ${
          isCurrentActive ? 'active' : ''
        }`}
      >
        {item.speaker && item.speaker !== 'NARRADOR' && (
          <div className={`guion-speaker-tag ${isSelectedRoleLine ? 'joaquin' : ''}`}>
            {item.speaker}
            {isPlayingMutedSelf ? ' · (Tu turno en voz alta)' : ''}
          </div>
        )}
        {isCurrentActive && mappedSeg ? (
          <p className="guion-poem-verse">
            <span
              className="guion-clickable-text"
              role="button"
              tabIndex={0}
              onClick={handleTextClick}
              onKeyDown={handleTextKeyDown}
            >
              {renderSyncedWords((item.lines || []).join(' '))}
            </span>
          </p>
        ) : (
          item.lines?.map((vLine, vIdx) => (
            <p key={vIdx} className="guion-poem-verse">
              <span
                className="guion-clickable-text"
                role="button"
                tabIndex={0}
                onClick={handleTextClick}
                onKeyDown={handleTextKeyDown}
              >
                {vLine}
              </span>
            </p>
          ))
        )}
      </div>
    );
  }

  if (item.type === 'stage') {
    return (
      <div
        data-guion-idx={idx}
        className={`guion-stage-direction ${mentionsSelectedRole ? 'mentions-joaquin' : ''} ${
          isCurrentActive ? 'active' : ''
        }`}
      >
        <p>
          <span
            className="guion-clickable-text"
            role="button"
            tabIndex={0}
            onClick={handleTextClick}
            onKeyDown={handleTextKeyDown}
          >
            {renderSyncedWords(item.text || '')}
          </span>
        </p>
        {isSongCue && (
          <button
            type="button"
            className="cue-jump-to-song-btn"
            onClick={onJumpToSong}
          >
            <IconMusicNote />
            <span>Cantar «{PRIMARY_SONG.title}» →</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      data-guion-idx={idx}
      className={`guion-dialogue-row ${
        isSelectedRoleLine ? 'joaquin-highlight' : 'other-character'
      } ${isCurrentActive ? 'active' : ''}`}
    >
      {!item.isContinuation && item.speaker && (
        <span className={`guion-speaker-label ${isSelectedRoleLine ? 'joaquin' : ''}`}>
          {item.speaker}
          {isPlayingMutedSelf ? ' · (Tu turno en voz alta)' : ''}
        </span>
      )}
      <p className="guion-dialogue-text">
        <span
          className="guion-clickable-text"
          role="button"
          tabIndex={0}
          onClick={handleTextClick}
          onKeyDown={handleTextKeyDown}
        >
          {renderSyncedWords(item.text || '')}
        </span>
      </p>
    </div>
  );
});

export default function AppleMusicLyrics({
  initialPane,
  autoPlayCancionSeq = 0,
  onClose,
  onSelectedRoleChange,
}: AppleMusicLyricsProps) {
  const {
    isOnline,
    songAudioCached,
    guionAudioCached,
    allLocalAudioReady,
    localAudioProgress,
    ensureLocalAudioNow,
    songDownloadProgress,
    refreshSongAudioStatus,
    downloadSongAudioOffline,
  } = usePwa();

  const horizontalTrackRef = useRef<HTMLDivElement>(null);
  const songScrollRef = useRef<HTMLDivElement>(null);
  const guionScrollRef = useRef<HTMLDivElement>(null);
  const songDockRef = useRef<HTMLDivElement>(null);
  const guionDockRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const songAudioRef = useRef<HTMLAudioElement | null>(null);

  const [activePane, setActivePane] = useState<ActivePane>(initialPane ?? 'cancion');
  const [gradientColors, setGradientColors] = useState<string[]>([
    'hsl(195, 38%, 16%)',
    'hsl(210, 35%, 20%)',
    'hsl(36, 38%, 14%)',
  ]);

  // Playback, 3-mode online/offline Canción source machine & lyric sync states
  const [playerReady, setPlayerReady] = useState(false);
  const [offlineFallbackActive, setOfflineFallbackActive] = useState(false);
  const [ytError, setYtError] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(SONG_DURATION_SECONDS);
  const [autoScroll, setAutoScroll] = useState(true);
  const [userScrolling, setUserScrolling] = useState(false);
  const [showVideoPreview, setShowVideoPreview] = useState(false);
  const [songDownloadError, setSongDownloadError] = useState(false);
  const [preferDataSaver, setPreferDataSaver] = useState(false);

  // Automatic Wi-Fi vs Cellular/Data-Saver detection (prioritizes local MP3 on mobile data, full streaming on Wi-Fi)
  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    type NetConn = {
      type?: string;
      effectiveType?: string;
      saveData?: boolean;
      addEventListener?: (event: string, listener: () => void) => void;
      removeEventListener?: (event: string, listener: () => void) => void;
    };
    const nav = navigator as Navigator & {
      connection?: NetConn;
      mozConnection?: NetConn;
      webkitConnection?: NetConn;
    };
    const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
    if (!conn) return;

    const update = () => {
      const isCellular = conn.type === 'cellular';
      const isSlow = conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g';
      setPreferDataSaver(Boolean(conn.saveData || isCellular || isSlow));
    };
    update();
    conn.addEventListener?.('change', update);
    return () => {
      conn.removeEventListener?.('change', update);
    };
  }, []);

  const ytUnavailable = !isOnline || ytError || (!playerReady && offlineFallbackActive);
  const canPlayLocalSongMp3 = isOnline || songAudioCached;
  const cancionMode: CancionSourceMode =
    showVideoPreview && !ytUnavailable && playerReady
      ? 'youtube'
      : canPlayLocalSongMp3
      ? 'mp3'
      : 'clock';
  const ytLoading = showVideoPreview && !ytUnavailable && !playerReady && !canPlayLocalSongMp3;

  const cancionModeRef = useRef<CancionSourceMode>(cancionMode);
  const prevCancionModeRef = useRef<CancionSourceMode>(cancionMode);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const activePaneRef = useRef<ActivePane>(activePane);
  const ytErrorRef = useRef<boolean>(ytError);
  const guionIsPlayingRef = useRef<boolean>(false);
  const isTransitioningSourceRef = useRef<boolean>(false);
  const pendingYtAutoPlayRef = useRef<boolean>(false);
  const songBlobRevokeRef = useRef<(() => void) | null>(null);
  const songResolvedSrcRef = useRef<string | null>(null);
  const pendingSongSeekRef = useRef<number | null>(null);
  const pendingSongPlayRef = useRef<boolean>(false);
  const togglePlayPauseRef = useRef<() => void>(() => {});
  const pauseGuionPlaybackRef = useRef<() => void>(() => {});

  const currentTimeRef = useRef<number>(0);
  const clockAnchorPerfRef = useRef<number>(0);
  const clockBaseTimeRef = useRef<number>(0);
  const hasRestoredSessionRef = useRef<boolean>(false);
  const lastSavedSongTimeTsRef = useRef<number>(0);

  // Minimalist Auto-Hide Chrome state
  const [chromeVisible, setChromeVisible] = useState(true);
  const chromeIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInteractingChromeRef = useRef(false);
  const lastMouseRevealTsRef = useRef<number>(0);
  const lastSongScrollTopRef = useRef<number>(0);
  const lastGuionScrollTopRef = useRef<number>(0);

  // Guion helper & Amazon Polly Neural TTS / Hybrid Fallback states
  const [selectedRole, setSelectedRole] = useState<string>(DEFAULT_ROLE_ID);
  const selectedRoleRef = useRef<string>(DEFAULT_ROLE_ID);
  selectedRoleRef.current = selectedRole;
  const currentRoleInfo = useMemo(() => getRoleInfo(selectedRole), [selectedRole]);
  const [rolePickerOpen, setRolePickerOpen] = useState<boolean>(false);

  const [onlyJoaquinFilter, setOnlyJoaquinFilter] = useState(false);
  const [activeGuionLineIdx, setActiveGuionLineIdx] = useState<number>(0);
  const guionAudioRef = useRef<HTMLAudioElement | null>(null);
  const guionResolvedSrcRef = useRef<string | null>(null);
  const guionEndedRef = useRef<boolean>(false);
  const [guionSceneIdx, setGuionSceneIdx] = useState<number>(0);
  const [guionSceneTime, setGuionSceneTime] = useState<number>(0);
  const [guionIsPlaying, setGuionIsPlaying] = useState<boolean>(false);
  const [guionPlaybackRate, setGuionPlaybackRate] = useState<number>(DEFAULT_GUION_PLAYBACK_RATE);
  const [muteJoaquinRole, setMuteJoaquinRole] = useState<boolean>(false);
  const muteJoaquinRoleRef = useRef<boolean>(false);
  muteJoaquinRoleRef.current = muteJoaquinRole;

  const updateSelectedRole = useCallback(
    (nextRoleId: string) => {
      const info = getRoleInfo(nextRoleId);
      setSelectedRole(info.id);
      selectedRoleRef.current = info.id;
      onSelectedRoleChange?.(info.id);
      saveRehearsalStateDebounced({ selectedRole: info.id }, 140);
    },
    [onSelectedRoleChange]
  );

  // ── R1 / R4: Global Guion timeline state (hold-to-expand, drag-to-scrub across full 32m script) ──
  const [timelineExpanded, setTimelineExpanded] = useState<boolean>(false);
  const [globalGuionTime, setGlobalGuionTime] = useState<number>(0);
  const timelineDragRef = useRef<{ startTime: number; startX: number; isDragging: boolean; moved: boolean; lastGlobalTime: number } | null>(null);
  const guionTimelineModel = useMemo<GuionTimelineModel>(() => {
    const m = buildGuionTimelineModel(GUION_TTS_MANIFEST, selectedRole);
    if (typeof window !== 'undefined' && window.location.search.includes('debug-timeline')) {
      console.error('[DEBUG-TIMELINE] totalDuration=', m.totalDuration, 'sections=', m.sections.length);
    }
    return m;
  }, [selectedRole]);
  const guionTimelineModelRef = useRef<GuionTimelineModel | null>(null);
  guionTimelineModelRef.current = guionTimelineModel;

  const allTimelineSegments = useMemo<TimelineAllSegment[]>(
    () => buildAllTimelineSegments(GUION_TTS_MANIFEST),
    []
  );
  const allTimelineSegmentsRef = useRef<TimelineAllSegment[]>(allTimelineSegments);
  allTimelineSegmentsRef.current = allTimelineSegments;

  const setGuionPosition = useCallback((scIdx: number, scTime: number) => {
    const safeIdx = Math.max(0, Math.min(GUION_TTS_MANIFEST.scenes.length - 1, scIdx));
    const scene = GUION_TTS_MANIFEST.scenes[safeIdx];
    const clampedScTime = scene ? Math.max(0, Math.min(scene.duration, scTime)) : Math.max(0, scTime);
    setGuionSceneIdx(safeIdx);
    setGuionSceneTime(clampedScTime);
    const model = guionTimelineModelRef.current;
    if (scene && model && model.totalDuration > 0) {
      const gStart = scene.globalStart ?? 0;
      const gTime = Math.max(0, Math.min(model.totalDuration, gStart + clampedScTime));
      setGlobalGuionTime(gTime);
    }
  }, []);
  const [guionEngineMode, setGuionEngineMode] = useState<TtsEngineMode>('polly-online');
  const [cachedScenesCount, setCachedScenesCount] = useState<number>(0);
  const [downloadingVoices, setDownloadingVoices] = useState<boolean>(false);
  const [statusPopoverOpen, setStatusPopoverOpen] = useState<boolean>(false);
  const [guionMenuOpen, setGuionMenuOpen] = useState<boolean>(false);
  const [guionUserScrolling, setGuionUserScrolling] = useState<boolean>(false);
  const chromeLockedRef = useRef(false);
  const guionUserScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guionTestOverrideRef = useRef<boolean>(false);
  const nativeFallbackCancelRef = useRef<(() => void) | null>(null);
  const toggleGuionPlayPauseRef = useRef<() => void>(() => {});
  const guionPlaybackRateRef = useRef<number>(guionPlaybackRate);
  guionPlaybackRateRef.current = guionPlaybackRate;
  const activeGuionLineIdxRef = useRef<number>(activeGuionLineIdx);
  activeGuionLineIdxRef.current = activeGuionLineIdx;
  const lastSavedGuionTimeTsRef = useRef<number>(0);
  const isDocumentVisibleRef = useRef<boolean>(
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const guionReadingAnchorRef = useRef<ReadingAnchor | null>(null);
  const songReadingAnchorRef = useRef<ReadingAnchor | null>(null);
  const isOrientationAdjustingRef = useRef<boolean>(false);
  const orientationReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeTransientPopovers = useCallback(() => {
    setGuionMenuOpen((prev) => (prev ? false : prev));
    setStatusPopoverOpen((prev) => (prev ? false : prev));
  }, []);

  // Fast O(1) lookup from guionIdx -> { sceneIndex, segment }
  const guionSegmentMap = useMemo(() => {
    const map = new Map<number, { sceneIndex: number; segment: GuionTtsSegment }>();
    for (const sc of GUION_TTS_MANIFEST.scenes) {
      for (const seg of sc.segments) {
        map.set(seg.guionIdx, { sceneIndex: sc.sceneIndex, segment: seg });
      }
    }
    return map;
  }, []);

  const currentGuionScene: GuionTtsScene =
    GUION_TTS_MANIFEST.scenes[guionSceneIdx] ?? GUION_TTS_MANIFEST.scenes[0];

  const userScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticScrollTokenRef = useRef(0);

  // Mouse drag horizontal swipe support for desktop users
  const mouseDragStartX = useRef<number | null>(null);
  const mouseDragStartScrollLeft = useRef<number>(0);
  const isMouseDragging = useRef(false);

  useEffect(() => {
    setGradientColors(generateGradientColors());
    ensurePlaybackAudioSession();
  }, []);

  const combinedStyle = useMemo(
    () =>
      ({
        '--gradient-c1': gradientColors[0],
        '--gradient-c2': gradientColors[1],
        '--gradient-c3': gradientColors[2],
      }) as React.CSSProperties,
    [gradientColors]
  );

  // Schedule auto-hide of controls when appropriate
  const scheduleChromeAutoHide = useCallback(
    (delayMs?: number) => {
      if (chromeIdleTimerRef.current) clearTimeout(chromeIdleTimerRef.current);
      const wait = delayMs ?? (activePane === 'cancion' ? 2800 : 3600);

      chromeIdleTimerRef.current = setTimeout(() => {
        if (isInteractingChromeRef.current) return;
        // R4: while autoscroll is off / desynced, keep header + controls pinned
        if (chromeLockedRef.current) {
          setChromeVisible(true);
          return;
        }
        if (activePane === 'cancion') {
          // Auto-hide during active playback so lyrics fill 96% of screen
          if (isPlaying) {
            setChromeVisible(false);
          }
        } else {
          // In Guion, auto-hide during active narration or once scrolled into script
          const guionTop = guionScrollRef.current?.scrollTop ?? 0;
          if (guionIsPlaying || guionTop > 70) {
            setChromeVisible(false);
          }
        }
      }, wait);
    },
    [activePane, guionIsPlaying, isPlaying]
  );

  chromeLockedRef.current =
    !autoScroll || (activePane === 'cancion' ? userScrolling : guionUserScrolling);
  useEffect(() => {
    if (!autoScroll || (activePane === 'cancion' ? userScrolling : guionUserScrolling)) {
      if (chromeIdleTimerRef.current) clearTimeout(chromeIdleTimerRef.current);
      setChromeVisible(true);
    } else {
      // R4: resume auto-hide after manual desync / autoscroll re-enabled
      scheduleChromeAutoHide();
    }
  }, [autoScroll, userScrolling, guionUserScrolling, activePane, scheduleChromeAutoHide]);

  const revealChrome = useCallback(
    (delayMs?: number) => {
      setChromeVisible(true);
      scheduleChromeAutoHide(delayMs);
    },
    [scheduleChromeAutoHide]
  );

  // Whenever play state or pane changes, sync auto-hide timer
  useEffect(() => {
    if (activePane === 'cancion' && !isPlaying) {
      // Keep controls visible while paused so the actor always sees Play
      if (chromeIdleTimerRef.current) clearTimeout(chromeIdleTimerRef.current);
      setChromeVisible(true);
      return;
    }
    scheduleChromeAutoHide();
    return () => {
      if (chromeIdleTimerRef.current) clearTimeout(chromeIdleTimerRef.current);
    };
  }, [activePane, isPlaying, scheduleChromeAutoHide]);

  // Scroll horizontally when parent explicitly sets initialPane
  useEffect(() => {
    if (!initialPane) return;
    const track = horizontalTrackRef.current;
    setActivePane(initialPane);
    if (!track) return;
    const targetLeft = initialPane === 'guion' ? track.clientWidth : 0;
    track.scrollTo({ left: targetLeft, behavior: 'auto' });
  }, [initialPane]);

  // Restore the actor's saved rehearsal state (pane, filter, active line, scroll & song time)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await loadRehearsalState();
      if (cancelled) return;

      const targetPane: ActivePane = initialPane ?? saved.activePane;
      setActivePane(targetPane);
      if (saved.selectedRole) {
        setSelectedRole(saved.selectedRole);
        selectedRoleRef.current = saved.selectedRole;
        onSelectedRoleChange?.(saved.selectedRole);
      }
      setOnlyJoaquinFilter(saved.onlyJoaquinFilter);
      setActiveGuionLineIdx(saved.activeGuionLineIdx);
      setAutoScroll(saved.autoScroll);
      if (saved.guionPlaybackRate)
        setGuionPlaybackRate(Math.min(1.15, Math.max(0.75, saved.guionPlaybackRate)));
      if (typeof saved.muteJoaquinRole === 'boolean') setMuteJoaquinRole(saved.muteJoaquinRole);
      if (typeof saved.guionGlobalTime === 'number' && saved.guionGlobalTime > 0) {
        const pos = globalTimeToScenePosition(GUION_TTS_MANIFEST, saved.guionGlobalTime);
        setGuionPosition(pos.sceneIndex, pos.sceneTime);
      } else {
        const savedMapping = guionSegmentMap.get(saved.activeGuionLineIdx);
        if (savedMapping) {
          setGuionPosition(savedMapping.sceneIndex, savedMapping.segment.sceneStart);
        }
      }

      if (saved.songCurrentTime > 0 && saved.songCurrentTime < SONG_DURATION_SECONDS - 1) {
        currentTimeRef.current = saved.songCurrentTime;
        clockBaseTimeRef.current = saved.songCurrentTime;
        setCurrentTime(saved.songCurrentTime);
        const audio = songAudioRef.current;
        if (audio && audio.src) {
          if (audio.readyState >= 1) {
            try {
              audio.currentTime = saved.songCurrentTime;
            } catch {}
          } else {
            pendingSongSeekRef.current = saved.songCurrentTime;
          }
        } else {
          pendingSongSeekRef.current = saved.songCurrentTime;
        }
      }

      // Restore horizontal pane & scroll positions after GlobalModal mount reset + filter render
      window.setTimeout(() => {
        if (cancelled) return;
        const track = horizontalTrackRef.current;
        if (track) {
          track.scrollTo({
            left: targetPane === 'guion' ? track.clientWidth : 0,
            behavior: 'auto',
          });
        }

        if (saved.guionScrollTop > 0 && guionScrollRef.current) {
          isProgrammaticScrollRef.current = true;
          guionScrollRef.current.scrollTop = saved.guionScrollTop;
          lastGuionScrollTopRef.current = saved.guionScrollTop;
          guionReadingAnchorRef.current = captureReadingAnchor(
            guionScrollRef.current,
            'data-guion-idx'
          );
          window.setTimeout(() => {
            isProgrammaticScrollRef.current = false;
          }, 180);
        } else {
          guionReadingAnchorRef.current = captureReadingAnchor(
            guionScrollRef.current,
            'data-guion-idx'
          );
        }

        if (saved.songCurrentTime > 0 && songScrollRef.current) {
          let restoredIdx = 0;
          for (let i = PRIMARY_SONG_LYRICS.length - 1; i >= 0; i--) {
            if (saved.songCurrentTime >= PRIMARY_SONG_LYRICS[i].time - 0.12) {
              restoredIdx = i;
              break;
            }
          }
          const lineEl = songScrollRef.current.querySelector<HTMLElement>(
            `[data-lyric-idx="${restoredIdx}"]`
          );
          if (lineEl) {
            isProgrammaticScrollRef.current = true;
            const targetTop = Math.max(
              0,
              lineEl.offsetTop -
                songScrollRef.current.clientHeight * 0.34 +
                lineEl.clientHeight * 0.5
            );
            songScrollRef.current.scrollTop = targetTop;
            lastSongScrollTopRef.current = targetTop;
            songReadingAnchorRef.current = captureReadingAnchor(
              songScrollRef.current,
              'data-lyric-idx'
            );
            window.setTimeout(() => {
              isProgrammaticScrollRef.current = false;
            }, 180);
          }
        } else {
          songReadingAnchorRef.current = captureReadingAnchor(
            songScrollRef.current,
            'data-lyric-idx'
          );
        }

        hasRestoredSessionRef.current = true;
      }, 70);
    })();

    return () => {
      cancelled = true;
    };
  }, [initialPane]);

  // Persist low-frequency rehearsal preferences & active cue changes (never on every audio tick)
  useEffect(() => {
    if (!hasRestoredSessionRef.current) return;
    saveRehearsalStateDebounced({
      activePane,
      selectedRole,
      guionGlobalTime: globalGuionTimeRef.current,
      onlyJoaquinFilter,
      activeGuionLineIdx,
      autoScroll,
      guionPlaybackRate,
      muteJoaquinRole,
    });
  }, [
    activeGuionLineIdx,
    activePane,
    autoScroll,
    guionPlaybackRate,
    muteJoaquinRole,
    onlyJoaquinFilter,
    selectedRole,
  ]);

  // Keep currentTimeRef synchronized and persist song progress periodically (throttled for battery)
  useEffect(() => {
    currentTimeRef.current = currentTime;
    if (!hasRestoredSessionRef.current || !isDocumentVisibleRef.current) return;
    const now = Date.now();
    if (now - lastSavedSongTimeTsRef.current >= 2500) {
      lastSavedSongTimeTsRef.current = now;
      saveRehearsalStateDebounced({ songCurrentTime: currentTime }, 450);
    }
  }, [currentTime]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    activePaneRef.current = activePane;
  }, [activePane]);

  useEffect(() => {
    ytErrorRef.current = ytError;
  }, [ytError]);

  useEffect(() => {
    guionIsPlayingRef.current = guionIsPlaying;
  }, [guionIsPlaying]);

  const unlockSongAudioForSafari = useCallback(() => {
    ensurePlaybackAudioSession();
    const audio = songAudioRef.current;
    if (!audio || !audio.src || !audio.paused) return;
    try {
      const wasMuted = audio.muted;
      audio.muted = true;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (cancionModeRef.current === 'youtube') {
              audio.pause();
            }
            audio.muted = wasMuted;
          })
          .catch(() => {
            audio.muted = wasMuted;
          });
      } else {
        audio.muted = wasMuted;
      }
    } catch {
      // Ignore Safari gesture unlock rejection when src is not ready
    }
  }, []);

  const switchToPane = useCallback(
    (pane: ActivePane) => {
      const track = horizontalTrackRef.current;
      closeTransientPopovers();
      setActivePane(pane);
      activePaneRef.current = pane;
      revealChrome(3200);
      if (pane === 'cancion') {
        void refreshSongAudioStatus();
        if (
          showVideoPreview &&
          window.navigator.onLine &&
          !ytErrorRef.current &&
          testTimeOverrideRef.current === null &&
          !guionIsPlayingRef.current
        ) {
          if (
            cancionModeRef.current === 'youtube' &&
            playerRef.current &&
            !isPlayingRef.current
          ) {
            unlockSongAudioForSafari();
            try {
              playerRef.current.playVideo();
            } catch {}
          } else if (!playerReady) {
            pendingYtAutoPlayRef.current = true;
          }
        }
      }
      if (!track) return;
      const targetLeft = pane === 'guion' ? track.clientWidth : 0;
      track.scrollTo({ left: targetLeft, behavior: 'smooth' });
    },
    [
      closeTransientPopovers,
      playerReady,
      refreshSongAudioStatus,
      revealChrome,
      showVideoPreview,
      unlockSongAudioForSafari,
    ]
  );

  useEffect(() => {
    if (autoPlayCancionSeq <= 0) return;
    if (testTimeOverrideRef.current !== null || guionIsPlayingRef.current) return;
    ensurePlaybackAudioSession();
    if (cancionModeRef.current === 'mp3') {
      const audio = songAudioRef.current;
      if (audio && audio.paused) {
        if (!audio.src && window.navigator.onLine) {
          audio.src = SONG_AUDIO_URL;
          audio.load();
        }
        try {
          const p = audio.play();
          if (p && typeof p.then === 'function') {
            p.then(() => setIsPlaying(true)).catch(() => {});
          }
        } catch {}
      }
      return;
    }
    if (
      showVideoPreview &&
      window.navigator.onLine &&
      !ytErrorRef.current
    ) {
      if (
        cancionModeRef.current === 'youtube' &&
        playerRef.current &&
        !isPlayingRef.current
      ) {
        unlockSongAudioForSafari();
        try {
          playerRef.current.playVideo();
        } catch {}
      } else if (!playerReady) {
        pendingYtAutoPlayRef.current = true;
      }
    }
  }, [autoPlayCancionSeq, playerReady, showVideoPreview, unlockSongAudioForSafari]);

  const handleHorizontalScroll = useCallback(() => {
    if (isOrientationAdjustingRef.current) return;
    const track = horizontalTrackRef.current;
    if (!track || track.clientWidth === 0) return;
    const ratio = track.scrollLeft / track.clientWidth;
    const nextPane: ActivePane = ratio >= 0.5 ? 'guion' : 'cancion';
    setActivePane((prev) => {
      if (prev !== nextPane) {
        closeTransientPopovers();
        setChromeVisible(true);
      }
      return nextPane;
    });
  }, [closeTransientPopovers]);

  // Preserve exact horizontal pane & vertical reading anchor across portrait <-> landscape rotations
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let prevW = window.innerWidth;
    let prevH = window.innerHeight;
    let raf1 = 0;
    let raf2 = 0;
    let t1: ReturnType<typeof setTimeout> | null = null;
    let t2: ReturnType<typeof setTimeout> | null = null;

    const realignAll = () => {
      const track = horizontalTrackRef.current;
      if (track && track.clientWidth > 0) {
        const prevTrackBehavior = track.style.scrollBehavior;
        track.style.scrollBehavior = 'auto';
        track.scrollLeft = activePaneRef.current === 'guion' ? track.clientWidth : 0;
        track.style.scrollBehavior = prevTrackBehavior;
      }
      restoreReadingAnchor(
        guionScrollRef.current,
        'data-guion-idx',
        guionReadingAnchorRef.current,
        lastGuionScrollTopRef
      );
      restoreReadingAnchor(
        songScrollRef.current,
        'data-lyric-idx',
        songReadingAnchorRef.current,
        lastSongScrollTopRef
      );
    };

    const handleViewportLayoutChange = (force = false) => {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      const orientationFlipped = (nextW > nextH) !== (prevW > prevH);
      const widthChanged = Math.abs(nextW - prevW) >= 24;
      if (!force && !orientationFlipped && !widthChanged) {
        prevH = nextH;
        return;
      }
      prevW = nextW;
      prevH = nextH;

      if (!isOrientationAdjustingRef.current) {
        if (!guionReadingAnchorRef.current) {
          guionReadingAnchorRef.current = captureReadingAnchor(
            guionScrollRef.current,
            'data-guion-idx'
          );
        }
        if (!songReadingAnchorRef.current) {
          songReadingAnchorRef.current = captureReadingAnchor(
            songScrollRef.current,
            'data-lyric-idx'
          );
        }
      }

      isOrientationAdjustingRef.current = true;
      isProgrammaticScrollRef.current = true;

      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (t1) clearTimeout(t1);
      if (t2) clearTimeout(t2);
      if (orientationReleaseTimerRef.current) {
        clearTimeout(orientationReleaseTimerRef.current);
      }

      realignAll();
      raf1 = requestAnimationFrame(() => {
        realignAll();
        raf2 = requestAnimationFrame(realignAll);
      });
      t1 = setTimeout(realignAll, 120);
      t2 = setTimeout(realignAll, 260);
      orientationReleaseTimerRef.current = setTimeout(() => {
        realignAll();
        isOrientationAdjustingRef.current = false;
        isProgrammaticScrollRef.current = false;
      }, 360);
    };

    const onResize = () => handleViewportLayoutChange(false);
    const onOrientationChange = () => handleViewportLayoutChange(true);

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onOrientationChange);
    window.visualViewport?.addEventListener('resize', onResize);
    window.screen?.orientation?.addEventListener?.('change', onOrientationChange);

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (t1) clearTimeout(t1);
      if (t2) clearTimeout(t2);
      if (orientationReleaseTimerRef.current) {
        clearTimeout(orientationReleaseTimerRef.current);
      }
      isOrientationAdjustingRef.current = false;
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrientationChange);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.screen?.orientation?.removeEventListener?.('change', onOrientationChange);
    };
  }, []);

  // Publish each pane's real bottom-dock height as `--dock-h` so the «Sincronizar» pill
  // always floats just above the dock (never on top of it), whatever its height on mobile.
  useEffect(() => {
    const docks = [songDockRef.current, guionDockRef.current].filter(
      (d): d is HTMLDivElement => Boolean(d)
    );
    if (docks.length === 0) return;

    const publish = (dock: HTMLDivElement) => {
      const pane = dock.parentElement;
      if (!pane) return;
      pane.style.setProperty('--dock-h', `${Math.ceil(dock.offsetHeight)}px`);
    };

    docks.forEach(publish);
    if (typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver((entries) => {
      entries.forEach((entry) => publish(entry.target as HTMLDivElement));
    });
    docks.forEach((d) => ro.observe(d));
    return () => ro.disconnect();
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (e.key === 'ArrowRight' && activePane === 'cancion') {
        e.preventDefault();
        switchToPane('guion');
      } else if (e.key === 'ArrowLeft' && activePane === 'guion') {
        e.preventDefault();
        switchToPane('cancion');
      } else if (e.key === ' ' && activePane === 'cancion') {
        e.preventDefault();
        revealChrome();
        togglePlayPauseRef.current();
      } else if (e.key === ' ' && activePane === 'guion') {
        e.preventDefault();
        revealChrome();
        toggleGuionPlayPauseRef.current();
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePane, onClose, revealChrome, switchToPane]);

  // Lazy-initialize YouTube IFrame Player API ONLY when user opens video preview (saves iPhone battery & avoids iOS AVAudioSession interference)
  useEffect(() => {
    if (!showVideoPreview) {
      setPlayerReady(false);
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {}
        playerRef.current = null;
      }
      return;
    }

    let isMounted = true;
    let readyFlag = false;

    if (!window.navigator.onLine) {
      setOfflineFallbackActive(true);
    }

    const fallbackTimer = window.setTimeout(() => {
      if (isMounted && !readyFlag) {
        setOfflineFallbackActive(true);
      }
    }, 4200);

    const initPlayer = () => {
      if (!isMounted || !ytContainerRef.current || !window.YT?.Player) return;
      if (playerRef.current) return;

      playerRef.current = new window.YT.Player(ytContainerRef.current, {
        videoId: YOUTUBE_VIDEO_ID,
        playerVars: {
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          ...(typeof window !== 'undefined' ? { origin: window.location.origin } : {}),
        },
        events: {
          onReady: (event) => {
            if (!isMounted) return;
            readyFlag = true;
            setPlayerReady(true);
            setOfflineFallbackActive(false);
            setYtError(false);
            ytErrorRef.current = false;
            const dur = event.target.getDuration();
            if (dur && dur > 0) setDuration(dur);
            if (currentTimeRef.current > 0) {
              try {
                event.target.seekTo(currentTimeRef.current, true);
              } catch {}
            }
            if (
              pendingYtAutoPlayRef.current &&
              window.navigator.onLine &&
              activePaneRef.current === 'cancion' &&
              testTimeOverrideRef.current === null &&
              !guionIsPlayingRef.current
            ) {
              pendingYtAutoPlayRef.current = false;
              try {
                event.target.playVideo();
              } catch {}
            }
          },
          onStateChange: (event) => {
            if (
              !isMounted ||
              cancionModeRef.current !== 'youtube' ||
              isTransitioningSourceRef.current ||
              testTimeOverrideRef.current !== null
            ) {
              return;
            }
            const playingNow = event.data === 1;
            setIsPlaying(playingNow);
            if (playingNow) {
              pauseGuionPlaybackRef.current();
              const dur = event.target.getDuration();
              if (dur && dur > 0) setDuration(dur);
            }
          },
          onError: () => {
            if (!isMounted) return;
            setYtError(true);
            ytErrorRef.current = true;
            setOfflineFallbackActive(true);
          },
        },
      });
    };

    const ensureYouTubeScript = () => {
      if (window.YT?.Player) {
        initPlayer();
        return;
      }
      if (!window.navigator.onLine) {
        setOfflineFallbackActive(true);
        return;
      }
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src="https://www.youtube.com/iframe_api"]'
      );
      if (existingScript) {
        existingScript.remove();
      }
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        if (isMounted) {
          setYtError(true);
          ytErrorRef.current = true;
          setOfflineFallbackActive(true);
        }
      };
      document.head.appendChild(tag);

      const prevCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (prevCallback) prevCallback();
        initPlayer();
      };
    };

    ensureYouTubeScript();

    const handleReconnect = () => {
      setYtError(false);
      ytErrorRef.current = false;
      if (!readyFlag && !playerRef.current) {
        ensureYouTubeScript();
      }
    };
    window.addEventListener('online', handleReconnect);

    return () => {
      isMounted = false;
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('online', handleReconnect);
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {}
        playerRef.current = null;
      }
    };
  }, [showVideoPreview]);

  // Hydrate Song MP3 from local Cache Storage Blob ObjectURL (or direct local file while background cache finishes)
  useEffect(() => {
    let cancelled = false;
    const hydrateSongSrc = async () => {
      const targetAudio = songAudioRef.current;
      if (!targetAudio) return;

      if (!songAudioCached && !isOnline) {
        if (targetAudio.src && !targetAudio.src.startsWith('blob:')) {
          try {
            targetAudio.pause();
            targetAudio.removeAttribute('src');
            targetAudio.load();
          } catch {}
        }
        return;
      }

      const resolved = await resolvePlayableAudioUrl(SONG_AUDIO_URL);
      if (cancelled) return;

      const nextSrc = resolved.fromCache ? resolved.src : isOnline ? SONG_AUDIO_URL : '';
      if (!nextSrc) return;

      if (songResolvedSrcRef.current === nextSrc && targetAudio.src) {
        return;
      }
      // Do not interrupt active playback if switching from /audio/... to blob: mid-song; swap when paused
      if (!targetAudio.paused && targetAudio.src) {
        return;
      }

      songResolvedSrcRef.current = nextSrc;
      if (currentTimeRef.current > 0 && pendingSongSeekRef.current === null) {
        pendingSongSeekRef.current = currentTimeRef.current;
      }
      targetAudio.src = nextSrc;
      targetAudio.load();
    };

    void hydrateSongSrc();
    const onLocalReady = () => {
      void hydrateSongSrc();
    };
    window.addEventListener('play-local-audio-ready', onLocalReady);
    return () => {
      cancelled = true;
      window.removeEventListener('play-local-audio-ready', onLocalReady);
    };
  }, [songAudioCached, isOnline]);

  useEffect(() => {
    return () => {
      if (songBlobRevokeRef.current) {
        songBlobRevokeRef.current();
        songBlobRevokeRef.current = null;
      }
      songResolvedSrcRef.current = null;
    };
  }, []);

  // 60fps karaoke clock interpolation & deterministic test hook
  const syncAnchorRef = useRef<YouTubeSyncAnchor | null>(null);
  const testTimeOverrideRef = useRef<number | null>(null);

  const seekSongAudio = useCallback(
    (targetSec: number, shouldPlay?: boolean) => {
      const audio = songAudioRef.current;
      if (!audio) return;
      if (shouldPlay === true) {
        ensurePlaybackAudioSession();
      }
      const maxDur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const clamped = Math.max(0, Math.min(maxDur, targetSec));

      if (audio.readyState >= 1) {
        pendingSongSeekRef.current = null;
        if (shouldPlay !== undefined) {
          pendingSongPlayRef.current = false;
        }
        const safeTarget = clamped >= maxDur ? Math.max(0, maxDur - 0.05) : clamped;
        try {
          audio.currentTime = safeTarget;
        } catch {}
        if (shouldPlay === true) {
          try {
            const p = audio.play();
            if (p && typeof p.catch === 'function') {
              p.catch(() => {
                setIsPlaying(false);
              });
            }
          } catch {
            setIsPlaying(false);
          }
        } else if (shouldPlay === false) {
          try {
            audio.pause();
          } catch {}
        }
      } else {
        pendingSongSeekRef.current = clamped;
        if (shouldPlay !== undefined) {
          pendingSongPlayRef.current = shouldPlay;
        }
        if (shouldPlay === true && audio.src) {
          try {
            const p = audio.play();
            if (p && typeof p.catch === 'function') {
              p.catch(() => {
                pendingSongPlayRef.current = false;
                setIsPlaying(false);
              });
            }
          } catch {
            pendingSongPlayRef.current = false;
            setIsPlaying(false);
          }
        } else if (shouldPlay === false) {
          try {
            audio.pause();
          } catch {}
        }
      }
    },
    [duration]
  );

  // Seamless 3-mode Canción transition (YouTube <-> MP3 <-> Clock) without dual playback
  useEffect(() => {
    const prevMode = prevCancionModeRef.current;
    cancionModeRef.current = cancionMode;
    if (prevMode === cancionMode) return;
    prevCancionModeRef.current = cancionMode;

    if (!isOnline) {
      setShowVideoPreview(false);
    }

    let resumeTime = currentTimeRef.current;
    if (prevMode === 'youtube' && playerRef.current) {
      try {
        const ytT = playerRef.current.getCurrentTime?.();
        if (typeof ytT === 'number' && Number.isFinite(ytT) && ytT >= 0) {
          resumeTime = ytT;
        }
      } catch {}
    } else if (
      prevMode === 'mp3' &&
      songAudioRef.current &&
      songAudioRef.current.readyState >= 1
    ) {
      const aT = songAudioRef.current.currentTime;
      if (Number.isFinite(aT) && aT >= 0) {
        resumeTime = aT;
      }
    }
    resumeTime = Math.max(0, Math.min(duration, resumeTime));
    const wasPlaying = isPlayingRef.current && testTimeOverrideRef.current === null;

    isTransitioningSourceRef.current = true;

    if (cancionMode !== 'youtube' && playerRef.current) {
      try {
        playerRef.current.pauseVideo();
      } catch {}
    }
    if (cancionMode !== 'mp3' && songAudioRef.current) {
      try {
        songAudioRef.current.pause();
      } catch {}
    }

    if (testTimeOverrideRef.current === null) {
      currentTimeRef.current = resumeTime;
      clockBaseTimeRef.current = resumeTime;
      clockAnchorPerfRef.current = performance.now();
      setCurrentTime(resumeTime);

      if (cancionMode === 'youtube') {
        syncAnchorRef.current = {
          mediaTime: resumeTime,
          perfNow: performance.now(),
          lastRawYtTime: resumeTime,
        };
        try {
          playerRef.current?.seekTo(resumeTime, true);
          if (wasPlaying) {
            playerRef.current?.playVideo();
          } else {
            playerRef.current?.pauseVideo();
          }
        } catch {}
      } else if (cancionMode === 'mp3') {
        seekSongAudio(resumeTime, wasPlaying);
      }
    }

    const releaseTimer = window.setTimeout(() => {
      isTransitioningSourceRef.current = false;
    }, 50);

    return () => {
      window.clearTimeout(releaseTimer);
      isTransitioningSourceRef.current = false;
    };
  }, [cancionMode, duration, isOnline, seekSongAudio]);

  useEffect(() => {
    window.__setKaraokeTestTime = (t: number | null) => {
      if (t === null || typeof t !== 'number' || Number.isNaN(t)) {
        testTimeOverrideRef.current = null;
        return;
      }
      const clamped = Math.max(0, t);
      testTimeOverrideRef.current = clamped;
      currentTimeRef.current = clamped;
      clockBaseTimeRef.current = clamped;
      clockAnchorPerfRef.current = performance.now();
      syncAnchorRef.current = {
        mediaTime: clamped,
        perfNow: performance.now(),
        lastRawYtTime: clamped,
      };
      try {
        if (playerRef.current && typeof playerRef.current.pauseVideo === 'function') {
          playerRef.current.pauseVideo();
        }
      } catch {}
      try {
        songAudioRef.current?.pause();
      } catch {}
      setIsPlaying(false);
      setUserScrolling(false);
      setCurrentTime(clamped);
    };

    return () => {
      delete window.__setKaraokeTestTime;
    };
  }, []);

  // Continuous YouTube Sync (reconcileYouTubeSync <= 250ms, paused poll & visibilitychange)
  useEffect(() => {
    if (cancionMode !== 'youtube' || !playerReady) return;

    const handleVisibility = () => {
      if (
        document.visibilityState === 'hidden' ||
        testTimeOverrideRef.current !== null ||
        cancionModeRef.current !== 'youtube'
      ) {
        return;
      }
      try {
        const rawYt = playerRef.current?.getCurrentTime?.();
        if (typeof rawYt === 'number' && !Number.isNaN(rawYt)) {
          const { displayTime, nextAnchor } = reconcileYouTubeSync(
            syncAnchorRef.current,
            rawYt,
            performance.now(),
            isPlayingRef.current
          );
          syncAnchorRef.current = nextAnchor;
          const clamped = Math.min(duration, displayTime);
          currentTimeRef.current = clamped;
          setCurrentTime(clamped);
        }
      } catch {}
    };
    document.addEventListener('visibilitychange', handleVisibility);

    if (!isPlaying) {
      const pausedInterval = setInterval(() => {
        if (
          !isDocumentVisibleRef.current ||
          testTimeOverrideRef.current !== null ||
          cancionModeRef.current !== 'youtube'
        )
          return;
        const p = playerRef.current;
        if (!p || typeof p.getCurrentTime !== 'function') return;
        try {
          const raw = p.getCurrentTime();
          if (typeof raw === 'number' && !Number.isNaN(raw)) {
            const { displayTime, nextAnchor, driftCorrected } = reconcileYouTubeSync(
              syncAnchorRef.current,
              raw,
              performance.now(),
              false
            );
            syncAnchorRef.current = nextAnchor;
            if (driftCorrected || Math.abs(displayTime - currentTimeRef.current) > 0.05) {
              const clamped = Math.min(duration, displayTime);
              currentTimeRef.current = clamped;
              setCurrentTime(clamped);
            }
          }
        } catch {}
      }, 250);
      return () => {
        clearInterval(pausedInterval);
        document.removeEventListener('visibilitychange', handleVisibility);
      };
    }

    let rafId = 0;
    let lastCommit = 0;
    try {
      const initialYt = playerRef.current?.getCurrentTime?.();
      if (
        testTimeOverrideRef.current === null &&
        typeof initialYt === 'number' &&
        !Number.isNaN(initialYt)
      ) {
        syncAnchorRef.current = {
          mediaTime: initialYt,
          perfNow: performance.now(),
          lastRawYtTime: initialYt,
        };
      }
    } catch {}

    const tick = (now: number) => {
      if (
        !isDocumentVisibleRef.current ||
        testTimeOverrideRef.current !== null ||
        cancionModeRef.current !== 'youtube'
      ) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (now - lastCommit >= 32) {
        lastCommit = now;
        const p = playerRef.current;
        if (p && typeof p.getCurrentTime === 'function') {
          try {
            const rawYt = p.getCurrentTime();
            if (typeof rawYt === 'number' && !Number.isNaN(rawYt)) {
              const { displayTime, nextAnchor } = reconcileYouTubeSync(
                syncAnchorRef.current,
                rawYt,
                now,
                true
              );
              syncAnchorRef.current = nextAnchor;
              const clamped = Math.min(duration, displayTime);
              currentTimeRef.current = clamped;
              setCurrentTime(clamped);
            }
          } catch {}
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [cancionMode, playerReady, isPlaying, duration]);

  // Continuous MP3 <audio> Sync (attachMediaSyncListeners + reconcileMediaElementTime <= 250ms)
  useEffect(() => {
    const audio = songAudioRef.current;
    if (!audio) return;

    return attachMediaSyncListeners(audio, (_time, reason) => {
      if (reason === 'loadedmetadata') {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration);
        }
        if (pendingSongSeekRef.current !== null) {
          const maxDur =
            Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
          const clamped = Math.max(0, Math.min(maxDur, pendingSongSeekRef.current));
          const safeTarget = clamped >= maxDur ? Math.max(0, maxDur - 0.05) : clamped;
          pendingSongSeekRef.current = null;
          try {
            audio.currentTime = safeTarget;
          } catch {}
          currentTimeRef.current = clamped;
          if (isDocumentVisibleRef.current) setCurrentTime(clamped);
        }
        if (pendingSongPlayRef.current) {
          pendingSongPlayRef.current = false;
          if (
            cancionModeRef.current === 'mp3' &&
            testTimeOverrideRef.current === null &&
            audio.paused
          ) {
            try {
              ensurePlaybackAudioSession();
              const p = audio.play();
              if (p && typeof p.catch === 'function') {
                p.catch(() => setIsPlaying(false));
              }
            } catch {
              setIsPlaying(false);
            }
          }
        }
        return;
      }

      if (
        cancionModeRef.current !== 'mp3' ||
        isTransitioningSourceRef.current ||
        testTimeOverrideRef.current !== null
      ) {
        return;
      }

      if (reason === 'playing') {
        ensurePlaybackAudioSession();
        setIsPlaying(true);
        const maxDur =
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
        updateMediaSessionPosition(maxDur, audio.currentTime || 0, 1);
        return;
      }
      if (reason === 'pause') {
        if (!audio.ended) {
          setIsPlaying(false);
        }
        return;
      }

      if (pendingSongSeekRef.current === null) {
        const { mediaTime } = reconcileMediaElementTime(audio, currentTimeRef.current, 0.2);
        currentTimeRef.current = mediaTime;
        if (isDocumentVisibleRef.current) {
          setCurrentTime(mediaTime);
        }
      }
    });
  }, [duration]);

  // Visibility-aware ~30fps MP3 karaoke lyric/word fill loop locked to <audio>.currentTime
  useEffect(() => {
    if (cancionMode !== 'mp3' || !isPlaying) return;
    const audio = songAudioRef.current;
    if (!audio) return;

    let rafId = 0;
    let lastCommit = 0;
    const tick = (now: number) => {
      if (!isDocumentVisibleRef.current) {
        rafId = 0;
        return;
      }
      if (
        now - lastCommit >= 32 &&
        testTimeOverrideRef.current === null &&
        cancionModeRef.current === 'mp3' &&
        pendingSongSeekRef.current === null &&
        !audio.seeking
      ) {
        lastCommit = now;
        const { mediaTime } = reconcileMediaElementTime(audio, currentTimeRef.current, 0.2);
        currentTimeRef.current = mediaTime;
        setCurrentTime(mediaTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (isDocumentVisibleRef.current && !rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        const { mediaTime } = reconcileMediaElementTime(audio, currentTimeRef.current, 0.2);
        currentTimeRef.current = mediaTime;
        setCurrentTime(mediaTime);
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVis);
    startLoop();
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cancionMode, isPlaying]);

  // Visibility-aware 1.0x Practice Clock fallback when offline and MP3 is not cached
  useEffect(() => {
    if (cancionMode !== 'clock' || !isPlaying) return;

    const initialOffset =
      currentTimeRef.current >= duration - 0.15 ? 0 : currentTimeRef.current;
    if (initialOffset === 0 && currentTimeRef.current >= duration - 0.15) {
      currentTimeRef.current = 0;
      setCurrentTime(0);
    }
    clockBaseTimeRef.current = initialOffset;
    clockAnchorPerfRef.current = performance.now();

    let rafId = 0;
    let lastCommit = 0;

    const tick = (now: number) => {
      if (!isDocumentVisibleRef.current) {
        rafId = 0;
        return;
      }
      if (testTimeOverrideRef.current !== null || cancionModeRef.current !== 'clock') {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (now - lastCommit >= 32) {
        lastCommit = now;
        const elapsed = (now - clockAnchorPerfRef.current) / 1000;
        const nextTime = clockBaseTimeRef.current + elapsed;

        if (nextTime >= duration) {
          currentTimeRef.current = duration;
          setCurrentTime(duration);
          setIsPlaying(false);
          saveRehearsalStateDebounced({ songCurrentTime: 0 }, 120);
          return;
        }

        currentTimeRef.current = nextTime;
        setCurrentTime(nextTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    if (isDocumentVisibleRef.current) {
      rafId = window.requestAnimationFrame(tick);
    }
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cancionMode, duration, isPlaying]);

  const activeLyricIndex = useMemo(() => {
    for (let i = PRIMARY_SONG_LYRICS.length - 1; i >= 0; i--) {
      if (currentTime >= PRIMARY_SONG_LYRICS[i].time - 0.08) {
        return i;
      }
    }
    return 0;
  }, [currentTime]);

  const scrollToActiveLyric = useCallback((idx: number, smooth = true) => {
    if (isOrientationAdjustingRef.current) return;
    const container = songScrollRef.current;
    if (!container) return;
    const lineEl = container.querySelector<HTMLElement>(`[data-lyric-idx="${idx}"]`);
    if (!lineEl) return;

    const targetScrollTop = Math.max(
      0,
      lineEl.offsetTop - container.clientHeight * 0.34 + lineEl.clientHeight * 0.5
    );

    songReadingAnchorRef.current = {
      idx,
      progressWithinEl: 0.5,
      viewportFrac: 0.34,
      atTop: targetScrollTop <= 4,
    };

    isProgrammaticScrollRef.current = true;
    container.scrollTo({
      top: targetScrollTop,
      behavior: smooth ? 'smooth' : 'auto',
    });
    const token = ++programmaticScrollTokenRef.current;
    setTimeout(() => {
      if (token === programmaticScrollTokenRef.current && !isOrientationAdjustingRef.current) {
        isProgrammaticScrollRef.current = false;
        lastSongScrollTopRef.current = container.scrollTop;
        songReadingAnchorRef.current = captureReadingAnchor(container, 'data-lyric-idx');
      }
    }, 480);
  }, []);

  useEffect(() => {
    if (!autoScroll || userScrolling || activePane !== 'cancion') return;
    scrollToActiveLyric(activeLyricIndex, true);
  }, [activeLyricIndex, autoScroll, userScrolling, activePane, scrollToActiveLyric]);

  const markUserManualScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current || isOrientationAdjustingRef.current) return;
    setUserScrolling(true);
    if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current);
    userScrollTimerRef.current = setTimeout(() => {
      setUserScrolling(false);
    }, 4500);
  }, []);

  // Scroll-direction aware chrome hide/reveal in Canción + close open popovers + capture anchor
  const handleSongScroll = useCallback(() => {
    const container = songScrollRef.current;
    if (!container || isProgrammaticScrollRef.current || isOrientationAdjustingRef.current) return;
    const top = container.scrollTop;
    const delta = top - lastSongScrollTopRef.current;
    lastSongScrollTopRef.current = top;

    songReadingAnchorRef.current = captureReadingAnchor(container, 'data-lyric-idx');

    if (Math.abs(delta) > 4) {
      closeTransientPopovers();
    }

    if (delta > 14 && top > 60) {
      setChromeVisible(false);
    } else if (delta < -10) {
      revealChrome();
    }
  }, [closeTransientPopovers, revealChrome]);

  // Scroll-direction aware chrome hide/reveal in Guion + close open popovers + capture anchor
  const handleGuionScroll = useCallback(() => {
    const container = guionScrollRef.current;
    if (!container || isProgrammaticScrollRef.current || isOrientationAdjustingRef.current) return;
    const top = container.scrollTop;
    const delta = top - lastGuionScrollTopRef.current;
    lastGuionScrollTopRef.current = top;

    // Scroll caused by a timeline scrub follows the finger: never treat it as manual
    // reading (no chrome hide/reveal flicker, no popover closing mid-drag).
    if (timelineDragRef.current?.isDragging) return;

    guionReadingAnchorRef.current = captureReadingAnchor(container, 'data-guion-idx');

    if (Math.abs(delta) > 4) {
      closeTransientPopovers();
    }

    if (hasRestoredSessionRef.current) {
      saveRehearsalStateDebounced({ guionScrollTop: top }, 450);
    }

    // R4: while autoscroll is off or user is manually scrolling (desynced), keep controls pinned
    if (chromeLockedRef.current || guionUserScrolling) {
      setChromeVisible(true);
      return;
    }

    if (top <= 40) {
      setChromeVisible(true);
    } else if (delta > 12) {
      setChromeVisible(false);
    } else if (delta < -10) {
      revealChrome(4000);
    }
  }, [closeTransientPopovers, revealChrome, chromeLockedRef, guionUserScrolling]);

  // Throttled real-mouse pointer move on desktop reveals controls effortlessly
  const handleSurfacePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'mouse') return;
      const now = Date.now();
      if (now - lastMouseRevealTsRef.current < 220) return;
      lastMouseRevealTsRef.current = now;
      revealChrome();
    },
    [revealChrome]
  );

  const syncClockAnchor = useCallback((targetSeconds: number) => {
    testTimeOverrideRef.current = null;
    const now = performance.now();
    currentTimeRef.current = targetSeconds;
    clockBaseTimeRef.current = targetSeconds;
    clockAnchorPerfRef.current = now;
    syncAnchorRef.current = {
      mediaTime: targetSeconds,
      perfNow: now,
      lastRawYtTime: targetSeconds,
    };
    setCurrentTime(targetSeconds);
    if (hasRestoredSessionRef.current) {
      saveRehearsalStateDebounced({ songCurrentTime: targetSeconds }, 220);
    }
  }, []);

  const seekSongTo = useCallback(
    (targetSeconds: number, autoPlay?: boolean) => {
      const clamped = Math.max(0, Math.min(duration, targetSeconds));
      syncClockAnchor(clamped);

      if (autoPlay === true) {
        pauseGuionPlaybackRef.current();
      }

      if (cancionMode === 'youtube') {
        if (playerRef.current && playerReady) {
          try {
            playerRef.current.seekTo(clamped, true);
            if (autoPlay === true) {
              unlockSongAudioForSafari();
              playerRef.current.playVideo();
            } else if (autoPlay === false) {
              playerRef.current.pauseVideo();
            }
          } catch {}
        }
      } else if (cancionMode === 'mp3') {
        seekSongAudio(clamped, autoPlay);
        if (autoPlay === true) {
          setIsPlaying(true);
        } else if (autoPlay === false) {
          setIsPlaying(false);
        }
      } else {
        if (autoPlay === true) {
          setIsPlaying(true);
        } else if (autoPlay === false) {
          setIsPlaying(false);
        }
      }
      updateMediaSessionPosition(duration, clamped, 1);
    },
    [cancionMode, duration, playerReady, seekSongAudio, syncClockAnchor, unlockSongAudioForSafari]
  );

  const handleSeekToLine = useCallback(
    (line: TimedLyricLine, idx: number, e: React.MouseEvent | React.KeyboardEvent) => {
      e.stopPropagation();
      closeTransientPopovers();
      setUserScrolling(false);
      if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current);
      scrollToActiveLyric(idx, true);
      seekSongTo(line.time, true);
      revealChrome(2600);
    },
    [closeTransientPopovers, revealChrome, scrollToActiveLyric, seekSongTo]
  );

  const togglePlayPause = useCallback(() => {
    testTimeOverrideRef.current = null;

    if (cancionMode === 'mp3') {
      const audio = songAudioRef.current;
      if (!audio) return;
      if (isPlaying) {
        try {
          audio.pause();
        } catch {}
        setIsPlaying(false);
        setChromeVisible(true);
        const saveT = audio.readyState >= 1 ? audio.currentTime : currentTimeRef.current;
        saveRehearsalStateDebounced({ songCurrentTime: saveT }, 120);
        return;
      }

      ensurePlaybackAudioSession();
      pauseGuionPlaybackRef.current();
      const atEnd = currentTimeRef.current >= duration - 0.15;
      const startAt = atEnd ? 0 : currentTimeRef.current;
      if (atEnd) {
        syncClockAnchor(0);
      }
      const needsSeek =
        audio.readyState === 0 ||
        atEnd ||
        Math.abs(audio.currentTime - startAt) > 0.35;
      if (needsSeek) {
        seekSongAudio(startAt, true);
      } else {
        try {
          const p = audio.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => setIsPlaying(false));
          }
        } catch {
          setIsPlaying(false);
        }
      }
      setIsPlaying(true);
      scheduleChromeAutoHide(2600);
      return;
    }

    if (cancionMode === 'clock') {
      setIsPlaying((prev) => {
        const next = !prev;
        if (next) {
          pauseGuionPlaybackRef.current();
          scheduleChromeAutoHide(2600);
        } else {
          setChromeVisible(true);
          saveRehearsalStateDebounced({ songCurrentTime: currentTimeRef.current }, 120);
        }
        return next;
      });
      return;
    }

    if (!playerRef.current || !playerReady) return;
    if (isPlaying) {
      playerRef.current.pauseVideo();
      setChromeVisible(true);
      saveRehearsalStateDebounced({ songCurrentTime: currentTimeRef.current }, 120);
    } else {
      pauseGuionPlaybackRef.current();
      unlockSongAudioForSafari();
      playerRef.current.playVideo();
      scheduleChromeAutoHide(2600);
    }
  }, [
    cancionMode,
    duration,
    isPlaying,
    playerReady,
    scheduleChromeAutoHide,
    seekSongAudio,
    syncClockAnchor,
    unlockSongAudioForSafari,
  ]);
  togglePlayPauseRef.current = togglePlayPause;

  // Guion scenes & role cue navigation
  const guionScenes = useMemo(
    () =>
      GUION_ITEMS.map((item, idx) => ({ item, idx })).filter(
        (x) => x.item.type === 'section'
      ),
    []
  );

  // Selected character cue indices (dialogues/poems, or stage cues for mimes)
  const roleCueIndices = useMemo(
    () =>
      GUION_ITEMS.map((item, idx) => ({ item, idx }))
        .filter((x) => {
          if (currentRoleInfo.isMimeOnly) {
            return x.item.type === 'stage' && doesStageTextMentionRole(x.item.text, selectedRole);
          }
          return (
            (x.item.type === 'dialogue' || x.item.type === 'poem') &&
            doesSpeakerMatchRole(x.item.speaker, selectedRole) &&
            !x.item.isContinuation
          );
        })
        .map((x) => x.idx),
    [currentRoleInfo.isMimeOnly, selectedRole]
  );

  useEffect(() => {
    const container = guionScrollRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (
          guionIsPlaying ||
          guionTestOverrideRef.current ||
          isProgrammaticScrollRef.current ||
          isOrientationAdjustingRef.current ||
          // While scrubbing the timeline, the finger is the source of truth: a late
          // intersection event must not snap the time back to whatever cue is in view.
          timelineDragRef.current?.isDragging
        )
          return;
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.getAttribute('data-guion-idx'));
            if (!Number.isNaN(idx)) {
              setActiveGuionLineIdx(idx);
              const mapped = guionSegmentMap.get(idx);
              if (mapped) {
                setGuionPosition(mapped.sceneIndex, mapped.segment.sceneStart);
              }
            }
          }
        });
      },
      {
        root: container,
        rootMargin: '-18% 0px -58% 0px',
        threshold: 0,
      }
    );

    const els = container.querySelectorAll('[data-guion-idx]');
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [guionIsPlaying, guionSegmentMap, onlyJoaquinFilter, setGuionPosition]);

  const scrollToGuionItem = useCallback((idx: number, smooth = true) => {
    if (isOrientationAdjustingRef.current) return;
    const container = guionScrollRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`[data-guion-idx="${idx}"]`);
    if (el) {
      isProgrammaticScrollRef.current = true;
      const targetTop = Math.max(
        0,
        el.offsetTop - container.clientHeight * 0.3 + el.clientHeight * 0.35
      );
      guionReadingAnchorRef.current = {
        idx,
        progressWithinEl: 0.35,
        viewportFrac: 0.3,
        atTop: targetTop <= 4,
      };
      container.scrollTo({
        top: targetTop,
        behavior: smooth ? 'smooth' : 'auto',
      });
      setActiveGuionLineIdx(idx);
      // Only the LATEST programmatic scroll may release the flag: an older timer firing
      // mid-scrub would make our own scroll look like a manual one (desync + jumps).
      const token = ++programmaticScrollTokenRef.current;
      setTimeout(() => {
        if (token === programmaticScrollTokenRef.current && !isOrientationAdjustingRef.current) {
          isProgrammaticScrollRef.current = false;
          lastGuionScrollTopRef.current = container.scrollTop;
          guionReadingAnchorRef.current = captureReadingAnchor(container, 'data-guion-idx');
        }
      }, 480);
    }
  }, []);

  const markGuionUserManualScroll = useCallback(() => {
    setGuionUserScrolling(true);
    if (guionUserScrollTimerRef.current) clearTimeout(guionUserScrollTimerRef.current);
    guionUserScrollTimerRef.current = setTimeout(() => {
      setGuionUserScrolling(false);
    }, 6000);
  }, []);

  // Hydrate master Guion MP3 (`/tts/guion-completo.mp3`) from local Cache Storage Blob ObjectURL
  useEffect(() => {
    let cancelled = false;
    const hydrateGuionMasterSrc = async () => {
      const audio = guionAudioRef.current;
      if (!audio) return;

      const resolved = await resolvePlayableAudioUrl(FULL_GUION_AUDIO_URL);
      if (cancelled) return;

      if (!resolved.fromCache && !isOnline) {
        return;
      }

      const nextSrc = resolved.fromCache ? resolved.src : FULL_GUION_AUDIO_URL;
      if (guionResolvedSrcRef.current === nextSrc && audio.src) {
        return;
      }
      if (!audio.paused && audio.src) {
        return;
      }

      const restoreTime = globalGuionTimeRef.current;
      guionResolvedSrcRef.current = nextSrc;
      audio.src = nextSrc;
      audio.playbackRate = guionPlaybackRate;
      audio.defaultPlaybackRate = guionPlaybackRate;
      audio.preservesPitch = true;
      audio.load();
      if (restoreTime > 0) {
        const onLoaded = () => {
          audio.removeEventListener('loadedmetadata', onLoaded);
          try {
            audio.currentTime = restoreTime;
          } catch {}
        };
        audio.addEventListener('loadedmetadata', onLoaded);
      }
    };

    void hydrateGuionMasterSrc();
    const onLocalReady = () => {
      void hydrateGuionMasterSrc();
    };
    window.addEventListener('play-local-audio-ready', onLocalReady);
    return () => {
      cancelled = true;
      window.removeEventListener('play-local-audio-ready', onLocalReady);
    };
  }, [guionAudioCached, isOnline, guionPlaybackRate]);

  // Refresh cached scene count on mount & online transitions
  useEffect(() => {
    void countCachedScenes(GUION_TTS_MANIFEST.scenes).then(setCachedScenesCount);
  }, [isOnline, guionAudioCached]);

  // Deterministic browser test hook for Guion TTS, Multi-Role & Word-Sync inspection
  useEffect(() => {
    window.__setGuionTestState = (state) => {
      if (!state) {
        guionTestOverrideRef.current = false;
        return;
      }
      guionTestOverrideRef.current = true;
      setGuionIsPlaying(false);
      if (guionAudioRef.current) {
        try {
          guionAudioRef.current.pause();
        } catch {}
      }
      if (typeof state.selectedRole === 'string') {
        updateSelectedRole(state.selectedRole);
      }
      if (typeof state.muteRole === 'boolean') {
        setMuteJoaquinRole(state.muteRole);
      }
      if (typeof state.globalTime === 'number' && Number.isFinite(state.globalTime)) {
        const pos = globalTimeToScenePosition(GUION_TTS_MANIFEST, state.globalTime);
        setGuionPosition(pos.sceneIndex, pos.sceneTime);
        const sc = GUION_TTS_MANIFEST.scenes[pos.sceneIndex];
        const hit = sc ? findSegmentAtSceneTime(sc.segments, pos.sceneTime) : null;
        if (hit) setActiveGuionLineIdx(hit.segment.guionIdx);
        return;
      }
      const scIdx = Math.max(
        0,
        Math.min(GUION_TTS_MANIFEST.scenes.length - 1, state.sceneIndex ?? 0)
      );
      const sc = GUION_TTS_MANIFEST.scenes[scIdx];
      const clampedT = Math.max(0, Math.min(sc.duration, state.sceneTime ?? 0));
      setGuionPosition(scIdx, clampedT);
      const hit = findSegmentAtSceneTime(sc.segments, clampedT);
      if (hit) {
        setActiveGuionLineIdx(hit.segment.guionIdx);
      }
    };
    return () => {
      delete window.__setGuionTestState;
    };
  }, [setGuionPosition, updateSelectedRole]);

  // Stop native Web Speech fallback helper
  const stopNativeSpeechFallback = useCallback(() => {
    if (nativeFallbackCancelRef.current) {
      nativeFallbackCancelRef.current();
      nativeFallbackCancelRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  }, []);

  // Hybrid Fallback Runner: Web Speech API + 60fps boundary/syllable interpolator
  const startNativeSpeechFrom = useCallback(
    (sceneIdx: number, startSec: number) => {
      stopNativeSpeechFallback();
      const scene = GUION_TTS_MANIFEST.scenes[sceneIdx];
      if (!scene) return;

      setGuionEngineMode('web-speech-fallback');
      setGuionSceneIdx(sceneIdx);
      setGuionIsPlaying(true);

      let cancelled = false;
      let rafId = 0;

      const hit = findSegmentAtSceneTime(scene.segments, startSec);
      let segPointer = hit ? hit.index : 0;

      const runSegment = (idxInScene: number) => {
        if (cancelled) return;
        if (idxInScene >= scene.segments.length) {
          // Advance to next scene seamlessly
          if (sceneIdx + 1 < GUION_TTS_MANIFEST.scenes.length) {
            startNativeSpeechFrom(sceneIdx + 1, 0);
          } else {
            setGuionIsPlaying(false);
          }
          return;
        }

        const seg = scene.segments[idxInScene];
        setActiveGuionLineIdx(seg.guionIdx);
        setGuionSceneTime(seg.sceneStart);

        const segDurMs =
          (Math.max(0.4, seg.sceneEnd - seg.sceneStart) * 1000) / guionPlaybackRate;
        const t0 = performance.now();

        const stepClock = (now: number) => {
          if (cancelled) return;
          const frac = Math.min(1, (now - t0) / segDurMs);
          const simSec = seg.sceneStart + frac * (seg.sceneEnd - seg.sceneStart);
          setGuionSceneTime(simSec);
          if (frac < 1) {
            rafId = requestAnimationFrame(stepClock);
          }
        };
        rafId = requestAnimationFrame(stepClock);

        const shouldMuteVoice =
          muteJoaquinRoleRef.current && shouldMuteSegmentForRole(seg, selectedRoleRef.current);
        const canUseWebSpeech =
          typeof window !== 'undefined' &&
          'speechSynthesis' in window &&
          !shouldMuteVoice;

        if (canUseWebSpeech) {
          try {
            const rawItem = GUION_ITEMS[seg.guionIdx];
            const textToSpeak =
              rawItem?.type === 'poem'
                ? (rawItem.lines || []).join('. ')
                : rawItem?.text || '';
            const utt = new SpeechSynthesisUtterance(textToSpeak);
            utt.lang = 'es-MX';
            utt.rate = guionPlaybackRate;
            const preferMale = PLAY.roles.some(
              (role) => role.preferMaleVoice && (role.id === seg.speaker || role.speakerTags.includes(seg.speaker))
            );
            const v = selectBestNativeSpanishVoice(preferMale);
            if (v) utt.voice = v;

            let finished = false;
            const finishSeg = () => {
              if (finished || cancelled) return;
              finished = true;
              cancelAnimationFrame(rafId);
              runSegment(idxInScene + 1);
            };
            utt.onend = finishSeg;
            utt.onerror = finishSeg;
            // Safety timer in case mobile WebSpeech swallows onend
            const safetyTimer = setTimeout(finishSeg, segDurMs + 1200);
            const prevCancel = nativeFallbackCancelRef.current;
            nativeFallbackCancelRef.current = () => {
              cancelled = true;
              clearTimeout(safetyTimer);
              cancelAnimationFrame(rafId);
              prevCancel?.();
            };
            window.speechSynthesis.speak(utt);
            return;
          } catch {
            // Fall through to pure timed rehearsal clock
          }
        }

        // Silent timed rehearsal cue (when the role's voice is muted for actor practice or headless environment)
        const timer = setTimeout(() => {
          cancelAnimationFrame(rafId);
          runSegment(idxInScene + 1);
        }, segDurMs);

        nativeFallbackCancelRef.current = () => {
          cancelled = true;
          clearTimeout(timer);
          cancelAnimationFrame(rafId);
        };
      };

      nativeFallbackCancelRef.current = () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
      };

      runSegment(segPointer);
    },
    [guionPlaybackRate, muteJoaquinRole, stopNativeSpeechFallback]
  );

  // Helper to reconcile master Guion global time -> active scene, cue & background role muting
  const applyMasterGuionTime = useCallback(
    (rawGlobalSec: number, syncUi = true) => {
      const totalDur = Math.max(0.1, GUION_TTS_MANIFEST.totalDuration);
      const clampedGlobal = Math.max(0, Math.min(totalDur, rawGlobalSec));
      globalGuionTimeRef.current = clampedGlobal;

      const { sceneIndex, sceneTime } = globalTimeToScenePosition(GUION_TTS_MANIFEST, clampedGlobal);
      guionSceneIdxRef.current = sceneIndex;
      guionSceneTimeRef.current = sceneTime;

      const scene = GUION_TTS_MANIFEST.scenes[sceneIndex];
      let nextLineIdx: number | null = null;
      if (scene) {
        const hit = findSegmentAtSceneTime(scene.segments, sceneTime);
        if (hit) {
          const shouldMute =
            muteJoaquinRoleRef.current &&
            shouldMuteSegmentForRole(hit.segment, selectedRoleRef.current);
          const audio = guionAudioRef.current;
          if (audio && audio.muted !== shouldMute) {
            audio.muted = shouldMute;
          }
          nextLineIdx = hit.segment.guionIdx;
          activeGuionLineIdxRef.current = nextLineIdx;
        }
      }

      const shouldCommitUi = syncUi && isDocumentVisibleRef.current;
      if (shouldCommitUi) {
        setGlobalGuionTime(clampedGlobal);
        setGuionSceneIdx((prev) => (prev !== sceneIndex ? sceneIndex : prev));
        setGuionSceneTime(sceneTime);
        if (nextLineIdx !== null) {
          setActiveGuionLineIdx((prev) => (prev !== nextLineIdx ? nextLineIdx : prev));
        }
        if (hasRestoredSessionRef.current) {
          const now = Date.now();
          if (now - lastSavedGuionTimeTsRef.current >= 2500) {
            lastSavedGuionTimeTsRef.current = now;
            saveRehearsalStateDebounced({ guionGlobalTime: clampedGlobal }, 450);
          }
        }
      }
    },
    []
  );

  // Track document visibility so locked/backgrounded phone incurs zero React/rAF CPU churn
  useEffect(() => {
    const onVisibilityChange = () => {
      const visible = document.visibilityState !== 'hidden';
      isDocumentVisibleRef.current = visible;
      if (!visible) {
        if (hasRestoredSessionRef.current) {
          saveRehearsalStateDebounced(
            {
              guionGlobalTime: globalGuionTimeRef.current,
              songCurrentTime: currentTimeRef.current,
            },
            0
          );
        }
        return;
      }
      // Reconcile UI immediately when screen wakes up
      const gAudio = guionAudioRef.current;
      if (gAudio && gAudio.readyState >= 1 && !guionTestOverrideRef.current) {
        const isSceneFallback = gAudio.src && /scene-\d+\.mp3/.test(gAudio.src);
        const gT = isSceneFallback
          ? (GUION_TTS_MANIFEST.scenes[guionSceneIdxRef.current]?.globalStart ?? 0) +
            (gAudio.currentTime || 0)
          : gAudio.currentTime || globalGuionTimeRef.current;
        applyMasterGuionTime(gT, true);
      }
      const sAudio = songAudioRef.current;
      if (
        sAudio &&
        sAudio.readyState >= 1 &&
        cancionModeRef.current === 'mp3' &&
        testTimeOverrideRef.current === null
      ) {
        const { mediaTime } = reconcileMediaElementTime(sAudio, currentTimeRef.current, 0.2);
        currentTimeRef.current = mediaTime;
        setCurrentTime(mediaTime);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [applyMasterGuionTime]);

  // Start or seek continuous full-Guion playback (`/tts/guion-completo.mp3` local Blob)
  const playGuionAtGlobal = useCallback(
    async (targetGlobalSec: number) => {
      ensurePlaybackAudioSession();
      guionTestOverrideRef.current = false;
      guionEndedRef.current = false;
      stopNativeSpeechFallback();

      const totalDur = Math.max(0.1, GUION_TTS_MANIFEST.totalDuration);
      const clampedGlobal = Math.max(0, Math.min(totalDur - 0.05, targetGlobalSec));
      const { sceneIndex, sceneTime } = globalTimeToScenePosition(GUION_TTS_MANIFEST, clampedGlobal);

      // Pause Canción (YouTube or local MP3) so both tracks never overlap
      if (playerRef.current) {
        try {
          playerRef.current.pauseVideo();
        } catch {}
      }
      if (songAudioRef.current) {
        try {
          songAudioRef.current.pause();
        } catch {}
      }
      setIsPlaying(false);

      applyMasterGuionTime(clampedGlobal);

      const audio = guionAudioRef.current;
      if (!audio) {
        startNativeSpeechFrom(sceneIndex, sceneTime);
        return;
      }

      // iOS Safari lock-screen critical fast-path:
      // If master <audio> is already hydrated, call audio.play() SYNCHRONOUSLY inside the user tap gesture
      // without any `await` gap so iOS never rejects with NotAllowedError or drops to Web Speech API.
      const isMasterReady =
        Boolean(audio.src) &&
        audio.readyState >= 1 &&
        !/scene-\d+\.mp3/.test(audio.src) &&
        (audio.src.startsWith('blob:') || audio.src.includes('guion-completo.mp3'));

      if (isMasterReady) {
        audio.playbackRate = guionPlaybackRate;
        audio.defaultPlaybackRate = guionPlaybackRate;
        audio.preservesPitch = true;
        try {
          if (Math.abs(audio.currentTime - clampedGlobal) > 0.15) {
            audio.currentTime = clampedGlobal;
          }
        } catch {}
        try {
          const playPromise = audio.play();
          setGuionEngineMode(audio.src.startsWith('blob:') ? 'polly-offline' : 'polly-online');
          await playPromise;
          setGuionIsPlaying(true);
          updateMediaSessionPosition(totalDur, clampedGlobal, guionPlaybackRate);
          scheduleChromeAutoHide(3200);
          return;
        } catch {
          // If an iOS blob: URL was evicted while online, recover below with direct HTTP URL instead of Web Speech
        }
      }

      const fullCached = await isFullGuionCachedOffline();
      const targetScene = GUION_TTS_MANIFEST.scenes[sceneIndex];
      const sceneCached =
        !fullCached && targetScene
          ? (await resolvePlayableAudioUrl(targetScene.audioUrl)).fromCache
          : false;

      if (!window.navigator.onLine && !fullCached && !sceneCached) {
        startNativeSpeechFrom(sceneIndex, sceneTime);
        return;
      }

      try {
        // Prefer continuous local master Blob; fallback offline to individual cached scene if only that scene was cached in tests
        if (!fullCached && !window.navigator.onLine && sceneCached && targetScene) {
          setGuionEngineMode('polly-offline');
          const resolvedScene = await resolvePlayableAudioUrl(targetScene.audioUrl);
          if (guionResolvedSrcRef.current !== resolvedScene.src) {
            guionResolvedSrcRef.current = resolvedScene.src;
            audio.src = resolvedScene.src;
            audio.load();
          }
          audio.playbackRate = guionPlaybackRate;
          audio.defaultPlaybackRate = guionPlaybackRate;
          audio.preservesPitch = true;
          const playScene = async () => {
            ensurePlaybackAudioSession();
            try {
              audio.currentTime = Math.max(0, Math.min(targetScene.duration - 0.05, sceneTime));
            } catch {}
            await audio.play();
            setGuionIsPlaying(true);
            scheduleChromeAutoHide(3200);
          };
          if (audio.readyState >= 1) await playScene();
          else {
            await new Promise<void>((resolve, reject) => {
              const onMeta = () => {
                audio.removeEventListener('loadedmetadata', onMeta);
                audio.removeEventListener('error', onErr);
                resolve();
              };
              const onErr = () => {
                audio.removeEventListener('loadedmetadata', onMeta);
                audio.removeEventListener('error', onErr);
                reject(new Error('Scene audio load failed'));
              };
              audio.addEventListener('loadedmetadata', onMeta);
              audio.addEventListener('error', onErr);
            });
            await playScene();
          }
          return;
        }

        const resolvedMaster = await resolvePlayableAudioUrl(FULL_GUION_AUDIO_URL);
        setGuionEngineMode(resolvedMaster.fromCache ? 'polly-offline' : 'polly-online');
        const desiredSrc = resolvedMaster.fromCache ? resolvedMaster.src : FULL_GUION_AUDIO_URL;

        const loadAndPlayMaster = async (srcToUse: string) => {
          ensurePlaybackAudioSession();
          if (guionResolvedSrcRef.current !== srcToUse || audio.src !== srcToUse) {
            guionResolvedSrcRef.current = srcToUse;
            audio.src = srcToUse;
            audio.load();
          }
          audio.playbackRate = guionPlaybackRate;
          audio.defaultPlaybackRate = guionPlaybackRate;
          audio.preservesPitch = true;

          const seekAndPlay = async () => {
            try {
              audio.currentTime = clampedGlobal;
            } catch {}
            await audio.play();
            setGuionIsPlaying(true);
            updateMediaSessionPosition(totalDur, clampedGlobal, guionPlaybackRate);
            scheduleChromeAutoHide(3200);
          };

          if (audio.readyState >= 1) {
            await seekAndPlay();
          } else {
            await new Promise<void>((resolve, reject) => {
              const onMeta = () => {
                audio.removeEventListener('loadedmetadata', onMeta);
                audio.removeEventListener('error', onErr);
                resolve();
              };
              const onErr = () => {
                audio.removeEventListener('loadedmetadata', onMeta);
                audio.removeEventListener('error', onErr);
                reject(new Error('Master audio load failed'));
              };
              audio.addEventListener('loadedmetadata', onMeta);
              audio.addEventListener('error', onErr);
            });
            await seekAndPlay();
          }
        };

        try {
          await loadAndPlayMaster(desiredSrc);
        } catch (primaryErr) {
          // If cached blob: failed on iOS while online, retry direct HTTP master MP3 before falling back to Web Speech
          if (window.navigator.onLine && desiredSrc !== FULL_GUION_AUDIO_URL) {
            setGuionEngineMode('polly-online');
            await loadAndPlayMaster(FULL_GUION_AUDIO_URL);
          } else {
            throw primaryErr;
          }
        }
      } catch {
        startNativeSpeechFrom(sceneIndex, sceneTime);
      }
    },
    [
      applyMasterGuionTime,
      guionPlaybackRate,
      scheduleChromeAutoHide,
      startNativeSpeechFrom,
      stopNativeSpeechFallback,
    ]
  );

  const playGuionAt = useCallback(
    async (sceneIdx: number, sceneSec: number) => {
      const targetScene = GUION_TTS_MANIFEST.scenes[sceneIdx];
      if (!targetScene) return;
      const targetGlobal = (targetScene.globalStart ?? 0) + Math.max(0, sceneSec);
      await playGuionAtGlobal(targetGlobal);
    },
    [playGuionAtGlobal]
  );

  const pauseGuionPlayback = useCallback(() => {
    stopNativeSpeechFallback();
    if (guionAudioRef.current) {
      try {
        guionAudioRef.current.pause();
      } catch {}
    }
    setGuionIsPlaying(false);
    setChromeVisible(true);
    if (hasRestoredSessionRef.current) {
      saveRehearsalStateDebounced({ guionGlobalTime: globalGuionTimeRef.current }, 120);
    }
  }, [stopNativeSpeechFallback]);
  pauseGuionPlaybackRef.current = pauseGuionPlayback;

  const handleGuionCueTextClick = useCallback(
    (
      idx: number,
      mappedSeg: { sceneIndex: number; segment: GuionTtsSegment } | undefined,
      e: React.MouseEvent | React.KeyboardEvent
    ) => {
      e.stopPropagation();
      closeTransientPopovers();
      setActiveGuionLineIdx(idx);
      if (mappedSeg) {
        void playGuionAt(mappedSeg.sceneIndex, mappedSeg.segment.sceneStart);
      }
    },
    [closeTransientPopovers, playGuionAt]
  );

  const handleJumpToSongFromGuion = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      closeTransientPopovers();
      pauseGuionPlayback();
      switchToPane('cancion');
      seekSongTo(0, true);
    },
    [closeTransientPopovers, pauseGuionPlayback, seekSongTo, switchToPane]
  );

  const toggleGuionPlayPause = useCallback(() => {
    if (guionIsPlaying) {
      pauseGuionPlayback();
      return;
    }
    const totalDur = GUION_TTS_MANIFEST.totalDuration;
    const resumeBase = computeRestartOrResumeTime(
      globalGuionTimeRef.current,
      totalDur,
      guionEndedRef.current
    );
    if (resumeBase === 0 && (guionEndedRef.current || globalGuionTimeRef.current >= totalDur - 0.2)) {
      guionEndedRef.current = false;
      void playGuionAtGlobal(0);
      return;
    }
    const mapped = guionSegmentMap.get(activeGuionLineIdx);
    if (
      mapped &&
      (mapped.sceneIndex !== guionSceneIdx ||
        guionSceneTime < mapped.segment.sceneStart - 0.5 ||
        guionSceneTime > mapped.segment.sceneEnd + 0.5)
    ) {
      void playGuionAt(mapped.sceneIndex, mapped.segment.sceneStart);
    } else {
      void playGuionAtGlobal(resumeBase);
    }
  }, [
    activeGuionLineIdx,
    guionIsPlaying,
    guionSceneIdx,
    guionSceneTime,
    guionSegmentMap,
    pauseGuionPlayback,
    playGuionAt,
    playGuionAtGlobal,
  ]);
  toggleGuionPlayPauseRef.current = toggleGuionPlayPause;

  // ── R1: Timeline global helpers ──
  const commitGlobalTime = useCallback(
    (nextGlobalTime: number) => {
      const model = guionTimelineModelRef.current;
      if (!model) return;
      const clamped = Math.max(0, Math.min(model.totalDuration, nextGlobalTime));
      guionEndedRef.current = false;
      applyMasterGuionTime(clamped);
      const { sceneIndex, sceneTime } = globalTimeToScenePosition(GUION_TTS_MANIFEST, clamped);
      const scene = GUION_TTS_MANIFEST.scenes[sceneIndex];
      const hit = scene ? findSegmentAtSceneTime(scene.segments, sceneTime) : null;
      if (hit) scrollToGuionItem(hit.segment.guionIdx, true);
      // Move the master audio first (synchronously) so the playback sync can never read the
      // pre-scrub position for a frame and pull the script back before jumping forward again.
      const audio = guionAudioRef.current;
      if (audio && audio.readyState >= 1 && (audio.src.startsWith('blob:') || audio.src.includes('guion-completo.mp3'))) {
        try {
          audio.currentTime = clamped;
        } catch {}
      }
      if (guionIsPlaying) {
        void playGuionAtGlobal(clamped);
      } else {
        updateMediaSessionPosition(model.totalDuration, clamped, guionPlaybackRateRef.current);
      }
      if (hasRestoredSessionRef.current) {
        saveRehearsalStateDebounced({ guionGlobalTime: clamped }, 180);
      }
      revealChrome(4200);
    },
    [applyMasterGuionTime, guionIsPlaying, playGuionAtGlobal, revealChrome, scrollToGuionItem]
  );

  const timelineRef = useRef<HTMLDivElement>(null);
  const globalGuionTimeRef = useRef<number>(0);
  globalGuionTimeRef.current = globalGuionTime;
  const guionSceneTimeRef = useRef<number>(0);
  guionSceneTimeRef.current = guionSceneTime;
  const guionSceneIdxRef = useRef<number>(0);
  guionSceneIdxRef.current = guionSceneIdx;

  // Raw DOM listeners for both Mouse and Touch on the FULL-GUION Timeline (unlimited 1:1 linear drag + cross-scene zoom loupe)
  useEffect(() => {
    const el = timelineRef.current;
    if (!el) return;

    const getClientX = (e: MouseEvent | TouchEvent): number | null => {
      if ('touches' in e) {
        if (e.touches.length > 0) return e.touches[0].clientX;
        if (e.changedTouches.length > 0) return e.changedTouches[0].clientX;
        return null;
      }
      return e.clientX;
    };

    let lastDraggedGuionIdx = -1;

    const applyScrubPosition = (clientX: number, isStart: boolean) => {
      const rect = el.getBoundingClientRect();
      const model = guionTimelineModelRef.current;
      if (!model || rect.width <= 0 || model.totalDuration <= 0) return;

      const drag = timelineDragRef.current;
      if (!isStart && drag && Math.abs(clientX - drag.startX) > 2) {
        drag.moved = true;
      }

      // Touch-down seeks to the touched point; after that the drag is RELATIVE and linear (1:1,
      // no resistance). Relative mapping matters because the bar widens when the capsule expands:
      // an absolute mapping would make the time jump on the first move.
      let nextTime: number;
      if (!isStart && drag) {
        const deltaFraction = (clientX - drag.startX) / Math.max(1, rect.width);
        nextTime = Math.max(
          0,
          Math.min(model.totalDuration, drag.startTime + deltaFraction * model.totalDuration)
        );
      } else {
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        nextTime = ratio * model.totalDuration;
      }

      if (drag) {
        drag.lastGlobalTime = nextTime;
      }

      applyMasterGuionTime(nextTime);
      const { sceneIndex, sceneTime } = globalTimeToScenePosition(GUION_TTS_MANIFEST, nextTime);
      const scene = GUION_TTS_MANIFEST.scenes[sceneIndex];
      const hit = scene ? findSegmentAtSceneTime(scene.segments, sceneTime) : null;
      if (hit && hit.segment.guionIdx !== lastDraggedGuionIdx) {
        lastDraggedGuionIdx = hit.segment.guionIdx;
        setActiveGuionLineIdx(hit.segment.guionIdx);
        scrollToGuionItem(hit.segment.guionIdx, false);
        if (!isStart) {
          const isRoleSeg = doesSpeakerMatchRole(hit.segment.speaker, selectedRoleRef.current);
          triggerTimelineHaptic(isRoleSeg ? 'enter-joaquin' : 'boundary');
        }
      }
    };

    const startDrag = (clientX: number) => {
      closeTransientPopovers();
      isInteractingChromeRef.current = true;
      setChromeVisible(true);
      setTimelineExpanded(true);
      lastDraggedGuionIdx = -1;
      const rect = el.getBoundingClientRect();
      const model = guionTimelineModelRef.current;
      const initialRatio =
        rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
      const anchorTime = model ? initialRatio * model.totalDuration : globalGuionTimeRef.current;
      timelineDragRef.current = {
        startTime: anchorTime,
        startX: clientX,
        isDragging: true,
        moved: false,
        lastGlobalTime: anchorTime,
      };
      applyScrubPosition(clientX, true);
    };

    const moveDrag = (clientX: number) => {
      const drag = timelineDragRef.current;
      if (!drag || !drag.isDragging) return;
      applyScrubPosition(clientX, false);
    };

    const endDrag = () => {
      const drag = timelineDragRef.current;
      if (drag) {
        // A tap (no movement) commits the point touched at mousedown, measured before the bar widened
        const targetTime = drag.moved ? drag.lastGlobalTime : drag.startTime;
        timelineDragRef.current = null;
        commitGlobalTime(targetTime);
      }
      isInteractingChromeRef.current = false;
      setTimelineExpanded(false);
      revealChrome(4200);
    };

    const onMouseDown = (e: MouseEvent) => {
      startDrag(e.clientX);
    };
    const onMouseMove = (e: MouseEvent) => {
      moveDrag(e.clientX);
    };
    const onTouchStart = (e: TouchEvent) => {
      const x = getClientX(e);
      if (x === null) return;
      if (e.cancelable) e.preventDefault();
      startDrag(x);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!timelineDragRef.current?.isDragging) return;
      const x = getClientX(e);
      if (x === null) return;
      if (e.cancelable) e.preventDefault();
      moveDrag(x);
    };

    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', endDrag);
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', endDrag);
    window.addEventListener('touchcancel', endDrag);
    el.addEventListener('pointercancel', endDrag);
    return () => {
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', endDrag);
      el.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', endDrag);
      window.removeEventListener('touchcancel', endDrag);
      el.removeEventListener('pointercancel', endDrag);
    };
  }, [applyMasterGuionTime, closeTransientPopovers, commitGlobalTime, revealChrome, scrollToGuionItem]);

  const handleTimelineClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
      );
      const model = guionTimelineModelRef.current;
      if (!model) return;
      commitGlobalTime(ratio * model.totalDuration);
    },
    [commitGlobalTime]
  );

  const handleTimelineKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const model = guionTimelineModelRef.current;
        if (!model) return;
        const step = Math.max(2, model.totalDuration / 80);
        const next = e.key === 'ArrowRight'
          ? Math.min(model.totalDuration, globalGuionTimeRef.current + step)
          : Math.max(0, globalGuionTimeRef.current - step);
        commitGlobalTime(next);
      }
    },
    [commitGlobalTime]
  );

  // Keep HTMLAudioElement playbackRate synced — applies on mount and on every rate change
  useEffect(() => {
    const applyRate = () => {
      const a = guionAudioRef.current;
      if (a) {
        a.playbackRate = guionPlaybackRate;
        a.defaultPlaybackRate = guionPlaybackRate;
        a.preservesPitch = true;
      }
    };
    applyRate();
  }, [guionPlaybackRate]);

  // Ensure playbackRate is applied the moment the Guion <audio> element mounts
  useEffect(() => {
    const a = guionAudioRef.current;
    if (!a) return;
    a.playbackRate = guionPlaybackRate;
    a.defaultPlaybackRate = guionPlaybackRate;
    a.preservesPitch = true;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Background-safe native media event listener (timeupdate/seeking/seeked) so iPhone Lock Screen keeps muting selectedRole & advancing scenes with ZERO React render overhead while locked!
  useEffect(() => {
    const audio = guionAudioRef.current;
    if (!audio) return;

    const handleAudioError = () => {
      if (
        window.navigator.onLine &&
        audio.src &&
        audio.src.startsWith('blob:') &&
        guionIsPlayingRef.current
      ) {
        const resumeAt = globalGuionTimeRef.current;
        guionResolvedSrcRef.current = FULL_GUION_AUDIO_URL;
        audio.src = FULL_GUION_AUDIO_URL;
        audio.playbackRate = guionPlaybackRateRef.current;
        audio.defaultPlaybackRate = guionPlaybackRateRef.current;
        audio.preservesPitch = true;
        audio.load();
        const onMeta = () => {
          audio.removeEventListener('loadedmetadata', onMeta);
          try {
            audio.currentTime = resumeAt;
            ensurePlaybackAudioSession();
            void audio.play();
          } catch {}
        };
        audio.addEventListener('loadedmetadata', onMeta);
      }
    };
    audio.addEventListener('error', handleAudioError);

    const detach = attachMediaSyncListeners(audio, (safeTime, reason) => {
      if (guionTestOverrideRef.current || guionEngineMode === 'web-speech-fallback') return;
      const isSceneFallback = audio.src && /scene-\d+\.mp3/.test(audio.src);
      const resolvedGlobal = isSceneFallback
        ? (GUION_TTS_MANIFEST.scenes[guionSceneIdxRef.current]?.globalStart ?? 0) + safeTime
        : safeTime;

      if (reason === 'playing') {
        ensurePlaybackAudioSession();
        guionEndedRef.current = false;
        setGuionIsPlaying(true);
        updateMediaSessionPosition(
          GUION_TTS_MANIFEST.totalDuration,
          resolvedGlobal,
          guionPlaybackRateRef.current
        );
      } else if (reason === 'pause') {
        if (!audio.ended) {
          setGuionIsPlaying(false);
          if (hasRestoredSessionRef.current) {
            saveRehearsalStateDebounced({ guionGlobalTime: globalGuionTimeRef.current }, 120);
          }
        }
      }

      // While the finger scrubs the timeline, the finger owns the time: the still-playing
      // audio must not pull the lyric/scroll back to its old position (it seeks on release).
      if (audio.src && !timelineDragRef.current?.isDragging) {
        applyMasterGuionTime(resolvedGlobal, isDocumentVisibleRef.current);
      }
    });

    return () => {
      audio.removeEventListener('error', handleAudioError);
      detach();
    };
  }, [applyMasterGuionTime, guionEngineMode]);

  // Immediately re-evaluate mute flag whenever user taps Mute toggle or switches character/scene
  useEffect(() => {
    const audio = guionAudioRef.current;
    if (!audio) return;
    const sc = GUION_TTS_MANIFEST.scenes[guionSceneIdx];
    const hit = sc ? findSegmentAtSceneTime(sc.segments, guionSceneTimeRef.current) : null;
    const shouldMute = Boolean(
      hit && muteJoaquinRole && shouldMuteSegmentForRole(hit.segment, selectedRole)
    );
    if (audio.muted !== shouldMute) {
      audio.muted = shouldMute;
    }
  }, [guionSceneIdx, muteJoaquinRole, selectedRole]);

  // Battery-friendly visibility-aware ~15fps rAF Synchronizer for continuous master Guion audio
  useEffect(() => {
    if (!guionIsPlaying || guionEngineMode === 'web-speech-fallback') return;
    const audio = guionAudioRef.current;
    if (!audio) return;

    let rafId = 0;
    let lastCommit = 0;

    const tick = (now: number) => {
      if (!isDocumentVisibleRef.current || guionTestOverrideRef.current) {
        rafId = 0;
        return;
      }
      if (now - lastCommit >= 64 && !timelineDragRef.current?.isDragging) {
        lastCommit = now;
        const t = audio.currentTime || 0;
        const isSceneFallback = audio.src && /scene-\d+\.mp3/.test(audio.src);
        if (isSceneFallback) {
          const sc = GUION_TTS_MANIFEST.scenes[guionSceneIdxRef.current];
          applyMasterGuionTime((sc?.globalStart ?? 0) + t, true);
        } else {
          applyMasterGuionTime(t, true);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (isDocumentVisibleRef.current && !rafId) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVis);
    startLoop();
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [applyMasterGuionTime, guionEngineMode, guionIsPlaying]);

  // Auto-scroll Guion smoothly as activeGuionLineIdx advances during narration
  useEffect(() => {
    if (!guionIsPlaying || !autoScroll || guionUserScrolling || activePane !== 'guion') {
      return;
    }
    // The scrub scrolls instantly on its own; a smooth narration scroll on top of it
    // is what made the script jump back and forth while dragging.
    if (timelineDragRef.current?.isDragging) return;
    scrollToGuionItem(activeGuionLineIdx, true);
  }, [activeGuionLineIdx, activePane, autoScroll, guionIsPlaying, guionUserScrolling, scrollToGuionItem]);

  // Keep globalGuionTime in sync when scene changes via dropdown (not during playback)
  useEffect(() => {
    if (guionIsPlaying) return;
    const model = guionTimelineModelRef.current;
    if (!model || model.totalDuration <= 0) return;
    const scene = GUION_TTS_MANIFEST.scenes[guionSceneIdx];
    if (!scene) return;
    const gStart = scene.globalStart ?? 0;
    setGlobalGuionTime(Math.max(0, Math.min(model.totalDuration, gStart + guionSceneTime)));
  }, [guionSceneIdx, guionSceneTime, guionIsPlaying]);

  const jumpToNextJoaquinCue = useCallback(() => {
    const nextIdx =
      roleCueIndices.find((idx) => idx > activeGuionLineIdx) ??
      roleCueIndices[0];
    if (nextIdx !== undefined) {
      scrollToGuionItem(nextIdx);
      const mapped = guionSegmentMap.get(nextIdx);
      if (mapped) {
        if (guionIsPlaying) {
          void playGuionAt(mapped.sceneIndex, mapped.segment.sceneStart);
        } else {
          setGuionPosition(mapped.sceneIndex, mapped.segment.sceneStart);
        }
      }
    }
  }, [activeGuionLineIdx, guionIsPlaying, guionSegmentMap, playGuionAt, roleCueIndices, scrollToGuionItem, setGuionPosition]);

  // Tap vs Long-Press (>=420ms) gesture state for the multi-character practice button
  const practiceHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const practiceLongPressTriggeredRef = useRef<boolean>(false);
  const practicePointerStartRef = useRef<{ x: number; y: number } | null>(null);

  const clearPracticeHoldTimer = useCallback(() => {
    if (practiceHoldTimerRef.current) {
      clearTimeout(practiceHoldTimerRef.current);
      practiceHoldTimerRef.current = null;
    }
  }, []);

  const handlePracticePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      practiceLongPressTriggeredRef.current = false;
      practicePointerStartRef.current = { x: e.clientX, y: e.clientY };
      clearPracticeHoldTimer();
      practiceHoldTimerRef.current = setTimeout(() => {
        practiceLongPressTriggeredRef.current = true;
        practiceHoldTimerRef.current = null;
        triggerTimelineHaptic('enter-joaquin');
        setRolePickerOpen(true);
        setGuionMenuOpen(false);
        setStatusPopoverOpen(false);
        revealChrome(8000);
      }, 420);
    },
    [clearPracticeHoldTimer, revealChrome]
  );

  const handlePracticePointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const start = practicePointerStartRef.current;
      if (!start || !practiceHoldTimerRef.current) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) {
        clearPracticeHoldTimer();
      }
    },
    [clearPracticeHoldTimer]
  );

  const handlePracticePointerUpOrCancel = useCallback(() => {
    clearPracticeHoldTimer();
    practicePointerStartRef.current = null;
  }, [clearPracticeHoldTimer]);

  const handlePracticeClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      clearPracticeHoldTimer();
      if (practiceLongPressTriggeredRef.current) {
        practiceLongPressTriggeredRef.current = false;
        return;
      }
      if (e.shiftKey) {
        setRolePickerOpen(true);
        revealChrome(8000);
        return;
      }
      setMuteJoaquinRole((v) => !v);
      revealChrome(4200);
    },
    [clearPracticeHoldTimer, revealChrome]
  );

  // Lock Screen ⏮ / ⏭ in the Guion: up / down one dialogue line. Like a music player, ⏮
  // first restarts the current line (if more than 2 s in), then goes to the previous one.
  const stepGuionLine = useCallback(
    (dir: -1 | 1) => {
      const all = allTimelineSegmentsRef.current;
      if (all.length === 0) return;
      const t = globalGuionTimeRef.current;
      const cur = findSegmentIndexAtTime(all, t);
      // ▼ on the last line: nothing below it (never jump back to its start)
      if (dir > 0 && cur >= all.length - 1) return;
      const targetIdx =
        dir < 0
          ? cur >= 0 && t - all[cur].globalStart > 2
            ? cur
            : Math.max(0, cur - 1)
          : Math.min(all.length - 1, cur + 1);
      const target = all[targetIdx];
      if (!target) return;
      const total = GUION_TTS_MANIFEST.totalDuration;
      const startAt = Math.max(0, Math.min(total, target.globalStart + 0.02));
      guionEndedRef.current = false;
      const audio = guionAudioRef.current;
      if (
        audio &&
        audio.readyState >= 1 &&
        (audio.src.startsWith('blob:') || audio.src.includes('guion-completo.mp3'))
      ) {
        try {
          audio.currentTime = startAt;
        } catch {}
      }
      if (guionIsPlayingRef.current) {
        void playGuionAtGlobal(startAt);
      } else {
        applyMasterGuionTime(startAt);
        updateMediaSessionPosition(total, startAt, guionPlaybackRateRef.current);
      }
      if (hasRestoredSessionRef.current) {
        saveRehearsalStateDebounced({ guionGlobalTime: startAt }, 180);
      }
      setGuionUserScrolling(false);
      scrollToGuionItem(target.segId, true);
      revealChrome(4200);
    },
    [applyMasterGuionTime, playGuionAtGlobal, revealChrome, scrollToGuionItem]
  );

  // Lock Screen ⏮ / ⏭ in the Canción: up / down one lyric line (same restart-first rule)
  const stepSongLine = useCallback(
    (dir: -1 | 1) => {
      const lines = PRIMARY_SONG_LYRICS;
      if (lines.length === 0) return;
      const t = currentTimeRef.current;
      let cur = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].time <= t + 0.001) cur = i;
        else break;
      }
      // ▼ on the last verse: nothing below it (never jump back to its start)
      if (dir > 0 && cur >= lines.length - 1) return;
      const targetIdx =
        dir < 0
          ? cur >= 0 && t - lines[cur].time > 2
            ? cur
            : Math.max(0, cur - 1)
          : Math.min(lines.length - 1, cur + 1);
      const line = lines[targetIdx];
      if (!line) return;
      setUserScrolling(false);
      scrollToActiveLyric(targetIdx, true);
      seekSongTo(line.time, isPlayingRef.current);
      revealChrome();
    },
    [revealChrome, scrollToActiveLyric, seekSongTo]
  );

  // Sync iPhone Lock Screen & Control Center (`navigator.mediaSession`) ONLY on state/scene/role/rate changes (zero per-frame churn)
  useEffect(() => {
    const activeMediaKind: 'guion' | 'cancion' = guionIsPlaying
      ? 'guion'
      : isPlaying
      ? 'cancion'
      : activePane;

    if (activeMediaKind === 'guion') {
      const totalDur = GUION_TTS_MANIFEST.totalDuration;
      syncSystemMediaSession(
        {
          kind: 'guion',
          title: `${PLAY.title} — Guion Completo`,
          artist: `${currentGuionScene.title} · Ensayando: ${currentRoleInfo.shortName}`,
          album: PLAY.mediaAlbum,
          isPlaying: guionIsPlaying,
          duration: totalDur,
          position: globalGuionTimeRef.current,
          playbackRate: guionPlaybackRate,
        },
        {
          onPlay: () => {
            const restartAt = computeRestartOrResumeTime(
              globalGuionTimeRef.current,
              totalDur,
              guionEndedRef.current
            );
            guionEndedRef.current = false;
            void playGuionAtGlobal(restartAt);
          },
          onPause: () => {
            pauseGuionPlayback();
          },
          onSeekTo: (timeSec) => {
            const clamped = Math.max(0, Math.min(totalDur, timeSec));
            guionEndedRef.current = false;
            const audio = guionAudioRef.current;
            if (audio && audio.readyState >= 1) {
              try {
                audio.currentTime = clamped;
              } catch {}
            }
            applyMasterGuionTime(clamped);
            updateMediaSessionPosition(totalDur, clamped, guionPlaybackRateRef.current);
          },
          // ⏮ / ⏭ move up / down one dialogue line (no ±15 s skip on the Lock Screen)
          onPreviousTrack: () => stepGuionLine(-1),
          onNextTrack: () => stepGuionLine(1),
        }
      );
    } else {
      syncSystemMediaSession(
        {
          kind: 'cancion',
          title: PRIMARY_SONG.title,
          artist: PRIMARY_SONG.artist ?? PLAY.mediaAlbum,
          album: PRIMARY_SONG.album ?? PLAY.title,
          isPlaying,
          duration,
          position: currentTimeRef.current,
          playbackRate: 1,
        },
        {
          onPlay: () => {
            const audio = songAudioRef.current;
            const restartAt = computeRestartOrResumeTime(
              currentTimeRef.current,
              duration,
              audio?.ended
            );
            seekSongTo(restartAt, true);
          },
          onPause: () => {
            if (isPlayingRef.current) {
              togglePlayPauseRef.current();
            }
          },
          onSeekTo: (timeSec) => {
            seekSongTo(timeSec, isPlayingRef.current);
          },
          // ⏮ / ⏭ move up / down one lyric line (no ±15 s skip on the Lock Screen)
          onPreviousTrack: () => stepSongLine(-1),
          onNextTrack: () => stepSongLine(1),
        }
      );
    }
  }, [
    activePane,
    applyMasterGuionTime,
    currentGuionScene.title,
    currentRoleInfo.shortName,
    duration,
    guionIsPlaying,
    guionPlaybackRate,
    isPlaying,
    pauseGuionPlayback,
    playGuionAtGlobal,
    seekSongTo,
    stepGuionLine,
    stepSongLine,
  ]);

  // Desktop mouse horizontal drag on track
  const handleTrackMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const targetTag = target?.tagName;
    if (['BUTTON', 'INPUT', 'SELECT', 'A'].includes(targetTag ?? '')) return;
    // Never swipe panes from the player dock: a timeline scrub that leaves the
    // viewport edge must not scroll the Canción/Guion track (it shifted the timeline rect).
    if (target?.closest('.floating-dock-shell')) return;
    mouseDragStartX.current = e.clientX;
    mouseDragStartScrollLeft.current = horizontalTrackRef.current?.scrollLeft || 0;
    isMouseDragging.current = false;
  };

  const handleTrackMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (mouseDragStartX.current === null || !horizontalTrackRef.current) return;
    if (timelineDragRef.current?.isDragging) return;
    const dx = e.clientX - mouseDragStartX.current;
    if (Math.abs(dx) > 14) {
      isMouseDragging.current = true;
      horizontalTrackRef.current.scrollLeft = mouseDragStartScrollLeft.current - dx;
    }
  };

  const handleTrackMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (mouseDragStartX.current === null) return;
    const dx = e.clientX - mouseDragStartX.current;
    if (isMouseDragging.current) {
      if (dx < -70 && activePane === 'cancion') switchToPane('guion');
      else if (dx > 70 && activePane === 'guion') switchToPane('cancion');
      else switchToPane(activePane);
    }
    mouseDragStartX.current = null;
    isMouseDragging.current = false;
  };

  const songProgressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <>
      <div className="lyric-modal-backdrop" style={combinedStyle} />

      {/* Whisper-subtle corner button when controls are auto-hidden */}
      <button
        type="button"
        className={`chrome-wake-pill ${!chromeVisible ? 'visible' : ''}`}
        onClick={() => revealChrome(4000)}
        aria-label="Mostrar controles"
        title="Mostrar controles"
      >
        •••
      </button>

      {/* Ultra-Compact Minimalist Header (Auto-hides smoothly upward) */}
      <header
        className={`lyric-header ${!chromeVisible ? 'chrome-hidden-top' : ''}`}
        onMouseEnter={() => {
          isInteractingChromeRef.current = true;
          setChromeVisible(true);
        }}
        onMouseLeave={() => {
          isInteractingChromeRef.current = false;
          scheduleChromeAutoHide();
        }}
      >
        <div className="lyric-header-title-wrap">
          <h3 className="lyric-title">
            {PLAY.title} <span className="title-dot">·</span>{' '}
            <span className="title-person">{currentRoleInfo.shortName}</span>
          </h3>
          {(() => {
            const activeOfflineReady =
              activePane === 'cancion'
                ? songAudioCached
                : guionAudioCached || cachedScenesCount === GUION_TTS_MANIFEST.scenes.length;
            const statusTone =
              !isOnline && !activeOfflineReady
                ? 'is-offline'
                : activeOfflineReady
                ? 'is-ready'
                : 'is-online';
            const statusLabel = !isOnline
              ? activeOfflineReady
                ? 'Offline listo'
                : 'Offline'
              : allLocalAudioReady
              ? 'Audio local ✓'
              : localAudioProgress !== null
              ? `Bajando ${Math.round(localAudioProgress * 100)}%`
              : 'Preparando audio…';
            const statusDetail =
              activePane === 'cancion'
                ? songAudioCached
                  ? 'Canción guardada localmente · Cero streaming (Lock Screen activo)'
                  : !isOnline
                  ? 'Sin red · Modo ensayo con reloj 1×'
                  : 'Descargando MP3 local automáticamente…'
                : guionAudioCached
                ? 'Guion completo HD guardado localmente · Lock Screen de 32 min activo'
                : !isOnline
                ? 'Sin red · Voz básica del dispositivo'
                : 'Descargando Guion completo HD localmente…';
            return (
              <div className="header-status-anchor">
                <button
                  type="button"
                  className={`header-status-pill ${statusTone}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setStatusPopoverOpen((v) => !v);
                    setGuionMenuOpen(false);
                    revealChrome(6000);
                  }}
                  aria-expanded={statusPopoverOpen}
                  aria-label={`Estado de conexión: ${statusLabel}`}
                  title={statusDetail}
                >
                  <span className={`header-status-dot ${statusTone}`} />
                  <span className="header-status-text">{statusLabel}</span>
                </button>
                {statusPopoverOpen && (
                  <div
                    className="header-status-popover"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="status-popover-title">{statusLabel}</div>
                    <p className="status-popover-desc">{statusDetail}</p>
                    <div className="status-popover-actions">
                      <button
                        type="button"
                        data-testid="song-offline-download-btn"
                        className={`status-popover-btn ${songAudioCached ? 'is-done' : ''}`}
                        disabled={
                          songDownloadProgress !== null || (!songAudioCached && !isOnline)
                        }
                        onClick={async () => {
                          if (songAudioCached) {
                            await refreshSongAudioStatus();
                            return;
                          }
                          setSongDownloadError(false);
                          const ok = await downloadSongAudioOffline();
                          if (!ok) setSongDownloadError(true);
                        }}
                      >
                        {songDownloadProgress !== null
                          ? `Canción MP3 · ${Math.round(songDownloadProgress * 100)}%`
                          : songAudioCached
                          ? '✓ Canción MP3 offline lista'
                          : isOnline
                          ? songDownloadError
                            ? 'Reintentar Canción MP3'
                            : '☁ Descargar Canción MP3'
                          : 'Canción MP3 (requiere red)'}
                      </button>
                      <button
                        type="button"
                        className={`status-popover-btn ${guionAudioCached ? 'is-done' : ''}`}
                        disabled={
                          downloadingVoices ||
                          localAudioProgress !== null ||
                          (!guionAudioCached && !isOnline)
                        }
                        onClick={async () => {
                          if (guionAudioCached) return;
                          setDownloadingVoices(true);
                          await ensureLocalAudioNow();
                          setDownloadingVoices(false);
                        }}
                      >
                        {downloadingVoices || localAudioProgress !== null
                          ? `Guion Completo HD · ${Math.round((localAudioProgress ?? 0) * 100)}%`
                          : guionAudioCached
                          ? '✓ Guion Completo HD local listo'
                          : isOnline
                          ? '☁ Reintentar descarga Guion HD'
                          : 'Guion HD (requiere red inicial)'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        <div className="lyric-header-actions">
          <div className="pane-pill-switcher" role="tablist" aria-label="Cambiar vista">
            <button
              type="button"
              role="tab"
              aria-selected={activePane === 'cancion'}
              className={`pane-pill-btn ${activePane === 'cancion' ? 'active' : ''}`}
              onClick={() => switchToPane('cancion')}
            >
              <IconMusicNote />
              <span>Canción</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activePane === 'guion'}
              className={`pane-pill-btn ${activePane === 'guion' ? 'active' : ''}`}
              onClick={() => switchToPane('guion')}
            >
              <IconScriptLines />
              <span>Guion</span>
            </button>
          </div>

          <div className="lyric-nav-arrows">
            <button
              type="button"
              onClick={() =>
                switchToPane(activePane === 'cancion' ? 'guion' : 'cancion')
              }
              className="icon-circle-btn"
              aria-label="Vista anterior"
              title="Cambiar vista (←)"
            >
              <IconChevronLeft />
            </button>
            <button
              type="button"
              onClick={() =>
                switchToPane(activePane === 'cancion' ? 'guion' : 'cancion')
              }
              className="icon-circle-btn"
              aria-label="Siguiente vista"
              title="Cambiar vista (→)"
            >
              <IconChevronRight />
            </button>
          </div>

          <button
            type="button"
            className="apple-music-close-btn"
            onClick={onClose}
            aria-label="Cerrar"
            title="Cerrar"
          >
            <IconClose />
          </button>
        </div>
      </header>

      {/* Lazy-mounted YouTube Player Preview (only loaded when user explicitly opens Video PiP) */}
      {showVideoPreview && (
        <div
          className={`yt-floating-wrapper ${
            activePane === 'cancion' ? 'visible' : 'minimized'
          } ${!chromeVisible ? 'dock-collapsed' : ''}`}
        >
          <div className="yt-iframe-box">
            <div ref={ytContainerRef} />
          </div>
        </div>
      )}

      {/* Horizontal Scroll-Snap Track: Canción <-> Guion */}
      <div
        ref={horizontalTrackRef}
        className="lyric-horizontal-track"
        onScroll={handleHorizontalScroll}
        onPointerMove={handleSurfacePointerMove}
        onMouseDown={handleTrackMouseDown}
        onMouseMove={handleTrackMouseMove}
        onMouseUp={handleTrackMouseUp}
        onMouseLeave={handleTrackMouseUp}
      >
        {/* ================= SLIDE 1: CANCIÓN SINCRONIZADA ================= */}
        <section
          className="lyric-pane-slide"
          aria-label={`Canción ${PRIMARY_SONG.title}`}
          onClick={() => {
            if (!isMouseDragging.current) {
              closeTransientPopovers();
              revealChrome();
            }
          }}
        >
          {/* Hidden HTMLAudioElement for automatic offline MP3 song playback & Chrome/Safari seeking */}
          <audio
            ref={songAudioRef}
            preload="metadata"
            playsInline
            onEnded={() => {
              if (cancionModeRef.current === 'mp3') {
                setIsPlaying(false);
                currentTimeRef.current = duration;
                setCurrentTime(duration);
                setChromeVisible(true);
                saveRehearsalStateDebounced({ songCurrentTime: 0 }, 120);
              }
            }}
          />

          <div
            ref={songScrollRef}
            className="lyric-scroll-container song-scroll-padding"
            onScroll={handleSongScroll}
            onWheel={markUserManualScroll}
            onTouchMove={markUserManualScroll}
          >
            <div className="editorial-WhisperRow">
              <span>{PRIMARY_SONG.artist ?? PLAY.title}</span>
              <button
                type="button"
                className="editorial-link-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  switchToPane('guion');
                }}
              >
                Guion →
              </button>
            </div>

            {PRIMARY_SONG_LYRICS.map((line, idx) => {
              const isActive = activeLyricIndex === idx;
              const isPast = idx < activeLyricIndex;
              return (
                <SongLyricRow
                  key={line.id}
                  line={line}
                  idx={idx}
                  isActive={isActive}
                  isPast={isPast}
                  activeCurrentTime={isActive ? currentTime : 0}
                  onSeekToLine={handleSeekToLine}
                />
              );
            })}
          </div>

          {/* Floating Resume Auto-Scroll Micro-Pill (stays accessible even when dock hides) */}
          {userScrolling && autoScroll && (
            <button
              type="button"
              className={`resume-sync-pill ${!chromeVisible ? 'dock-collapsed' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setUserScrolling(false);
                scrollToActiveLyric(activeLyricIndex, true);
              }}
            >
              Sincronizar · {formatTimestamp(currentTime)}
            </button>
          )}

          {/* Minimalist Floating Glass Capsule Player Dock (Auto-hides downward) */}
          <div
            ref={songDockRef}
            className={`floating-dock-shell ${!chromeVisible ? 'chrome-hidden-bottom' : ''}`}
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={() => {
              isInteractingChromeRef.current = true;
              setChromeVisible(true);
            }}
            onMouseLeave={() => {
              isInteractingChromeRef.current = false;
              scheduleChromeAutoHide();
            }}
            onTouchStart={() => {
              isInteractingChromeRef.current = true;
            }}
            onTouchEnd={() => {
              isInteractingChromeRef.current = false;
              scheduleChromeAutoHide(3200);
            }}
          >
            <div className="apple-player-capsule">
              <div className="player-scrubber-row">
                <span className="player-time-label">{formatTimestamp(currentTime)}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.ceil(duration)}
                  step={0.1}
                  value={Math.min(currentTime, duration)}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    seekSongTo(val);
                  }}
                  className="player-range-slider"
                  aria-label="Progreso de la canción"
                />
                <span className="player-time-label align-right">
                  {formatTimestamp(duration)}
                </span>
              </div>

              <div className="player-controls-row">
                <button
                  type="button"
                  className={`capsule-icon-btn ${autoScroll ? 'active' : ''}`}
                  onClick={() => {
                    const next = !autoScroll;
                    setAutoScroll(next);
                    setUserScrolling(false);
                    if (next) scrollToActiveLyric(activeLyricIndex, true);
                  }}
                  aria-label={autoScroll ? 'Desactivar auto-scroll' : 'Activar auto-scroll'}
                  title={autoScroll ? 'Auto-scroll activo' : 'Auto-scroll pausado'}
                >
                  <IconAutoScroll />
                </button>

                <div className="player-main-transport">
                  <button
                    type="button"
                    className="transport-skip-btn"
                    onClick={() => stepSongLine(-1)}
                    aria-label="Verso anterior"
                    title="Subir al verso anterior"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="transport-play-circle"
                    onClick={togglePlayPause}
                    disabled={ytLoading}
                    aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                  >
                    {isPlaying ? <IconPause /> : <IconPlay />}
                  </button>
                  <button
                    type="button"
                    className="transport-skip-btn"
                    onClick={() => stepSongLine(1)}
                    aria-label="Verso siguiente"
                    title="Bajar al verso siguiente"
                  >
                    ▼
                  </button>
                </div>

                <button
                  type="button"
                  className={`capsule-icon-btn ${showVideoPreview && cancionMode === 'youtube' ? 'active' : ''}`}
                  disabled={!isOnline || ytError}
                  onClick={() => setShowVideoPreview((v) => !v)}
                  aria-label={showVideoPreview ? 'Ocultar video' : 'Mostrar video'}
                  title={
                    !isOnline || ytError
                      ? 'El video de YouTube requiere conexión a internet'
                      : showVideoPreview
                      ? 'Volver a audio local (compatible con pantalla bloqueada)'
                      : 'Ver video de YouTube'
                  }
                >
                  <IconVideoPip />
                </button>
              </div>
            </div>
          </div>

          {/* 2px Passive Hairline Progress Bar when chrome is auto-hidden */}
          <div
            className={`passive-hairline-progress ${
              !chromeVisible && isPlaying ? 'visible' : ''
            }`}
          >
            <div style={{ width: `${songProgressPct}%` }} />
          </div>
        </section>

        {/* ================= SLIDE 2: GUION PASTORELA (AMAZON POLLY NEURAL + TIMELINE + FALLBACK) ================= */}
        <section
          className="lyric-pane-slide"
          aria-label={`Guion ${PLAY.genre} ${PLAY.title}`}
          onClick={() => {
            if (!isMouseDragging.current) {
              if (guionMenuOpen || statusPopoverOpen) {
                closeTransientPopovers();
                return;
              }
              if (chromeVisible && !chromeLockedRef.current) setChromeVisible(false);
              else revealChrome(4200);
            }
          }}
        >
          {/* Hidden HTMLAudioElement for continuous full-Guion local Blob playback & iOS Lock Screen scrubbing */}
          <audio
            ref={guionAudioRef}
            preload="auto"
            playsInline
            onEnded={() => {
              const a = guionAudioRef.current;
              const isSceneFallback = a?.src && /scene-\d+\.mp3/.test(a.src);
              if (isSceneFallback && guionSceneIdx + 1 < GUION_TTS_MANIFEST.scenes.length) {
                void playGuionAt(guionSceneIdx + 1, 0);
                return;
              }
              guionEndedRef.current = true;
              setGuionIsPlaying(false);
              setGlobalGuionTime(GUION_TTS_MANIFEST.totalDuration);
              globalGuionTimeRef.current = GUION_TTS_MANIFEST.totalDuration;
              setChromeVisible(true);
              saveRehearsalStateDebounced({ guionGlobalTime: 0 }, 120);
            }}
          />

          <div
            ref={guionScrollRef}
            className="lyric-scroll-container guion-scroll-padding"
            onScroll={handleGuionScroll}
            onWheel={markGuionUserManualScroll}
            onTouchMove={markGuionUserManualScroll}
          >
            <div className="editorial-WhisperRow">
              <button
                type="button"
                className="editorial-link-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  switchToPane('cancion');
                }}
              >
                ← Canción
              </button>
              <span>{currentGuionScene.title}</span>
            </div>

            <div className="guion-main-heading">
              <h2>{PLAY.title}</h2>
              <p>
                Guion narrado sincronizado ·{' '}
                {NEURAL_VOICE_COUNT > 0 ? `${NEURAL_VOICE_COUNT} voces neuronales · ` : ''}
                {Math.round(GUION_TTS_MANIFEST.totalDuration / 60)} min
              </p>
            </div>

            {GUION_ITEMS.map((item: GuionItem, idx: number) => {
              const isSelectedRoleLine =
                (item.type === 'dialogue' || item.type === 'poem') &&
                doesSpeakerMatchRole(item.speaker, selectedRole);
              const mentionsSelectedRole =
                item.type === 'stage' &&
                doesStageTextMentionRole(item.text, selectedRole);
              const isSongCue =
                item.type === 'stage' &&
                (PRIMARY_SONG.guionCue ? item.text?.includes(PRIMARY_SONG.guionCue) ?? false : false);

              if (
                onlyJoaquinFilter &&
                item.type !== 'section' &&
                !isSelectedRoleLine &&
                !mentionsSelectedRole &&
                !isSongCue
              ) {
                return null;
              }

              const mappedSeg = guionSegmentMap.get(idx);
              const isCurrentActive = activeGuionLineIdx === idx;
              const activeSceneMatches = Boolean(
                mappedSeg && mappedSeg.sceneIndex === guionSceneIdx
              );
              const isPlayingMutedSelf = Boolean(
                isCurrentActive && guionIsPlaying && muteJoaquinRole && isSelectedRoleLine
              );

              return (
                <GuionRow
                  key={idx}
                  item={item}
                  idx={idx}
                  mappedSeg={mappedSeg}
                  isSelectedRoleLine={isSelectedRoleLine}
                  mentionsSelectedRole={mentionsSelectedRole}
                  isSongCue={isSongCue}
                  isCurrentActive={isCurrentActive}
                  isPlayingMutedSelf={isPlayingMutedSelf}
                  activeSceneMatches={activeSceneMatches}
                  activeSceneTime={isCurrentActive && activeSceneMatches ? guionSceneTime : -1}
                  onCueTextClick={handleGuionCueTextClick}
                  onJumpToSong={handleJumpToSongFromGuion}
                />
              );
            })}
          </div>

          {/* Floating Resume Auto-Scroll Micro-Pill in Guion */}
          {guionUserScrolling && guionIsPlaying && autoScroll && !timelineExpanded && (
            <button
              type="button"
              className={`resume-sync-pill ${!chromeVisible ? 'dock-collapsed' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setGuionUserScrolling(false);
                scrollToGuionItem(activeGuionLineIdx, true);
                scheduleChromeAutoHide();
              }}
            >
              Sincronizar guion · {formatTimestamp(guionSceneTime)}
            </button>
          )}

          {/* Minimalist Bottom Floating Guion Player + Visual Timeline Capsule */}
          <div
            ref={guionDockRef}
            className={`floating-dock-shell ${!chromeVisible ? 'chrome-hidden-bottom' : ''} ${timelineExpanded ? 'timeline-expanded' : ''}`}
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={() => {
              isInteractingChromeRef.current = true;
              setChromeVisible(true);
            }}
            onMouseLeave={() => {
              isInteractingChromeRef.current = false;
              scheduleChromeAutoHide(3800);
            }}
            onTouchStart={() => {
              isInteractingChromeRef.current = true;
            }}
            onTouchEnd={() => {
              isInteractingChromeRef.current = false;
              scheduleChromeAutoHide(4200);
            }}
          >
            <div className="guion-player-capsule">
              {/* Popover de opciones secundarias (Escena, Velocidad, Auto-scroll, Solo mi rol, Offline, EPUB) */}
              <div
                className={`guion-more-popover ${guionMenuOpen && !timelineExpanded ? 'is-open' : ''}`}
                aria-hidden={!(guionMenuOpen && !timelineExpanded)}
                onClick={(e) => e.stopPropagation()}
              >
                  <div className="guion-popover-row">
                    <label className="guion-popover-label" htmlFor="guion-scene-select">
                      Escena
                    </label>
                    <select
                      id="guion-scene-select"
                      className="guion-scene-select guion-popover-select"
                      aria-label="Saltar a escena"
                      value={guionSceneIdx}
                      onFocus={() => {
                        isInteractingChromeRef.current = true;
                      }}
                      onBlur={() => {
                        isInteractingChromeRef.current = false;
                      }}
                      onChange={(e) => {
                        const scIdx = Number(e.target.value);
                        if (!Number.isNaN(scIdx)) {
                          const sc = GUION_TTS_MANIFEST.scenes[scIdx];
                          if (sc) {
                            scrollToGuionItem(sc.headerGuionIdx, true);
                            if (guionIsPlaying) {
                              void playGuionAt(scIdx, 0);
                            } else {
                              setGuionPosition(scIdx, 0);
                            }
                          }
                        }
                        e.target.blur();
                        setGuionMenuOpen(false);
                        revealChrome(4200);
                      }}
                    >
                      {GUION_TTS_MANIFEST.scenes.map((sc) => (
                        <option key={sc.sceneIndex} value={sc.sceneIndex}>
                          {sc.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="guion-popover-row">
                    <label className="guion-popover-label" htmlFor="guion-speed-select">
                      Velocidad
                    </label>
                    <select
                      id="guion-speed-select"
                      className="guion-micro-pill guion-speed-select guion-popover-select"
                      aria-label="Velocidad de narración"
                      title="Velocidad de narración"
                      data-testid="guion-speed"
                      value={String(guionPlaybackRate)}
                      onChange={(e) => {
                        const r = Number(e.target.value);
                        if (!Number.isFinite(r)) return;
                        setGuionPlaybackRate(r);
                        const a = guionAudioRef.current;
                        if (a) {
                          a.playbackRate = r;
                          a.preservesPitch = true;
                        }
                        revealChrome(4200);
                      }}
                    >
                      {[0.75, 0.85, 0.95, 1, 1.05, 1.15].map((r) => (
                        <option key={r} value={String(r)}>
                          {r}×
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="guion-popover-toggles">
                    <button
                      type="button"
                      className={`guion-micro-pill ${autoScroll ? 'active' : ''}`}
                      onClick={() => {
                        const next = !autoScroll;
                        setAutoScroll(next);
                        setGuionUserScrolling(false);
                        if (next) scrollToGuionItem(activeGuionLineIdx, true);
                      }}
                      aria-label={autoScroll ? 'Desactivar auto-scroll' : 'Activar auto-scroll'}
                    >
                      {autoScroll ? '✓ Auto-scroll' : 'Auto-scroll'}
                    </button>

                    <button
                      type="button"
                      className={`guion-micro-pill ${onlyJoaquinFilter ? 'active' : ''}`}
                      onClick={() => {
                        setOnlyJoaquinFilter((v) => !v);
                        revealChrome(4200);
                      }}
                    >
                      ★ Solo {currentRoleInfo.shortName}
                    </button>
                  </div>

                  <div className="guion-popover-divider" />

                  <div className="guion-popover-actions">
                    <button
                      type="button"
                      className="guion-micro-pill"
                      onClick={() => {
                        setGuionMenuOpen(false);
                        setRolePickerOpen(true);
                        revealChrome(8000);
                      }}
                    >
                      🎭 Cambiar personaje ({currentRoleInfo.shortName})
                    </button>

                    <a
                      href={EPUB_PUBLIC_PATH}
                      download={EPUB_FILENAME}
                      onClick={(e) => {
                        triggerEpubDownload(e, selectedRole);
                        setGuionMenuOpen(false);
                        revealChrome(4200);
                      }}
                      className="guion-micro-pill guion-epub-link"
                      aria-label="Exportar .epub (guion y letra; no descarga texto ni audio offline)"
                      title="Exportar libro .epub con guion y letra (solo lectura, no descarga audio offline)"
                    >
                      <IconDownload />
                      <span>Exportar .epub (solo lectura)</span>
                    </a>
                  </div>
                </div>

              {/* Single merged timeline: full-guion rail that auto-zooms (naming each track) while dragging */}
              {(() => {
                const hit = findSegmentAtSceneTime(currentGuionScene.segments, guionSceneTime);
                const isRole = Boolean(hit && doesSpeakerMatchRole(hit.segment.speaker, selectedRole));
                return (
                  <GuionTimeline
                    railRef={timelineRef}
                    model={guionTimelineModel}
                    allSegments={allTimelineSegments}
                    globalTime={globalGuionTime}
                    expanded={timelineExpanded}
                    activeSpeaker={hit?.segment.speaker || 'Acotación'}
                    activeSpeakerIsRole={isRole}
                    onKeyDown={handleTimelineKeyDown}
                    onClick={handleTimelineClick}
                  />
                );
              })()}

              {/* Clean 5-control primary bar: Tap = toggle mute, Hold = pick any character */}
              <div className="guion-controls-bar">
                <button
                  type="button"
                  className={`guion-micro-pill guion-role-practice-btn ${muteJoaquinRole ? 'active' : ''}`}
                  onPointerDown={handlePracticePointerDown}
                  onPointerMove={handlePracticePointerMove}
                  onPointerUp={handlePracticePointerUpOrCancel}
                  onPointerCancel={handlePracticePointerUpOrCancel}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setRolePickerOpen(true);
                      revealChrome(8000);
                    }
                  }}
                  onClick={handlePracticeClick}
                  title={`Un toque: silenciar o activar la voz de ${currentRoleInfo.displayName}. Mantén presionado: cambiar de personaje.`}
                >
                  {currentRoleInfo.isMimeOnly
                    ? `👀 Ensayar · ${currentRoleInfo.shortName}`
                    : muteJoaquinRole
                    ? `🔇 Mudo · ${currentRoleInfo.shortName}`
                    : `🎤 Ensayar · ${currentRoleInfo.shortName}`}
                </button>

                <div className="guion-transport-center">
                  <button
                    type="button"
                    className="transport-skip-btn"
                    onClick={() => stepGuionLine(-1)}
                    aria-label="Línea anterior"
                    title="Subir a la línea anterior del guion"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="transport-play-circle guion-play-btn"
                    onClick={toggleGuionPlayPause}
                    aria-label={guionIsPlaying ? 'Pausar narración' : 'Escuchar guion'}
                    title={guionIsPlaying ? 'Pausar narración' : 'Escuchar guion con voces neuronales'}
                  >
                    {guionIsPlaying ? <IconPause /> : <IconPlay />}
                  </button>
                  <button
                    type="button"
                    className="transport-skip-btn"
                    onClick={() => stepGuionLine(1)}
                    aria-label="Línea siguiente"
                    title="Bajar a la línea siguiente del guion"
                  >
                    ▼
                  </button>
                </div>

                <div className="guion-right-actions">
                  <button
                    type="button"
                    className="guion-micro-pill"
                    onClick={() => {
                      jumpToNextJoaquinCue();
                      revealChrome(4200);
                    }}
                    title={`Saltar a la siguiente intervención de ${currentRoleInfo.displayName}`}
                  >
                    Sig. ↓
                  </button>
                  <button
                    type="button"
                    className={`capsule-icon-btn guion-more-btn ${guionMenuOpen ? 'active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setGuionMenuOpen((v) => !v);
                      setStatusPopoverOpen(false);
                      revealChrome(6000);
                    }}
                    aria-expanded={guionMenuOpen}
                    aria-label="Más opciones del guion"
                    title="Escena, velocidad, auto-scroll y exportar"
                  >
                    •••
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 2px Passive Hairline Progress Bar when Guion chrome is auto-hidden */}
          <div
            className={`passive-hairline-progress ${
              !chromeVisible && guionIsPlaying ? 'visible' : ''
            }`}
          >
            <div
              style={{
                width: `${Math.min(
                  100,
                  (globalGuionTime / Math.max(1, guionTimelineModel.totalDuration)) * 100
                )}%`,
              }}
            />
          </div>

          {/* Multi-Character Role Picker Sheet (opened via press-and-hold on Practice button) */}
          {rolePickerOpen && (
            <div
              className="role-picker-backdrop"
              onClick={(e) => {
                e.stopPropagation();
                setRolePickerOpen(false);
              }}
            >
              <div
                className="role-picker-sheet"
                role="dialog"
                aria-modal="true"
                aria-label="Elegir personaje para practicar"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="role-picker-header">
                  <div>
                    <h4 className="role-picker-title">Elegir personaje a practicar</h4>
                    <p className="role-picker-subtitle">
                      Un toque en el botón silencia su voz · Mantén presionado para cambiar
                    </p>
                  </div>
                  <button
                    type="button"
                    className="icon-circle-btn"
                    aria-label="Cerrar selector de personaje"
                    onClick={() => setRolePickerOpen(false)}
                  >
                    <IconClose />
                  </button>
                </div>

                <div className="role-picker-grid">
                  {GUION_ROLES.map((role) => {
                    const isSelected = role.id === selectedRole;
                    const countLabel = role.isMimeOnly
                      ? `${role.stageMentionCount} acotaciones`
                      : `${role.dialogueCount} líneas`;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        data-role-option={role.id}
                        className={`role-picker-option ${isSelected ? 'active' : ''}`}
                        onClick={() => {
                          updateSelectedRole(role.id);
                          setRolePickerOpen(false);
                          revealChrome(4200);
                        }}
                      >
                        <span className="role-option-name">
                          {isSelected ? '★ ' : ''}
                          {role.displayName}
                        </span>
                        <span className="role-option-count">{countLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
