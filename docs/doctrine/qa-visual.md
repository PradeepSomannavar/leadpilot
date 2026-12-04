---
type: doctrine
project: DeskcommCRM
---

# Visual QA with real resources

> Extracted **verbatim** from `CLAUDE.md` (section «Visual QA with Real Resources — DOCTRINE (self-host product)») so the input file fits into the
> Claude Code 40k character limit. `CLAUDE.md` keeps the hard rule and points here;
> here is the complete text, with reasons and measurements. In disagreement, **this** text is valid (it is the original, copied literally), and `CLAUDE.md`'s summary is corrected.

**DeskcommCRM is distributed open-source: the experience of those who install it on a VPS IS the product.** Every new feature (or visible behavior fix) MUST be tested as a **lay user would actually use it** — by the frontend, in an environment that imitates the fresh installation — before being "ready". It is not optional; It is an acceptance criterion for every session that touches UI or user flow.

**What "real resource" means (and what DOESN'T count):**
- **Account.** Test on the screen, using the browser (Playwright), logging in with a real test account. `curl`/API calls **don't** prove UX — they validate the backend, but not what the user sees, clicks and understands. Use curl only as a diagnostic.
- **VPS style fresh database.** Postgres clean applied from `supabase/baseline.sql` (not from `migrations/` — the fresh chain doesn't go up) + `scripts/bootstrap-owner.ts` (what `install.sh` does). The test environment = what the newly installed clone has: without its data, without its optional envs.
- **Dependencies as on VPS.** WAHA local, Redis local (`redis` + `serverless-redis-http`), cron drain via endpoint. And **test with the ABSENT optional envs** (e.g. without `RESEND_API_KEY`) — this is the real state of a first deploy, and this is where the worst first impression bugs live.
- **External side effect proven with real receiver.** Outbound webhook, sending — upload a real HTTP receiver and prove what arrived (or what was blocked). Mock does not stress the real egress (anti-SSRF, payload projection, https in prod).

**Priority: first impression above all.** Onboarding and the first actions (create account, connect channel, first lead, first invitation) are the user's first impression — a bug there means abandonment. Test these paths first and most rigorously.

**Registration required (otherwise progress is invisible):**
- Live journey map at `docs/testing/user-journey-map.md` — cases per journey, priority (`[P0]` first impression), and findings. Update when you add coverage or find a bug.
- Specs in `tests/e2e/*.spec.ts` that drive the **frontend** (not just API). Visual evidence (screenshot/trace) in `evidence/<entrega>/`, which is versioned; never in a folder that `.gitignore` ignores, otherwise the proof will not leave your machine.
- Bug found by executing → **fixes the root cause**, with versioned migration if touching schema (see doctrine below), own commit, and green re-test as proof.

**Front-end measurements per tool, never by eye** (`getBoundingClientRect`/`getComputedStyle` on Playwright). See `feedback_protocolo_execucao_visivel` in memory.

**Cool room recipe (non-obvious):** database = `baseline.sql` in a Supabase location **pg15** (`config.toml major_version = 15`). It was already pg17, because of 9 `GRANT MAINTAIN` that `pg_dump` issued alone; today the person guarding the floor is `tests/unit/baseline-no-piso-do-postgres.test.ts`; `next build` + `next start` (production — `next dev` compiles too slowly and Turbopack breaks `cookies()`); **worktree with real `node_modules`, never symlink** (Turbopack rejects symlink "out of filesystem root") and **outside `/tmp`** (is cleaned up mid-session — commits each milestone). Details at [[project_invite_e2e_and_bugs]].

---
