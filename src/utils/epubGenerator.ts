import { GUION_ITEMS, type GuionItem } from '../data/guionData';
import { PRIMARY_SONG, PRIMARY_SONG_LYRICS, SONGS, type TimedLyricLine } from '../data/songData';
import { PLAY } from '../data/playConfig';
import {
  DEFAULT_ROLE_ID,
  doesSpeakerMatchRole,
  doesStageTextMentionRole,
  getRoleInfo,
} from './guionRoles';

const PLAY_FILE_TITLE = PLAY.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const EPUB_FILENAME = `Guion-y-Cancion-${PLAY_FILE_TITLE}.epub`;
export const EPUB_PUBLIC_PATH = PLAY.epubPublicPath ?? `/guion-${PLAY.id}.epub`;

export type LyricLine = TimedLyricLine;

interface ZipEntryInput {
  name: string;
  data: Uint8Array;
  utf8Flag?: boolean;
}

interface SceneChapter {
  id: string;
  href: string;
  title: string;
  items: GuionItem[];
}

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeUtf8(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
        out.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      }
    } else {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(out);
}

function buildZipStore(entries: ZipEntryInput[]): Uint8Array {
  const DOS_TIME = 0x6000;
  const DOS_DATE = 0x5b81;

  interface PreparedEntry {
    nameBytes: Uint8Array;
    data: Uint8Array;
    flags: number;
    crc: number;
    localOffset: number;
  }

  const prepared: PreparedEntry[] = [];
  let localTotalBytes = 0;
  let cdTotalBytes = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const nameBytes = encodeUtf8(entry.name);
    const flags = entry.utf8Flag === false ? 0 : 0x0800;
    const crc = crc32(entry.data);
    prepared.push({
      nameBytes,
      data: entry.data,
      flags,
      crc,
      localOffset: localTotalBytes,
    });
    localTotalBytes += 30 + nameBytes.byteLength + entry.data.byteLength;
    cdTotalBytes += 46 + nameBytes.byteLength;
  }

  const eocdBytes = 22;
  const totalBytes = localTotalBytes + cdTotalBytes + eocdBytes;
  const archive = new Uint8Array(totalBytes);
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);

  let offset = 0;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    const nameLen = p.nameBytes.byteLength;
    const dataLen = p.data.byteLength;

    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, p.flags, true);
    view.setUint16(offset + 8, 0, true); // STORE
    view.setUint16(offset + 10, DOS_TIME, true);
    view.setUint16(offset + 12, DOS_DATE, true);
    view.setUint32(offset + 14, p.crc, true);
    view.setUint32(offset + 18, dataLen, true);
    view.setUint32(offset + 22, dataLen, true);
    view.setUint16(offset + 26, nameLen, true);
    view.setUint16(offset + 28, 0, true); // extra length 0
    archive.set(p.nameBytes, offset + 30);
    archive.set(p.data, offset + 30 + nameLen);

    offset += 30 + nameLen + dataLen;
  }

  const cdOffset = offset;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    const nameLen = p.nameBytes.byteLength;
    const dataLen = p.data.byteLength;

    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, p.flags, true);
    view.setUint16(offset + 10, 0, true); // STORE
    view.setUint16(offset + 12, DOS_TIME, true);
    view.setUint16(offset + 14, DOS_DATE, true);
    view.setUint32(offset + 16, p.crc, true);
    view.setUint32(offset + 20, dataLen, true);
    view.setUint32(offset + 24, dataLen, true);
    view.setUint16(offset + 28, nameLen, true);
    view.setUint16(offset + 30, 0, true); // extra length
    view.setUint16(offset + 32, 0, true); // comment length
    view.setUint16(offset + 34, 0, true); // disk number start
    view.setUint16(offset + 36, 0, true); // internal attrs
    view.setUint32(offset + 38, 0, true); // external attrs
    view.setUint32(offset + 42, p.localOffset, true);
    archive.set(p.nameBytes, offset + 46);

    offset += 46 + nameLen;
  }

  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, cdTotalBytes, true);
  view.setUint32(offset + 16, cdOffset, true);
  view.setUint16(offset + 20, 0, true);

  return archive;
}

function escapeXml(raw: string): string {
  // Strip invalid XML 1.0 control chars (keeping \t, \n, \r)
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function padTwo(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function wrapXhtml(title: string, bodyContent: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="es" lang="es">',
    '<head>',
    '  <meta charset="UTF-8"/>',
    `  <title>${escapeXml(title)}</title>`,
    '  <link rel="stylesheet" type="text/css" href="styles.css"/>',
    '</head>',
    '<body>',
    bodyContent,
    '</body>',
    '</html>',
  ].join('\n');
}

function buildStylesCss(): string {
  return [
    'body {',
    '  font-family: Georgia, "Times New Roman", serif;',
    '  line-height: 1.65;',
    '  margin: 1.4em 1.2em;',
    '  color: #1c1917;',
    '}',
    'h1, h2, h3 {',
    '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
    '  color: #0f172a;',
    '  line-height: 1.3;',
    '}',
    'h1 {',
    '  font-size: 1.45em;',
    '  border-bottom: 2px solid #cbd5e1;',
    '  padding-bottom: 0.35em;',
    '  margin-bottom: 1em;',
    '}',
    '.cover {',
    '  text-align: center;',
    '  padding: 2.5em 1em;',
    '}',
    '.cover-kicker {',
    '  font-size: 0.85em;',
    '  text-transform: uppercase;',
    '  letter-spacing: 0.12em;',
    '  color: #64748b;',
    '  margin-bottom: 0.6em;',
    '}',
    '.cover-title {',
    '  font-size: 2em;',
    '  border-bottom: none;',
    '  margin: 0.2em 0 0.4em;',
    '}',
    '.cover-subtitle {',
    '  font-size: 1.15em;',
    '  color: #475569;',
    '  margin-bottom: 1.5em;',
    '}',
    '.cover-note {',
    '  font-size: 0.92em;',
    '  color: #475569;',
    '  max-width: 28em;',
    '  margin: 0 auto;',
    '}',
    '.narrator-heading {',
    '  font-size: 0.95em;',
    '  text-transform: uppercase;',
    '  letter-spacing: 0.08em;',
    '  color: #475569;',
    '  margin-top: 1.4em;',
    '}',
    '.speaker {',
    '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
    '  font-weight: 700;',
    '  font-size: 0.9em;',
    '  letter-spacing: 0.04em;',
    '  color: #1e293b;',
    '  margin: 1.1em 0 0.2em;',
    '}',
    '.speaker-joaquin {',
    '  color: #b45309;',
    '}',
    '.joaquin-badge {',
    '  display: inline-block;',
    '  font-size: 0.78em;',
    '  padding: 0.1em 0.45em;',
    '  margin-left: 0.4em;',
    '  border-radius: 4px;',
    '  background-color: #fef3c7;',
    '  color: #92400e;',
    '  border: 1px solid #f59e0b;',
    '}',
    '.dialogue {',
    '  margin: 0.2em 0 0.75em;',
    '}',
    '.dialogue-joaquin {',
    '  background-color: #fffbeb;',
    '  border-left: 3px solid #f59e0b;',
    '  padding: 0.45em 0.75em;',
    '  border-radius: 0 4px 4px 0;',
    '}',
    '.dialogue-continuation {',
    '  margin-top: 0.3em;',
    '}',
    '.stage {',
    '  font-style: italic;',
    '  color: #475569;',
    '  margin: 0.7em 0;',
    '}',
    '.poem {',
    '  margin: 0.8em 0 1em 1em;',
    '  padding-left: 0.85em;',
    '  border-left: 2px solid #94a3b8;',
    '}',
    '.poem-line {',
    '  margin: 0.15em 0;',
    '}',
    '.fin {',
    '  text-align: center;',
    '  font-weight: 700;',
    '  font-size: 1.3em;',
    '  letter-spacing: 0.15em;',
    '  margin: 2em 0 1em;',
    '}',
    '.song-section {',
    '  font-size: 1em;',
    '  text-transform: uppercase;',
    '  letter-spacing: 0.08em;',
    '  color: #0369a1;',
    '  margin: 1.4em 0 0.5em;',
    '}',
    '.song-line {',
    '  margin: 0.25em 0;',
    '}',
    '.song-chorus {',
    '  font-weight: 600;',
    '  padding-left: 0.8em;',
    '  border-left: 2px solid #0ea5e9;',
    '}',
    '.song-instrumental {',
    '  font-style: italic;',
    '  color: #64748b;',
    '  margin: 0.85em 0;',
    '}',
    '.toc-list {',
    '  padding-left: 1.2em;',
    '}',
    '.toc-list li {',
    '  margin: 0.45em 0;',
    '}',
  ].join('\n');
}

function groupGuionIntoChapters(guionItems: GuionItem[]): SceneChapter[] {
  const chapters: SceneChapter[] = [];
  let current: SceneChapter | null = null;

  for (let i = 0; i < guionItems.length; i++) {
    const item = guionItems[i];
    if (item.type === 'section') {
      const idx = chapters.length;
      const title = item.title && item.title.trim().length > 0 ? item.title.trim() : `Escena ${idx + 1}`;
      current = {
        id: `scene-${padTwo(idx)}`,
        href: `scene-${padTwo(idx)}.xhtml`,
        title,
        items: [item],
      };
      chapters.push(current);
    } else {
      if (!current) {
        const idx = chapters.length;
        current = {
          id: `scene-${padTwo(idx)}`,
          href: `scene-${padTwo(idx)}.xhtml`,
          title: 'Guion — Introducción',
          items: [],
        };
        chapters.push(current);
      }
      current.items.push(item);
    }
  }

  if (chapters.length === 0) {
    chapters.push({
      id: 'scene-00',
      href: 'scene-00.xhtml',
      title: 'Guion',
      items: [],
    });
  }

  return chapters;
}

function renderChapterXhtml(chapter: SceneChapter, highlightRoleId: string = DEFAULT_ROLE_ID): string {
  const parts: string[] = [];
  let hasHeading = false;
  const roleInfo = getRoleInfo(highlightRoleId);

  for (let i = 0; i < chapter.items.length; i++) {
    const item = chapter.items[i];
    if (item.type === 'section') {
      hasHeading = true;
      parts.push(`  <h1>${escapeXml(item.title ?? chapter.title)}</h1>`);
    } else if (item.type === 'narrator_heading') {
      parts.push(`  <h2 class="narrator-heading">${escapeXml(item.text ?? 'NARRADOR')}</h2>`);
    } else if (item.type === 'dialogue') {
      const speaker = item.speaker ?? '';
      const isHighlighted = doesSpeakerMatchRole(speaker, roleInfo.id);
      const isCont = Boolean(item.isContinuation);
      if (!isCont && speaker.length > 0) {
        const speakerClass = isHighlighted ? 'speaker speaker-joaquin' : 'speaker';
        const badge = isHighlighted ? `<span class="joaquin-badge">${escapeXml(roleInfo.shortName)}</span>` : '';
        parts.push(`  <p class="${speakerClass}">${escapeXml(speaker)}${badge}</p>`);
      }
      const cls = [
        'dialogue',
        isHighlighted ? 'dialogue-joaquin' : '',
        isCont ? 'dialogue-continuation' : '',
      ]
        .filter(Boolean)
        .join(' ');
      parts.push(`  <p class="${cls}">${escapeXml(item.text ?? '')}</p>`);
    } else if (item.type === 'poem') {
      if (item.speaker && item.speaker.length > 0) {
        const isHighlighted = doesSpeakerMatchRole(item.speaker, roleInfo.id);
        const speakerClass = isHighlighted ? 'speaker speaker-joaquin' : 'speaker';
        parts.push(`  <p class="${speakerClass}">${escapeXml(item.speaker)}</p>`);
      }
      const lines = Array.isArray(item.lines) ? item.lines : [];
      parts.push('  <blockquote class="poem">');
      for (let j = 0; j < lines.length; j++) {
        parts.push(`    <p class="poem-line">${escapeXml(lines[j])}</p>`);
      }
      parts.push('  </blockquote>');
    } else if (item.type === 'stage') {
      const mentions = doesStageTextMentionRole(item.text, roleInfo.id);
      const cls = mentions ? 'stage dialogue-joaquin' : 'stage';
      parts.push(`  <p class="${cls}"><em>${escapeXml(item.text ?? '')}</em></p>`);
    } else if (item.type === 'fin') {
      parts.push(`  <p class="fin">${escapeXml(item.text ?? 'FIN')}</p>`);
    }
  }

  if (!hasHeading) {
    parts.unshift(`  <h1>${escapeXml(chapter.title)}</h1>`);
  }

  return wrapXhtml(chapter.title, parts.join('\n'));
}

/** One song chapter in the book. */
export interface EpubSong {
  title: string;
  lyrics: LyricLine[];
}

const songHref = (i: number) => (i === 0 ? 'cancion.xhtml' : `cancion-${i + 1}.xhtml`);
const songId = (i: number) => (i === 0 ? 'cancion' : `cancion-${i + 1}`);

function renderSongXhtml(lyrics: LyricLine[], songTitle: string = PRIMARY_SONG.title): string {
  const parts: string[] = [`  <h1>Canción: ${escapeXml(songTitle)}</h1>`];
  let lastSection = '';

  for (let i = 0; i < lyrics.length; i++) {
    const line = lyrics[i];
    if (line.section && line.section !== lastSection) {
      lastSection = line.section;
      parts.push(`  <h2 class="song-section">${escapeXml(line.section)}</h2>`);
    }
    if (line.isInstrumental) {
      parts.push(`  <p class="song-instrumental"><em>${escapeXml(line.text)}</em></p>`);
    } else {
      const cls = line.isChorus ? 'song-line song-chorus' : 'song-line';
      parts.push(`  <p class="${cls}">${escapeXml(line.text)}</p>`);
    }
  }

  if (lyrics.length === 0) {
    parts.push('  <p class="stage"><em>(Sin letra disponible)</em></p>');
  }

  return wrapXhtml(`Canción: ${songTitle}`, parts.join('\n'));
}

function renderCoverXhtml(highlightRoleId: string = DEFAULT_ROLE_ID): string {
  const roleInfo = getRoleInfo(highlightRoleId);
  const body = [
    '  <section class="cover">',
    '    <p class="cover-kicker">La Pandilla de Jesús</p>',
    `    <h1 class="cover-title">${escapeXml(PLAY.title)}</h1>`,
    `    <p class="cover-subtitle">Guion completo de la ${escapeXml(PLAY.genre)} y letra de la canción</p>`,
    `    <p class="cover-note">Edición de lectura EPUB 3 con las intervenciones de ${escapeXml(roleInfo.displayName)} destacadas.</p>`,
    '  </section>',
  ].join('\n');
  return wrapXhtml(`${PLAY.title} — Portada`, body);
}

function renderNavXhtml(chapters: SceneChapter[], songs: EpubSong[]): string {
  const items: string[] = [
    '      <li><a href="cover.xhtml">Portada</a></li>',
  ];
  for (let i = 0; i < chapters.length; i++) {
    items.push(`      <li><a href="${escapeXml(chapters[i].href)}">${escapeXml(chapters[i].title)}</a></li>`);
  }
  songs.forEach((song, i) => {
    items.push(`      <li><a href="${songHref(i)}">Canción: ${escapeXml(song.title)}</a></li>`);
  });

  const body = [
    '  <nav epub:type="toc" id="toc">',
    '    <h1>Índice</h1>',
    '    <ol class="toc-list">',
    items.join('\n'),
    '    </ol>',
    '  </nav>',
  ].join('\n');

  return wrapXhtml('Índice', body);
}

function renderContentOpf(chapters: SceneChapter[], songs: EpubSong[]): string {
  const manifestItems: string[] = [
    '    <item id="css" href="styles.css" media-type="text/css"/>',
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>',
  ];
  const spineItems: string[] = [
    '    <itemref idref="cover"/>',
  ];

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    manifestItems.push(
      `    <item id="${escapeXml(ch.id)}" href="${escapeXml(ch.href)}" media-type="application/xhtml+xml"/>`
    );
    spineItems.push(`    <itemref idref="${escapeXml(ch.id)}"/>`);
  }

  songs.forEach((_, i) => {
    manifestItems.push(`    <item id="${songId(i)}" href="${songHref(i)}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`    <itemref idref="${songId(i)}"/>`);
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="es">',
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '    <dc:identifier id="bookid">urn:uuid:7c3a8d1e-4b5a-4f19-9a2d-8e6f1c3b5d70</dc:identifier>',
    `    <dc:title>${escapeXml(PLAY.title)} — Guion y Canción</dc:title>`,
    `    <dc:creator>${escapeXml(PLAY.author ?? PLAY.title)}</dc:creator>`,
    '    <dc:language>es</dc:language>',
    '    <meta property="dcterms:modified">2025-12-01T00:00:00Z</meta>',
    '  </metadata>',
    '  <manifest>',
    manifestItems.join('\n'),
    '  </manifest>',
    '  <spine>',
    spineItems.join('\n'),
    '  </spine>',
    '</package>',
  ].join('\n');
}

function renderContainerXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
    '  <rootfiles>',
    '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
    '  </rootfiles>',
    '</container>',
  ].join('\n');
}

/** Songs of the active play, ready for the book. */
export function playEpubSongs(): EpubSong[] {
  return SONGS.map((song) => ({ title: song.title, lyrics: song.lyrics }));
}

/** EPUB with the guion and the primary song (kept for older callers). */
export function buildPastorelaEpub(
  guionItems: GuionItem[] = GUION_ITEMS,
  lyrics: LyricLine[] = PRIMARY_SONG_LYRICS,
  highlightRoleId: string = DEFAULT_ROLE_ID
): Uint8Array {
  return buildPlayEpub(guionItems, [{ title: PRIMARY_SONG.title, lyrics: Array.isArray(lyrics) ? lyrics : [] }], highlightRoleId);
}

/** EPUB with the guion and one chapter per song. */
export function buildPlayEpub(
  guionItems: GuionItem[] = GUION_ITEMS,
  songs: EpubSong[] = playEpubSongs(),
  highlightRoleId: string = DEFAULT_ROLE_ID
): Uint8Array {
  const safeGuion = Array.isArray(guionItems) ? guionItems : [];
  const chapters = groupGuionIntoChapters(safeGuion);

  const entries: ZipEntryInput[] = [
    {
      name: 'mimetype',
      data: encodeUtf8('application/epub+zip'),
      utf8Flag: false,
    },
    {
      name: 'META-INF/container.xml',
      data: encodeUtf8(renderContainerXml()),
      utf8Flag: true,
    },
    {
      name: 'OEBPS/styles.css',
      data: encodeUtf8(buildStylesCss()),
      utf8Flag: true,
    },
    {
      name: 'OEBPS/cover.xhtml',
      data: encodeUtf8(renderCoverXhtml(highlightRoleId)),
      utf8Flag: true,
    },
    {
      name: 'OEBPS/nav.xhtml',
      data: encodeUtf8(renderNavXhtml(chapters, songs)),
      utf8Flag: true,
    },
  ];

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    entries.push({
      name: `OEBPS/${ch.href}`,
      data: encodeUtf8(renderChapterXhtml(ch, highlightRoleId)),
      utf8Flag: true,
    });
  }

  songs.forEach((song, i) => {
    entries.push({
      name: `OEBPS/${songHref(i)}`,
      data: encodeUtf8(renderSongXhtml(song.lyrics, song.title)),
      utf8Flag: true,
    });
  });

  entries.push({
    name: 'OEBPS/content.opf',
    data: encodeUtf8(renderContentOpf(chapters, songs)),
    utf8Flag: true,
  });

  return buildZipStore(entries);
}

export function createEpubBlob(
  guionItems: GuionItem[] = GUION_ITEMS,
  lyrics: LyricLine[] = PRIMARY_SONG_LYRICS,
  highlightRoleId: string = DEFAULT_ROLE_ID
): Blob {
  const bytes =
    lyrics === PRIMARY_SONG_LYRICS
      ? buildPlayEpub(guionItems, playEpubSongs(), highlightRoleId)
      : buildPastorelaEpub(guionItems, lyrics, highlightRoleId);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'application/epub+zip' });
}

export function triggerEpubDownload(
  e?: { preventDefault?: () => void },
  highlightRoleId: string = DEFAULT_ROLE_ID
): void {
  if (e && typeof e.preventDefault === 'function') {
    e.preventDefault();
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  const blob = createEpubBlob(GUION_ITEMS, PRIMARY_SONG_LYRICS, highlightRoleId);
  const blobUrl = URL.createObjectURL(blob);
  const tempLink = document.createElement('a');
  tempLink.href = blobUrl;
  tempLink.download = EPUB_FILENAME;
  document.body.appendChild(tempLink);
  tempLink.click();
  document.body.removeChild(tempLink);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
}
