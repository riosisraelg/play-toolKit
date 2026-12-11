/**
 * Script import helpers: Word (.docx) / PDF -> clean Markdown -> GuionItem[].
 *
 * Markdown format used by play-toolKit (one play = one .md file):
 *
 *   # Play title
 *   ### Escena 1 — Title            -> section
 *   **NARRADOR**                     -> narrator heading (next paragraphs belong to NARRADOR)
 *   **MARINA:** Line of dialogue.      -> dialogue (more paragraphs below = continuation)
 *   Verse one··                      -> poem (lines that end with two spaces)
 *   *(Stage direction)*              -> stage
 *   ## FIN                           -> end
 */
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------- extract

/** Raw text of a .docx, .pdf, .md or .txt file. */
export async function extractText(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.docx') {
    const mammoth = (await import('mammoth')).default;
    const { value } = await mammoth.extractRawText({ path: file });
    return value;
  }
  if (ext === '.pdf') {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)));
    const { text } = await pdfText(pdf, { mergePages: false });
    return stripPageNoise(text).join('\n\n');
  }
  if (ext === '.md' || ext === '.txt') return fs.readFileSync(file, 'utf8');
  throw new Error(`Unsupported file type: ${ext} (use .docx, .pdf, .md or .txt)`);
}

/** Drops page numbers and lines repeated at the top/bottom of most PDF pages. */
export function stripPageNoise(pages) {
  const edge = new Map();
  const edgesOf = (page) => {
    const lines = page.split('\n').map((l) => l.trim()).filter(Boolean);
    return [...new Set([...lines.slice(0, 2), ...lines.slice(-2)])];
  };
  for (const page of pages) for (const l of edgesOf(page)) edge.set(l, (edge.get(l) ?? 0) + 1);
  const repeated = new Set(
    [...edge].filter(([l, n]) => pages.length >= 3 && n >= Math.ceil(pages.length * 0.6) && l.length < 80).map(([l]) => l)
  );
  return pages.map((page) =>
    page
      .split('\n')
      .filter((l) => {
        const t = l.trim();
        if (repeated.has(t)) return false;
        if (/^(p[áa]gina\s*)?\d{1,3}(\s*(de|\/)\s*\d{1,3})?$/i.test(t)) return false;
        return true;
      })
      .join('\n')
  );
}

// ---------------------------------------------------------------- clean -> markdown

const SCENE_RE = /^(pr[óo]logo|ep[íi]logo|interludio|escena|acto|cuadro|scene|act)\b/i;
const FIN_RE = /^(fin|the end)\.?$/i;
const STAGE_RE = /^\(.*\)$/s;
// "MARINA: text", "MARINA.- text", "MARINA — text" (speaker in capitals)
const SPEAKER_INLINE_RE = /^([A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ .'()]{1,40}?)\s*(?::|\.-|—|–)\s*(.+)$/s;
// A line that is only a speaker name in capitals
const SPEAKER_ALONE_RE = /^([A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ .']{1,40}):?$/;

function tidy(s) {
  return s
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/(\w)-\n(\w)/g, '$1$2') // word broken across lines
    .trim();
}

/** Splits raw text into paragraphs; keeps short-line groups as verse. */
function paragraphs(raw) {
  const text = raw.replace(/\r\n?/g, '\n');
  const lineCount = text.split('\n').filter((l) => l.trim()).length;
  const blankCount = (text.match(/\n\s*\n/g) ?? []).length;
  // PDFs often have no blank lines between paragraphs: cut at lines that start a new block.
  if (lineCount > 4 && blankCount < lineCount / 8) return paragraphsFromLines(text);
  return text
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').map((l) => tidy(l)).filter(Boolean))
    .filter((lines) => lines.length);
}

function paragraphsFromLines(text) {
  const paras = [];
  let cur = [];
  const flush = () => {
    if (cur.length) paras.push(cur);
    cur = [];
  };
  let inStage = false;
  for (const rawLine of text.split('\n')) {
    const line = tidy(rawLine);
    if (!line) {
      flush();
      continue;
    }
    const startsBlock =
      SCENE_RE.test(line) || FIN_RE.test(line) || SPEAKER_INLINE_RE.test(line) ||
      SPEAKER_ALONE_RE.test(line) || (!inStage && line.startsWith('('));
    if (startsBlock) flush();
    cur.push(line);
    if (!inStage && line.startsWith('(')) inStage = true;
    if (inStage && line.endsWith(')')) {
      inStage = false;
      flush();
    }
    // a scene title, FIN or a speaker name alone is a one-line block
    if (SCENE_RE.test(line) && line.length <= 90 && cur.length === 1) flush();
    else if (FIN_RE.test(line) || SPEAKER_ALONE_RE.test(line)) flush();
  }
  flush();
  return paras;
}

function isVerse(lines) {
  if (lines.length < 3) return false;
  const short = lines.filter((l) => l.length <= 48).length;
  return short / lines.length >= 0.75 && lines.every((l) => l.length <= 60);
}

/**
 * Cleans raw script text into play-toolKit Markdown.
 * @param {string} raw text from extractText()
 * @param {{ title?: string }} [opts]
 */
export function toMarkdown(raw, opts = {}) {
  const out = [];
  if (opts.title) out.push(`# ${opts.title}`, '');
  const push = (...lines) => out.push(...lines, '');
  const titleKey = (opts.title ?? '').trim().toLowerCase();
  const isShortLine = (p) => p.length === 1 && p[0].length <= 48 && !STAGE_RE.test(p[0]) &&
    !SPEAKER_ALONE_RE.test(p[0]) && !SPEAKER_INLINE_RE.test(p[0]) && !SCENE_RE.test(p[0]) && !FIN_RE.test(p[0]);

  // Word puts every verse line in its own paragraph: merge runs of 3+ short one-line paragraphs.
  const paras = [];
  const src = paragraphs(raw);
  for (let i = 0; i < src.length; ) {
    let j = i;
    while (j < src.length && isShortLine(src[j])) j++;
    if (j - i >= 3) {
      paras.push(src.slice(i, j).map((p) => p[0]));
      i = j;
    } else {
      paras.push(src[i]);
      i += 1;
    }
  }

  let pendingSpeaker = null; // speaker on its own line, text comes in the next paragraph
  for (const lines of paras) {
    const joined = lines.join(' ');

    if (titleKey && joined.toLowerCase() === titleKey) continue;
    if (FIN_RE.test(joined)) {
      push('## FIN');
      pendingSpeaker = null;
      continue;
    }
    if (lines.length === 1 && SCENE_RE.test(joined) && joined.length <= 90) {
      push(`### ${joined.replace(/\s*[-:–]\s*/, ' — ').replace(/\.$/, '')}`);
      pendingSpeaker = null;
      continue;
    }
    if (STAGE_RE.test(joined)) {
      push(`*${joined}*`);
      continue;
    }
    const alone = SPEAKER_ALONE_RE.exec(lines[0]);
    if (alone && lines.length === 1) {
      pendingSpeaker = alone[1].trim();
      continue;
    }
    const inline = SPEAKER_INLINE_RE.exec(joined);
    if (inline && !SCENE_RE.test(inline[1])) {
      push(`**${inline[1].trim()}:** ${inline[2].trim()}`);
      pendingSpeaker = null;
      continue;
    }
    let speaker = pendingSpeaker;
    let body = lines;
    if (alone && lines.length > 1) {
      speaker = alone[1].trim();
      body = lines.slice(1);
    }
    pendingSpeaker = null;
    if (isVerse(body)) {
      if (speaker) push(`**${speaker}:**`, ...body.map((l) => `${l}  `));
      else push(...body.map((l) => `${l}  `));
    } else if (speaker) {
      push(`**${speaker}:** ${body.join(' ')}`);
    } else {
      push(body.join(' '));
    }
  }
  if (pendingSpeaker) push(`**${pendingSpeaker}**`);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ---------------------------------------------------------------- markdown -> GuionItem[]

/** Parses play-toolKit Markdown into the app's GuionItem[] list. */
export function markdownToGuionItems(md) {
  const items = [];
  let speaker = null;
  const blocks = md.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.replace(/^\n+|\n+$/g, ''));

  for (const block of blocks) {
    const text = block.trim();
    if (!text || text === '---' || text.startsWith('>')) continue;
    if (/^#\s/.test(text) || /^##\s(?!FIN)/i.test(text)) continue; // play title / subtitle
    if (/^##\s*FIN/i.test(text)) {
      items.push({ type: 'fin', text: 'FIN' });
      speaker = null;
      continue;
    }
    if (/^###\s/.test(text)) {
      items.push({ type: 'section', title: text.replace(/^###\s+/, '').trim() });
      speaker = null;
      continue;
    }
    const stage = /^\*(\(.*\))\*$/s.exec(text);
    if (stage) {
      items.push({ type: 'stage', text: stage[1].replace(/\s+/g, ' ') });
      continue;
    }
    const alone = /^\*\*([^*]+?)\*\*$/.exec(text);
    if (alone) {
      speaker = alone[1].replace(/:$/, '').trim();
      items.push({ type: 'narrator_heading', text: speaker });
      continue;
    }
    // "**SPEAKER:**" or "**SPEAKER**" on its own line, verse below
    const headedVerse = /^\*\*([^*]+?)\*\*\n/.exec(text);
    if (headedVerse) {
      speaker = headedVerse[1].replace(/:$/, '').trim();
      const rest = text.slice(headedVerse[0].length);
      items.push(...blockToItems(rest, speaker, false));
      continue;
    }
    const inline = /^\*\*([^*]+?):\*\*\s*(.+)$/s.exec(text);
    if (inline) {
      speaker = inline[1].trim();
      items.push({ type: 'dialogue', speaker, text: inline[2].replace(/\s+/g, ' ').trim() });
      continue;
    }
    items.push(...blockToItems(block.replace(/^\s+/, ''), speaker, true)); // keep trailing spaces (verse)
  }
  return items;
}

function blockToItems(text, speaker, continuation) {
  const lines = text.split('\n');
  // Verse = every line ends with two spaces (Markdown hard line break)
  const verse = lines.every((l) => / {2}$/.test(l)) || (lines.length > 1 && lines.slice(0, -1).every((l) => / {2}$/.test(l)));
  if (verse) {
    return [{ type: 'poem', speaker: speaker ?? 'NARRADOR', lines: lines.map((l) => l.trim()).filter(Boolean) }];
  }
  const item = { type: 'dialogue', speaker: speaker ?? 'NARRADOR', text: text.replace(/\s+/g, ' ').trim() };
  if (continuation) item.isContinuation = true;
  return [item];
}

/** Distinct speakers, in order of first line, with line counts. */
export function speakersOf(items) {
  const map = new Map();
  for (const it of items) {
    if ((it.type === 'dialogue' || it.type === 'poem') && it.speaker) {
      map.set(it.speaker, (map.get(it.speaker) ?? 0) + 1);
    }
  }
  return [...map].map(([id, lines]) => ({ id, lines }));
}

/** guionData.ts source for a content folder. */
export function guionDataSource(items, sourceName) {
  return (
    `// Generated by scripts/import-script.mjs from ${sourceName}\n` +
    "import type { GuionItem } from './types.ts';\n" +
    "export type { GuionItem } from './types.ts';\n\n" +
    `export const GUION_ITEMS: GuionItem[] = ${JSON.stringify(items, null, 2)};\n`
  );
}

/** Role list for playConfig.ts built from the speakers found. */
export function roleSpecsFor(items) {
  const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const title = (s) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  return speakersOf(items).map(({ id }) => ({
    id,
    displayName: title(id),
    shortName: title(id).split(' ')[0],
    speakerTags: [id],
    stageKeywords: [plain(id)],
    preferMaleVoice: true,
  }));
}
