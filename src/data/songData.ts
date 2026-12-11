export type { TimedWord, WordAnimState, TimedLyricLine, SongDef } from './types.ts';
import type { TimedWord, WordAnimState, SongDef } from './types.ts';
import { SONGS } from './songs.ts';

export { SONGS };

/** Song shown first in the Canción pane (the first one in content). */
export const PRIMARY_SONG: SongDef = SONGS[0];
export const PRIMARY_SONG_LYRICS = PRIMARY_SONG.lyrics;
export const YOUTUBE_VIDEO_ID = PRIMARY_SONG.youtubeId ?? '';
export const YOUTUBE_URL = PRIMARY_SONG.youtubeUrl ?? '';
export const SONG_DURATION_SECONDS = PRIMARY_SONG.durationSeconds;

/** Songs sung by one character (role id). */
export function songsForCharacter(roleId: string): SongDef[] {
  return SONGS.filter((song) => song.characterIds.includes(roleId));
}

/** Role ids that sing one song. */
export function charactersForSong(songId: string): string[] {
  return SONGS.find((song) => song.id === songId)?.characterIds ?? [];
}

export function getSong(songId: string): SongDef | undefined {
  return SONGS.find((song) => song.id === songId);
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function smoothstep01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/**
 * Pure, deterministic per-word karaoke animation model.
 * Computes progressive letter fill, dynamic word growth, upward float,
 * and steady sustained-note hold ("se aguanta") before releasing in the final ~15%.
 */
export function computeWordAnimState(word: TimedWord, currentTime: number): WordAnimState {
  if (currentTime < word.start) {
    return {
      status: 'upcoming',
      fillPct: 0,
      scale: 1,
      liftPx: 0,
      glow: 0,
      isHoldingSustain: false,
    };
  }

  if (currentTime >= word.end) {
    return {
      status: 'sung',
      fillPct: 100,
      scale: 1,
      liftPx: 0,
      glow: 0,
      isHoldingSustain: false,
    };
  }

  const duration = Math.max(0.08, word.end - word.start);
  const isSustained = Boolean(word.sustained ?? duration >= 1.15);
  const progress = Math.min(1, Math.max(0, (currentTime - word.start) / duration));
  const fillPct = progress * 100;

  if (isSustained) {
    // Fast, silky vocal attack (~180ms, capped at 14% of note), steady hold up to 85%, smooth release in final 15%
    const attackEnd = Math.min(0.14, 0.18 / duration);
    const releaseStart = 0.85;

    let env = 1;
    if (progress < attackEnd) {
      env = smoothstep01(progress / attackEnd);
    } else if (progress > releaseStart) {
      env = smoothstep01((1 - progress) / (1 - releaseStart));
    }

    const shimmer = 0.92 + 0.08 * Math.sin((currentTime - word.start) * 5.2);
    const glow = Math.min(1, Math.max(0, env * shimmer));
    const isHoldingSustain = env >= 0.5;

    return {
      status: 'active',
      fillPct,
      scale: 1 + 0.15 * env,
      liftPx: -3.8 * env,
      glow,
      isHoldingSustain,
    };
  }

  // Normal non-sustained word: smooth swell and release
  let env = 1;
  if (progress < 0.28) {
    env = smoothstep01(progress / 0.28);
  } else if (progress > 0.72) {
    env = smoothstep01((1 - progress) / 0.28);
  }

  const peakScaleDelta = duration < 0.24 ? 0.065 : 0.09;
  const peakLift = duration < 0.24 ? -1.4 : -2.0;

  return {
    status: 'active',
    fillPct,
    scale: 1 + peakScaleDelta * env,
    liftPx: peakLift * env,
    glow: 0.55 * env,
    isHoldingSustain: false,
  };
}
