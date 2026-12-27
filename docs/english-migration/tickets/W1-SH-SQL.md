# W1-SH and W1-SQL — comments in shell and SQL (parallel, with all of W1)

## W1-SH
**Scope:** `docs/english-migration/tickets/scope/W1-SH.txt` (all `*.sh`, `*.ps1`).

- **Do:** translate `#` comments only (brief §5). Keep shebangs, `# shellcheck` directives, and `# manifest:`-style machine markers exactly.
- **Do NOT:**
  - change any command, variable, function name or message string (W4-KIT does those)
  - touch the `_i18n.sh` tables
- **Check:**
  - `bash -n <every changed file>` passes.
  - If a Linux shell is available, `pnpm test:shell` passes as before.

## W1-SQL
**Scope:** `docs/english-migration/tickets/scope/W1-SQL.txt`. The main file is `supabase/baseline.sql`; `supabase/migrations/**` is excluded.

- **Do:** translate `--` comments and `/* */` comment blocks only.
- **Do NOT:**
  - translate anything inside `COMMENT ON … IS '…'` strings or any other string literal
  - change any SQL token
  - touch the `-- manifest:` lines (keep them; they are parsed)
- **Check:**
  - Apply the baseline to a throwaway Postgres 15 with `psql -v ON_ERROR_STOP=1 -f supabase/baseline.sql`, if Docker is available (`docker run -d -e POSTGRES_PASSWORD=x -p 55432:5432 postgres:15`).
  - Or run `pnpm test:db`.
  - Without Docker: confirm `git diff` changes only comment lines, e.g. `git diff -U0 | grep '^[-+]' | grep -v '^[-+]\s*--'` shows nothing but file headers.
