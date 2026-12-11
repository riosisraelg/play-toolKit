'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { formatTimestamp } from '../data/songData';
import {
  FISHEYE_WINDOW_FRACTION,
  buildFisheyeLayout,
  estimateTimelineLabelPx,
  pickFisheyeSpan,
  type GuionTimelineModel,
  type TimelineAllSegment,
} from '../utils/guionTimeline';

/**
 * Single Guion timeline bar (YouTube-inspired, one bar only).
 *
 * - Idle: thin full-guion rail with the current time on the left and the total on the right.
 * - Dragging (`expanded`): the SAME bar grows tall, turns light, and works like a magnifier:
 *     · the part around the playhead is widened, one box per line with the ACTOR NAME,
 *     · the rest of the guion stays to scale on both sides, so the left edge is still 0:00
 *       and the right edge is still the total,
 *     · the selected actor's lines are highlighted over the FULL height (gold),
 *     · on top: 0:00 on the left, the total on the right, and in the centre only the
 *       exact time + the name of the line under the playhead.
 *
 * The drag itself is handled by the parent on `railRef` (raw mouse/touch listeners).
 */
export interface GuionTimelineProps {
  railRef: React.RefObject<HTMLDivElement | null>;
  model: GuionTimelineModel;
  allSegments: TimelineAllSegment[];
  globalTime: number;
  expanded: boolean;
  activeSpeaker: string;
  activeSpeakerIsRole: boolean;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void;
}

const MIN_NAME_PX = 30;

export default function GuionTimeline({
  railRef,
  model,
  allSegments,
  globalTime,
  expanded,
  activeSpeaker,
  activeSpeakerIsRole,
  onKeyDown,
  onClick,
}: GuionTimelineProps) {
  const total = Math.max(0.1, model.totalDuration);
  const [railWidth, setRailWidth] = useState(0);

  // Measure the bar so we know how many pixels each line gets (names only where they fit)
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const measure = () => setRailWidth(rail.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(rail);
    return () => ro.disconnect();
  }, [railRef]);

  const roleSegIds = useMemo(
    () => new Set(model.joaquinZones.map((z) => z.segId)),
    [model.joaquinZones]
  );

  const fisheye = useMemo(() => {
    if (!expanded) return null;
    const windowPx = railWidth * FISHEYE_WINDOW_FRACTION;
    const span = pickFisheyeSpan(allSegments, globalTime, windowPx);
    const layout = buildFisheyeLayout(total, globalTime, span);
    const cells: Array<{
      id: number;
      leftPct: number;
      widthPct: number;
      name: string;
      isRole: boolean;
      isActive: boolean;
      showName: boolean;
    }> = [];
    for (const seg of allSegments) {
      if (seg.globalEnd <= layout.windowStart) continue;
      if (seg.globalStart >= layout.windowEnd) break;
      const leftPct = layout.toPct(Math.max(seg.globalStart, layout.windowStart));
      const rightPct = layout.toPct(Math.min(seg.globalEnd, layout.windowEnd));
      const widthPct = Math.max(0.3, rightPct - leftPct);
      const name = seg.itemType === 'stage' ? 'Acotación' : seg.speaker;
      const px = (widthPct / 100) * railWidth;
      cells.push({
        id: seg.segId,
        leftPct,
        widthPct,
        name,
        isRole: roleSegIds.has(seg.segId),
        isActive: globalTime >= seg.globalStart && globalTime < seg.globalEnd,
        showName: px >= Math.min(MIN_NAME_PX, estimateTimelineLabelPx(name)),
      });
    }
    return { layout, cells };
  }, [allSegments, expanded, globalTime, railWidth, roleSegIds, total]);

  // Idle: linear. Dragging: fisheye (still 0:00 at the left edge and the total at the right).
  const pctOf = (t: number) =>
    fisheye ? fisheye.layout.toPct(t) : Math.min(100, Math.max(0, (t / total) * 100));
  const playheadPct = pctOf(globalTime);

  return (
    <div className={`guion-timeline ${expanded ? 'is-dragging' : ''}`}>
      <div className="guion-timeline-row">
        {!expanded && <span className="player-time-label">{formatTimestamp(globalTime)}</span>}
        <div
          ref={railRef}
          className={`guion-visual-timeline ${expanded ? 'expanded' : ''}`}
          role="slider"
          aria-label="Línea de tiempo del guion completo"
          aria-valuemin={0}
          aria-valuemax={Math.round(model.totalDuration)}
          aria-valuenow={Math.round(globalTime)}
          aria-valuetext={formatTimestamp(globalTime)}
          tabIndex={0}
          data-joaquin-resistance="false"
          onKeyDown={onKeyDown}
          onClick={onClick}
        >
          {expanded && (
            <span className="timeline-progress-fill" style={{ width: `${playheadPct}%` }} />
          )}

          {/* Magnified window: one box per line, named by its actor */}
          {fisheye && (
            <div
              className="timeline-magnifier"
              style={{
                left: `${fisheye.layout.windowLeftPct}%`,
                width: `${fisheye.layout.windowWidthPct}%`,
              }}
            />
          )}
          {fisheye?.cells.map((cell) => (
            <div
              key={`cell-${cell.id}`}
              className={`timeline-line-cell${cell.isRole ? ' is-role' : ''}${
                cell.isActive ? ' is-active' : ''
              }`}
              style={{ left: `${cell.leftPct}%`, width: `${cell.widthPct}%` }}
              title={cell.name}
            >
              {cell.showName && <span className="timeline-line-name">{cell.name}</span>}
            </div>
          ))}

          {model.sections.map((sec) =>
            sec.sceneIndex > 0 ? (
              <span
                key={`scene-tick-${sec.sceneIndex}`}
                className="timeline-scene-tick"
                style={{ left: `${pctOf(sec.globalStart)}%` }}
                title={sec.title}
              />
            ) : null
          )}
          {model.joaquinZones.map((zone) => {
            // Inside the magnifier the role's lines are already full-height gold boxes
            if (
              fisheye &&
              zone.globalEnd > fisheye.layout.windowStart &&
              zone.globalStart < fisheye.layout.windowEnd
            ) {
              return null;
            }
            const left = pctOf(zone.globalStart);
            const width = fisheye
              ? Math.max(0.35, pctOf(zone.globalEnd) - left)
              : Math.max(0.35, zone.widthPct);
            return (
              <span
                key={`role-zone-${zone.segId}`}
                className="timeline-seg-marker joaquin"
                style={{ left: `${left}%`, width: `${width}%` }}
                title={`${zone.speaker} (${formatTimestamp(zone.globalStart)} → ${formatTimestamp(zone.globalEnd)})`}
              />
            );
          })}
          <span className="timeline-playhead" style={{ left: `${playheadPct}%` }} />

          {expanded && (
            <>
              <span className="timeline-edge-label is-start" data-timeline-time="start">
                {formatTimestamp(0)}
              </span>
              <span className="timeline-drag-center">
                <span className="timeline-drag-time" data-timeline-time="current">
                  {formatTimestamp(globalTime)}
                </span>
                <span className={`timeline-drag-track ${activeSpeakerIsRole ? 'is-role' : ''}`}>
                  {activeSpeakerIsRole ? '★ ' : ''}
                  {activeSpeaker}
                </span>
              </span>
              <span className="timeline-edge-label is-end" data-timeline-time="end">
                {formatTimestamp(model.totalDuration)}
              </span>
            </>
          )}
        </div>
        {!expanded && (
          <span className="player-time-label align-right">{formatTimestamp(model.totalDuration)}</span>
        )}
      </div>
    </div>
  );
}
