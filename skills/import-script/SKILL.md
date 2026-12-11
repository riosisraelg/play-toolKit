---
name: import-script
description: Import a play script from a Word (.docx) or PDF file into play-toolKit. Cleans the text into the project's Markdown format and writes content/data/guionData.ts so the app can use it. Use when someone hands over a new guion/script file for this project.
---

# Import a script (Word / PDF -> Markdown -> app)

This skill is only for the play-toolKit repo.

## What it does

1. Reads the text from `.docx` (mammoth) or `.pdf` (unpdf). `.txt` and `.md` also work.
2. Cleans it into play-toolKit Markdown:
   - scene titles (`Escena`, `Acto`, `Prólogo`, `Interludio`…) -> `### Escena 1 — Title`
   - `NAME: text`, `NAME.- text` or a capital name on its own line -> `**NAME:** text`
   - lines in parentheses -> `*(stage direction)*`
   - runs of short lines -> verse (two spaces at the end of each line)
   - page numbers and repeated page headers/footers are removed
   - `FIN` -> `## FIN`
3. Parses the Markdown into the app's `GuionItem[]` and writes `content/data/guionData.ts`.
4. Prints the speakers it found and a role list for `content/data/playConfig.ts`.

## Steps

```bash
# 1. Markdown only, so a person can review it first
npm run import-script -- path/to/obra.docx --title "Nombre de la obra" --md-only
#    -> content/guion.md

# 2. Fix anything odd in content/guion.md (names, scene titles, verses)

# 3. Build the app data from the reviewed Markdown
npm run import-script -- content/guion.md
#    -> content/data/guionData.ts + role list in the terminal

# 4. Paste the role list into content/data/playConfig.ts (roles, defaultRoleId, prompterRoleId)

# 5. Check it
npm run typecheck && npm run build && npm test
```

Options: `--out <file.md>`, `--data <file.ts>`, `--title "Name"`, `--md-only`.

## Rules

- Never commit `content/`. It holds the private play and is git-ignored.
- Always show the person the Markdown before step 3. PDF layouts vary; names and verses may need a hand fix.
- Speaker ids are the names in capitals (`MARINA`). Keep the same ids in `playConfig.ts` and `songs.ts` (`characterIds`).
- After a new guion, the TTS audio (`guionTtsManifest.ts`) is out of date. Regenerate it or the timeline will not match.

## Code

- CLI: `scripts/import-script.mjs`
- Logic: `scripts/lib/script-import.mjs` (`extractText`, `toMarkdown`, `markdownToGuionItems`, `roleSpecsFor`)
- Tests: `scripts/test-tools.mjs` with fixtures in `scripts/fixtures/`
