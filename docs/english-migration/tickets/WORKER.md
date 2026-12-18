# Historical worker instructions

> **Stop.** Use [PLAN.md](../PLAN.md) for all active work. Do not run the old checkout commands below.

You were given `TICKET=<ID>`. Several sessions run at the same time on this PC, so follow these steps exactly.

## 1. Get your own folder (never work in `C:\Users\Asus\DeskcommCRM`)
```
powershell -ExecutionPolicy Bypass -File C:\Users\Asus\DeskcommCRM\tools\english-migration\new-worktree.ps1 -Ticket <ID>
```
- It prints `WORKTREE=C:\Users\Asus\lp-wt\<ID>`. **From now on, run every command and edit every file inside that folder only.**
- `C:\Users\Asus\DeskcommCRM` belongs to the owner and Claude: read-only for you.
- Don't run `pnpm install` or `npm install`. `node_modules` is already linked.

## 2. Read your instructions (inside your worktree)
1. `docs/english-migration/AGENT-BRIEF.md`: the rules. Read all of it.
2. Your ticket file:

| Ticket ID | Ticket file | Scope |
|---|---|---|
| `W1-C01` … `W1-C24` | `docs/english-migration/tickets/W1-C.md` | `docs/english-migration/tickets/scope/<ID>.txt` |
| `W1-D01` … `W1-D20` | `docs/english-migration/tickets/W1-D.md` | `docs/english-migration/tickets/scope/<ID>.txt` |
| `W1-SH`, `W1-SQL` | `docs/english-migration/tickets/W1-SH-SQL.md` | `docs/english-migration/tickets/scope/<ID>.txt` |
| `W2-…` (EXP, PATHS, ROUTES, DB, CONTRACTS) | `docs/english-migration/tickets/W2-maps.md`, your section | only new JSON under `docs/english-migration/maps/` |

## 3. Work
**Speed rules (W1 tickets are big, so translating is the job and checks are overhead):**
- **Translate in large batches.** Do a whole folder (about 50–100 files), then commit it. Don't stop to publish after a few files.
- **Run the checks (§4) once, at the end of the ticket** (or when your session is close to its limit). Don't run them per batch.
- **Comment-only and test-title-only edits can't break code.** Typecheck matters only because of local identifier renames.
- **Don't re-run the whole scoped suite on the base commit.** Re-run only the failing test files there.
- **Never wait idle for the typecheck lock.** Keep translating while it's busy, and check again later.
- **Already-failing tests don't block you.** If a test fails the same way on the base commit, list it under "Already failing before this change" and publish anyway. Many tests still expect old wording from the UI pass; W5 fixes those. Only a test that passes on the base and fails after your change is a blocker.
- **Keep going until the scope is done.** Publish a partial PR only when your session is about to run out.

- Edit only the files in your scope.
- Commit often on your branch `en/<ID>`, with messages `en(<ID>): …`.
- If the session may run out (model limit), commit what's done first, so the next session can continue from the branch.

## 4. Checks (from inside your worktree)
**W2 tickets (JSON maps only): skip typecheck, ESLint and tests.** They can't change a JSON-only diff. Validate the JSON (every `old` exists in its file; no `old` mapped to two different names), then deliver.

- **Typecheck: only through the lock.** It makes sessions take turns, because two typechecks at once run out of memory:
  ```
  powershell -ExecutionPolicy Bypass -File C:\Users\Asus\DeskcommCRM\tools\english-migration\typecheck-locked.ps1
  ```
  Never run `pnpm typecheck` directly.
  - It can wait several minutes for another session's turn, and then needs about 6 minutes to run.
  - Give the command a timeout of **at least 25 minutes** (OpenCode's default of about 2 minutes kills it), or run it in the background and keep translating.
  - It prints `typecheck exit=0` when it passes.
- `pnpm eslint <changed files>`
- Tests: `pnpm vitest run <test files in scope>` and `pnpm vitest related --run <changed non-test files>`.
  - Pass at most about 100 files per command; Windows has a command-length limit.
  - Use `--maxWorkers=2`, because other sessions share the CPU.
- The scan counts before and after, as in the brief §6.

## 5. Deliver
```
git push -u origin en/<ID>
gh pr create --repo PradeepSomannavar/leadpilot --base feat/english-code --head en/<ID> --title "en(<ID>): <short summary>" --body-file <file with the brief §7 template filled in>
```
- **`--repo PradeepSomannavar/leadpilot` is mandatory.** Without it, `gh` targets the upstream project, which is forbidden.
- Never push to `main` or to `feat/english-code`, and never force-push.

## 6. Finish
- Reply with: the PR link, scan before → after, the check results, and anything left undone ("Remaining").
- Then stop. Don't start another ticket, and don't delete your worktree; Claude cleans it up after merging.

## If you are continuing a ticket another session started
Run step 1 with the same ID. The script reuses the folder and branch. Then read `git log` on `en/<ID>` and the PR, if one exists, and carry on from there.
