import type { SongDef } from './types.ts';

/**
 * Songs of the play. Many-to-many with characters:
 * a song lists the roles that sing it, and a role can sing many songs (Marina sings both).
 */
export const SONGS: SongDef[] = [
  {
    id: 'cancion-del-faro',
    title: 'Canción del Faro',
    artist: 'Elenco de ejemplo',
    album: 'La Linterna del Faro',
    audioUrl: '/audio/cancion-del-faro.mp3',
    durationSeconds: 19,
    characterIds: ['MARINA', 'TOMÁS'],
    guionCue: 'Canción del Faro',
    lyrics: [
      { id: 'intro', time: 0, endTime: 2.00, text: '♪ Introducción ♪', isInstrumental: true },
      { id: 'l1', time: 2.00, endTime: 5.00, text: 'Arriba en la roca blanca', section: 'Verso 1', words: [{ text: 'Arriba', start: 2.00, end: 2.50 }, { text: 'en', start: 2.60, end: 3.10 }, { text: 'la', start: 3.20, end: 3.70 }, { text: 'roca', start: 3.80, end: 4.30 }, { text: 'blanca', start: 4.40, end: 4.90 }] },
      { id: 'l2', time: 5.80, endTime: 8.80, text: 'una luz cuida el mar', words: [{ text: 'una', start: 5.80, end: 6.30 }, { text: 'luz', start: 6.40, end: 6.90 }, { text: 'cuida', start: 7.00, end: 7.50 }, { text: 'el', start: 7.60, end: 8.10 }, { text: 'mar', start: 8.20, end: 8.70 }] },
      { id: 'l3', time: 9.60, endTime: 12.60, text: 'faro, faro, no te apagues', section: 'Coro', isChorus: true, words: [{ text: 'faro,', start: 9.60, end: 10.10 }, { text: 'faro,', start: 10.20, end: 10.70 }, { text: 'no', start: 10.80, end: 11.30 }, { text: 'te', start: 11.40, end: 11.90 }, { text: 'apagues', start: 12.00, end: 12.50 }] },
      { id: 'l4', time: 13.40, endTime: 16.40, text: 'que te quiero ver brillar', isChorus: true, words: [{ text: 'que', start: 13.40, end: 13.90 }, { text: 'te', start: 14.00, end: 14.50 }, { text: 'quiero', start: 14.60, end: 15.10 }, { text: 'ver', start: 15.20, end: 15.70 }, { text: 'brillar', start: 15.80, end: 16.30 }] }
    ],
  },
  {
    id: 'nana-del-mar',
    title: 'Nana del Mar',
    artist: 'Elenco de ejemplo',
    album: 'La Linterna del Faro',
    audioUrl: '/audio/nana-del-mar.mp3',
    durationSeconds: 17,
    characterIds: ['ABUELO', 'MARINA'],
    guionCue: 'Nana del Mar',
    lyrics: [
      { id: 'intro', time: 0, endTime: 2.00, text: '♪ Introducción ♪', isInstrumental: true },
      { id: 'l1', time: 2.00, endTime: 3.80, text: 'Duerme, duerme, marinero', section: 'Verso 1', words: [{ text: 'Duerme,', start: 2.00, end: 2.50 }, { text: 'duerme,', start: 2.60, end: 3.10 }, { text: 'marinero', start: 3.20, end: 3.70 }] },
      { id: 'l2', time: 4.60, endTime: 7.60, text: 'la marea va a cantar', words: [{ text: 'la', start: 4.60, end: 5.10 }, { text: 'marea', start: 5.20, end: 5.70 }, { text: 'va', start: 5.80, end: 6.30 }, { text: 'a', start: 6.40, end: 6.90 }, { text: 'cantar', start: 7.00, end: 7.50 }] },
      { id: 'l3', time: 8.40, endTime: 10.80, text: 'la linterna está despierta', isChorus: true, words: [{ text: 'la', start: 8.40, end: 8.90 }, { text: 'linterna', start: 9.00, end: 9.50 }, { text: 'está', start: 9.60, end: 10.10 }, { text: 'despierta', start: 10.20, end: 10.70 }] },
      { id: 'l4', time: 11.60, endTime: 15.20, text: 'y te lleva a tu hogar', isChorus: true, words: [{ text: 'y', start: 11.60, end: 12.10 }, { text: 'te', start: 12.20, end: 12.70 }, { text: 'lleva', start: 12.80, end: 13.30 }, { text: 'a', start: 13.40, end: 13.90 }, { text: 'tu', start: 14.00, end: 14.50 }, { text: 'hogar', start: 14.60, end: 15.10 }] }
    ],
  },
];
