---
name: export-epub
description: Convert a play-toolKit script to an .epub book (cover, index, one chapter per scene, one chapter per song, one role highlighted). Use when someone asks for the guion as an e-book or a file to read on a phone or e-reader.
---

# Export a script to EPUB

This skill is only for the play-toolKit repo.

## Steps

```bash
# Active play (content/, or content.example/ when there is none)
npm run export-epub

# Highlight one role's lines (role id from playConfig.ts)
npm run export-epub -- --role MARINA --out guion-marina.epub

# Any play-toolKit Markdown script (e.g. right after import-script)
npm run export-epub -- content/guion.md --no-songs
```

Options: `--role <ID>`, `--out <file.epub>`, `--no-songs`.

## What is inside the book

- Cover with the play title and genre (`PLAY` in `content/data/playConfig.ts`)
- Index
- One chapter per scene (`### …` / `section` items)
- One chapter per song in `content/data/songs.ts` (unless `--no-songs`)
- Lines of the chosen role are highlighted

The app also builds the same book during `npm run build` (`out/<epub path>`), and the
"Libro EPUB" button in the main menu downloads it.

## Check

```bash
npm test          # includes the EPUB check in scripts/test-tools.mjs
unzip -l <file>.epub
```

## Rules

- Do not commit generated `.epub` files of a private play.
- With a Markdown file, the title, author and songs still come from the active play config.

## Code

- CLI: `scripts/export-epub.mjs`
- Builder: `src/utils/epubGenerator.ts` (`buildPlayEpub`, `playEpubSongs`)
