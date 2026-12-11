import type { GuionTtsManifest } from '../data/guionTtsManifest';
import { DEFAULT_ROLE_ID, doesSpeakerMatchRole } from './guionRoles';

export interface TimelineSection {
  sceneIndex: number;
  title: string;
  globalStart: number;
  globalEnd: number;
  duration: number;
  startPct: number;
  widthPct: number;
  hasJoaquin: boolean;
}

export interface TimelineJoaquinZone {
  segId: number;
  sceneIndex: number;
  globalStart: number;
  globalEnd: number;
  startPct: number;
  widthPct: number;
  speaker: string;
}

export interface GuionTimelineModel {
  totalDuration: number;
  sections: TimelineSection[];
  joaquinZones: TimelineJoaquinZone[];
}

export interface TimelineAllSegment {
  segId: number;
  sceneIndex: number;
  sceneTitle: string;
  globalStart: number;
  globalEnd: number;
  speaker: string;
  itemType: 'dialogue' | 'poem' | 'stage';
}

interface MergedInterval {
  start: number;
  end: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function getManifestTotalDuration(manifest: GuionTtsManifest | null | undefined): number {
  if (!manifest || !Array.isArray(manifest.scenes) || manifest.scenes.length === 0) {
    return 0;
  }
  if (typeof manifest.totalDuration === 'number' && Number.isFinite(manifest.totalDuration) && manifest.totalDuration > 0) {
    return manifest.totalDuration;
  }
  let summed = 0;
  let maxEnd = 0;
  for (let i = 0; i < manifest.scenes.length; i++) {
    const sc = manifest.scenes[i];
    if (typeof sc.duration === 'number' && Number.isFinite(sc.duration) && sc.duration > 0) {
      summed += sc.duration;
    }
    if (typeof sc.globalEnd === 'number' && Number.isFinite(sc.globalEnd) && sc.globalEnd > maxEnd) {
      maxEnd = sc.globalEnd;
    }
  }
  return summed > 0 ? summed : maxEnd;
}

export function buildGuionTimelineModel(
  manifest: GuionTtsManifest,
  roleId: string = DEFAULT_ROLE_ID
): GuionTimelineModel {
  if (!manifest || !Array.isArray(manifest.scenes) || manifest.scenes.length === 0) {
    return {
      totalDuration: 0,
      sections: [],
      joaquinZones: [],
    };
  }

  const totalDuration = getManifestTotalDuration(manifest);
  const sections: TimelineSection[] = [];
  const joaquinZones: TimelineJoaquinZone[] = [];

  for (let i = 0; i < manifest.scenes.length; i++) {
    const sc = manifest.scenes[i];
    const gStart =
      typeof sc.globalStart === 'number' && Number.isFinite(sc.globalStart)
        ? Math.max(0, sc.globalStart)
        : 0;
    const rawDuration =
      typeof sc.duration === 'number' && Number.isFinite(sc.duration) && sc.duration >= 0
        ? sc.duration
        : Math.max(0, (sc.globalEnd ?? gStart) - gStart);
    const gEnd =
      typeof sc.globalEnd === 'number' && Number.isFinite(sc.globalEnd)
        ? Math.max(gStart, sc.globalEnd)
        : gStart + rawDuration;

    let sceneHasRole = false;
    const segments = Array.isArray(sc.segments) ? sc.segments : [];

    for (let j = 0; j < segments.length; j++) {
      const seg = segments[j];
      const matchesRole =
        seg &&
        seg.itemType !== 'stage' &&
        (roleId === DEFAULT_ROLE_ID && seg.isJoaquin
          ? true
          : doesSpeakerMatchRole(seg.speaker, roleId));
      if (matchesRole) {
        sceneHasRole = true;
        const segStart =
          typeof seg.globalStart === 'number' && Number.isFinite(seg.globalStart)
            ? Math.max(0, seg.globalStart)
            : gStart;
        const segEnd =
          typeof seg.globalEnd === 'number' && Number.isFinite(seg.globalEnd)
            ? Math.max(segStart, seg.globalEnd)
            : segStart;
        const startPct = totalDuration > 0 ? (segStart / totalDuration) * 100 : 0;
        const widthPct = totalDuration > 0 ? ((segEnd - segStart) / totalDuration) * 100 : 0;

        joaquinZones.push({
          segId: seg.guionIdx,
          sceneIndex: sc.sceneIndex,
          globalStart: segStart,
          globalEnd: segEnd,
          startPct,
          widthPct,
          speaker: seg.speaker,
        });
      }
    }

    sections.push({
      sceneIndex: sc.sceneIndex,
      title: sc.title,
      globalStart: gStart,
      globalEnd: gEnd,
      duration: rawDuration,
      startPct: totalDuration > 0 ? (gStart / totalDuration) * 100 : 0,
      widthPct: totalDuration > 0 ? (rawDuration / totalDuration) * 100 : 0,
      hasJoaquin: sceneHasRole,
    });
  }

  joaquinZones.sort((a, b) => a.globalStart - b.globalStart);

  return {
    totalDuration,
    sections,
    joaquinZones,
  };
}

export function globalTimeToScenePosition(
  manifest: GuionTtsManifest,
  globalTime: number
): { sceneIndex: number; sceneTime: number; segmentIndex: number } {
  if (!manifest || !Array.isArray(manifest.scenes) || manifest.scenes.length === 0) {
    return { sceneIndex: 0, sceneTime: 0, segmentIndex: 0 };
  }

  const totalDuration = getManifestTotalDuration(manifest);
  const safeGlobal =
    typeof globalTime === 'number' && Number.isFinite(globalTime)
      ? clamp(globalTime, 0, totalDuration)
      : 0;

  let chosen = manifest.scenes[manifest.scenes.length - 1];
  for (let i = 0; i < manifest.scenes.length; i++) {
    const sc = manifest.scenes[i];
    if (safeGlobal < sc.globalEnd) {
      chosen = sc;
      break;
    }
  }

  const sceneDuration =
    typeof chosen.duration === 'number' && Number.isFinite(chosen.duration) && chosen.duration >= 0
      ? chosen.duration
      : Math.max(0, chosen.globalEnd - chosen.globalStart);
  const sceneTime = clamp(safeGlobal - chosen.globalStart, 0, sceneDuration);

  const segments = Array.isArray(chosen.segments) ? chosen.segments : [];
  if (segments.length === 0) {
    return { sceneIndex: chosen.sceneIndex, sceneTime, segmentIndex: 0 };
  }

  let lo = 0;
  let hi = segments.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].sceneStart <= sceneTime + 0.04) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return {
    sceneIndex: chosen.sceneIndex,
    sceneTime,
    segmentIndex: best,
  };
}

function mergeJoaquinIntervals(
  zones: TimelineJoaquinZone[],
  totalDuration: number
): MergedInterval[] {
  if (!Array.isArray(zones) || zones.length === 0 || totalDuration <= 0) {
    return [];
  }
  const sorted: MergedInterval[] = [];
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    const start = clamp(Number.isFinite(z.globalStart) ? z.globalStart : 0, 0, totalDuration);
    const end = clamp(Number.isFinite(z.globalEnd) ? z.globalEnd : start, start, totalDuration);
    if (end > start) {
      sorted.push({ start, end });
    }
  }
  if (sorted.length === 0) return [];
  sorted.sort((a, b) => a.start - b.start);

  const merged: MergedInterval[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) prev.end = curr.end;
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function findJoaquinZoneAt(
  zones: TimelineJoaquinZone[],
  time: number,
  totalDuration: number
): TimelineJoaquinZone | null {
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    const atZoneEnd = time === totalDuration && z.globalEnd === totalDuration;
    if (time >= z.globalStart && (time < z.globalEnd || atZoneEnd)) {
      return z;
    }
  }
  return null;
}

function findSectionIndexAt(sections: TimelineSection[], time: number): number {
  if (!Array.isArray(sections) || sections.length === 0) return 0;
  for (let i = 0; i < sections.length; i++) {
    if (time < sections[i].globalEnd) {
      return sections[i].sceneIndex;
    }
  }
  return sections[sections.length - 1].sceneIndex;
}

export function computeResistantDragTime(params: {
  currentTime: number;
  deltaFraction: number;
  model: GuionTimelineModel;
  baseScale?: number;
  joaquinScale?: number;
}): {
  nextTime: number;
  inJoaquinZone: boolean;
  crossedJoaquinBoundary: boolean;
  crossedSectionBoundary: boolean;
  resistanceActive: boolean;
  clamped: boolean;
} {
  const model = params?.model;
  const totalDuration =
    model && typeof model.totalDuration === 'number' && Number.isFinite(model.totalDuration)
      ? Math.max(0, model.totalDuration)
      : 0;

  if (totalDuration <= 0) {
    return {
      nextTime: 0,
      inJoaquinZone: false,
      crossedJoaquinBoundary: false,
      crossedSectionBoundary: false,
      resistanceActive: false,
      clamped: true,
    };
  }

  const safeCurrent =
    typeof params.currentTime === 'number' && Number.isFinite(params.currentTime)
      ? clamp(params.currentTime, 0, totalDuration)
      : 0;

  const safeDeltaFrac =
    typeof params.deltaFraction === 'number' && Number.isFinite(params.deltaFraction)
      ? params.deltaFraction
      : 0;

  const rawBaseScale =
    typeof params.baseScale === 'number' && Number.isFinite(params.baseScale) && params.baseScale > 0
      ? params.baseScale
      : 1.0;
  const baseScale = clamp(rawBaseScale, 0.1, 4.0);

  const rawJoaquinScale =
    typeof params.joaquinScale === 'number' &&
    Number.isFinite(params.joaquinScale) &&
    params.joaquinScale > 0
      ? params.joaquinScale
      : 0.28;
  const joaquinScale = clamp(rawJoaquinScale, 0.05, 1.0);

  const zones = Array.isArray(model.joaquinZones) ? model.joaquinZones : [];
  const sections = Array.isArray(model.sections) ? model.sections : [];
  const merged = mergeJoaquinIntervals(zones, totalDuration);

  const rawDelta = safeDeltaFrac * totalDuration;
  let pos = safeCurrent;
  let clamped = false;

  if (rawDelta > 0) {
    let remRaw = rawDelta;
    if (pos >= totalDuration) {
      pos = totalDuration;
      clamped = true;
    } else {
      const maxSteps = merged.length * 2 + 4;
      for (let step = 0; step < maxSteps && remRaw > 1e-12; step++) {
        if (pos >= totalDuration) {
          pos = totalDuration;
          clamped = true;
          break;
        }

        let inside: MergedInterval | null = null;
        let nextStart = totalDuration;
        for (let i = 0; i < merged.length; i++) {
          const iv = merged[i];
          if (pos >= iv.start && pos < iv.end) {
            inside = iv;
            break;
          }
          if (iv.start > pos && iv.start < nextStart) {
            nextStart = iv.start;
            break;
          }
        }

        const scale = inside ? joaquinScale : baseScale;
        const segmentEnd = inside ? Math.min(inside.end, totalDuration) : Math.min(nextStart, totalDuration);
        const maxVisualAdvance = segmentEnd - pos;
        if (maxVisualAdvance <= 0) {
          pos = segmentEnd;
          continue;
        }
        const rawNeeded = maxVisualAdvance / scale;
        if (remRaw <= rawNeeded) {
          pos = pos + remRaw * scale;
          remRaw = 0;
          break;
        }
        pos = segmentEnd;
        remRaw -= rawNeeded;
        if (pos >= totalDuration && remRaw > 1e-12) {
          pos = totalDuration;
          clamped = true;
          break;
        }
      }
    }
  } else if (rawDelta < 0) {
    let remRaw = -rawDelta;
    if (pos <= 0) {
      pos = 0;
      clamped = true;
    } else {
      const maxSteps = merged.length * 2 + 4;
      for (let step = 0; step < maxSteps && remRaw > 1e-12; step++) {
        if (pos <= 0) {
          pos = 0;
          clamped = true;
          break;
        }

        let inside: MergedInterval | null = null;
        let prevEnd = 0;
        for (let i = merged.length - 1; i >= 0; i--) {
          const iv = merged[i];
          if (pos > iv.start && pos <= iv.end) {
            inside = iv;
            break;
          }
          if (iv.end < pos && iv.end > prevEnd) {
            prevEnd = iv.end;
            break;
          }
        }

        const scale = inside ? joaquinScale : baseScale;
        const segmentStart = inside ? Math.max(0, inside.start) : Math.max(0, prevEnd);
        const maxVisualRetreat = pos - segmentStart;
        if (maxVisualRetreat <= 0) {
          pos = segmentStart;
          continue;
        }
        const rawNeeded = maxVisualRetreat / scale;
        if (remRaw <= rawNeeded) {
          pos = pos - remRaw * scale;
          remRaw = 0;
          break;
        }
        pos = segmentStart;
        remRaw -= rawNeeded;
        if (pos <= 0 && remRaw > 1e-12) {
          pos = 0;
          clamped = true;
          break;
        }
      }
    }
  }

  const nextTime = clamp(pos, 0, totalDuration);
  const startZone = findJoaquinZoneAt(zones, safeCurrent, totalDuration);
  const endZone = findJoaquinZoneAt(zones, nextTime, totalDuration);
  const inJoaquinZone = endZone !== null;

  let crossedJoaquinBoundary =
    (startZone === null) !== (endZone === null) ||
    (startZone !== null && endZone !== null && startZone.segId !== endZone.segId);

  if (!crossedJoaquinBoundary && nextTime !== safeCurrent) {
    const lo = Math.min(safeCurrent, nextTime);
    const hi = Math.max(safeCurrent, nextTime);
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if ((z.globalStart > lo && z.globalStart < hi) || (z.globalEnd > lo && z.globalEnd < hi)) {
        crossedJoaquinBoundary = true;
        break;
      }
    }
  }

  const crossedSectionBoundary =
    sections.length > 0 &&
    findSectionIndexAt(sections, safeCurrent) !== findSectionIndexAt(sections, nextTime);

  const resistanceActive = inJoaquinZone || crossedJoaquinBoundary;

  return {
    nextTime,
    inJoaquinZone,
    crossedJoaquinBoundary,
    crossedSectionBoundary,
    resistanceActive,
    clamped,
  };
}

export function triggerTimelineHaptic(
  kind: 'enter-joaquin' | 'exit-joaquin' | 'section' | 'boundary' | 'tick'
): {
  vibrated: boolean;
  visualFeedback: 'joaquin-detent' | 'section-tick' | 'boundary-bump';
} {
  let visualFeedback: 'joaquin-detent' | 'section-tick' | 'boundary-bump';
  let pattern: number | number[];

  if (kind === 'enter-joaquin') {
    visualFeedback = 'joaquin-detent';
    pattern = [14, 24, 18];
  } else if (kind === 'exit-joaquin') {
    visualFeedback = 'joaquin-detent';
    pattern = 12;
  } else if (kind === 'boundary') {
    visualFeedback = 'boundary-bump';
    pattern = [20, 30, 20];
  } else if (kind === 'section') {
    visualFeedback = 'section-tick';
    pattern = 10;
  } else {
    visualFeedback = 'section-tick';
    pattern = 5;
  }

  let vibrated = false;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      vibrated = Boolean(navigator.vibrate(pattern));
    } catch {
      vibrated = false;
    }
  }

  return {
    vibrated,
    visualFeedback,
  };
}

export function buildAllTimelineSegments(
  manifest: GuionTtsManifest
): TimelineAllSegment[] {
  if (!manifest || !Array.isArray(manifest.scenes)) return [];
  const all: TimelineAllSegment[] = [];
  for (let i = 0; i < manifest.scenes.length; i++) {
    const sc = manifest.scenes[i];
    const gStart = Number.isFinite(sc.globalStart) ? sc.globalStart : 0;
    const segments = Array.isArray(sc.segments) ? sc.segments : [];
    for (let j = 0; j < segments.length; j++) {
      const seg = segments[j];
      const segStart = Number.isFinite(seg.globalStart) ? seg.globalStart : gStart + (seg.sceneStart ?? 0);
      const segEnd = Number.isFinite(seg.globalEnd)
        ? Math.max(segStart + 0.05, seg.globalEnd)
        : Math.max(segStart + 0.05, gStart + (seg.sceneEnd ?? seg.sceneStart ?? 0));
      all.push({
        segId: seg.guionIdx,
        sceneIndex: sc.sceneIndex,
        sceneTitle: sc.title,
        globalStart: segStart,
        globalEnd: segEnd,
        speaker: seg.speaker || 'ACOTACIÓN',
        itemType: seg.itemType,
      });
    }
  }
  all.sort((a, b) => a.globalStart - b.globalStart);
  return all;
}

/**
 * Index of the segment playing at `t` in a list sorted by `globalStart`
 * (the last segment that starts at or before `t`). -1 when `t` is before the first one.
 */
export function findSegmentIndexAtTime(allSegments: TimelineAllSegment[], t: number): number {
  let lo = 0;
  let hi = allSegments.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (allSegments[mid].globalStart <= t + 0.001) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/** Rough pixel width of an uppercase actor label at the drag-bar label size. */
export function estimateTimelineLabelPx(label: string): number {
  return Math.max(36, Math.ceil((label || '').length * 6.2) + 12);
}

/** Share of the bar width given to the magnified window around the playhead. */
export const FISHEYE_WINDOW_FRACTION = 0.72;

/** Magnification levels (seconds inside the magnified window), widest first. */
export const FISHEYE_SPANS_SEC = [60, 45, 30, 20, 15, 10] as const;

/**
 * Widest magnified window in which the line under the playhead is still wide enough
 * (in pixels) to show its actor name.
 */
export function pickFisheyeSpan(
  allSegments: TimelineAllSegment[],
  centerTime: number,
  windowPx: number,
  spans: ReadonlyArray<number> = FISHEYE_SPANS_SEC
): number {
  const idx = findSegmentIndexAtTime(allSegments, centerTime);
  if (idx < 0 || !Number.isFinite(windowPx) || windowPx <= 0) return spans[Math.min(2, spans.length - 1)];
  const seg = allSegments[idx];
  const dur = Math.max(0.05, seg.globalEnd - seg.globalStart);
  const needPx = estimateTimelineLabelPx(seg.speaker);
  for (const span of spans) {
    if ((dur / span) * windowPx >= needPx) return span;
  }
  return spans[spans.length - 1];
}

export interface FisheyeLayout {
  windowStart: number;
  windowEnd: number;
  windowLeftPct: number;
  windowWidthPct: number;
  /** Global time -> 0..100 % position on the bar (0:00 at the left edge, total at the right). */
  toPct: (t: number) => number;
}

/**
 * Fisheye ("magnifier") layout for ONE bar: the window [a, b] around the playhead takes
 * `fraction` of the width; the rest of the guion is squeezed to scale on both sides, so the
 * left edge is still 0:00 and the right edge is still the total.
 */
export function buildFisheyeLayout(
  totalDuration: number,
  centerTime: number,
  spanSec: number,
  fraction: number = FISHEYE_WINDOW_FRACTION
): FisheyeLayout {
  const T = Math.max(0.1, Number.isFinite(totalDuration) ? totalDuration : 0.1);
  const W = Math.min(T, Math.max(1, spanSec));
  const c = clamp(Number.isFinite(centerTime) ? centerTime : 0, 0, T);
  const a = clamp(c - W / 2, 0, T - W);
  const b = a + W;
  const ctxDur = a + (T - b);
  const ctxPct = ctxDur > 0.001 ? (1 - clamp(fraction, 0.1, 0.95)) * 100 : 0;
  const zoomPct = 100 - ctxPct;
  const leftPct = ctxDur > 0.001 ? (ctxPct * a) / ctxDur : 0;
  const toPct = (t: number): number => {
    const x = clamp(Number.isFinite(t) ? t : 0, 0, T);
    if (x <= a) return ctxDur > 0.001 ? (x / ctxDur) * ctxPct : 0;
    if (x >= b) return leftPct + zoomPct + (ctxDur > 0.001 ? ((x - b) / ctxDur) * ctxPct : 0);
    return leftPct + ((x - a) / W) * zoomPct;
  };
  return { windowStart: a, windowEnd: b, windowLeftPct: leftPct, windowWidthPct: zoomPct, toPct };
}
