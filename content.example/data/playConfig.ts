import type { PlayConfig } from './types.ts';

/** Sample play. Copy content.example/ to content/ and replace everything with your own play. */
export const PLAY: PlayConfig = {
  id: 'la-linterna-del-faro',
  title: 'La Linterna del Faro',
  genre: 'Obra de ejemplo',
  appTitle: 'La Linterna del Faro | Guion y canciones sincronizadas',
  description: 'Obra de ejemplo de play-toolKit: guion sincronizado, canciones tipo karaoke y modo apuntador, 100% offline.',
  storagePrefix: 'linterna',
  defaultRoleId: 'MARINA',
  prompterRoleId: 'MARINA',
  mediaAlbum: 'play-toolKit · Ejemplo',
  author: 'Elenco de ejemplo',
  roles: [
    { id: 'MARINA', displayName: 'Marina', shortName: 'Marina', speakerTags: ['MARINA'], stageKeywords: ['marina'], preferMaleVoice: false },
    { id: 'TOMÁS', displayName: 'Tomás', shortName: 'Tomás', speakerTags: ['TOMÁS'], stageKeywords: ['tomas'], preferMaleVoice: true },
    { id: 'ABUELO', displayName: 'El Abuelo', shortName: 'Abuelo', speakerTags: ['ABUELO'], stageKeywords: ['abuelo'], preferMaleVoice: true },
    { id: 'NARRADORA', displayName: 'Narradora', shortName: 'Narradora', speakerTags: ['NARRADORA'], stageKeywords: ['narradora'], preferMaleVoice: false },
  ],
};
