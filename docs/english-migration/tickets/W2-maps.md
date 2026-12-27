# W2 — naming maps (parallel; write JSON only, never edit code)

W2 tickets decide the English names; W3 applies them with the tools.
- **They only add files under `docs/english-migration/maps/`.** So all 18 can run at the same time, and together with W1.
- **Get the current names from the code as it is on `feat/english-code`.** W1 changes no exported, DB, path or route names, so the maps stay valid.
- **One English name per Portuguese name across the whole project.** Use the brief §3 terms. When a term is new, pick the plainest English and add it to `maps/terms.json` (`{ "pt": "en" }`). It is shared, so add lines only; conflicts are resolved in G1.

**Prompt:**
> Do ticket W2-EXP-03 of the LeadPilot English migration. Read `docs/english-migration/AGENT-BRIEF.md`, then `docs/english-migration/tickets/W2-maps.md`, section W2-EXP.

**Done when** (every W2 ticket):
- the JSON is valid (`node -e "JSON.parse(require('fs').readFileSync('<file>','utf8'))"`)
- every entry has a real `old` that exists in the code
- no two entries in your file map different `old` names to the same `new` within the same file or scope
- the PR lists the counts

---

## W2-EXP-01 … 09 — exported TypeScript names
**Output:** `maps/04-identifiers/W2-EXP-0N.json` in the format `rename.mjs symbols` reads:
```json
{ "symbols": [ { "file": "lib/followup/retorno.ts", "old": "montarRetorno", "new": "buildFollowUpReply" } ] }
```

**Find the candidates:**
```bash
node tools/english-migration/scan.mjs identifiers --prefix <prefix> [--prefix …]
```
Keep the entries with `exported: true` from `tools/english-migration/node_modules/.cache/out/identifiers.json`.

**Rules:**
- **One entry per declaration.** `file` is where the symbol is declared, not where it is imported.
- **Re-exports are not declarations:** an `export { x } from` barrel must not get its own entry.
- **Same Portuguese name in different files:** use the same English name, unless that would collide inside a file that imports both. In that case qualify it (`montarTexto` in billing → `buildBillingText`).
- **Skip names that are not Portuguese** (scanner false positives).
- **Skip Next.js reserved exports:** `GET`, `POST`, `metadata`, `dynamic`, `revalidate`, `generateMetadata`, `default`.
- **Skip exported names whose string value is used as a serialized key.** Rename the symbol only if its value is not itself the name.

| Ticket | `--prefix` scope | ≈ exported decls |
|---|---|---|
| W2-EXP-01 | `lib/a` folders except `lib/agent-engine/` and `lib/ai/`: `lib/agencias/ lib/agenda/ lib/agendamento-mensagem/ lib/ajuda/ lib/api/ lib/atendimento/ lib/audit/ lib/auth/ lib/automation/ lib/avisos/` | ~1,600 |
| W2-EXP-02 | `lib/b*` and `lib/c*` folders (`lib/branding/ lib/brasil-api/ lib/cadencias/ lib/campanhas/ lib/carteira/ lib/catalogo/ lib/channels/ lib/cobranca/ lib/cold-call/ lib/contacts/ lib/conversas/ lib/conversoes/ lib/crm-b2b/ lib/cron/ lib/crypto/ lib/csv/`) | ~1,700 |
| W2-EXP-03 | `lib/agent-engine/` | ~960 |
| W2-EXP-04 | `lib/ai/` | ~820 |
| W2-EXP-05 | `lib/d*` … `lib/l*` | ~2,700 |
| W2-EXP-06 | `lib/m*` … `lib/r*` | ~2,000 |
| W2-EXP-07 | `lib/s*` … `lib/z*` and root `lib/*.ts` | ~760 |
| W2-EXP-08 | `app/`, `components/`, `hooks/` | ~2,300 |
| W2-EXP-09 | `curso/`, `scripts/`, `tests/`, `workers/`, root `*.ts` (`vitest.cercas.ts` …) | ~1,050 |

---

## W2-PATHS — folder and file names (not URL routes)
**Output:** `maps/03-paths.json`:
```json
{ "moves": [ { "from": "lib/cobranca", "to": "lib/billing" }, { "from": "lib/billing/regua.ts", "to": "lib/billing/dunning.ts" } ] }
```
- **Candidates:** `node tools/english-migration/scan.mjs paths` writes `out/paths.json`.
- **Order matters.**
  - Folders top-down first, then files.
  - A later entry's `from` uses the path *after* earlier moves.
  - Move a test next to its source (`x.test.ts` with `x.ts`).
- **Excluded:**
  - everything under `app/` that is a route segment: page/layout/route folders (that's W2-ROUTES). `app/**/_components` and other `_private` folders ARE included.
  - `supabase/migrations/`, `docs/english-migration/`, `.claude/skills/` (generated), `node_modules/`
- **Collisions:** if the target exists, move into a subfolder instead (`lib/relatorios` → `lib/reports/builder`, because `lib/reports` exists).
- **Starting points:**
  - `lib/`: agencias→agencies, agendamento-mensagem→scheduled-messages, ajuda→help, atendimento→customer-service, avisos→notices, cadencias→cadences, campanhas→campaigns, carteira→portfolio, catalogo→catalog, cobranca→billing, conversas→conversations, conversoes→conversions, erros→errors, escalacao→escalation, financeiro→finance, grupos→groups, instalacao→installation, mapas→maps, materiais→materials, metas→goals, modulos→modules, operacao→operations, organizacao→organization, ouvidoria→ombudsman, pagamentos→payments, planilha→spreadsheet, plataformas-de-anuncio→ad-platforms, propostas→proposals, recursos-opcionais→optional-features, relatorios→reports/builder, relogio→clock, retencao→retention, revisao-por-km→mileage-review, tabela-de-valores→price-table, tarefas→tasks, telefonia→telephony, tempo→time, texto→text, variaveis→variables
  - Same idea for `components/`, `hooks/`, `workers/`, `scripts/`, `tests/`, `docs/` and the setup kit's `.sh` file names (e.g. `comecar.sh`→`start.sh`, `diagnostico.sh`→`diagnose.sh`).

## W2-ROUTES — URL segments under `app/`
**Output:** `maps/06-routes.json`:
```json
{ "routes": [ { "from": "app/app/cadencias", "to": "app/app/cadences", "url_from": "/app/cadencias", "url_to": "/app/cadences" } ] }
```
- **Includes:** pages (`app/app/**`, `app/admin/**`, top-level like `app/acesso-revogado`, `app/vitrine-agenda`) and API routes (`app/api/v1/**`, cron routes).
- **Unchanged:** dynamic segments (`[id]`), route groups (`(protected)`), `_private` folders.
- **Also list, under `"external"`, every URL that outside systems call.** These include webhooks registered with WAHA/Meta/Stripe/Asaas and OAuth callbacks. Find them in `lib/auth/public-paths.ts`, `scripts/dev-crons.ts`, the scheduler config and `grep -rn "webhook" app/api/v1 --include=route.ts -l`. They must be updated wherever they are registered.

## W2-DB-01 … 05 — database names
**Output:** `maps/05-db/W2-DB-0N.json`:
```json
{
  "tables":    { "contatos_extra": "contact_extras" },
  "columns":   { "crm_leads.etapa_id": "stage_id" },
  "values":    { "followups.status": { "pendente": "pending", "não disparada": "not_triggered" } },
  "jsonKeys":  { "organizations.settings": { "marca": "branding" } },
  "functions": { "fn_expurgar_auditoria_vencida": "fn_purge_expired_audit" },
  "triggers": {}, "views": {}, "types": {}, "buckets": {}, "cron": {}
}
```
- **Source:** `supabase/baseline.sql`. The **last** definition of an object is the one that counts. The file has many appended patches.
- **Derived names don't need listing.** Policy names (`tenant_isolation_<table>_all`), index, constraint and sequence names containing a table name are rewritten by W3-03 from the table map. List only the ones that contain Portuguese words of their own.
- **`values`:** stored status/type strings and CHECK lists, i.e. everything the code compares (`.eq("status", "pendente")`). Use `snake_case` English for new values.
- **Already-English names:** leave them out.

| Ticket | Scope |
|---|---|
| W2-DB-01 | tables `a…c` (includes all `crm_*`): tables, their columns, values, jsonKeys |
| W2-DB-02 | tables `d…l` |
| W2-DB-03 | tables `m…r` |
| W2-DB-04 | tables `s…z` |
| W2-DB-05 | functions/RPCs (`fn_*` and others), triggers, views, enum/types, storage buckets, `pg_cron` jobs, Realtime channel names |

## W2-CONTRACTS — wire names (producer and consumer must change together in W3-07)
**Output:** `maps/07-contracts.json`. Every entry: `{ "old", "new", "where": ["file", …] }`. Sections:
- `aiFields`: JSON fields the AI model fills, and tool argument names (`respostas`, `campo`, `valor`, `declaracao`, `escolha`, `esperas`, `produto_codigo`, `cliente_pediu`, …). Search `lib/ai/**`, `lib/agent-engine/**` for Zod schemas passed to the model and for tool definitions.
- `mcpTools`, `mcpParams`: `lib/mcp/**`
- `eventKinds`: `event_log` kinds; `auditActions`: `api_audit_log` action strings; `errorCodes`: `lib/api/errors.ts` and literal codes passed to `fail()`
- `envVars`: every `DESKCOMM_*` → `LEADPILOT_*`, plus Portuguese-named env vars (`lib/env.ts`, `.env.example`, compose files, setup kit)
- `images`: GHCR image names and compose project names containing `deskcomm`
- `storageKeys`: localStorage/sessionStorage keys, cookie names, query-string params with Portuguese names
