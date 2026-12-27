# English migration tools (temporary)

Used by `docs/english-migration/PLAN.md`. Remove this folder after Phase 11.

Setup (once per machine): `cd tools/english-migration && npm install` (own `node_modules`, the app's
`package.json` is untouched). Excluded from `tsconfig*.json` and ESLint on purpose.

| File | Purpose |
|---|---|
| `rename.mjs` | ts-morph driver: rename symbols / move files+folders from a map, `--dry` to preview |
| `scan.mjs` | report Portuguese left in identifiers, paths, comments, SQL, Markdown |
| `glossary/f3-catalogo.json` | Portuguese→English phrase catalog built during the UI pass (term consistency) |
| `legacy/` | tools from the UI pass (`fase3.ts` AST extract/apply, `detector2.ts`, `codemod-testes.ts`, `reconciliar.ts`, `sh-strings.js`, `rodar.sh` chunked vitest runner, `comparar.js`, `contagem.js`). They contain absolute paths of the original machine (`C:/Users/Asus/...`); adjust before reuse. |

Windows note: vitest with many files overflows the command line — run in chunks (`legacy/rodar.sh`).
