'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import GuionTimeline from './GuionTimeline';
import { GUION_ITEMS } from '../data/guionData';
import { GUION_TTS_MANIFEST } from '../data/guionTtsManifest';
import { doesSpeakerMatchRole, doesStageTextMentionRole, getRoleInfo } from '../utils/guionRoles';
import { PLAY } from '../data/playConfig';
import {
  buildAllTimelineSegments,
  buildGuionTimelineModel,
  findSegmentIndexAtTime,
} from '../utils/guionTimeline';

/**
 * Apuntador (prompter) view — one person reads the prompted actor's lines to them over a phone
 * call while the play runs. A copy of the guion adapted for that job:
 *  - the role's lines are big and numbered (1…N); everyone else's are small context.
 *  - The line right before each the role line is tagged "PIE" (the cue to start dictating).
 *  - One "current line" marker, moved with ▲/▼, a tap on a role line, or the drag-timeline.
 *  - No audio, no auto-scroll, no lateral swipe, no connection indicator.
 *  - Screen kept awake (Wake Lock), position kept across reloads and rotation.
 */

const ROLE = PLAY.prompterRoleId;
const ROLE_NAME = getRoleInfo(ROLE).shortName;
const STORAGE_KEY = `${PLAY.storagePrefix}-apuntador-v1`;

type RowKind = 'scene' | 'role' | 'other' | 'stage' | 'fin';

interface Row {
  idx: number; // index in GUION_ITEMS (== guionIdx in the TTS manifest)
  kind: RowKind;
  speaker?: string;
  text: string;
  lines?: string[];
  roleNum?: number; // 1-based number of the role's line
  isCue?: boolean; // the line right before a role line
  mentionsRole?: boolean; // stage direction that involves the role
  sceneTitle: string;
}

function buildRows(): { rows: Row[]; roleIdxs: number[] } {
  const rows: Row[] = [];
  const roleIdxs: number[] = [];
  let sceneTitle = '';
  for (let i = 0; i < GUION_ITEMS.length; i++) {
    const it = GUION_ITEMS[i];
    if (it.type === 'section') {
      sceneTitle = it.title || '';
      rows.push({ idx: i, kind: 'scene', text: sceneTitle, sceneTitle });
    } else if (it.type === 'dialogue' || it.type === 'poem') {
      const isRole = doesSpeakerMatchRole(it.speaker, ROLE);
      const row: Row = {
        idx: i,
        kind: isRole ? 'role' : 'other',
        speaker: it.speaker,
        text: it.text || '',
        lines: it.type === 'poem' ? it.lines : undefined,
        sceneTitle,
      };
      if (isRole) {
        roleIdxs.push(i);
        row.roleNum = roleIdxs.length;
        // Cue = the closest earlier spoken line that isn't the role's
        for (let k = rows.length - 1; k >= 0; k--) {
          const prev = rows[k];
          if (prev.kind === 'scene') break;
          if (prev.kind === 'role') break;
          if (prev.kind === 'other') {
            prev.isCue = true;
            break;
          }
        }
      }
      rows.push(row);
    } else if (it.type === 'stage') {
      rows.push({
        idx: i,
        kind: 'stage',
        text: it.text || '',
        mentionsRole: doesStageTextMentionRole(it.text, ROLE),
        sceneTitle,
      });
    } else if (it.type === 'fin') {
      rows.push({ idx: i, kind: 'fin', text: it.text || 'FIN', sceneTitle });
    }
    // narrator_heading is skipped: the speaker name is already on each line
  }
  return { rows, roleIdxs };
}

interface SavedState {
  current?: number;
  font?: number;
}

function loadSaved(): SavedState {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as SavedState;
  } catch {
    return {};
  }
}

function save(patch: SavedState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...loadSaved(), ...patch }));
  } catch {
    /* private mode: ignore */
  }
}

const FONT_MIN = 0.85;
const FONT_MAX = 1.6;

export default function ApuntadorView({ onExit }: { onExit: () => void }) {
  const { rows, roleIdxs } = useMemo(buildRows, []);
  const total = roleIdxs.length;

  const model = useMemo(() => buildGuionTimelineModel(GUION_TTS_MANIFEST, ROLE), []);
  const allSegments = useMemo(() => buildAllTimelineSegments(GUION_TTS_MANIFEST), []);
  const segStartByIdx = useMemo(() => {
    const m = new Map<number, number>();
    for (const s of allSegments) m.set(s.segId, s.globalStart);
    return m;
  }, [allSegments]);

  const [current, setCurrent] = useState<number>(roleIdxs[0] ?? 0);
  const [font, setFont] = useState<number>(1.3); // 30% larger default (overridden by a saved choice)
  const [dragTime, setDragTime] = useState<number | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const rowEls = useRef(new Map<number, HTMLElement>());

  const currentPos = Math.max(0, roleIdxs.indexOf(current));
  const currentRow = rows.find((r) => r.idx === current);

  // ── Scrolling helpers (manual only; no auto-scroll to any audio) ──
  // align 'top': the line sits at the top of the visible area (▲/▼ and the lines menu)
  const scrollToIdx = useCallback((idx: number, smooth: boolean, align: 'top' | 'third' = 'third') => {
    const list = listRef.current;
    const el = rowEls.current.get(idx);
    if (!list || !el) return;
    const top = align === 'top' ? el.offsetTop - 8 : el.offsetTop - list.clientHeight * 0.3;
    list.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const goTo = useCallback(
    (idx: number, smooth = true, align: 'top' | 'third' = 'third') => {
      setCurrent(idx);
      save({ current: idx });
      scrollToIdx(idx, smooth, align);
    },
    [scrollToIdx]
  );

  const step = useCallback(
    (dir: -1 | 1) => {
      const next = roleIdxs[currentPos + dir];
      if (next !== undefined) goTo(next, true, 'top');
      else scrollToIdx(current, true, 'top');
    },
    [current, currentPos, goTo, roleIdxs, scrollToIdx]
  );

  // ── Scenes: secondary navigation (long-press ▲/▼, or the scene menu) ──
  const scenes = useMemo(() => {
    const heads = rows.filter((r) => r.kind === 'scene');
    return heads.map((h, i) => {
      const end = heads[i + 1]?.idx ?? Infinity;
      const inside = roleIdxs.filter((x) => x > h.idx && x < end);
      return {
        idx: h.idx,
        title: h.text,
        from: inside.length ? roleIdxs.indexOf(inside[0]) + 1 : 0,
        to: inside.length ? roleIdxs.indexOf(inside[inside.length - 1]) + 1 : 0,
      };
    });
  }, [rows, roleIdxs]);
  const scenePos = Math.max(
    0,
    scenes.reduce((acc, sc, i) => (sc.idx < current ? i : acc), 0)
  );

  // the role's lines grouped by scene, for the sectioned lines menu
  const linesBySceneGroups = useMemo(() => {
    const heads = rows.filter((r) => r.kind === 'scene');
    return heads
      .map((h, i) => {
        const end = heads[i + 1]?.idx ?? Infinity;
        const lines = rows.filter((r) => r.kind === 'role' && r.idx > h.idx && r.idx < end);
        return { sceneIdx: h.idx, title: h.text, lines };
      })
      .filter((g) => g.lines.length > 0);
  }, [rows]);
  const [sceneMenuOpen, setSceneMenuOpen] = useState(false);
  const [linesMenuOpen, setLinesMenuOpen] = useState(false);

  const jumpScene = useCallback(
    (headerIdx: number) => {
      const target = roleIdxs.find((i) => i > headerIdx) ?? roleIdxs[roleIdxs.length - 1];
      if (target !== undefined) {
        setCurrent(target);
        save({ current: target });
      }
      scrollToIdx(headerIdx, true);
      setSceneMenuOpen(false);
    },
    [roleIdxs, scrollToIdx]
  );

  const stepScene = useCallback(
    (dir: -1 | 1) => {
      // Skip scenes where the role has no lines (they would land on the same line)
      for (let i = scenePos + dir; i >= 0 && i < scenes.length; i += dir) {
        if (scenes[i].from) {
          jumpScene(scenes[i].idx);
          return;
        }
      }
    },
    [jumpScene, scenePos, scenes]
  );

  // Tap vs long press (0.5 s). ▲/▼: line / scene. Middle button: lines menu / scenes menu.
  const pressRef = useRef<{ timer: number; fired: boolean } | null>(null);
  const longPress = (onTap: () => void, onLong: () => void) => ({
    onPointerDown: () => {
      const st = { timer: 0, fired: false };
      st.timer = window.setTimeout(() => {
        st.fired = true;
        navigator.vibrate?.(15);
        onLong();
      }, 500);
      pressRef.current = st;
    },
    onPointerUp: () => window.clearTimeout(pressRef.current?.timer),
    onPointerLeave: () => window.clearTimeout(pressRef.current?.timer),
    onPointerCancel: () => window.clearTimeout(pressRef.current?.timer),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => {
      if (pressRef.current?.fired) {
        pressRef.current = null;
        return;
      }
      onTap();
    },
  });
  const pressHandlers = (dir: -1 | 1) => longPress(() => step(dir), () => stepScene(dir));

  const jumpLine = (idx: number) => {
    setLinesMenuOpen(false);
    goTo(idx, true, 'top');
  };

  // Open the lines menu scrolled to the current line
  useEffect(() => {
    if (!linesMenuOpen) return;
    requestAnimationFrame(() =>
      document
        .querySelector('.apuntador-lines-sheet [aria-current="true"]')
        ?.scrollIntoView({ block: 'center' })
    );
  }, [linesMenuOpen]);

  useEffect(() => {
    if (!sceneMenuOpen && !linesMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setSceneMenuOpen(false);
      setLinesMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sceneMenuOpen, linesMenuOpen]);

  // Restore saved position + font size
  useEffect(() => {
    const saved = loadSaved();
    if (typeof saved.font === 'number') setFont(Math.min(FONT_MAX, Math.max(FONT_MIN, saved.font)));
    const start = typeof saved.current === 'number' && roleIdxs.includes(saved.current) ? saved.current : roleIdxs[0];
    if (start !== undefined) {
      setCurrent(start);
      requestAnimationFrame(() => scrollToIdx(start, false));
    }
  }, [roleIdxs, scrollToIdx]);

  // Keep the screen on during the play
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } };
    if (!nav.wakeLock) return;
    let sentinel: Sentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const s = await nav.wakeLock!.request('screen');
        if (cancelled) void s.release();
        else sentinel = s;
      } catch {
        /* not allowed (e.g. low battery): ignore */
      }
    };
    void acquire();
    const onVis = () => void acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void sentinel?.release();
    };
  }, []);

  // Rotation / resize: keep the same line at the top of the screen
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    let anchor: { idx: number; offset: number } | null = null;
    let freezeUntil = 0;
    const record = () => {
      const listTop = list.getBoundingClientRect().top;
      for (const el of list.querySelectorAll<HTMLElement>('[data-idx]')) {
        const r = el.getBoundingClientRect();
        if (r.bottom > listTop + 1) {
          anchor = { idx: Number(el.dataset.idx), offset: r.top - listTop };
          return;
        }
      }
    };
    let raf = 0;
    const onScroll = () => {
      if (performance.now() < freezeUntil) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(record);
    };
    const restore = () => {
      const a = anchor;
      if (!a) return;
      freezeUntil = performance.now() + 500;
      requestAnimationFrame(() => {
        const el = rowEls.current.get(a.idx);
        if (el) list.scrollTop = el.offsetTop - a.offset;
      });
    };
    record();
    list.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', restore);
    window.addEventListener('orientationchange', restore);
    return () => {
      cancelAnimationFrame(raf);
      list.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', restore);
      window.removeEventListener('orientationchange', restore);
    };
  }, []);

  // ── Drag-timeline (same 1:1 relative drag as the main guion) ──
  const idleTime = segStartByIdx.get(current) ?? 0;
  const globalTime = dragTime ?? idleTime;
  const segAtTime = (t: number) => allSegments[Math.max(0, findSegmentIndexAtTime(allSegments, t))];

  const commitTime = useCallback(
    (t: number) => {
      // Land on the first the role line at or after the dragged point
      const seg = allSegments[Math.max(0, findSegmentIndexAtTime(allSegments, t))];
      const target = roleIdxs.find((i) => i >= (seg?.segId ?? 0)) ?? roleIdxs[roleIdxs.length - 1];
      if (target !== undefined) goTo(target, false);
    },
    [allSegments, goTo, roleIdxs]
  );

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    let drag: { startX: number; startTime: number; last: number; moved: boolean } | null = null;
    let lastIdx = -1;

    const timeAt = (clientX: number) => {
      const rect = el.getBoundingClientRect();
      if (!drag || rect.width <= 0) return 0;
      const frac = (clientX - drag.startX) / rect.width;
      return Math.max(0, Math.min(model.totalDuration, drag.startTime + frac * model.totalDuration));
    };
    const show = (t: number) => {
      setDragTime(t);
      const seg = allSegments[Math.max(0, findSegmentIndexAtTime(allSegments, t))];
      if (seg && seg.segId !== lastIdx) {
        lastIdx = seg.segId;
        scrollToIdx(seg.segId, false);
      }
    };
    const start = (clientX: number) => {
      const rect = el.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
      const t = ratio * model.totalDuration;
      drag = { startX: clientX, startTime: t, last: t, moved: false };
      lastIdx = -1;
      show(t);
    };
    const move = (clientX: number) => {
      if (!drag) return;
      if (Math.abs(clientX - drag.startX) > 2) drag.moved = true;
      drag.last = timeAt(clientX);
      show(drag.last);
    };
    const end = () => {
      if (!drag) return;
      const t = drag.moved ? drag.last : drag.startTime;
      drag = null;
      setDragTime(null);
      commitTime(t);
    };
    const x = (e: TouchEvent) => (e.touches[0] ?? e.changedTouches[0])?.clientX ?? null;
    const onMouseDown = (e: MouseEvent) => start(e.clientX);
    const onMouseMove = (e: MouseEvent) => move(e.clientX);
    const onTouchStart = (e: TouchEvent) => {
      const cx = x(e);
      if (cx === null) return;
      if (e.cancelable) e.preventDefault();
      start(cx);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!drag) return;
      const cx = x(e);
      if (cx === null) return;
      if (e.cancelable) e.preventDefault();
      move(cx);
    };
    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', end);
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', end);
      el.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, [allSegments, commitTime, model.totalDuration, scrollToIdx]);

  const onRailKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      step(1);
    }
  };

  const dragSeg = dragTime !== null ? segAtTime(dragTime) : null;
  const activeSpeaker = dragSeg
    ? dragSeg.itemType === 'stage'
      ? 'Acotación'
      : dragSeg.speaker
    : currentRow?.speaker || '';
  const activeIsRole = dragSeg ? doesSpeakerMatchRole(dragSeg.speaker, ROLE) : true;

  const changeFont = (d: number) => {
    const f = Math.round(Math.min(FONT_MAX, Math.max(FONT_MIN, font + d)) * 100) / 100;
    setFont(f);
    save({ font: f });
  };

  return (
    <main className="apuntador-shell" style={{ '--ap-font': font } as React.CSSProperties}>
      <header className="apuntador-header">
        <button type="button" className="apuntador-exit" onClick={onExit} aria-label="Volver al inicio">
          ← Inicio
        </button>
        <div className="apuntador-title">
          <strong>Apuntador · {ROLE_NAME}</strong>
          <span className="apuntador-counter" data-apuntador-counter>
            Línea {currentPos + 1} / {total}
          </span>
          <span className="apuntador-scene">{currentRow?.sceneTitle}</span>
        </div>
        <div className="apuntador-font">
          <button type="button" onClick={() => changeFont(-0.1)} aria-label="Letra más chica">
            A−
          </button>
          <button type="button" onClick={() => changeFont(0.1)} aria-label="Letra más grande">
            A+
          </button>
        </div>
      </header>

      <div ref={listRef} className="apuntador-list" aria-label="Guion del apuntador">
        {rows.map((r) => {
          const ref = (el: HTMLElement | null) => {
            if (el) rowEls.current.set(r.idx, el);
            else rowEls.current.delete(r.idx);
          };
          if (r.kind === 'scene') {
            return (
              <h2 key={r.idx} ref={ref} data-idx={r.idx} className="apuntador-scene-title">
                {r.text}
              </h2>
            );
          }
          if (r.kind === 'fin') {
            return (
              <p key={r.idx} ref={ref} data-idx={r.idx} className="apuntador-fin">
                {r.text}
              </p>
            );
          }
          if (r.kind === 'stage') {
            return (
              <p
                key={r.idx}
                ref={ref}
 data-idx={r.idx}
                className={`apuntador-stage${r.mentionsRole ? ' mentions-role' : ''}`}
              >
                {r.text}
              </p>
            );
          }
          const body = r.lines ? (
            r.lines.map((l, k) => (
              <span key={k} className="apuntador-poem-line">
                {l}
              </span>
            ))
          ) : (
            r.text
          );
          if (r.kind === 'role') {
            const isCurrent = r.idx === current;
            const isDone = (r.roleNum ?? 0) < currentPos + 1;
            return (
              <button
                key={r.idx}
                ref={ref}
 data-idx={r.idx}
                type="button"
                className={`apuntador-role${isCurrent ? ' is-current' : ''}${isDone ? ' is-done' : ''}`}
                aria-current={isCurrent ? 'true' : undefined}
                data-role-num={r.roleNum}
                onClick={() => goTo(r.idx)}
              >
                <span className="apuntador-role-num">
                  {r.roleNum}/{total}
                </span>
                <span className="apuntador-role-text">{body}</span>
              </button>
            );
          }
          return (
            <div key={r.idx} ref={ref} data-idx={r.idx} className={`apuntador-other${r.isCue ? ' is-cue' : ''}`}>
              <span className="apuntador-speaker">
                {r.speaker}
                {r.isCue && <span className="apuntador-cue-tag">PIE</span>}
              </span>
              <span className="apuntador-other-text">{body}</span>
            </div>
          );
        })}
      </div>

      <footer className="apuntador-dock">
        <GuionTimeline
          railRef={railRef}
          model={model}
          allSegments={allSegments}
          globalTime={globalTime}
          expanded={dragTime !== null}
          activeSpeaker={activeSpeaker}
          activeSpeakerIsRole={activeIsRole}
          onKeyDown={onRailKey}
          onClick={() => undefined}
        />
        <div className="apuntador-nav">
          <button
            type="button"
            className="apuntador-nav-btn"
            {...pressHandlers(-1)}
            disabled={currentPos <= 0 && scenePos <= 0}
            aria-label={`Línea anterior de ${ROLE_NAME} (mantén presionado: escena anterior)`}
          >
            ▲
          </button>
          <button
            type="button"
            className="apuntador-nav-here"
            {...longPress(() => setLinesMenuOpen(true), () => setSceneMenuOpen(true))}
            aria-haspopup="dialog"
            aria-expanded={linesMenuOpen || sceneMenuOpen}
            aria-label="Elegir línea (mantén presionado: elegir escena)"
          >
            <span className="apuntador-nav-here-line">Línea {currentPos + 1} ▾</span>
            <span className="apuntador-nav-here-scene">mantén: escenas</span>
          </button>
          <button
            type="button"
            className="apuntador-nav-btn"
            {...pressHandlers(1)}
            disabled={currentPos >= total - 1 && scenePos >= scenes.length - 1}
            aria-label={`Siguiente línea de ${ROLE_NAME} (mantén presionado: escena siguiente)`}
          >
            ▼
          </button>
        </div>
      </footer>

      {sceneMenuOpen && (
        <div className="apuntador-sheet-backdrop" onClick={() => setSceneMenuOpen(false)}>
          <div
            className="apuntador-sheet apuntador-sheet--xclose"
            role="dialog"
            aria-label="Escenas"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="apuntador-sheet-head">
              <span className="apuntador-sheet-heading">Escenas</span>
              <button
                type="button"
                className="apuntador-sheet-close"
                aria-label="Cerrar"
                onClick={() => setSceneMenuOpen(false)}
              >
                ✕
              </button>
            </div>
            <button
              type="button"
              className="apuntador-sheet-current"
              onClick={() => {
                setSceneMenuOpen(false);
                scrollToIdx(current, true, 'top');
              }}
            >
              ↩ Volver a la línea {currentPos + 1}
            </button>
            <ul className="apuntador-sheet-list">
              {scenes.map((sc, i) => (
                <li key={sc.idx}>
                  <button
                    type="button"
                    className={`apuntador-sheet-item${i === scenePos ? ' is-current' : ''}`}
                    aria-current={i === scenePos ? 'true' : undefined}
                    onClick={() => jumpScene(sc.idx)}
                  >
                    <span className="apuntador-sheet-title">{sc.title}</span>
                    <span className="apuntador-sheet-range">
                      {sc.from ? (sc.from === sc.to ? `línea ${sc.from}` : `líneas ${sc.from}–${sc.to}`) : `sin ${ROLE_NAME}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {linesMenuOpen && (
        <div className="apuntador-sheet-backdrop" onClick={() => setLinesMenuOpen(false)}>
          <div
            className="apuntador-sheet apuntador-lines-sheet apuntador-sheet--xclose"
            role="dialog"
            aria-label={`Líneas de ${ROLE_NAME}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="apuntador-sheet-head">
              <span className="apuntador-sheet-heading">Líneas de {ROLE_NAME}</span>
              <button
                type="button"
                className="apuntador-sheet-close"
                aria-label="Cerrar"
                onClick={() => setLinesMenuOpen(false)}
              >
                ✕
              </button>
            </div>
            <ul className="apuntador-sheet-list">
              {linesBySceneGroups.map((g) => (
                <li key={g.sceneIdx} className="apuntador-line-group">
                  <div className="apuntador-line-group-title">{g.title}</div>
                  <ul className="apuntador-line-group-list">
                    {g.lines.map((r) => (
                      <li key={r.idx}>
                        <button
                          type="button"
                          className={`apuntador-sheet-item apuntador-line-item${
                            r.idx === current ? ' is-current' : ''
                          }`}
                          aria-current={r.idx === current ? 'true' : undefined}
                          onClick={() => jumpLine(r.idx)}
                        >
                          <span className="apuntador-line-item-num">{r.roleNum}</span>
                          <span className="apuntador-line-item-text">
                            {r.lines ? r.lines.join(' / ') : r.text}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </main>
  );
}
