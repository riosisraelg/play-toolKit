# play-toolKit

Cascarón listo para montar una obra de teatro: guion sincronizado, canciones tipo karaoke,
modo apuntador y app 100% offline (PWA). Tú pones el guion, las canciones y el audio.

El repo es **solo la app**. El contenido de cada obra vive aparte, en `content/`, y nunca se sube.

## Qué trae

| Parte | Qué hace |
|---|---|
| Menú principal | La app abre en un menú de botones cuadrados: Canción, Guion, Apuntador, Libro EPUB |
| Canción | Letra sincronizada palabra por palabra, audio local |
| Guion | Guion completo narrado (TTS), línea de tiempo, filtro por rol, modo ensayo |
| Apuntador | Una persona dicta las líneas de un actor; marca el PIE de cada línea |
| Offline | Service worker con caché de app y audio (funciona en modo avión, iOS incluido) |
| Importar | Word / PDF -> Markdown limpio -> datos de la app |
| EPUB | Guion + canciones como libro electrónico |
| Infra | OpenTofu para AWS Amplify + alertas de gasto |

## Inicio rápido

```bash
npm ci
npm run dev        # usa la obra de ejemplo (content.example/)
npm run build      # export estático en out/
npm test           # pruebas de herramientas + pruebas de la obra activa
```

## Tu obra (contenido privado)

```bash
cp -R content.example content     # content/ está en .gitignore
```

Luego reemplaza todo dentro de `content/`:

```
content/
  data/
    playConfig.ts        título, roles, rol del apuntador, prefijo de guardado
    guionData.ts         el guion (lo genera import-script)
    songs.ts             canciones y qué personajes las cantan
    guionTtsManifest.ts  tiempos del audio del guion
  public/                audio/, tts/, icons/, manifest.webmanifest, favicon.svg
  tests/                 pruebas propias de tu obra (test-e2e.mjs o smoke.mjs)
  infra/                 tus valores reales de infraestructura (*.tfvars)
```

`npm run dev`, `build` y `test` copian la obra activa a `src/data/` y `public/`
(`scripts/use-content.mjs`). Orden: `$PLAY_CONTENT_DIR`, si no `content/`, si no `content.example/`.

### Canciones y personajes (muchos a muchos)

Cada canción lista los personajes que la cantan, y un personaje puede cantar varias:

```ts
// content/data/songs.ts
{ id: 'nana-del-mar', title: 'Nana del Mar', characterIds: ['ABUELO', 'MARINA'], lyrics: [...] }
```

Ayudas en `src/data/songData.ts`: `songsForCharacter(roleId)`, `charactersForSong(songId)`, `getSong(id)`.
La pantalla Canción usa la primera canción (`PRIMARY_SONG`); el EPUB y el paquete offline incluyen todas.

## Herramientas

```bash
npm run import-script -- obra.docx --title "Mi obra" --md-only   # Word/PDF -> content/guion.md
npm run import-script -- content/guion.md                        # -> content/data/guionData.ts
npm run export-epub -- --role MARINA --out guion.epub            # obra activa -> EPUB
```

Skills del proyecto (para agentes de IA): `skills/import-script/`, `skills/export-epub/`.

## Infraestructura

`infrastructure/` crea la app en AWS Amplify y un presupuesto con alerta por cada dólar.
No hay valores reales en el repo: copia `infrastructure/example.tfvars` a `content/infra/prod.tfvars`.

```bash
npm run build
tofu -chdir=infrastructure init
tofu -chdir=infrastructure apply -var-file=../content/infra/prod.tfvars
```

`infrastructure/deploy.sh <app-id> <branch>` sube `out/` a Amplify sin pasar por Git.

## Seguridad

- Nunca subas `content/`, `.env`, `*.tfvars` ni `terraform.tfstate`. Ya están en `.gitignore`.
- El `storagePrefix` de `playConfig.ts` nombra el guardado local y las cachés. No lo cambies después de publicar.

## Roadmap

- CMS por WhatsApp: que la dirección mande el guion o un cambio por chat, y la IA prepare el cambio
  con aprobación antes de publicar (usará `import-script` y `export-epub`).
- Selector de canciones en la pantalla Canción.
- Generador de voces TTS genérico (hoy cada obra trae el suyo en `content/tools/`).
