# Agent brief — English migration

> **Start at [PLAN.md](PLAN.md).** Its queue, scope, handoff and checks override conflicting
> instructions here and in ticket files. Use §§1–3 and 6 for active work. §4 is lifted only
> for explicitly assigned names. §5 is reference material, not a backlog.

You are working on one ticket of the LeadPilot English migration.
- The big picture is in [`PLAN.md`](PLAN.md).
- Your instructions are this brief plus your ticket file in [`tickets/`](tickets/).
- If this brief and the repo's older doctrine (`CLAUDE.md` / `AGENTS.md`) disagree **on an EN ticket**, this brief wins.

## 1. Golden rules
1. **No behavior changes.** Only language. The app must work exactly as before.
2. **Stay in scope.**
   - Edit only the files your ticket owns: its scope file, or the files named in the ticket.
   - If something outside your scope must change, don't touch it. List it in your PR under **"Needed outside scope"**.
3. **Branch and PR.**
   - Start from the latest `feat/english-code`.
   - Name your branch `en/<TICKET-ID>`, e.g. `en/W1-C07`.
   - Open the PR into `feat/english-code` on `PradeepSomannavar/leadpilot`.
   - Never target `main`. Never target the upstream `melgarafael/DeskcommCRM`.
4. **Commits.**
   - Make small commits: `en(<TICKET-ID>): <what>`, e.g. `en(W1-C07): translate comments in lib/followup`.
   - Never force-push a shared branch.
   - Never commit secrets or `.env*` files.
5. **Do not edit `docs/english-migration/TRACKER.md`.** The owner ticks tickets after merging; parallel edits there would conflict.
6. **Partial is fine, broken is not.**
   - Tickets are big. If you can't finish, open the PR with the files you completed, all checks green.
   - List the unfinished files under **"Remaining"** in the PR. The owner re-runs the ticket for the rest.
7. **Don't reformat.**
   - Don't run Prettier or ESLint `--fix` over whole files.
   - Change only the lines you translate, so diffs stay reviewable and parallel PRs merge cleanly.

## 2. Setup
```bash
pnpm install
cd tools/english-migration && npm install && cd ../..
```

Typecheck needs memory: `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck`.

## 3. Terminology (use these exact terms everywhere)

| Portuguese | English | Portuguese | English |
|---|---|---|---|
| funil | pipeline | etapa | stage |
| negócio | deal | contato | contact |
| lead | lead | roteador | router |
| cobrança | billing | régua (de cobrança) | dunning schedule |
| ouvidoria | ombudsman | relato | report (ombudsman) |
| cadência | cadence | demanda | request |
| atendimento | customer service | atendente | agent (human) / attendant |
| agente (IA) | agent | organização | organization |
| conexão / canal | connection / channel | gatilho | trigger |
| plano / assinatura | plan / subscription | marca própria | white-label |
| instalação | installation | painel | dashboard |
| caixa de entrada | inbox | tarefa | task |
| agenda / compromisso | calendar / appointment | base de conhecimento | knowledge base |
| follow-up | follow-up | passagem / handoff | handoff |
| campanha | campaign | modelo (de mensagem) | template |
| conversa | conversation | mensagem | message |
| equipe / membro | team / member | convite | invitation |
| prospecção | prospecting | proposta | proposal |
| tabela de valores | price table | financeiro | finance |
| relatório | report | métrica / meta | metric / goal |

- For phrases not listed, see `tools/english-migration/glossary/f3-catalogo.json` (Portuguese → English, used by the UI pass).
- **Keep as-is** (Brazilian legal or proper names): CPF, CNPJ, LGPD, PIX, CEP, Asaas, Nuvemshop, WAHA, BrasilAPI, NOWEB, Jev.
- **Identifier style:**
  - Keep the original casing convention (`camelCase`, `PascalCase`, `CONSTANT_CASE`, `kebab-case` file names).
  - Plain, descriptive English: `montarBlocoDeDados` → `buildDataBlock`, `ehFimDoRelato` → `isEndOfReport`, `semAssinatura` → `withoutSubscription`.
  - Boolean prefixes: `eh`/`tem`/`pode` → `is`/`has`/`can`.

## 4. Never change (unless your ticket explicitly says so)
- **Behavior:** logic, control flow, imports (except as a side effect of renames done with the tools), dependencies.
- **String literals and template text,** including UI copy, log messages, error messages, regexes, keyword lists, fixtures, snapshots and JSON files. These are handled by later tickets, because tests in other scopes assert them.
- **Serialized names:**
  - database table, column and function names
  - JSON/API field names
  - object property keys
  - interface/type members
  - class members
  - enum members
  - JSX prop names
  - env var names
  - route paths
  - `event_log` kinds
  - audit action strings
  - error codes
  - MCP tool names
- **Exported symbols.** Their renames are done by the W2/W3 map tickets.
- **Files we don't translate:**
  - `lib/i18n/traducoes/*.json`: the keys are the lookup source.
  - `lib/database.types.ts`: generated.
  - `supabase/migrations/**`: retired history.
  - `.claude/skills/**`: generated mirror of `.agents/skills/**`.
- **Text matched against user input:** opt-out words, ombudsman replies, FAQ markers, team commands, guardrail patterns. W4-INPUT handles these.

## 5. How to translate
- **Comments:**
  - Translate all Portuguese prose in `//`, `/* */`, `/** */` (JSDoc), `#`, `--`.
  - Keep delimiters, layout, line breaks, indentation, `@param`/`@returns` tags and names.
  - Keep code references, identifiers, file paths, URLs, issue numbers (`#1234`), dates and numbers exactly.
  - Leave commented-out *code* alone.
  - Keep meaning; you may tighten wording, but don't drop information (many comments explain *why*: keep that).
- **Test titles:**
  - The first argument of `describe` / `it` / `test` / `bench` (and `.each`, `.skip`, `.only`, `.todo`).
  - Keep `$placeholders` and `%s` exactly.
  - Titles are not asserted anywhere, so they are safe to change.
- **Local identifiers:**
  - Rename Portuguese names *declared in your files and not exported*: local variables, parameters, non-exported functions, constants, types, interfaces, React components and destructured bindings.
  - Use the editor/LSP rename, or `ts-morph`, so every use in the file changes.
  - For destructuring, rename only the local binding: `const { valor } = x` → `const { valor: value } = x`.
  - For shorthand objects, keep the key: `{ valor }` → `{ valor: value }`.
  - Never create a name collision.
  - Keep a leading `_` on unused params.
- **Comments checked by tests:** some guard tests read source comments (a header that must name a view, a comment that must mention a column, an exemption reason). Before touching a file listed in [`tickets/comment-sensitive-files.txt`](tickets/comment-sensitive-files.txt), read its guard test. After your change, that test must still pass. Never delete comments: W0 already removed the noise.
- **When unsure, leave it Portuguese** and list it in the PR under "Left in Portuguese (why)". A wrong rename costs more than a missed one.

## 6. Checks before opening the PR (paste the results in the PR)
1. **Before and after counts for your scope:**
   ```bash
   node tools/english-migration/scan.mjs comments --scope docs/english-migration/tickets/scope/<ID>.txt
   node tools/english-migration/scan.mjs local-identifiers --scope docs/english-migration/tickets/scope/<ID>.txt
   ```
   - Run once before you start and once at the end.
   - Target: near zero. What remains must be false positives or items listed in "Left in Portuguese (why)".
   - The scanner is a word-list heuristic; it can flag English words that look Portuguese.
2. `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck` must be 0 errors except for the
   measured W3-03 → W3-04 transition described in [PLAN.md](PLAN.md).
3. `pnpm eslint <changed files>` must be 0 errors.
4. Tests:
   - `pnpm vitest run <test files in your scope>`
   - `pnpm vitest related --run <changed non-test files>`
   - Everything that passed before must still pass. If a test was already failing before your change, say so in the PR. Check with `git stash` or a clean checkout.
5. `git diff --stat` must show only files in your scope.

## 7. PR description template
```
Ticket: <ID> — <title>
Scope: docs/english-migration/tickets/scope/<ID>.txt (or files listed in the ticket)

Scan before → after: comments N → n, local identifiers N → n
Checks: typecheck exit=0 · eslint exit=0 · vitest <files> exit=0 (x passed)
Already failing before this change (not caused by it): <list or "none">

Left in Portuguese (why): <list or "none">
Remaining (not done in this PR): <files or "none">
Needed outside scope: <list or "none">
```
