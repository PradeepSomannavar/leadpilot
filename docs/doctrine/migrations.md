---
type: doctrine
project: DeskcommCRM
---

# Migrations and database

> Extracted **literally** from `CLAUDE.md` (section «Migrations & Database — DOCTRINE (open-source project)») so that the input file fits into the
> Claude Code 40k character limit. `CLAUDE.md` keeps the hard rule and points here;
> here is the complete text, with reasons and measurements. In disagreement, **this** text is valid (it is the original, copied literally), and `CLAUDE.md`'s summary is corrected.

**This project is open-source. Every schema change MUST come out as a versioned migration** — anyone who cloned an old version of the database needs to be able to update by applying the migrations in order. **Never** apply `ALTER`/`CREATE` loosely on the database without the corresponding file. This is an acceptance criterion for EVERY session, not optional.

Standard process (always follow):

1. **Versioned file** at `supabase/migrations/` with repo default: `<timestamp>_<NNNN>_<slug>.sql` (e.g.: `20260706210000_0027_whatsapp_conversation_unification.sql`). `NNNN` is the next sequential number — and **not** the last file in the listing:

   ```bash
   # A POPULAÇÃO da pergunta: main do PRODUTO (o remoto que aponta para
   # melgarafael/DeskcommCRM, com qualquer nome) + TODO PR ABERTO, inclusive de
   # fork. O `ls` abaixo mede o DISCO, que responde uma pergunta menor.
   pnpm checar:colisao-de-migration   # declara o que mediu e o que não mediu
   ```

If reading is manual, three things are mandatory: a `git fetch` before (the tree is up to date)
is not the current main), `git ls-tree` from the PRODUCT main and not `ls` from the disk, and the `NNNN` taken
with the **canonical name anchor** applied to the name **without the folder** —
   `sed 's#.*/##' | sed -nE 's#^[0-9]{14}_([0-9]{4})_.*#\1#p'`. O
`ls | grep -oE '_[0-9]{4}_'` who was here got a `_NNNN_` from SLUG (with
`…_0326_relatorio_2024_anual.sql` the ceiling became 2024) and measured the
work, where 0336 could already be reserved by an open PR (#1273).

`checar` measures the file that you **already** added: without new migration, it responds
`OK — nenhuma migration acrescentada` and it doesn't give a number. Create the file with a provisional number
and turn; or, to allocate earlier, use the enumeration of what is in flight at `triagem/TRIAGEM.md`
(failure mode 37). The ceiling is the main **more** everything in flight, in NNNN **and** in timestamp.

The file name starts with **timestamp**, and timestamp and `NNNN` may disagree: in
   09/09/2026 o `ls | tail -1` devolvia o `_0230_` (timestamp de 07/09) enquanto o maior `NNNN`
it was `_0231_` (timestamp 05/09). An external contributor followed the old instruction at the foot of the
letter, chose `0231`, and `manifest-x-migrations` failed his PR due to collision — the
instruction was wrong, not him. Sort by number, never by listing.

**And the free number today may be taken when your PR comes in.** The collision only appears
when SECOND schema PR is merged — measured on 9/19/2026: **11 PRs opens collided
with `main` with the five mandatory green checks**. `verify` **already executes** the guard
(`pnpm checar:colisao-de-migration`, the alias of `scripts/checar-colisao-de-migration.sh` —
searching for the file name in `ci.yml` returns zero and lies), and even so the 12 passed:
each one measured the `main` of the day it ran — the `verify` of the #965 ended on 9/16 and remains green.
That's why there are two more layers: the CI fails when **a number of this PR was taken** by
migration that entered the database after the preview (collision, never delay — PR delayed and without collision
follows green), and outside of `pull_request` it scans the entire tree — neither `NNNN` nor timestamp can appear twice in `main`. Before choosing the number when there are other PRs schematics in flight, ask for it
to whoever is allocating in the round: **there is no reserve, whoever merges first gets the number**.
To see what's taken now, including what hasn't yet been merged:

   ```bash
   pnpm checar:colisao-de-migration          # mede o SEU PR contra origin/main
   ```
2. **Idempotent whenever possible**: `add column if not exists`, `create ... if not exists`, `create or replace function`. A migration must be able to be re-applied without breaking or duplicating the effect.
3. **Portable in pure `psql`** (clones may not use the MCP/CLI Supabase): **no** `create temporary table ... on commit drop` outside of explicit transaction; **without** `BEGIN`/`COMMIT` explicit (the runner already involves a transaction, like other migrations). Prefer CTEs, window subqueries and map columns (e.g. `is_merged_into`) to temp tables.
4. **Generic data migrations**: if the migration corrects/deduplicates data, write it with ANY clone database in mind (not your tenant's IDs hardcode). Repoint FKs by checking the catalog (`information_schema` FK map) so as not to lose history.
5. **Describe in the file itself — NOT in the MANIFEST**: `.sql` takes a line `-- manifest: <o QUÊ e o PORQUÊ, numa linha>` in the header. Version and name come out of the file name. `supabase/migrations/MANIFEST.md` is **historical** and does not receive a new line: every PR with migration added a line at the END of it, `merge=union` of `.gitattributes` is only valid in local git, and GitHub ignores the merge driver — each migration that entered left all the others PRs with migration CONFLICTING (measured on 10/02/2026: #2009, #2049, #2078, #2080, #2091, #2137, several times each). A file per migration has no one to conflict with. The entire record is MANIFEST.md **plus** `grep -m1 '^-- manifest:' supabase/migrations/*.sql`. Whoever charges: `tests/unit/manifest-x-migrations.test.ts` (without description, number or stamp repeated, or described in both places, fails) and the pre-commit `check-migration-triple.sh`.
6. **Reflect on `supabase/baseline.sql` (MANDATORY — that's what the self-host kit applies).** The baseline is a dump `--schema-only` + an **idempotent appendix** at the end of the file (blocks labeled `-- ---- <coisa> (migration NNNN) ----`). The HostGator kit applies **only baseline.sql**, both on `install.sh` (new database, `ON_ERROR_STOP=1`) and `update.sh` (re-applies on existing database, **without** `ON_ERROR_STOP`). So every post-snapshot schema change MUST be added to the appendix, **idempotent and self-healing**: `add column if not exists`, `create ... if not exists`, `create or replace function`, and — if the change adds constraint — **deduplicate/correct the data BEFORE** creating the constraint (otherwise the `update.sh` of a buggy clone breaks). Without this, clones won't receive the change (or break when updating). Migration added only in `migrations/` but not in the baseline **does not reach self-hosters**.
7. **Apply and prove**: apply via `mcp__plugin_supabase_supabase__apply_migration` (or `supabase db push`), capture the BEFORE/AFTER state and prove invariants (e.g.: row count that cannot change). If you changed the contract, regenerate `lib/database.types.ts`. For schema changes in the kit, validate the baseline on a disposable Postgres (`pgvector/pgvector:pg15` + extensions) applying `install` (fresh, `ON_ERROR_STOP=1`) and `update` (re-apply, without the flag) — both must pass.
8. **Backfill existing broken data**: new constraint fails if current data violates it — migration (and baseline appendix) must deduplicate/fix BEFORE creating the constraint.
9. **New function in `public` is born EXPOSED — revoke BOTH origins.** Every `create function` in schema `public` ends with:

   ```sql
   revoke execute on function public.fn_x(...) from public, anon;
   grant  execute on function public.fn_x(...) to <só quem precisa>;
   ```

There are two distinct origins of `EXECUTE`, and treating just one leaves the function exposed with the green gate: **(A)** the direct grant to `anon` from `ALTER DEFAULT PRIVILEGES ... GRANT ALL ON FUNCTIONS TO anon` of the baseline, which is valid for every function created after it — that is, for every new appendage — and which `revoke from public` **does not** remove; **(B)** the grant to `PUBLIC` that Postgres gives to any function when creating it, which `revoke from anon` **does not** remove. Without both, PostgREST exposes the function as RPC reachable by the anon key, which goes to the browser. Watched by `tests/invariants/hardening-definer-varredura.test.ts`, which scans all `security definer` of `public` (issue #128 — the previous version checked a fixed list of 6, and 8 of 25 were exposed).

10. **Reading the baseline with `grep` in the entire file measures the WRONG definition.**
`baseline.sql` is dump + appendix, so the same function appears **several
times** — and what counts is the **last**, because the entire file is applied and
in order. Measured on 2026-09-20: `fn_meet_action` was **four**
definitions; the first (the dump body) still had `errcode='40001'` in the
three permanent refusals, and the last one — the one the database installed — brought
`PT409`. A `grep`/`awk` probe anchored at the first occurrence stated
about the product the opposite of what the product does. The same goes for
`fn_lgpd_cascade_redact_contact`, which is eight.

**The two right ways**, and the first decides:

    ```bash
    # (a) PERGUNTE AO BANCO, depois de aplicar — é o que o cliente terá
    pnpm test:db tests/invariants/<um caso que consulte>  # ou, num psql já com o baseline aplicado:
    psql "$URL" -Atc "select pg_get_functiondef(p.oid) from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='fn_x'"
    ```

    ```bash
    # (b) ANCORE NA ÚLTIMA definição, quando só o arquivo estiver à mão
    python3 -c "
    s=open('supabase/baseline.sql').read()
    i=s.rfind('create or replace function public.fn_x')   # rfind, nunca find
    print(s[i:s.index('\$\$;', i)+3])"
    ```

Count occurrences in entire file responds *"the file mentions"*, never
*"the bank does it"*. The two questions diverge whenever there is an appendix — and
appendix is the default mechanism of this house.

**Summary of the flow of a schema change:** file in `migrations/` (source of truth for Supabase CLI) **+** idempotent appendix in `baseline.sql` (for the self-host kit) **+** line `-- manifest:` in the `.sql` header. The two schema artifacts go together. Never edit migrations that have already been applied — correct them with a new "forward-fix" (and another appendix to the baseline).

---
