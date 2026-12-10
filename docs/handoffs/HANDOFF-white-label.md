# HANDOFF — Private Brand (whitelabel)

> **READ THIS BEFORE ANYTHING, IN EVERY SESSION YOU PLAY THIS EPIC.**
> And feed this file **every step forward** — not at the end, not "whenever".
> Handoff updated later is a handoff that no one wrote.

---

## Protocol of this session (law, not suggestion)

Imposed by Rafael on 2026-08-13, third repetition of the same correction. His words:

> *"Claude has a habit of assuming that just because the code works in tests
> automated the work is completed. But the bugs, gaps and gaps in
> usability appear when we USE the tool, and there are many; when we leave
> to fix it only at the end takes 3x more time than development
> under investigation and correction."*

**The cycle, without exception:**

```
avanço → Playwright na tela como usuário → as 5 lentes → HANDOFF atualizado → próximo avanço
```

**The 5 lenses of every test** (none replaces another; green automated test covers
part of the first and nothing else):

| Lente | A pergunta |
|---|---|
| **Technique** | Does the piece do what it promises? |
| **Functional** | Does the full flow deliver the result to the user? |
| **Foundational** | Can the base handle it — schema, RLS, migration, baseline, clone update? |
| **Doctrinal** | Does it respect the repo law — Sistema Vivo, DIRC, migrations, tenancy? |
| **Empirical** | Is the actual experience GOOD? Does a layman understand? is it clear? |

**Architectural anchor:** the main target audience installs the CRM on a **VPS from
HostGator** by `hostgator-setup-kit/`, with **Supabase cloud**. Every decision is
evaluate against that first — not against managed hosting, not against the
laptop. And the question that is almost always forgotten: **how does this get to a clone
that ALREADY RUN and will update?**

---

## Where am I

| | |
|---|---|
| **Worktree** | `/Users/EXEMPLO/DeskcommCRM-marca` |
| **Branch** | `feat/marca-propria`, created by `origin/main` @ `f9abedd0` |
| **Database** | Local Supabase `127.0.0.1:54321` — **shared with other sessions**, check before DDL |
| **Blueprint** | https://claude.ai/code/artifact/00000000-0000-4000-8000-000000000000 |

> ⚠️ The main worktree (`/Users/EXEMPLO/DeskcommCRM`) is from **another session** —
> changed from `fix/alertas-de-seguranca-github` to `fix/issues-triadas` in the middle of this.
> Do not commit there.

---

## Phase status

**The order changed after re-anchoring.** The old one made sense for a lodging
managed, where nothing reaches the user without deployment. Under the VPS anchor, the value arrives
rather in another way: what the buyer notices first is not uploading a logo, it is
**the interface doesn't look like ours** — and color is the cheapest, most visible axis, and the
unique that the sales doc declares impossible today.

> **The numbering diverged in the middle of the epic, and this table is the one that applies.** The previous version
> reserved **Phase 3** for "logo upload" and called the brand by organization Phase 2 —
> while the commits, execution plan and sections of this file already used another count
> (Phase 2 = the `/admin/marca` screen, Phase 3 = mark per organization). Two numbers for the same
> work is like a session fixing the wrong phase. **The logo upload left the epic** and became
> declared debt (D3 below): the logo continues to come from `.env`, and no screen edits it.

| # | Phase | Status |
|---|---|---|
| **0** | **`.env` encoding — measured blocker** | ✅ `c3764437` |
| **1** | Color derivation (ramp + contrast) and the installation color arriving on the screen | ✅ 1a `e318d1a7` · 1b `c4395adf` + `f619f23d` · 1c (table `platform_branding` + resolver) `0872214d` |
| **2** | Screen `/admin/marca` — see, change, and see the status when the color does not paint | ✅ `50c20179` |
| **3** | Brand **by organization** (name + color), with its own screen and scoped CSS | ✅ `0513755c` · `032ba43a` · `a8ec1d99` · `55b6f6ea` · `6b33a258` |
| **4** | Outputs **without DOM** — email, sender, PDF from LGPD, authenticator, support | ✅ `a6acb9f1` |
| **5** | Favicon in runtime, browser bar, Supabase access emails | ✅ `71616d78` + `741c4ec8` |
| **6** | Documentation, living map, journey, checklist and old CI numbers | ✅ *(this session)* |

**Outside of the epic, which he exposed and another front resolved:** give `image:` to the worker (the update
did not reach the agent runtime). Registered at `docs/runbooks/remediate-worker-frozen.md`.

---

## What has already been MEASURED (not assumed)

Every line here has been checked by reading the file. Where it says *(workflow)*, the number came from
from an agent who ran the calculation — and it is marked on purpose.

### The premise of the order was partially wrong

- **`lib/branding.ts` already exists** — name + logo by `.env`, read at runtime.
  Deliberately **not** `NEXT_PUBLIC_*`: the image Docker is pre-built and the brand
  from the dealer would never appear. **8 call sites; 6 run without resolved organization.**
- **`docs/white-label.md` already promises this in public**, in 3 languages, and lists the
  exact holes: *colors/fonts/theme not configurable*, *mark by installation and not
  per organization*, *texts and emails follow the product standard*.
- **`docs/design-system/screen-flow/03-screen-inventory.md:149`** has already inventoried the
  route `/app/settings/tenant/branding` with `<BrandingForm>`, priority P2.
- **`app/design/lib/tokens.ts`** has 5 complete palettes (sage/clay/mist/plum/olive),
  11-stop accent, light and dark neutrals **drawn separately**.

### Pre-existing defects found along the way

| Defect | Evidence | Phase that fixes |
|---|---|---|
| **Branding gate passes while branding leaks** — `/Deskcomm/` case-**sensitive** | `tests/unit/branding.test.ts:90`; it allows `support@deskcomm.com.br` (`app/account-suspended/page.tsx:17`), `suporte@deskcomm.app` (`app/app/settings/billing/page.tsx:26`), `deskcommcrm-recovery-codes.txt` (`components/auth/RecoveryCodesPanel.tsx:34`) | 1 |
| **Color collision Δ=0.0° in dark theme** — `--color-success` is the same string as `--color-accent-400` | `app/globals.css:167` and `:193`, both `#82a077` | 1 |
| **Race on `settings` jsonb** — SELECT→spread→UPDATE without `.select()`; `visibility_mode` lives in the same jsonb | who still does it like this: `git grep -n "update({ settings" -- app lib workers` (the `updateTenant.ts`, mentioned here until the PR #1209, stopped writing `settings`) | 3 |
| **`[data-theme="light"]` does not exist** — `:root` only matches `<html>`, so clear theme is not scalable in subtree | `grep -c 'data-theme="light"' app/globals.css` = 0 | 1 |

### Actual target audience topology

- **Supabase is cloud**, provisioned by the Management API (`hostgator-setup-kit/supabase-provision.sh`).
Storage does not consume VPS disk, but it does consume **customer plan quota**,
competing with `whatsapp-media`. Free plan: 2 projects per user.
- **The VPS scheduler schedules the entire route of `app/api/v1/cron/`** — crontab lives in
`docker/scheduler/entrypoint.sh`, and who keeps both lists the same in both directions
is `tests/unit/cron-routes-scheduled.test.ts`. Cron anti-death **exists** for
main audience.
- Compose services: `app`, `worker`, `waha`, `redis`, `srh`, `scheduler`, `caddy`.
**Two Node processes** (app + worker), not N lambdas — this changes the cache choice.
- The only writing policy in `organizations` is `orgs_write_platform_admin`
(`supabase/baseline.sql:3415`, `FOR ALL`). Through the session client the UPDATE of a
tenant admin matches **0 lines and PostgREST returns success**. The correct mold
(admin client + role gate + explicit filter) is at `updateTenant.ts:31-50`.

---

---

## Phase 0 — the blocker, measured by me

### O defeito

`hostgator-setup-kit/install.sh:436` writes `.env` with single quotes and escapes `'\''`.
For `APP_NAME = Sant'Ana Odontologia`, this produces `APP_NAME='Sant'\''Ana Odontologia'`,
and **Docker Compose refuses to read the entire file**:

```
failed to read .env: line 1: unexpected character "\" in variable name "\''Ana Odontologia'"
docker compose config -> rc=1    ps -> rc=1    pull -> rc=1
```

**Positive control:** the same file, one variable changed (no apostrophe) → rc=0.
**Negative controls:** dollar sign and pound sign pass (rc=0) — the defect is specific to the apostrophe.

Where it bites: `APP_NAME` is the **last** question of the interview (`install.sh:996`), without
validator; `.env` is written in `:1303`; the baseline is applied and the owner is created by
paths that **don't use compose** (pass) — and only then `dc pull`/`dc up -d` (`:1473`)
they die. The buyer is left with Supabase provisioned, schema applied, admin created, and a
error about "variable name" which doesn't point to anything he typed. Since `dc()` doesn't pass
`--env-file`, **every** kit command fails: `healthcheck.sh`, `update.sh`,
`backup.sh`, and the agent every 5 minutes.

"Sant'Ana", "D'Ávila", "Espaço D'Or" are common Brazilian company names. And it goes for
`OWNER_PASSWORD` with apostrophe.

### Why didn't any gate work?

The `.env` round-trip on `test-validators.sh:303-325` exercises **only** the `load_env` of
bash, and fixture has no internal apostrophe. No kit test runs `docker compose`
against a generated `.env`. Blind spot on two axes at the same time: the **consumer** cannot
covered and the **character** not covered.

### There are THREE consumers, not two

1. `load_env` (`_common.sh:252-276`) — manual parsing with `printf -v`, **not** `source`.
2. `docker compose` via `env_file: .env` (`docker-compose.prod.yml:34,71`).
3. `source .env && curl …` — receita real em `hostgator-setup-kit/README.md:143`.

### The solution, chosen by measurement

18 combinations (6 values × 3 consumers):

| encoding + reader | `load_env` | `source` | container |
|---|---|---|---|
| current (single quote + `'\''`) | 6/6 | 6/6 | **4/6** |
| double quotes + `load_env` current | **3/6** | 6/6 | 6/6 |
| **double quotes + patched `load_env`** | **6/6** | **6/6** | **6/6** |

`envq` starts using double quotes by escaping `` \ " $ ` ``, e o `load_env` undoes this
escape. The single-quoted branch **stays** — clone that updates does not rewrite `.env`.

> ⚠️ **Note about my instrument:** my script's automatic failure counter
> media only the container (incremented within `$( )`, which is a subshell). The lines
> individuals are the truth; the table above came from them, not the accountant.

---

## Findings outside the scope, which the epic exposed

| Found | Evidence | What changes |
|---|---|---|
| **The worker does not have `image:`, only `build:`** — the only one of the 7 services | `docker compose -f docker-compose.prod.yml config` solved by Docker himself | `install.sh` runs `dc up -d` without scope → **the VPS compiles**, against what `hostgator-setup-kit/README.md:91` promises. And `update.sh` (`dc pull` + `up -d` without `--build`) → **the worker continues with old code**. Consequence is inference from Compose semantics; need to be observed on a VPS |
| **Rule for epic** | — | The brand's scheduled work goes to `app/api/v1/cron/*` beaten by `scheduler`, **never** in the worker — it is the only component that does not receive new code |
| **Baseline appendix: bucket arrives, policy change disappears** | Reproduction in disposable Postgres: `ERROR: policy already exists` and the following statement enters | Every policy block in the appendix is born with `drop policy if exists`. Every bucket with `on conflict (id) do …` |
| **Quota for Supabase belongs to the client and no one measures it** | `docs/SETUP.md:76` (1 GB, and it's the only occurrence in the repo — it's in the **dev** guide) | The brand bucket competes for 1 GB with all media from WhatsApp, which **is not pruned by age** (`media_retention_days` is dead field). Upload ceiling **512 KB**, not 2 MB, and delete the previous object in the exchange |
| **The organization is always born "My Company"** | `install.sh:1441`, literal — right after the installer asks `APP_NAME` | `install.sh` does not get a new question; start **using** what you already have |
| **There is no favicon** | `public/` only has `llms.txt`; none `app/icon.*` | The flap has no brand, nor ours |

---

## Repo doctrine is old in two points (measured 2026-08-13)

`CLAUDE.md` is the law of this repo, and he himself warns that one of these numbers "has already rotted
twice." It rotted again:

| `CLAUDE.md` says | Measured |
|---|---|
| 4 mandatory checks at `main`: `verify, build-and-size, invariants, e2e` | **5** — `gh api …/branches/main/protection` returns `verify, build-and-size, invariants, e2e, imagens-ok` |
| "**37 of 39 specs**" Playwright | **45 specs on disk** (`ls tests/e2e/*.spec.ts \| wc -l`) |

I didn't correct it here: `CLAUDE.md` is a shared doctrine and changing it in the middle of an epic
conflicts with other sessions. **It remains as its own item.** And the honest ruler for "how many
rotam" is not counting by hand — it is the gate `tests/unit/e2e-cobertura-completa.test.ts`, which
is **green**: every disk spec is declared in one of the three lists.

> I tried counting the lists with `sed` and got `SPECS_PARTE_1: 45` **and** `FORA_DO_CI: 45` —
> impossible, the delimiter did not match. I don't give a number that I haven't measured.

## An e2e suite trap that is worth more than this epic

`scripts/seed-e2e-system-update.ts:52-68` **promotes `e2e-admin@deskcomm.test` to
`platform_admin`** — inserts, and reactivates if it is revoked. **No repo seeds
revoke**: the only `revoked_at` that exists is in `seed-e2e-agente-mcp.ts`, on tokens
API. Since both parts of the `e2e` job share the same database without a reset, **the entire
part 2 runs with this admin already promoted**.

Consequence for any spec that wants to prove **tenant admin** behavior:
using `e2e-admin` measures the wrong product and turns green. Therefore, Phase 3 creates
`e2e-marca-admin@deskcomm.test`, no line in `platform_admins`, and the spec **states the
precondition** (zero active lines) before measuring — otherwise green is the result of
dead instrument.

---

## Bugs found by running

### 🔴 BUG-01 — focus ring loses contrast in dark theme with dark mark

**Found on screen, not in test.** Dev on 3111, `APP_ACCENT_HEX="#0f172a"` (navy), measured
with `getComputedStyle` in `/login`:

| pair | Sage (control) | navy | floor |
|---|---|---|---|
| clear: `accent-500` × bg | 3.79 | 10.77 | 3.0 ✅ |
| clear: `accent-500` × surface-elevated | 3.60 | 10.22 | 3.0 ✅ |
| **dark: `accent-400` × bg** | 4.58 | **2.86** | 3.0 ❌ |
| **dark: `accent-400` × surface-elevated** | — | **2.37** | 3.0 ❌ |

**Root cause:** `globals.css:376,381` — the focus ring uses **fixed and different stops per
theme** (500 in light, 400 in dark), and this stop does not go through the contrast walk
which governs the action accent. The ramp is unique, so `accent-400` is worth the same for both
themes and in the dark is compared against a nearly black background.

**Why no test caught:** the tests exercise the **derivation function**, not the
**pairs that the product really paints**. It's the difference between covering the path and covering the
call site.

**Severity:** WCAG 1.4.11 is level AA, and the focus indicator is the canonical example of
norm. The product **fulfilled before the epic** and would stop fulfilling because of it.

**Status:** repair running, with the guard that closes the entire class (all pairs
paper × surface × 16 seeds) and positive control that Sage does not move.

### ⚪ BUG-02 — 12 chunks `/_next/static/` gives 403 in the browser in dev

It appears in **control too**, so it's not from the epic. `curl` in the same chunk returns
**200**, and `/^\/_next\//` is in `PUBLIC_PATHS` — not the proxy. Turbopack Subscription
generating chunk on demand. **To be confirmed in production build**, where chunks are
static; If it disappears there, it is a dev artifact and not worth repairing.

---

## Proof on screen — Phase 1b (dev, port 3111)

| what | control (without var) | navy `#0f172a` |
|---|---|---|
| `/login` | HTTP 200 | HTTP 200 |
| brand block on `<head>` | — | **1 block with `--color-accent`** |
| `--color-accent` of course | `#506d48` | **`#0f172a`** ← the seed survives intact |
| `--color-accent` dark | `#82a077` | `#828a9d` |
| theme toggle survives | yes | **yes** |
| alternation is reversible | yes | **yes** |
| `[data-theme="light"]` scope in subtree | **yes** (`#faf9f6` under dark root) | yes |
| collision accent × success (dark) | **COLLIDE** | **ok** ← reconciliation works |
| accent × surface (light) | 5.80 | 17.85 |

**The two results that matter most:** the navy **remains `#0f172a`** — is the anchoring
by paper working on the screen, not the paper — and the accent/success collision of the dark theme,
that the product has today, **becomes `ok`** when the reconciliation runs.

### Instrument of mine that failed three times this round (and what I learned)

1. `import { chromium } from "playwright"` — the repo has `@playwright/test`, not `playwright`.
   ESM resolves from the **file** directory, not cwd.
2. Hex parser assuming 6 digits — `--color-surface` in the clear is `#fff` and
   `--color-accent-soft` in the dark is `#82a07729`. He returned `None` in silence.
3. **The most serious:** I measured the focus ring with `accent-500` **on both subjects**, when the
   product uses 400 in the dark. The number I reported first (1.61) was for a token that the
   product does not paint. The defect is real, but the correct value is **2.86**.

Every number in the table above is from a run after these corrections.

---

## Phase 0 — DELIVERED (`c3764437`)

**The fix.** `envq` passes the double quote by escaping `` \ " $ ` ``; the quote branch
doubles of `load_env` undoes this escape (sentinel `\001` to not reprocess `\\`).
The single-quoted branch **stays** — clone that updates does not rewrite `.env`.

**Proof that I ran it myself**, with the real `envq` on the disk (not a copy):

| value | engraved line | `load_env` | `source` | container |
|---|---|---|---|---|
| `Sant'Ana Odontologia` | `APP_NAME="Sant'Ana Odontologia"` | ok | ok | ok (rc=0) |
| `Casa "Bela" #1` | `APP_NAME="Casa \"Bela\" #1"` | ok | ok | ok (rc=0) |
| `se$nha P$ss` | `APP_NAME="se\$nha P\$ss"` | ok | ok | ok (rc=0) |

`pnpm test:shell` measured by me: **EXIT=0 · 232 ✓ · 0 ✗** (was 201). The new cases
cover the three consumers against a single list of 8 values, plus **control
positive** (the old format is rejected by Compose — this is what proves that the test
lookout) and backwards compatibility with `.env` in the old format.

Sabotage, predicted vs measured: **9/9, 9/9, 1/1, 24/24** (the last one is void guard).

**Known and documented residual:** Compose parser does not undo `` \` `` inside
double quotes, so the value with a backtick ends up in the container. Maintained on purpose — the
alternative is `source .env` from the README **execute** what is between backticks.

**Review I made of the subagent's work:** he changed 7 pre-existing assertions.
I checked one by one — they are all exchanges of quotation marks in the assertion (`grep -qx "X='v'"` →
`grep -qx 'X="v"'`), following the new format, still anchored with `-qx`/`^`.
Nenhuma afrouxada.

> ⚠️ **Not yet proven:** real installation on a VPS. This covers encoding and its three
> readers, not the end-to-end buyer journey.

---

---

## Decisions on the 6 new lenses (43 gross findings → 6 approved)

### PACKAGING: **NO.** It doesn't become a monorepo, it doesn't become an npm package.

Extraction rule is ≥2 independent consumers; measured **1** — the 8 importers of
`lib/branding` are all in `app/` and `components/`, and the worker does not render tag
none. Cost otherwise: 2 Dockerfiles (`--frozen-lockfile` break in workspace),
`output: "standalone"` (the artifact becomes `.next/standalone/apps/web/server.js` and breaks
`COPY`/`CMD`), 2 tsconfig, 2 aliases of vitest, and **53 architecture tests anchored in
top-level path whose helper returns `[]` in a non-existent directory** — that is, swap
Vacuum green gate risk for zero gain.

**The packaging that is actually missing is another: a multi-format build-time emitter.** The brand
crosses 4 process boundaries and **3 do not consume TypeScript**: the `StyleSheet` of
`@react-pdf` (does not read CSS var), the inline HTML of emails, and the Go templates from Supabase
Auth. ~80 lines + a test that fails when the generated differs from the committed. Phase 4.

**Image Docker by brand is prohibited — now with proof:** `update.sh:158-159` records
`APP_IMAGE` into `.env` **unconditionally**, and `set_env_var` does `grep -v` + append without
merge. The reseller image would be replaced by the upstream one in a routine update, in
silence. The current design (generic image + runtime branding) is right — the work is
**protect you** with a case at `update-guard.test.sh`.

### The 6 approved angles

| # | Angle | Phase | Cost |
|---|---|---|---|
| 1 | **Form of what is recorded** — jsonb stores INPUT (`{format, algo, semente_hex}`), never output; schema *loose with catchall* (exception declared at `.strict()` of the repo); resolver **never launches** | 1 | ~3h |
| 2 | **Shunt gate measures the wrong token**, in 3 axes | 1 | ~1.5d |
| 3 | **Brand scan does not reach where the brand exits** | 4 (part 1) | ~7h |
| 4 | **Multi-format emitter** (the actual packaging) | 4 | ~2d |
| 5 | **Diagnosis emits FORM, never IDENTITY** | 1 | ~3h |
| 6 | **Billing delivers dealer customer to us** | 0/1 | ~1d |

**Angle 1 — why it is irreversible.** No one had measured what the **old code** does
with the jsonb of the new code. And rollback puts old code on new schema *for
construction*: `update.sh` applies the baseline before pulling the image, and `agent.sh` reverts
just `APP_IMAGE`. With `.strict()`, unknown key **throws** — and as `branding()` is
called at `app/layout.tsx`, a throw there is **500 on all screens**. The envelope
`{format, algo}` is born in Phase 1 even without an import/export screen: it is the only surface that
crosses installations, and retrofit is impossible (without it, every existing line becomes "something
unknown").

**Angle 2 — the ruler orders inverted.** Dichromacy simulation (Machado 2009 matrices)
reproduced independently:

| pair | ΔH | ΔE deuteranopia |
|---|---|---|
| olive `#7f8c3a` × warning | **44.7°** (passes easily) | **0.0231** |
| aqua-green `#1abc9c` × success | **27.2°** (barely passing) | **0.1264** |

Bigger angle, worse separation. Exchange: **ΔE in OKLab on the simulated color**, floor ≥ 0.05.
Two more corrections: **(b)** it is *our* semantics that move, never the accent — the
brand color is the only one that does not belong to us; **(c)** the floor is made of **paper × surface**,
not by the seed — measured in Sage, `accent-600` vs bg = 5.51 (which the floor checks) but the
focus ring uses `accent-500` and gives **3.79**; with the seed on floor 3.0, the ring lands on
~2.07 **with green gate**. That's why the pairs are extracted from `globals.css`, never
listed by hand.

### Those that are NOT worth it (this stops the epic from swelling)

Monorepo · `@deskcomm/tokens` on npm · Turborepo/Nx · style-dictionary · eslint rule
border · **visual regression by screenshot on any volume** (does not take any of the
measured defects, and costs 136 MB in a repo whose strategy is to optimize for fork) · Percy /
Chromatic / Argos (check paid = permanent red in fork) · Storybook (defects are
container and theme, not component) · `prefers-contrast` · domain per organization ·
Sentry DSN by org · public status page · phone-home · logo quota ·
"removing the badge is paid" · **font selector** (Atkinson Hyperlegible was chosen by
Braille Institute for readability; changing it does not change brand perception and only worsens the
operator reading).

### Correction of my error

**I stated that `app/design` is a public route without auth. It's false.** My probe looked into
`middleware.ts`, which **does not exist** — Next 16 renamed it to `proxy.ts`, which exists and
it is at the root. `/design` is not in `PUBLIC_PATHS` (`lib/auth/public-paths.ts:5-27`), and
`proxy.ts:32` redirects anyone who doesn't match the allowlist. The route is **authenticated**; the
real problem is cross-tenant leak, and the fix is `notFound()` outside of dev (20 min),
do not remove from the build. Grep on non-existent file returns empty, indistinguishable from
"I didn't think so" — [[feedback_instrumento_quebrado_devolve_zero]] again.

### The question that no one had asked: **how many identities does the product need to model?**

`lib/lgpd/pdf-renderer.tsx:277` prints, in the document delivered to the **data subject**:

> `DeskcommCRM · Relatório LGPD Art. 18 II · DPO: contato via canal oficial do controlador`

Two defects. The first is the brand leak (angle 3 grip). The second no one touched:
**the system already knows the DPO and does not print it** — `lib/env.ts:134` has `LGPD_DPO_EMAIL` and
`lib/lgpd/sla-alarm.ts:93` resolves to `organizationDpoEmail || env.LGPD_DPO_EMAIL`.

And the hole that the whitelabel opens: on every other surface, brand = **who sells**. No
Art. 18 report, the correct identity is the **controller** — the company whose data
are. If Phase 4 treats this footer as "another output without a DOM" and changes the name to
dealer's brand, it **worsens** the defect: it names the dealer as controller in a
document that responds to a legal right, when the controller is his client.

**DECIDED (2026-08-13): four roles, three brand identities, zero new fields.**

`organizations` **already** separates `legal_name` (NOT NULL) from `display_name` — measured in
`baseline.sql`. The legal identity is already modeled; no one was using it.

| Paper | Where do you live | What carries |
|---|---|---|
| We (the product) | removable seal | that's all |
| **Installation** | `platform_branding` | pre-login visual brand |
| **Organization — brand** | `display_name` + `settings.branding` | what appears on the post-login screen |
| **Organization — controller** | `legal_name` *(already exists)* | legal identity in the PDF of LGPD |

**Why `controlador` is not a new field:** DIRC responds **I — Integrate**. The controller
of data is the organization, and the organization already declares its corporate name. Create
`controlador_nome` would be duplication without source of truth (anti-pattern nº 2 of CLAUDE.md).

**Consequence for Phase 4:** the PDF footer of LGPD starts to print `legal_name` +
DPO resolved (`organizationDpoEmail || env.LGPD_DPO_EMAIL`), **not** the brand. Change the
name by the dealer's brand there would make the defect worse — it would name the dealer as
controller in a document that responds to a legal right.

**The expected case:** reseller hosts for a customer serving under another corporate name.
It is resolved with **an organization by social reason**, which is what the tenancy already models — no
with an extra field. If an organization ever needs to declare a different controller
of the social reason itself, that is a new field, and the reason will be written here.

---

## New finds confirmed by me

| Found | Evidence |
|---|---|
| **Every reseller's Supabase project is born called "DeskcommCRM"** | `install.sh:918` uses `${APP_NAME:-DeskcommCRM}`; `APP_NAME` is only collected at `:1024` — **106 lines later** |
| **The first email the reseller customer receives says the name of our product** | `supabase/templates/confirmation.html:4` and `recovery.html:4`; and **no script uploads these templates** — just `config.toml` (Supabase local) and a test |
| **Cash screen delivers our contact to dealer customer** | `lib/navigation/registry.ts:453` (1st class port, "Billing") → `app/app/settings/billing/page.tsx:26` shows `suporte@deskcomm.app` |

---

---

## Phase 1a — DELIVERED (`e318d1a7`): color derivation

`lib/branding/ramp.ts` + `contraste.ts`, pure functions, zero new dependencies.
37 tests. **Numbers that I reproduced independently**, I did not pass on:

| measurement | subagent | me |
|---|---|---|
| `#0f172a` chroma | 0.039824 | **0.039824** |
| `#1a1f36` chroma | 0.044430 | **0.044430** |
| ash (`#808080`, `#000000`) | ~0 | **0.000000 exact** |
| Sage calibration, Δ per channel | ≤ 2/255 | **Δmax=2**; stops 500/600/700/900/950 exact |

Gates measured by me: `typecheck` 0 · `lint` 0 · `test:unit` **4182 passed (+37)**.
The 5 visible faults are `lib/ai/dispatcher/rate-limit.test.ts` and are
**pre-existing** — proven by removing new files from disk and running with the tree
clean on HEAD: fails 5/5 equal.

### Two chroma numbers, not one — and the difference decides the epic

`#0f172a` measures **0.039824** and `#1a1f36` measures **0.044430**: the two ships fall on either side
opposites of 0.04 by **0.0046**. With a unique trigger at 0.04, the navy that motivates the epic
entire would lose the mark and receive Sage. Then `LIMIAR_ACROMATICO = 0,01` (gray measures
0.000000 exact — 40× margin) is the **trigger**; `PISO_DE_CROMA = 0,04` continues as
**assertion** about the remaining accent.

### The sabotage that failed less yielded more than the test

Predicted 4, measured 2 at `CURVA_C` sabotage. Investigated: the mental model was
author, not of the test—the walk of contrast and reconciliation are governed by
**lightness**, and `CURVA_C` only changes **chroma**.

And the biggest finding: **anchor sabotage is NOT caught by the Sage calibration**, because the
Sage seed has L exactly equal to `ESCADA_L[6]` — anchoring by lightness gives the same
result there. That's why anchoring tests exist separately; without them, the turnstile
main would give false green precisely in the most important rule.

### My instrument betrayed me (again)

I wrote a verification test by guessing the return format (`.stops`, `.croma`),
I received `NaN`/`undefined`, and would have concluded that the code was wrong. `Rampa` is a
**tuple of 11 strings**. I read the signature, redid it with negative control, and the numbers of the
table above are from the correct run.

### Declared debt

Nothing consumes these modules. **Invariant 1 (nothing is an island) is NOT satisfied** — it is
written in the commit. Phase 1b wraps this up.

---

## Pre-existing defects noted along the way (out of scope, not forgotten)

| Defect | Evidence |
|---|---|
| `lib/ai/dispatcher/rate-limit.test.ts` fails 5/5 due to 15s timeout | Reproduced with clean tree in HEAD |
| `--color-accent` used as **text** outside of CSS measures **4.02** in dark theme (< 4.5 from WCAG 1.4.3) | `app/app/ai/followups/[id]/_components/nodes/nodeVisuals.ts:32` (`bg-accent-soft text-accent`) and `.ds-badge--accent`. Fix moves the product's dark accent from 400 to 300 — **design system decision, not this epic** |

---

## Phase 1c — DELIVERED (working tree, NOT committed): branding moves from `.env` to the database

**Complete migration trio** (the doctrine requires all three together):

| Artifact | Archive |
|---|---|
| migration | `supabase/migrations/20260813090000_0155_marca_da_instalacao_no_banco.sql` |
| idempotent appendix | `supabase/baseline.sql` (+95 lines, **0 deletions**, before the final `notify pgrst`) |
| MANIFEST | `supabase/migrations/MANIFEST.md` (new line) |

**Numbering, with the measurement that justifies it** (the two rulers are independent):

- `NNNN = 0155` — largest existing **in ALL local branches** is `0154`. Measured with the
  same loop as `loop/hooks/check-migration-triple.sh` (`git branch` × `git ls-tree`), no
  only in this checkout: `0155` does not appear in any branch.
- `timestamp = 20260813090000` — largest existing is `20260811210000`. The order of application is
  by timestamp, and it is **not** monotonic with `NNNN` in this repo (`0119` has timestamp
  greater than `0142`), then the two are measured separately.

### Code

| Archive | What |
|---|---|
| `lib/branding/installation.ts` | **new** — read, seed, memo with TTL, fallback status |
| `lib/branding/resolve.ts` | `camadaDaInstalacao()` next to `camadaDoAmbiente()` — the resolver was **extended**, not rewritten |
| `app/layout.tsx` | stack `[banco, env]`; `generateMetadata` became `async` and reads the resolved mark |
| `app/actions/settings/updateBranding.ts` | **nova** server action (gate `is_platform_admin`) |
| `lib/schemas/settings.ts` | `platformBrandingSchema` |
| `lib/audit/actions.ts` + `components/admin/audit/action-codes.ts` | `platform_branding.updated` in **both** lists |
| `tests/unit/branding-installation.test.ts` | **new** — 26 cases (decisions, no I/O) |
| `tests/invariants/installation-branding.test.ts` | **new** — 14 cases (privilege, behavior, CHECK, trigger) |

### Proof on disposable Postgres (`pgvector/pgvector:pg17`, the repo harness)

```
==> modo INSTALL: aplicando baseline.sql com ON_ERROR_STOP=1
psql:<stdin>:4084: WARNING:  "wal_level" is insufficient to publish logical changes
    ✓ install ok
==> modo UPDATE: re-aplicando baseline.sql sem ON_ERROR_STOP (idempotência)
    ✓ update ok (re-apply terminou; erros tolerados por contrato)
```

`update` issues **301** errors — all from the body of `pg_dump` (PK, index, FK and policy
"already exists"), which the harness tolerates by contract. `update` lines quoting
`platform_branding`: **zero**, measured with
`awk '/^==> modo UPDATE/,/update ok/' | grep -ci platform_branding`, I don't look at it.

**How do I know that the delta of my block is 0 without having measured the HEAD:** sabotage 2 moves the
count from **301 → 302**, and the extra line is exactly the one that names the table. The pair
"zero mentions + sabotage produces one" holds the number on both sides; the count in
HEAD I **didn't** run, and I don't claim it.

### Gates (measured by me, with the `.env.local` outside the disk)

| Gate | Base | After |
|---|---|---|
| `pnpm typecheck` | 0 | **0** |
| `pnpm lint` | *(I didn't measure in HEAD)* | **0 errors / 241 warnings** in the repo. The measurement that counts is direct: `npx eslint` in the **13 files created/changed** returns **empty output** — 0 errors and 0 warnings from me. The 241 is pre-existing style debt; I don't say there were 241 before because I didn't run HEAD |
| `pnpm test:unit` | 378 files / 4284 tests | **379 / 4310, EXIT=0** (+1 file, +26 cases — exact match) |
| `pnpm test:db` | — | **101 files / 732 passed · 1 expected fail · 1 skipped, EXIT=0** |

### Sabotage — predicted vs measured

| # | What I sabotaged | Expected | Measured |
|---|---|---|---|
| 1 | `revoke all … from anon, authenticated` outside baseline | 5 | **5** |
| 2 | `create table if not exists` → `create table` (idempotence) | 1 error in `update`, **0** failures | **1 error, 0 failures** (301 → 302) |
| 3a | `precisaSemear` always `"nao"` | 2 | **2** |
| 3b | guard `if (!linha.seeded_from_env) return "nao"` removed | 1 | **1** |
| 4 | fallback filter `CODIGOS_DE_RECUSA` removed | 5 | **5** |

**What sabotage 1 measured, and is the finding that justifies the comment block:** without the
`revoke`, `anon` gets `DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE` in
table — the `ALTER DEFAULT PRIVILEGES … GRANT ALL ON TABLES TO anon` of the baseline itself
reaches every table created after it. And the **behavioral** case failed with
`erroSob` returning `null`: `anon` READ without error (RLS returns zero blank lines). It is
This is why catalog and behavior are two cases and not one — and the failure message
has been improved (`esperaBarrado`) to say "the table is exposed" instead of complaining about
`toContain` over `null`.

### A defect of mine, caught by a gate that already existed

`pnpm test:unit` disapproved `tests/unit/audit-resource-id-e-uuid.test.ts`: I had written
`resourceId: "1"` (the singleton key) and `api_audit_log.resource_id` is `uuid`. THE INSERT
of the audit would burst with 22P02 and — as audit is fire-and-forget by doctrine — the brand
would be recorded, the screen would say "saved" and the track would be **without the line, without symptoms**.
Fixed to `resourceId: null` (the table has one row; `resourceType` already identifies it).

### Findings that I DIDN'T fix (other people's debt, recorded instead of mixed)

1. **The two audit action lists already differ by 120 codes.** Measured in
   2026-08-13, with my entry already in both: **208** in the union of `lib/audit/actions.ts`
   against **88** in `components/admin/audit/action-codes.ts`; the inverse is **0**. O
   top comment says *"keep in sync manually"* and **there is no gate**. The fix
   The right thing to do is derive the list from the union, not copy it, better — own item.
2. **Non-idempotent appendage is not caught by any gate.** Sabotage 2 proved:
   `test:db` leaves **0** and the suite is **14/14 green** with `create table` duplicating error
   in the `update.sh` of every clone, because update mode tolerates error **by contract**. Who
   detects is the stderr diff, which no one runs today. A cheap gate would be to compare the
   set of `update` errors against a frozen list.

### What was left UNcovered (declared, not hidden)

- **Nothing has been proven by the screen.** This phase has no UI (the branded screen is Phase 2), and the
  DoD 12 only bites when there is UI/flow. What the screen would show — `<style id="marca-instalacao">`
  — has already been proven in Phase 1b; What has changed here is **where** the value comes from.
- **The server action has no caller.** It is the declared Input of the phase; the screen that
  triggers is Phase 2. In the meantime, the only path to the table is seeding.
- **`logo_url` and the 8 files that still matter `branding()` continue reading `.env`.**
  Measured after the change: `app/layout.tsx` left the list (was 9, is now 8) and `generateMetadata`
  (tab title, inherited throughout the page via `template`) is the only database consumer. The reason was measured:
  `tests/unit/branding.test.ts:71-72` sets `APP_NAME:\s*env\.APP_NAME` within
  `app/public-env-script.tsx` — and converting the client seam to bulk would leave a line
  old branding from the database override `.env` throughout the ENTIRE product before there is a screen to
  correct. Phase 2 closes this together with the organization layer, which needs the same seam.
- **`lib/database.types.ts` was not regenerated, and did not need it:** `createAdminClient()`
  returns `SupabaseClient` **without** the generic `Database` (`lib/supabase/admin.ts:24`),
  so `.from("platform_branding")` does not pass through the generated types. Measured precedent: a
  table `org_guardrail_layers` (migration 0142) is also **not** there — `grep -c` = 0.
- **`fallback_at` has no screen yet.** It is recorded and cleaned by `app/layout.tsx`; who reads
  Today that means whoever opens the database. The Phase 2 screen is the natural consumer.

---

## Phase 2 — DELIVERED and TESTED ON SCREEN (`0872214d` + `50c20179`)

`public.platform_branding` + screen `/admin/marca`. Complete cycle measured in the browser,
with real MFA login, in production build:

| status | swatches | `--color-accent` |
|---|---|---|
| initial | 1 | `#506d48` (Sage) |
| typing `#7a5cd6` | 15 | `#506d48` |
| invalid hex | — | **Save disabled** |
| saved | 15 | **`#604aa6`** |
| reloaded | 15 | **`#604aa6`** — persisted |

`#604aa6` is exactly the tone that the screen announced as "Buttons in light mode".
**The screen did not lie.** Database after saving: `accent_hex=#7a5cd6`, `seeded_from_env=f`.
Zero technical jargon, zero side scrolling.

Each image below supports a statement in this section:

| evidence | what does it prove |
|---|---|
| `evidence/branding-1-initial.png` | initial state: no color defined, the strip **doesn't** appear and "Where does everything come from" says "system default" on the three lines |
| `evidence/branding-2-typed.png` | when typing `#7a5cd6` the strip lights up with the three markings and the contrasts 6.9:1 / 7.8:1 |
| `evidence/branding-3-invalido.png` | Invalid hex: error border and **Save disabled** |
| `evidence/branding-4-saved.png` | the run that **failed**: `Could not find the table 'public.platform_branding' in the schema cache` — the local database lacked the migration |
| `evidence/branding-5-recarregado.png` | after applying 0155: purple sidebar and button, "Color → set on this screen", color persisted on reload |

### The first run FAILED, and the error appeared on the screen

`Could not find the table 'public.platform_branding' in the schema cache`. It wasn't a bug
of the code: the baseline was tested on a disposable Postgres, but **the local Supabase
had never received the migration**. Applying 0155 to the local database closed the cycle. Without
running the browser, this would have turned into "it's ready" with the feature dead.

### Two PROSE defects — no gate catches wrong text

1. The adjustment phrase mentioned the wrong step: with `#f5c518` the dark mode is +2 and the
   screen said *"a darker shade of your color"* when the button lands **exactly on the
   color of the person**.
2. With a neutral brand (`#808080`) the screen said *"your color is successfully similar"* —
   about a color that paints nothing. The collision was between the green **of the product** and the
   green success **of the product**.

### The rule that became doctrine

`baseline.sql` has `ALTER DEFAULT PRIVILEGES … GRANT ALL ON TABLES TO anon`, and it is worth
for **every table created after it** — every new appendix. Without `revoke`, `anon` remains
with 7 privileges. It is the analogue, **for table**, of the `security definer` rule in item 9
from CLAUDE.md. Measured in sabotage: without revoke, **SELECT passes without error**, because the RLS
returns zero silent lines — that's why the test has two cases, catalog and behavior.

### Hygiene of the shared environment

During the test I left `accent_hex=#7a5cd6` in the Supabase location, which would change the color of the app
for **any other session** on the same database. Cleared (`null`/`null`). Temporary spec and
`.env.e2e` removed.

### Declared debt

- **Only the tab title reads the database.** The 8 call sites of `branding()` still use `.env`
  — the screen **says that** under the field, instead of letting the operator think it's broken.
- Logo and `show_powered_by` have no control: `Sidebar.tsx:46` reads `.env`'s logo, and
  `show_powered_by` has **zero** consumers. Field that saves value that no one shows
  it would be decorative control.
- `fallback_at` is unreachable **from the UI** — three guards, not one: the Save button
  disabled (`app/admin/(protected)/marca/_form.tsx:313`), the `platformBrandingSchema`
  in the Server Action (`lib/schemas/settings.ts:172`) and the database CHECK. **Through `.env`, it is
  achievable**, and this is the path that exists: `lib/env.ts:201` is
  `z.string().optional().default("")`, no format — `APP_ACCENT_HEX=verde` goes down
  `camadaDoAmbiente` and activates the alarm with `semente_invalida`. Covered by
  `tests/unit/branding-fallback-reachable.test.ts`.
- **Spec e2e of the brand is debt:** the proof was by temporary spec, removed because dirty
  the shared database. A real spec needs restoration in `afterAll`, and must be
  declared in `.github/workflows/e2e.yml` (otherwise fail the job **`verify`**, not `e2e`).

### Pre-existing defects noted (out of scope)

| Defect | Evidence |
|---|---|
| `border-error-fg/30` **does not generate any CSS** in Tailwind 3.4 (opacity over color in `var()`) — 2 repo screens are borderless | `app/app/contacts/[id]/_client.tsx:64`, `components/contacts/AnonymizeDialog.tsx:102` |
| The two audit lists differ by **120 codes** (208 in union × 88 in dashboard) | `lib/audit/actions.ts` × `components/admin/audit/action-codes.ts`, which says "keep in sync manually" and has no gate |
| Non-idempotent appendix **is not caught by any gate** — `test:db` turns green | update mode tolerates errors by contract; who would detect is a stderr diff that no job runs |
| **Personal email of the owner in the User-Agent** of every self-host installation | `lib/nuvemshop/config.ts:13` → exits at `api-client.ts:68`. **Rafael's decision**: which project address to use |

---

## Phase 3 — DELIVERED and TESTED ON SCREEN

Commits: `0513755c` (atomic RPC + invariant) · `032ba43a` (layer on stack) ·
`a8ec1d99` (scoped CSS + layout) · `55b6f6ea` (the screen).

### What the screen measured, with PURE tenant admin

**The precondition failed first, and it was the predicted trap:** `e2e-admin@deskcomm.test`
**was** `platform_admin` (`seed-e2e-system-update.ts:52-68` promotes and revokes nothing). Measure
`count = 1`, I revoked, I reaffirmed `count = 0`, and only then did I test it. Without this the test would have
green past measuring the wrong product.

| | `--color-accent` | `[data-marca-org]` | `#marca-organizacao` |
|---|---|---|---|
| `/app`, org without branding | `#506d48` Sage | present | **absent** |
| `/app`, after saving `#b3261e` | **`#b3261e`** | gift | **gift** |
| `/app`, dark theme | **`#f16051`** | present | present |
| `/login`, no session | `#506d48` | **absent** | **absent** |

`persistido = #b3261e` after reload — **issue #144 was not repeated**: RPC recorded
really under an admin that is not a platform admin. The **style block only exists when the
org has its own brand**, and in the dark the value is different (the light does not survive through inheritance).

Evidence: `evidence/org-1-screen.png` (the screen), `evidence/org-2-typed.png` (the strip
reagindo), `evidence/org-3-saved.png` (o salvamento), `evidence/org-4-recarregado.png`
(the persistence), `evidence/org-5-login.png` (the back case, no session).

### The shared environment has saturated in the middle, and this is an honest record

After the first measurements, the login stopped completing. **It was not the product:**
`auth.audit_log_entries` acusou **93 tentativas em 10 minutos** (teto: 60/IP/300s) e o
**TOTP factor changed ID** — another session re-seeded and invalidated `.e2e-creds.json`.

That's why the return case was measured **without session**: `/login` is a public route, and the
comparison uses the `#b3261e` already measured in `/app`. Same property, same rigor, without
depend on a login that the environment was not delivering.

### Side discovery — ~~correct~~ **REFUTED by measurement** (Wave 1, 2026-08-14)

> ~~**Revoking `platform_admin` removed the user's MFA** requirement — `mfa_required`
> it came from there. Repo login helper hangs waiting for TOTP screen which stops
> appears, and the symptom reads as "MFA broke".~~

**This is false, and acting on it would lead to tampering with the flawless MFA gate.**

1. `lib/auth/server.ts:160` — `requiresMfa(role, isPlatformAdmin)` is
`isPlatformAdmin || role === "admin"`. `e2e-admin@deskcomm.test` has a role
**tenant** `admin`, then the requirement still stands with or without the promotion.
`platform_admins.mfa_required` is a table column; it is not what the product reads
on this path.
2. The measured cause is **rotation of the TOTP factor by another session**, which this same
document already recorded two sections above ("TOTP factor changed ID"). Measured by
new today: `.e2e-creds.json` had `factor_id 49c64c17…` and the database had
`81ee0438…` — `seed-e2e-credentials.ts` has rotated. With the old secret, the code
is refused and login is stuck at `/login/mfa`.

Before touching code because of this symptom, **measure**:

```sql
select count(*) from auth.mfa_factors
 where user_id = (select id from auth.users where email = 'e2e-admin@deskcomm.test')
   and status = 'verified';
```

### State left in the local database (shared)

- `e2e-admin@deskcomm.test` is **revoked** from `platform_admins`. It is the correct state of
seed base. ⚠️ **Updated in Wave 1:** the phrase "who needs him promoted is
`seed-e2e-system-update.ts`, which repromotes when running" **no longer valid** — this seed
now promotes `e2e-dono@deskcomm.test` and **revokes** `e2e-admin` on each run.
Running it is repairing a contaminated bench, not recontamination.
- The test org brand (`E2E Test Org`) was engraved with `#b3261e`.

### No coverage, declared

- **The permanent e2e spec was not written** (commit 6 of the plan): the proof was by spec
temporary, removed because it dirty shared database. A real spec needs
own seed (`e2e-marca-admin`, without `platform_admins`), `afterAll` restoring, and
declaration in `.github/workflows/e2e.yml` — otherwise fail job **`verify`**, not `e2e`.
- **Capture in onboarding** (commit 5) was not made.
- The case of the **Radix portal** (open menu inheriting the color of the org) was not measured in pixels —
it's assertion by construction, with the source test guarding the selector.

---

## Phase 4 — DELIVER (`a6acb9f1`): the brand reaches those who do not have a GIFT

The seam is `lib/branding/exit.ts`: `marcaDaSaida(orgId | null)` returns **a hex and a front
readable**, theme **clear always** (email has no theme, and `prefers-color-scheme` inside
email is unreliable). The floor is **imported** from `regua-do-produto.ts`, never constant
new — would be the fourth copy of a hex of the product. Contract: **never launches**, because whoever calls
is the email from LGPD, which responds to legal law with an SLA of D+7.

**The PDF from LGPD does not have any marks.** Prints the **controller** (`legal_name`) and the DPO
resolved. Naming the reseller there — who is *operator* — would reverse roles in a document
legal. Good consequence: the `StyleSheet` module-level of `@react-pdf` stays as it is, and the
trap of him accepting `var(--x)`/`oklch()` and discarding the color **in silence** stops
exist for us.

**The sender is from the operator; the display name is the brand.** Empty `RESEND_FROM_EMAIL` becomes
mean `not_configured`, not our domain — the old fallback caused *every* send to fail
in the reseller's Resend with an opaque message. Now fall on the path that already existed and is already good.

8 of the 9 custody debts resolved; the 9th (`ai-budget-alarm`) was **reclassified** with
measured reason, and a new case locks the set **by name**, not by size.
Sabotagem: **1/1, 3/3, 1/1**. Gates: typecheck 0 · lint 0 · lint:channels 0 · test:unit
386 files / 4399 · test:shell 253 ✓ / 0 ✗ · build 0.

## Phase 5 — DELIVER (`71616d78` + `741c4ec8`): the tab, the slash and the first email

**Favicon.** `/favicon.ico` returned 404 (19,435 bytes, the entire `not-found.tsx`) — to us
and for every reseller. `app/icon.tsx` generates at runtime with `next/og`, zero new dependencies,
`force-dynamic` (without this, the build freezes the icon within the image, an invisible defect in dev,
in test and Vercel, and visible only on VPS). `/^\/icon$/` entered `PUBLIC_PATHS`, otherwise the
icon responded **307 to `/login`** — precisely for those who haven't entered yet.

**Browser bar was not whitelabel defect**, contrary to previous measurement
dizia: `cssDaMarca` only emits `--color-brand` and the accent family, **never `--color-bg`**. O
real defect was **duplication** of the two hexes in three files. Proven by behavior:
with `accent_hex='#f2c94c'`, the icon became **V over `#6e5c28`** (the derived accent) and the
`theme-color` **hasn't** changed.

**Access emails.** `hostgator-setup-kit/brand-emails.sh` upload subject and body via
Management API. The measurement that unlocked the decision: the `PATCH /config/auth` with
`mailer_templates_*` **is accepted and persists without custom SMTP**. Rig find: **project
paused responds 400 "Project is paused."** — failure mode a script relying on 2xx
would report as success, and therefore the script **rereads** what it recorded.

Sabotagem: **eight, zero divergence**. Gates: typecheck 0 · lint 0 · lint:channels 0 ·
test:unit **389 files / 4426** · test:shell **265 ✓ / 0 ✗** · build 0 with dynamic `/icon`.

## Phase 6 — DELIVER (this session): documentation stops lying

- **`docs/white-label.md` rewritten.** His two most quoted sentences were later false
  of this epic ("colors, fonts and theme are not configurable" and "branding is by installation, not
  per organization"). They entered: the two screens, the bench above `.env`, the emails (access,
  invitation, LGPD, support), and its own section explaining why **LGPD's PDF does not lead to
  dealer brand**. What **still** is not configurable now comes with the reason
  measured: domain per organization (no column in the schema, host-based dispatch in `proxy.ts:27` is
  a declared NOOP, and Edge has no database), font (`next/font` resolves at build time and the image is
  pre-built), theme and logo by organization.
- **Live map** `docs/architecture/white-label.architecture.json` — 37 pieces, 54 edges, 6
  tracks, with the **PDF declared OFF the brand** and a case on the gate that reproaches anyone who connects it to the
  resolver. Two lines entered `docs/architecture/README.md` (the brand and the
  `indice-de-atrito`, which was missing). The **three** "re-render with archify" instructions —
  `sistema-vivo.md` ×2 and the skill — have been fixed: archify 2.11.0 refuses the format.
- **New journey** at `docs/testing/user-journey-map.md`, with the missing persona (the
  dealer) and 8 cases. TOTP **no longer has two biographies**.
- **New turnstile** `tests/unit/audit-listas-nao-divergem-mais.test.ts` — born green,
  freezes the 120 divergences and rejects addition.
- **Corrected CI numbers** in four files (see below).

## Living System Checklist — private label (the entire epic)

Ruler: `docs/doctrine/living-system.md`. An answer that does not name a concrete artifact is not valid.

| # | Question | Answer, with the artifact |
|---|---|---|
| 1 | **Who feeds me?** | `hostgator-setup-kit/install.sh:1365-1379` writes the mark to `.env` → `sementeDoAmbiente()` (`lib/branding/installation.ts`) sows `public.platform_branding` on the first reading. And the human hand, through two screens: `app/admin/(protected)/marca/_form.tsx` (installation) and `app/app/settings/marca/_form.tsx` (organization) |
| 2 | **Who do I feed?** | `app/layout.tsx` (`<EstiloDaMarca/>` + `generateMetadata`), `app/app/layout.tsx` (`<EstiloDaMarcaDaOrganizacao/>`), `app/icon.tsx`, and via `marcaDaSaida()`: `lib/email/templates/invite.ts`, `lib/lgpd/email-delivery.ts`, `lib/lgpd/sla-alarm.ts`, `app/actions/auth/enrollMfa.ts` (`issuer`), `lib/email/resend.ts` (sender name). Out of process: `hostgator-setup-kit/brand-emails.sh` → GoTrue |
| 3 | **What activity/log do I output?** | `audit("platform_branding.updated")` in `app/actions/settings/updateBranding.ts:123` and `audit("org.branding_updated")` in `app/actions/settings/updateOrganizationBranding.ts:155` — both in `api_audit_log`, and **both present in both code lists** (`lib/audit/actions.ts` and `components/admin/audit/action-codes.ts`). Plus `registrarEstadoDaMarca()`, which writes `fallback_at`/`fallback_reason` to the table itself, and `logger.warn` structured when the color is declined. **There is no `event_log` on purpose:** no handler would consume the type (anti-pattern #3 — event without consumer) |
| 4 | **Where do I appear on screen?** | `/admin/marca` (recorded value + `TiraDeTons` with the derived tones + the gradient state in Portuguese), `/app/settings/marca`, `/admin/audit` (the two actions), the browser tab (title + icon), the sidebar and the body of each email |
| 5 | **Which door do you arrive at?** | `lib/navigation/registry.ts:453` — `/app/settings/marca`, Settings group, `sidebar:false` (switching the brand is a one-time task; the hub and ⌘K ensure discovery). Watched by `tests/unit/navegacao-completude.test.ts`. `/admin/marca` is from platform admin and is excluded from this scan by construction |
| 6 | **Anti-death mechanism?** | Three, and none are promises: (a) rejected color **does not erase the layer below** — `resolverMarca()` continues down to the product pattern; (b) `marcaDaInstalacao()` and `marcaDaSaida()` **never throw** (a throw at `app/layout.tsx` is 500 on all screens; a throw at LGPD's email is a failure to comply with the legal deadline); (c) missing table (`42P01`) degrades to `.env` with warning, which is the state of a clone that has not yet applied the migration |
| 7 | **WHERE CAN I SET IT UP?** | **See:** `/admin/marca` shows the current value, where it came from (bank, `.env` or default) and **why** it was declined, if it was. **Change:** the form on the same screen — and `/app/settings/marca` for the organization. **Missing:** falls within the product standard with `fallback_reason` written, never a silent `return` |
| 8 | **AI↔human continuity?** | **N/A justified.** The brand does not participate in handoffs: it is a presentation configuration, not a demand for service. No agent shift reads or writes tag |
| 9 | **What is my RETURN LOOP?** (invariant 7) | When the operator's color **doesn't paint, the system doesn't stay silent: `app/layout.tsx` calls `registrarEstadoDaMarca(motivo)`, which writes `fallback_at` + `fallback_reason` **back** to `platform_branding`; `/admin/marca` reads and shows; and the structured log names the token and the refused form. It's what distinguishes "the product took its color" from "the feature was never installed" — and it's the only reason this is **column**, not `logger.warn` |
| 10 | **Did I update the live map?** | `docs/architecture/white-label.architecture.json` (37 pieces / 54 edges), line at `docs/architecture/README.md`, and specific case at `tests/unit/mapas-de-arquitetura.test.ts` charging **≥2 edges** of 8 named pieces. **No re-rendering:** archify 2.11.0 refuses `architecture` format — statement to the contrary has been fixed in three places |

## Corrected CI numbers (2026-08-14 @ `741c4ec8`)

| Where | It said | Measured |
|---|---|---|
| `CLAUDE.md` (2 points) | "37 of 39 specs"; "All **four**"; `imagens-ok` "not yet mandatory" | **45 of 46**; **five**; `imagens-ok` **is** mandatory |
| `AGENTS.md` (4 points) | "the three are checks"; "28 of 32"; "it is not mandatory yet"; 221 units / 67 invariants / 32 specs | **five**; **45 of 46**; **required since 2026-08-08**; **257** / **102** / **46** |
| `docs/harness-audit.md` | "4 of 32 specs outside CI, non-mandatory" | **1 of 46**, mandatory |
| `docs/current-state.md` (3 points) | "28 of 32"; "e2e is not required"; "`imagens-ok` is not yet in the protection branch" | **45 of 46**; mandatory; `imagens-ok` entered |

Comandos: `ls tests/e2e/*.spec.ts | wc -l` → 46 · parse of `e2e.yml` lists → 45 run, 1
at `FORA_DO_CI` (`vps-fresh-onboarding`), sum == disk · `gh api …/branches/main/protection
--jq '.required_status_checks.contexts|join(", ")'` → `verify, build-and-size, invariants,
e2e, imagens-ok`.

## Declared debt — after the epic

| # | Debt | Condition to leave |
|---|---|---|
| D1 | Mark on **AI budget alarm** (`fase: 7` on guard) | **Condition rewritten on 2026-08-15** — the previous one pointed to `runBudgetChecker()`, a function that no longer exists: `workers/ai-budget-checker.cron.ts` was deleted in the budget ceiling epic (0159/0160) because it never had a scheduler. After that `lib/email/templates/ai-budget-alarm.tsx` was **without any callers**. Exits when the alarm actually starts cron (route at `app/api/v1/cron/` + line at `docker/scheduler/entrypoint.sh` + a caller) **or** when the template is deleted together. Canonical wording in `tests/unit/branding.test.ts` (entry `lib/email/templates/ai-budget-alarm.tsx`) and in `docs/architecture/white-label.architecture.json` — all three describe the SAME debt and now say the same thing. Today the effect of fixing continues to be **zero observable** |
| D2 | `white-label.md` in **EN/ES** | A gate that rejects outdated translation. Without it, three copies differ in the first subsequent repair, and the wrong commercial guide in English is worse than missing |
| D3 | **Logo upload** (out of epic) and **font/theme** by tenant | Logo: bucket + policies + 512 KB ceiling + delete-on-replace, with the client's Supabase quota measured. Font/theme: would require `Font.register` and the file inside the image — `next/font` resolves in build |
| ~~D4~~ | ~~The 120 disagreements between `lib/audit/actions.ts` and the panel~~ | **SOLVED** in `33ce8612`: the panel list now **derives** from the union and `action-codes.ts` was deleted. Diverging was no longer possible, so the ratchet that froze the 120 was turned off together — the gate that guards non-existent class is noise. The panel filter went from 89 to 209 codes |
| ~~D5~~ | ~~`docs/design-system/screen-flow/03-screen-inventory.md` — section M says "15 screens" and has **17** lines~~ | **RESOLVED** on 2026-08-14, `214f47f0`. Going through the entire inventory found more than the debt said: **9 of the doc's 10 totals were wrong**, not one (C said 3/had 2; G said 10/had 11; M said 15/had 17; opening "~70", Summary "~74", P0 "~32", P1 "~30", P2 "~12", realtime "~22" — versus 94 lines, 41, 46, 6 and 27). `/admin/marca` became the line #90 and the total was 95. The doc gained the "Reconciliation with the disk" section (42 planned and unbuilt routes, 42 pages built outside the plan, 3 that exist without `page.tsx`), the instrument `scripts/screen-inventory.ts` and the gate `tests/unit/inventario-de-telas.test.ts` |
| D6 | `marca-emails.sh` does not reach those who installed it by pasting the 4 credentials **without** `SUPABASE_ACCESS_TOKEN` | A way for the operator to authorize the Management API after installation, without saving the master key in the client's `.env` |
| ~~D7~~ | ~~`fallback_at` is **unreachable by the UI** — the bank CHECK blocks the corrupted hex before~~ ~~Only appears for those who edit the bank by hand or come from a clone with a legacy value~~ | **IT WAS NOT DEBT, AND THE WRITTEN REASON WAS WRONG** (measured 2026-08-14, `214f47f0`). The two outputs that the sentence listed do not exist: *editing the bank by hand* is blocked by the CHECK itself that it mentions (the constraint entered `create table` of 0155, not later), and *clone with legacy value* is impossible for the same reason — the column never existed without it. The path that **works** was left out: `.env`. `lib/env.ts:201` is `z.string().optional().default("")`, no format; `APP_ACCENT_HEX=verde` lights up `semente_invalida`. Now it's test case (`tests/unit/branding-fallback-reachable.test.ts`, 5 cases), not debt |
| D8 | Proof of **dealer branded end-to-end fresh install** | Same gap as `vps-fresh-onboarding`: no job proves the buyer's journey. That's where I'd bet the next brand defect |

## Exact next step

The epic is closed in code and documentation. What is missing is what only the owner does: **PR and merges into
`main`** — explicitly authorized by Rafael on 2026-08-13. When opening the PR, `e2e` runs through
first time `tests/e2e/branding-icon.spec.ts`; If she fails due to the environment, her place is
`FORA_DO_CI` **with the reason measured**, never a preventive exclusion.
---

## Allocation of continuation migrations (measure 2026-08-14 @ `11d87a11`)

Three work blocks claimed **0158** at the same time. Number collision
migration **doesn't** resolve "each one re-measures immediately": two constructors measure the same
minute and find the same free number. The allocation is central and is here.

| Number | Owner | Wave |
|---|---|---|
| **0158** | `logo_no_storage` — bucket + `logo_path` + RPC | 6 |
| **0159** | `selo_dos_emails_de_acesso` | 8 |

Measured across **all** local and remote refs (`git branch -a` × `git ls-tree`): largest
busy is **0157**. Recount before use.

**A migration was CUT:** the one that would exist just to change a `comment on table`.
Disproportionate price — file + appendix + MANIFEST + `test:db` required (~6 min
Docker) + consume a disputed number, in exchange for a string in `pg_description` that
no one reads the field. **The database comment is deliberately out of sync.** The same
false sentence is in a file that humans read — `hostgator-setup-kit/brand-emails.sh:105-109`,
that the next kit maintainer reads before touching `ACCENT` —, and fixing *this* costs
a row. To align the database comment, include the change in a migration
that exists for another reason.

### And the order in the appendix of `baseline.sql` — the circulating premise was false

"Anon scan block is last in file" is **false**: measured, **four blocks
come after her**. What guards you (`tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts`)
prohibits after the scan line are exactly two things: `create function` and
`grant … to … anon`.

Practical consequence: **0158 creates two functions**, so it is mandatory **before** the
scan — and the original plan called for pasting it "at the end of the file", which would have left
`pnpm test:unit` red on a test he never mentioned.

---

## Infrastructure incident (2026-08-14) — and what it blocks

The disk filled up in the middle of execution (**166 MB free, 100%**), with `.env.local`
temporarily moved to `/tmp` by a gate. The file was recovered intact
(4361 bytes). I cleaned **only what's mine** — 7.0 GB and 1.3 GB in `/tmp/claude-501` are
from **other sessions** and were not touched (possession is measured, not inferred by age).

Sequela: Docker's **daemon crashed** (`docker ps` hangs without returning) and Postgres
went down locally. While this lasts, it blocks:

- **screen test** of any wave (needs Supabase location),
- **`pnpm test:db`** (goes up `pgvector/pgvector:pg17` disposable),
- **`pnpm test:e2e`**.

**What is NOT blocked:** `typecheck`, `lint`, `lint:channels`, `test:unit`,
`build` and `test:shell` — which is where the waves keep running.

Record so as not to turn into an optimistic statement: **the waves whose proof on screen remained
pending are marked as such**, and proof pending below is **not** proof given.

---

## Continuation balance sheet (2026-08-14)

| Wave | Delivery | Status |
|---|---|---|
| 0 | Migration allocation + bad numbers | ✅ `f424cf9b` |
| 1 | e2e identity (dedicated user, precondition, gate) | ✅ `1860a747` + `66924aad` |
| 2 | The database logo reaches the screen | ✅ `7934e0d4` |
| 3 | `install.sh` asks and records the color | ✅ `25910ac6` |
| 5 | The panel's audit list **derives** from the union | ✅ `33ce8612` + `a685f721` |
| 6 | Upload de logo | ✅ `fea8483d` — **`test:db` pendente** |
| 9 | Screen inventory + `fallback_at` achievable | ✅ `c8fc877d` |
| 10 | `white-label` in EN/ES with seal | ✅ `590ed059` |
| **4** | **Brand e2e Specs** | ⛔ **not done** — see below |
| **7** | **AI Budget Alarm** | ⛔ **not done** — see below |
| **8** | **Seal of access emails** (migration 0159) | ⛔ **not done** — see below |

### Why weren't all three done — and it's not a lack of time

**Docker's daemon has been down** since the disk filled (`docker info`
hung >10 min without returning byte). This drops `test:db`, `e2e` and proves it on screen.

- **Wave 4 (specs e2e):** writing a spec that **never runs** is producing `expect()` that
doesn't execute — that's exactly what the plan cut in the case of `vps-fresh-onboarding`.
Writing them now just to "deliver" would be an act.
- **Wave 7 (budget alarm):** is the **HIGHEST RISK** of the entire plan, and by one
only reason: it **turns on** something now dead whose effect is to **deny service**. In a
installation where someone filled in `monthly_limit_cents` months ago — with the accountant
stuck at 0 — the first tick **throttles the organization's AI**, and the customer
finds out from an agent that WhatsApp has stopped responding. Build this **without
being able to prove it on the bench** would be recklessness, not speed.
- **Wave 8 (email stamp):** brings migration **0159**, and migration without `test:db`
it doesn't get messed up — it's the gate that exercises the `baseline.sql` that the self-hoster applies.

### What remains pending proof, nominally

- `tests/invariants/branding-logo.test.ts` — **written and never executed**.
- `install`/`update` from baseline **with 0158** — not proven.
- On-screen test of waves 2 and 6 (right in the sidebar, in `/login` logged out, and the exchange
between layers) — ready script in the wave 6 report.

**None of this is stated as done in any commit.** Proof pending below
it is proof done.

---

## Exact next step

With Docker back: `pnpm test:db`, the screen test of waves 2 and 6, and then the
waves 4, 7 and 8 — in that order, 7 with its own checkpoint due to the declared risk.

---

## Merge da `main` (2026-08-14) — `587a494d`

`main` made 39 commits while this branch existed, and some of them are
**own brand merged by another session**. Independent convergence is the case
where merge is most misleading: both sides did the same thing and git didn't
indicates no conflict.

### Three conflicts, and none of them accepted a choice of side

| Archive | `ours` would lose | `theirs` would lose | Resolution |
|---|---|---|---|
| `lib/audit/actions.ts` | the 8 new main codes | the derivation of wave 5 | **combined**: 209 + 8 = 217 |
| `components/admin/audit/action-codes.ts` | — | the deletion | **deletion maintained**, after checking the 8 |
| `.github/workflows/e2e.yml` | 2 main specs | `marca-logo.spec.ts` | **combined**, and rebalanced |

The order mattered: **I checked that the 8 main codes were already in the union BEFORE
to maintain the deletion**. In reverse order I would have deleted the file and discovered
the loss when the panel was 8 codes behind — which is exactly the defect
that wave 5 existed to kill, reintroduced by his fix.

### The fourth, which did not cause conflict

`app/api/v1/marca/logo/route.ts` called `mfaEmDivida(org.role, is_platform_admin)`.
Main changed the function to **no longer receive paper**: with two-way verification
steps now optional, consulting the policy before looking at the session would factor
**voluntary** be ignored — whoever activated it voluntarily would have the same
effect of not having activated. The new version is stricter: whoever HAS the proof factor,
always.

The two sides moved different files, so **there was no marker**. Who
caught was `typecheck` (TS2554 on lines 140 and 169). The sister
(`updateMarcaDaOrganizacao.ts`) had already been corrected by the merged session
in main; mine was left behind because **it was born later**, in wave 6. It's worth
register the asymmetry: the class was treated, and the new instance escaped because it was
new — not because it is different.

### Rebalancing of `e2e.yml`, and the number that was wrong

The division into `SPECS_PARTE_1`/`PARTE_2` exists because of the cap of 60 logins per
IP every 300s, shared by the entire suite. Measured before choosing:
**175 vs 132** login calls. As my spec has 13 and part 1 was the most
loaded, it went to **part 2**: it was **162 vs 145**.

⚠️ The number is **proxy** — regex over spec text, not runtime login.
It serves to balance; It doesn't promise that it won't burst.

The `CLAUDE.md` said **45 of 46**. Now there are **48 of 49** — and the cause of
rot was in the very recipe he ordered to use:

    grep -oE '[a-z0-9-]+\.spec\.ts' .github/workflows/e2e.yml | sort -u | wc -l

returns **49**, not 48, because it scans the entire file and counts **mentions in
comment** — including the list of those left out, documented below.
It counted who is **quoted**, not who is **invoked**, and was wrong **up**: who
If he followed the instructions he would publish an inflated number thinking he had double checked.
Replaced with one that reads only `SPECS_PARTE_*`, with sensitivity control
proven (48 → 49 → 48 when inserting and removing a ghost spec in a **copy**).

### Gates in this SHA

`typecheck` 0 · `lint` 0 errors · `lint:channels` 0 · `test:shell` 0 ·
`test:unit` **5 failures**, all at `lib/ai/dispatcher/rate-limit.test.ts`.

The 5 are **from the local disk, not from the merge**, and the measurement is this — just one variable:

| environment | result |
|---|---|
| with `.env.local` | 5 failed (timeout 15s each) |
| without `.env.local` | 5 passed |

`.env.local` is gitignored: **CI doesn't have it**. No commits from this branch touch
this test. It is a **inherited** DX defect: the suite tests the fallback in memory
*for when Redis is UNREACHABLE*, and who has a real `UPSTASH_*` in their
`.env.local` makes the code try the network and crash. In other words, the test only passes
for those who **didn't** configure Redis — in half the environments it measures the opposite
than the name says. **Registered, not fixed**: not scope of this branch.

### Precondition of `marca-logo.spec.ts` — checked, and I was wrong

I thought the spec assumed the owner was already promoted to `platform_admins` and would pass
**Hitchhiking** in the state left by `system-update.spec.ts`. This would break
CI, even more so after I moved mine to the other part.

I went to check: **she already calls** `seed-e2e-system-update.ts` inside
`loadCreds()`. My grep looked for `beforeAll|precondicao|garantir` and the spec does
this at the top of the module — **the blind spot was on the instrument, not on the spec**. A
precondition is guaranteed and is independent of the order between the parties.

The record remains because the wrong conclusion was the actionable one: I would have "fixed it"
a correct spec.

---

## CI as a test bench (2026-08-14, PR #252)

Docker on this machine will not start — the VM disk became corrupted (`EXT4-fs error:
Detected aborted journal`, `I/O error on dev vda1`), a consequence of the disk filling up
earlier. Fixing it requires a reset that erases containers and volumes belonging to other
sessions, so it was not done.

This seemed to block the four pending tests. **It does not:** the
`invariants` job (which runs `pnpm test:db`) and `e2e` run in CI, with Docker on the
runner. The PR became the testing environment — and `main` is protected because
both are **required** branch-protection checks.

### What the first real execution revealed

**`tests/invariants/branding-logo.test.ts`: 21 of 22 passed.** What failed was
the **empty-result guard** — the one that proves the other 21 do not pass
vacuously. It compared `p.oid::regprocedure::text` with a string literal; the output
cast omits `public.` when `public` is in `search_path`, so the count
was 0 in a database where the function exists.

The lesson lies in what the error implies: a failing empty-result guard **reads as "the schema
did not reach the database"**, and the natural next step is to change the migration — which was
correct. The counterevidence was the 21 cases in the same file that CALL the
functions and passed. The boring explanation ("the function isn't there") had to be
ruled out by measurement before I accepted the interesting one ("the test is wrong").

### What the skeptical review found before CI reached it

A reviewer checked `marca-logo.spec.ts` against the source of the installed Playwright 1.62.1
and found **confirmed** defects, three of them fatal:

| # | Defect | Why it goes unnoticed |
|---|---|---|
| 1 | tests (4) and (5) **never log in** | `page` is TEST scope fixture — each `test` has new context. The file comment stated "one login per role for the entire file" |
| 2 | restoration is a `test`, in serial mode | the comment said that `afterAll` "does not run when the spec overflows". **Measured: runs** — the following tests do not run. The worst mechanism was chosen for the failure mode that the comment itself names |
| 3 | `getByText(/SVG não é aceito/i)` | matches the static HELP text on the screen, which is always visible. Passes at t=0 without toast existing |
| 4 | `altura > 0` "try the download" | `h-7` fixed 28px by CSS: broken image measures the same. The assertion passes the exact scenario it claims to cover |

The first three would break CI; 4 is worse in one respect — it makes the spec **claim
to have proved** downloading from the bucket, the stated reason for using it
instead of `curl`.

### And my number, which was wrong both ways

I rebalanced `e2e.yml` by measuring "login load per party" with a regex that
counted the **word** login — comment, helper name, string. Actual: spec
does **3** logins, not 13. And per part: **63 vs 82**, not 162 vs 145 — the proxy
**inverted the sign**, and made me move the spec to the most loaded part
believing to do the opposite.

Worse: the criterion was irrelevant from the beginning. The workflow itself defines
`AUTH_RATE_LIMIT_LOGIN_IP: "1000"`, which turns off the ceiling on the CI. I optimized a
restriction that does not exist, with an instrument that pointed in the wrong direction.

What decides the position is **contamination**: the parts are steps of the same job,
same database, without a reset. The spec is now **last** in PARTE_2 — if the
restore fails, the residue reaches zero specs instead of 23.

⚠️ And the comment that explains this lives **outside** the `>-` block: inside it `#`
It's not a comment, it's content. Measured before committing — the variable was 23
for **205 tokens**, and each word would become an argument for `playwright test`.

### Wave 7: inherited risk was wrong in all three terms

It is at `docs/design/onda-7-budget-alarme.md`. Summary: the counter is not
stuck (trigger alive at `llm_calls` since 0095), no one needs to "fill in"
the limit (`DEFAULT 5000 NOT NULL`, every org has it), and it doesn't throttle anything (the three
`is_throttled` readers are dead). The first tick would read **"Paused"**
on the screen of almost every org while the agent responds normally.

The discovery that decides the design was not in the plan: `runBudgetReset()`
he was also dead and was the **sole writer** of `is_throttled: false`. Turn on the
checker without it would create permanent state that not even `update.sh` can undo. The risk
it was real — in another way, and worse.

**Outcome (2026-08-15):** both crons were DELETED
(`workers/ai-budget-checker.cron.ts`, `workers/ai-budget-reset.cron.ts`) in the budget
ceiling epic, and `is_throttled` was removed by migration 0159. Both
functions no longer exist; the paragraph above is diagnostic history, not the
current state on disk.

**Finding still active today, out of scope:** `assertBudget` (live enforcement) reads
`settings.llm.monthly_budget_cents`, which **has no UI**; the screen shows
`ai_budgets.monthly_limit_cents`, which no one applies. The budget screen
for the tenant is decorative — the user changes it and the code ignores it.

### Two pending items closed with evidence (2nd CI cycle, `e3f8d12a`)

| Pending | Before | Now |
|---|---|---|
| `tests/invariants/branding-logo.test.ts` | written, **never executed** | **executed and green**, 22 cases |
| baseline `install`/`update` with **0158** | unproven | **proved** — the job applies it with `ON_ERROR_STOP=1` and reapplies it |

`Test Files 104 passed (104)`, and all three branding files appear in the list
of executed files. I checked each file by name, not just the job total: "the job passed"
does not prove that my test ran.

The previous cycle revealed the defect, and this one confirms the fix — CI served
as the test bench that this machine could not be.

### #418 is a regression in THIS branch, not in production

The distinction matters, because "hydration mismatch in branding" sounds like something
already in customers' hands:

| | `PublicEnvScript` injects | server reads | result |
|---|---|---|---|
| `main` | `env.APP_NAME` / `env.APP_LOGO_URL` | `process.env` | **same source** — agree |
| this branch | **resolved** branding (database above `.env`) | `process.env` | **diverge → #418** |

`main` has the SAME asymmetry as `branding()` — server reads `process.env`,
client reads `window.__PUBLIC_ENV__` — and it still doesn't break, because there both
ends read `.env`. The divergence was born when wave 2 made the client see the
database: **it fixed half the boundary**. Half a crossing is worse than none —
without wave 2, the database logo would not appear; with it, the logo appears and breaks
hydration of the entire `/app` screen.

Two hypotheses fell through measurement before this one, and it is not worth reopening them:
`collapsed` comes from a cookie read on the server (`app/app/layout.tsx:122`), the same as
two sides; and `activeOrg` arrives as **server prop**
(`hooks/auth/AuthProvider.tsx:25-32`), without fetch on the client.

### Correction: what I said about `test:unit`'s 5 failures was wrong

I wrote, in the merge commit and in the body of the PR:

> "whoever has `UPSTASH_*` **for real** in `.env.local` makes the code try the network
> and exceed 15s"

**The `.env.local` of this worktree is a BYTE-IDENTICAL copy of `.env.example`, with
all values EMPTY.** There are no real `UPSTASH_*`. Measured:
`cmp -s .env.local .env.example` → identical; `UPSTASH_REDIS_REST_URL=` empty.

And the mechanism I invented doesn't hold up either: `lib/ai/dispatcher/rate-limit.ts:22`
does `if (!url || !token)` and falls into fallback — empty string is false, so the
code would **not** attempt the network.

What remains measured, and that's all:

| environment | result |
|---|---|
| with `.env.local` | failure |
| without `.env.local` | passes |

The **mechanism** is left as **NOT MEASURED**. The remaining clue came from another
measurement: `.env.local` with empty values drops dozens of test files
unless you export `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
and `SUPABASE_SERVICE_ROLE_KEY` — because the setup placeholders use `??=`, which
**does not** override empty string (only `undefined`). With the three exported — the
CI condition — the suite is at **1 failure / 4693 pass**, and the only one is
`messages-handler-canal-intermediado`, isolated by the same experiment from a
variable (with file: 1 fail; without: 11 pass).

The mistake here was not making a wrong guess — it was **publishing the guess as
measurement**. The phrase said "for real", which is a statement about the content of a
file that I had not opened. One `cmp` was enough.

### ⚠️ e2e does NOT prove the #418 fix — and I almost credited it

Count of `Minified React error` in the logs of the three cycles:

| cycle | `marca-logo` is | `branding()` repair | occurrences |
|---|---|---|---|
| 1 | at the TOP of part 2 | no | **14** |
| 3 | at the END of part 2 | **no** | **0** |
| 4 | at the END of part 2 | yes | **0** |

The error disappeared in cycle **3**, one cycle BEFORE the fix existed. What
eliminated it was the **reordering**: with the spec last, no screen runs with the installation
logo saved, and without a logo in the test environment, both ends read the same thing —
mismatch cannot happen.

If I had only looked at cycle 4, the natural reading would be "I fixed it and CI
confirms it." That would be wrong. Today's green comes from the order of the specs, not the
fix — and ordering is fragile protection: the spec only has to fail midway again
for the logo to remain saved.

**What supports the repair, then:** sabotage (return to `branding()` leaves 8
red assertions), the SSR-vs-client equality of the rendered HTML, and the
`next build`. This is proof of MECHANISM. A behavior test — "the 7 screens no longer
report #418 with a saved logo" — **does not exist**, and will only exist when a
spec exercises an `/app` screen with an installation logo in the test environment.

This is a declared debt, not a forgotten debt: the missing case is
"navigate to `/app/ai/*` after uploading the installation logo and check the console".

### Retraction #2 about #418 — and now with the measured mechanism

I noted above that React #418 disappeared "because of the reordering, not the
repair." **It was also wrong.** The reordering never had any effect:

> **Playwright sorts files by PATH, not the order in which they are
> passed on the command line.**

Measured in run 31838253496: `marca-logo.spec.ts` was written LAST in
`SPECS_PARTE_2` and executed in **15th of 23**. One's own line of progress
run shows 14 tests completing after it:

    ···F°°···············

So what eliminated #418 was **`test.afterAll`** that the review added:
it clears BOTH branding layers, and the next 14 specs stopped seeing saved
branding. The hydration fix still lacks behavioral proof — that has not
changed — but the credit now goes to the right mechanism.

**The error that is repeated here is not the bad proxy.** It was:

1. measure with a regex that counted the word "login" → wrong number;
2. be corrected, re-measure with another instrument → correct number;
3. move the spec based on it **without ever asking whether moving the spec does
   anything**.

Steps 1 and 2 are about accuracy. Step 3 is the real failure: I refined the
measurement of a quantity that had no effect on the world. The comment on
`e2e.yml` stated "it's the last one on purpose" — a sentence about behavior
of Playwright that I never measured, written with the same confidence as those I had
measured.

### Case (4): nothing was erased, and the instrument couldn't say what it saw

The red one said "refusal erased the logo — the recording was not atomic." It is
**impossible by construction**: refusal by bytes leaves the route with 415 in
`route.ts:399-406`, thirteen lines before the first database read and twenty
before the first touch on the storage.

What actually happened, by chain of elimination — each link measured:

| # | Fact | How do you know |
|---|---|---|
| to | BOTH `logo_path` were still recorded ~6s later | `afterAll` clicked "Remove" on both layers and received 200 on both; the button only exists when the layer HAS logo |
| b | `marcaDaInstalacao()` never degraded | zero occurrences of the warning in the run log, and the probe is alive |
| c | `collapsed` was `false` | cookie does not exist in new context |
| d | with a truthy `logo`, the shell ALWAYS renders `<img>` | `Sidebar.tsx:65,75-76` |
| and | there was no server exception in the window | the two `⨯` in the log are from other times |

From (a)+(b)+(c)+(d): any render of `/app` would have produced `aside img`. Therefore,
**the DOM measured was not the app's shell** — it was a redirect or shell change. Which
of them, **NOT MEASURED**.

And it couldn't be measured, for a configuration detail that's worth more than this
case: `playwright.config.ts` had `trace: "on-first-retry"` with `retries: 0`.
Both lines are right in isolation and together they mean **trace never
recorded**. The only artifact from the run was a `error-context.md` who photographed the
`afterAll` page, not the one that failed.

**Suspect #1, unmeasured and out of scope:** `lib/auth/server.ts:34-38`
discards the `supabase.auth.getUser()` error. Any transient fault against
GoTrue becomes "not logged in" → `redirect("/login")` silent — and `/login`
put the logo on `<div>`, not `<aside>`. The SAME function handles this correctly
sixty lines below, with the comment "degrading permission in silence is the
worst possible outcome". It is the doctrine "fail closed in action, **open in
information**" wound in the first of the three points.

**Sample n=2, with opposite results:** in the previous run (`b804e207`) case (4)
PASSED and the one who failed was (5); between the two SHAs there is a single commit, and it
it only touches documentation. Same binary, different red. Call
"deterministic" or "flake" with this sample would be stating without measuring — what
What's missing is the trace, and that's what this commit produces.
