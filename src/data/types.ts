/**
 * Content contract of play-toolKit.
 * Every play (content/ or content.example/) provides data files that follow these types.
 */

// ---------- Guion (script) ----------
export interface GuionItem {
  type: 'section' | 'narrator_heading' | 'poem' | 'stage' | 'dialogue' | 'fin';
  title?: string;
  speaker?: string;
  text?: string;
  lines?: string[];
  isContinuation?: boolean;
}

// ---------- Guion TTS manifest ----------
export interface GuionTtsWord {
  text: string;
  start: number;
  end: number;
}

export interface GuionTtsSegment {
  guionIdx: number;
  itemType: 'dialogue' | 'poem' | 'stage';
  speaker: string;
  voiceId: string;
  isJoaquin: boolean;
  sceneStart: number;
  sceneEnd: number;
  globalStart: number;
  globalEnd: number;
  words: GuionTtsWord[];
}

export interface GuionTtsScene {
  sceneIndex: number;
  title: string;
  headerGuionIdx: number;
  audioUrl: string;
  duration: number;
  globalStart: number;
  globalEnd: number;
  byteSize: number;
  segments: GuionTtsSegment[];
}

export interface GuionTtsManifest {
  version: number;
  engine: string;
  fullAudioUrl: string;
  fullAudioByteSize: number;
  totalDuration: number;
  totalByteSize: number;
  voices?: Record<string, string[]>;
  scenes: GuionTtsScene[];
}

// ---------- Songs ----------
export interface TimedWord {
  text: string;
  start: number;       // vocal onset in seconds
  end: number;         // vocal release in seconds (measured from ENV sustain)
  sustained?: boolean; // true when (end - start) >= 1.15s (long held notes)
}

export interface WordAnimState {
  status: 'upcoming' | 'active' | 'sung';
  fillPct: number;          // 0..100 progressive glyph fill across [word.start, word.end]
  scale: number;            // 1.0 when upcoming/sung; ~1.09 normal, ~1.15 sustained hold
  liftPx: number;           // subtle upward float in px (0 idle, ~ -2px normal, ~ -3.8px sustained hold)
  glow: number;             // 0..1 luminous glow intensity
  isHoldingSustain: boolean;// true while actively holding a sustained note
}

export interface TimedLyricLine {
  id: string;
  time: number; // Entry time in seconds on https://youtu.be/KDdF6ZVEZho
  endTime: number;
  text: string;
  section?: string;
  isInstrumental?: boolean;
  isChorus?: boolean;
  words?: TimedWord[];
}

/** One song. A song belongs to one or more characters (role ids). */
export interface SongDef {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  /** Local MP3 under public/ (e.g. /audio/my-song.mp3). */
  audioUrl: string;
  youtubeId?: string;
  youtubeUrl?: string;
  durationSeconds: number;
  /** Role ids (see PlayConfig.roles) that sing this song. */
  characterIds: string[];
  /** Text inside a guion stage direction that marks where this song starts. */
  guionCue?: string;
  lyrics: TimedLyricLine[];
}

// ---------- Play config ----------
export interface RoleSpec {
  id: string;
  displayName: string;
  shortName: string;
  speakerTags: string[];
  stageKeywords: string[];
  isMimeOnly?: boolean;
  preferMaleVoice: boolean;
}

export interface PlayConfig {
  /** Short slug, used in file names. */
  id: string;
  title: string;
  /** Kind of play, e.g. "Pastorela". */
  genre: string;
  /** Browser tab title. */
  appTitle: string;
  description: string;
  /** Prefix for localStorage, IndexedDB and Cache Storage names. Never change it after launch. */
  storagePrefix: string;
  /** Role selected by default. */
  defaultRoleId: string;
  /** Role the prompter (apuntador) dictates. */
  prompterRoleId: string;
  /** Album / group name shown on the lock screen while the guion plays. */
  mediaAlbum: string;
  /** Author or group shown in the EPUB (default: the title). */
  author?: string;
  /** Optional fixed URL of the downloadable EPUB (default /guion-<id>.epub). */
  epubPublicPath?: string;
  roles: RoleSpec[];
}
