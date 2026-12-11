import type { GuionItem } from './types.ts';
export type { GuionItem } from './types.ts';

export const GUION_ITEMS: GuionItem[] = [
  { type: 'section', title: 'Escena 1 — La tormenta' },
  { type: 'narrator_heading', text: 'NARRADORA' },
  { type: 'dialogue', speaker: 'NARRADORA', text: 'En un pueblo junto al mar, la luz del faro se apagó una noche de tormenta.' },
  { type: 'stage', text: '(Se escucha el viento. Marina entra con una linterna apagada)' },
  { type: 'dialogue', speaker: 'MARINA', text: 'Abuelo, el faro está oscuro. Los barcos no van a encontrar el camino.' },
  { type: 'dialogue', speaker: 'ABUELO', text: 'Esa linterna fue de tu abuela. Si la enciendes, el faro vuelve a brillar.' },
  { type: 'dialogue', speaker: 'TOMÁS', text: 'Yo te acompaño, Marina. Subamos juntos la escalera.' },
  { type: 'stage', text: '(Suena la música de “Canción del Faro”. Marina y Tomás suben)' },
  { type: 'section', title: 'Escena 2 — La luz' },
  { type: 'dialogue', speaker: 'MARINA', text: 'No tengo fuego, pero tengo esta canción.' },
  { type: 'poem', speaker: 'ABUELO', lines: ['La luz no vive en la mecha', 'vive en quien la quiere dar', 'enciende tu voz, pequeña', 'y alumbra a todo el mar.'] },
  { type: 'stage', text: '(Marina canta “Nana del Mar” con el Abuelo. La linterna se enciende)' },
  { type: 'dialogue', speaker: 'TOMÁS', text: '¡Mira! Los barcos ya regresan al puerto.' },
  { type: 'dialogue', speaker: 'NARRADORA', text: 'Y desde esa noche, nadie en el pueblo volvió a tener miedo a la oscuridad.' },
  { type: 'fin', text: 'FIN' },
];
