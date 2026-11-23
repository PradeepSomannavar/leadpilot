# G1 and W3 — integrate the maps, then apply renames (mostly SERIAL)

W3 tickets change names across the whole repo.
- **Run them one at a time, in this order.** Merge each before starting the next, and start each from the latest `feat/english-code`.
- The exception is **W3-04a…h**, which run in parallel.
- Each ticket ends with a green typecheck. A W3 ticket may edit any file; that is why W3 tickets are serial.

**Prompt:**
> Do ticket W3-02 of the LeadPilot English migration. Read `docs/english-migration/AGENT-BRIEF.md` (§1–§3 and §6 apply; §4 "never change" is lifted for exactly the names your ticket renames), then `docs/english-migration/tickets/W3-apply.md`, section W3-02.

---

## G1 — wave 1/2 gate and map check (one agent)
1. On `feat/english-code`, with all W1 and W2 PRs merged:
   - `pnpm install`
   - typecheck (0 errors)
   - `pnpm lint` (0 errors)
   - `pnpm test:unit`
   Fix any break from merges, as minimal fixes.
2. Write `tools/english-migration/check-maps.mjs`. It loads every map in `docs/english-migration/maps/` and reports:
   - the same `old` mapped to different `new` names (across tickets)
   - two different `old` names mapped to the same `new` inside one file or one table
   - entries whose `old` no longer exists
   - `new` names that are still Portuguese (reuse `scan.mjs` vocabulary)
   - terms in `terms.json` that conflict
3. Resolve every report by editing the maps. Commit `en(G1): reconcile maps`.
4. Tag `en-w1`.

## W3-01 — apply exported identifier maps

Known traps (reported by the W2 tickets):
- **`scripts/**` is excluded from `tsconfig.typecheck.json`, so `rename.mjs symbols` can't see it.** Before applying the W2-EXP-09 map, load `scripts/**` into the rename project too: add it to the ts-morph `Project` via `addSourceFilesAtPaths`, or run a second pass with a tsconfig that includes it. Afterwards check `scripts/` with `pnpm tsx --check` or a dedicated tsc run.
- **`curso/semear-demonstracao.ts` imports modules dynamically and calls their exports by property name** (`semear`, `limpar`). Rename those property accesses together with the mapped exports.
- **Explicit import aliases.** Verify that `import { a as b }` keeps the local alias `b`. The rename driver's prefix/suffix handling covers shorthand, but confirm on one real case before the bulk run.
- **37 exported constants in lib/a\* were left unmapped on purpose** (values used as keys). G1 decides whether to rename the symbols.
1. For each `maps/04-identifiers/*.json`:
   ```bash
   NODE_OPTIONS=--max-old-space-size=8192 node tools/english-migration/rename.mjs symbols <map> --dry
   ```
   then the same command without `--dry`. One commit per map file.
2. After each map run typecheck. Fix collisions by adjusting the map (not by hand edits that the map doesn't record), then re-run.
3. `rg` each old name to catch string-keyed references and fix them in the same commit: registries, `vitest.cercas.ts`, guard tests that grep source for a name, dynamic `import()` maps.
4. Gate: typecheck, `pnpm lint`, `pnpm test:unit`.

## W3-02 — apply folder and file moves

**Map semantics** (verified by Claude when merging #16, by replaying all 7,223 moves on the real file list: 0 collisions, 0 missing sources, no URL route renamed):
- Entries are **sequential**: each `from` is the path *after* all earlier moves.
- Apply them strictly in order.
- `rename.mjs moves` resolves every entry against the *current* tree, so run it in chunks: a chunk must not contain an entry whose `from` depends on another entry in the same chunk. Simplest: one chunk per top-level folder move, then the file moves for that subtree.
- Some test file names are clumsy translations (e.g. `mfa-without-second-ida-on-gotrue`). Polishing them is optional; it can happen in G1 by editing the map before W3-02.
1. Split `maps/03-paths.json` into chunks of about 10 folders, keeping its order. Per chunk:
   - `node tools/english-migration/rename.mjs moves <chunk> --dry`
   - then the same command without `--dry`
   - then typecheck
   - one commit per chunk
2. Then fix what the tool can't see, and `rg` the old folder names to confirm none remain:
   - `tsconfig*.json` paths
   - `vitest.config.ts`, `vitest.cercas.ts` globs
   - `Dockerfile*`, compose files, `.dockerignore`
   - GitHub workflows
   - `docs/architecture/*.json`
   - guard tests that list paths: `tests/unit/navegacao-completude.test.ts`, `tests/unit/mapas-de-arquitetura.test.ts`, `tests/unit/branding.test.ts` allowlists
   - `package.json` scripts
3. Gate: typecheck, lint, unit, `pnpm build`.

## W3-03 — fresh English schema

**Check the maps first:**
```
node tools/english-migration/check-db-map.mjs docs/english-migration/maps/05-db/*.json
```
It must report 0 problems and 0 cross-map conflicts.

**Values outside the SQL:** "values not quoted in SQL" are stored inside JSON columns by the app. They change in TypeScript (W3-04), and also in any data seeded by `scripts/`.

**Known dependencies** (reported by W2-DB-04):
- Keep seeded skill IDs in sync with agent skill references.
- Keep the shared interface settings in sync with `organizations.interface_settings`.
- Update step names together with the self-host agent (`hostgator-setup-kit`).
- Handle the replay error prefix rename separately, so historical `transitoria:` rows stay readable.

**Known dependencies** (reported by W2-DB-03):
- `MetaEtapa:<uuid>` keys in the conversion ledger: rename the prefix in the producers and consumers together, and keep the UUID.
- LGPD registry rows store table and column names **as data**. Rewrite those rows to the new names.
- Platform configuration keys must stay `UPPER_SNAKE_CASE` (a CHECK constraint). Update their readers and writers too.
- Keep the organization interface schema in sync with the team/user maps and the W3-06 route changes.

**Must-check: trigger firing order** (reported by W2-DB-05):
- PostgreSQL fires triggers of the same timing and event on a table **in alphabetical order of their names**.
- The new names change that order in several groups, including `contacts`, `channel_sessions`, `messages` and `crm_leads`.
- For every table, list its triggers per timing/event, old name order vs new name order. Wherever the order changes, either:
  - pick new names that keep the old order (a numeric prefix like `t10_`, `t20_` is fine), or
  - prove the order doesn't matter, with the `test:db` invariants.

**Other dynamic references:**
- Dynamic SQL creates the `agencia_acesso_permanente` trigger by name. Update that SQL too.
- `pgrst.db_pre_request` names a function in a quoted setting. Update it.
- Storage buckets `crm-materiais` and `propostas`: change the bucket ID/name, its Storage policies and the app callers together.
  - Do **not** globally replace `propostas`: it is also a module/feature name.
- The 6 Realtime channel names exist only in TypeScript (`useRealtimeChannel` callers). They change in W3-04, not in the SQL.
1. Merge the five `maps/05-db/*.json` files. Write `tools/english-migration/sql-rename.mjs`:
   - word-boundary rename of identifiers in SQL, outside string literals except `values`
   - derives policy, index and constraint names from the table map
2. Build the new `supabase/baseline.sql` as a **clean schema**:
   - Install the current baseline into a throwaway Postgres 15 and `pg_dump --schema-only --no-owner`. Keep the grants, RLS, functions and appended `revoke`s the baseline relies on. Compare with the original to make sure nothing is lost, especially `revoke execute … from public, anon`, RLS enables and policies.
   - Apply the renamer.
   - Re-check that it installs with `psql -v ON_ERROR_STOP=1`.
3. `git mv supabase/migrations supabase/legacy-migrations`. Add `supabase/migrations/README.md` saying the new chain starts here.
4. Regenerate `lib/database.types.ts` from the new schema (see `scripts/gerar-tipos-do-banco-e2e.sh` for the method).
5. Update `scripts/bootstrap-owner.ts`, `scripts/local-supabase.sh` seeds and the `test:db` harness so they use the new names.
6. Typecheck will now fail across the code; that is expected and fixed in W3-04. Commit with the failing count in the message.

## W3-04a … h — fix code against the new schema (PARALLEL, disjoint folders)
- **Each ticket** fixes typecheck errors and string references in its folders:
  - `.from("…")`, `.select("…")` (including PostgREST embeds `tabela(coluna)`)
  - `.eq/.in/.order("col")`, `.rpc("fn")`
  - raw SQL strings
  - status literals from `values`
  - Realtime channel/table names
- `rg` the old table and column names to catch what types can't see. Select strings are not type-checked when cast.

| Ticket | Folders |
|---|---|
| W3-04a | `lib/agent-engine/` |
| W3-04b | `lib/ai/` |
| W3-04c | `lib/a*`–`lib/l*` (other) |
| W3-04d | `lib/m*`–`lib/z*` (other) |
| W3-04e | `app/api/` |
| W3-04f | `app/` (rest), `components/`, `hooks/` |
| W3-04g | `workers/`, `scripts/`, `curso/` |
| W3-04h | `tests/` (fixtures and invariants) |

## W3-05 — database verification and doctrine
1. `pnpm test:db` green: RLS isolation invariants must pass.
2. Fresh local DB from the new baseline, then `scripts/bootstrap-owner.ts`. Log in and create a contact, a deal and an agent.
3. Update the migration doctrine (no clone compatibility promise any more, new chain): `CLAUDE.md`, `AGENTS.md` §Migrations, `docs/doctrine/migrations.md`, `scripts/checar-colisao-de-migration.sh` (or its renamed path), and invariants that read migration files.
4. Tag `en-w3-db`.

## W3-06 — apply route map

**Map semantics** (verified by Claude when merging #15, by replaying the map on top of the W3-02 layout):
- Unlike the paths map, every entry is **original path → final path** (children name their parent's *old* folder).
- Apply **deepest-first** (sort by path depth, descending).
- A parent entry whose folder is already empty after its children moved is a no-op; skip it (5 such entries: `admin/cobranca`, `agencia`, `agencia/sessao`, `honorarios/parcelas`, `cobranca`).
- `external` lists 120 URLs called from outside (webhooks, OAuth callbacks, MCP). Each must be updated where it is registered.
1. Per route group (one commit each):
   - `git mv` the folder
   - update every `href`, `router.push`, `redirect`, `fetch`, `revalidatePath`
   - update `lib/navigation/catalogo.ts`, `lib/auth/public-paths.ts`, `proxy.ts`
   - update `scripts/dev-crons.ts` and the scheduler's cron list
   - update e2e specs
2. Update every registration of the `external` URLs: webhook setup code for WAHA/Meta/Stripe/Asaas, OAuth redirect URIs, docs.
3. Confirm with `rg` that no old URL string is left.
4. Gate: typecheck, lint, unit, `pnpm test:e2e`.

## W3-07 — apply contracts map
Producer and consumer change in the same commit. One commit per section of `maps/07-contracts.json`:
1. `aiFields`: Zod schemas, tool definitions, prompt text that names the fields, parsers, tests. Remove prompt lines saying "field names stay in Portuguese".
2. `mcpTools` / `mcpParams`
3. `eventKinds`, `auditActions`, `errorCodes`
4. `storageKeys`

`envVars` and `images` are done in W4-BRAND.

Gate: typecheck, lint, unit, test:db. Tag `en-w3`.
