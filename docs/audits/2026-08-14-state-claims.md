# Audit — status assertions in documentation

**Date:** 2026-08-14 · **Measured against:** `origin/main` @ `840917ed`

**Method:** 11 agents in parallel, one per document group, each extracting the entire
phrase stating how the world *is* and measuring it against the source with an actual command.
Then two adversarial passes: one trying to overturn the "TRUE" verdicts, another
hunting what no one looked at.

**Result:** 393 statements measured · 166 confirmed · 227 with problems ·
4 "TRUE" verdicts overturned · 19 found in documents not covered.

---

## How to use this document

**Each finding comes with the command that measures it. It is the command that counts, not the verdict.** This
report is a photograph from 2026-08-14 and ages exactly like what it criticizes —
whoever is going to treat a finding **runs the command again** before trusting the line.

Sorting is **by document type**, not by severity:

| Type | What to do |
|---|---|
| **Authority** — doctrine, ADR, runbooks, `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, READMEs | To repair. And where the statement can become a **command**, change instead of correcting: corrected number ages again, `rode isto para saber` does not age. |
| **Portrait** — `docs/current-state.md`, `docs/harness-audit.md` | **Do not correct the counts.** Stamp the SHA and date against which the numbers match at the top, and stop keeping. Honestly dated document never lies; document updated once back to lie. |
| **Registration** — `CHANGELOG.md` | Each section describes a version and is historical in nature. You only correct what you say about **that** version and it is false. |
| **Planning** — `docs/stories/`, `docs/handoffs/`, `docs/specs/` | Leave it as it is. Historical record can point to what never existed; the 385 dead pointers from the repo live there, and the gate deletes them on purpose. |

The `tests/unit/documentacao-aponta-para-o-que-existe.test.ts` gate prevents recurrence
of the two worst forms (dead pointer and surviving pending note) in the documents
of authority. The rest is debt that decays on its own if no one feeds it.

---


# AUTORIDADE — 152 achados


## `AGENTS.md` — 22

### L24 · FALSA · gravidade alta · sobre-o-codigo

> WAHA Plus (engine NOWEB)

**Measures with:**

```bash
sed -n '110,152p' docker-compose.prod.yml
```

**Deu:**

```
image: ${WAHA_IMAGE:-devlikeapro/waha:latest-2026.7.2}
# Core grátis por padrão; troque para devlikeapro/waha-plus via WAHA_IMAGE se
# precisar de multi-número/retry/S3 (licença paga).
WHATSAPP_DEFAULT_ENGINE: ${WHATSAPP_DEFAULT_ENGINE:-NOWEB}
```

**Suggestion:** WAHA (engine NOWEB; `docker-compose.prod.yml` delivers **Core** by default — `devlikeapro/waha`. Plus is opt-in for `WAHA_IMAGE=devlikeapro/waha-plus`, and is what enables multi-number/retry/S3). Check it out: `grep -n 'WAHA_IMAGE' docker-compose.prod.yml`.

**Test becomes:** tests/unit: the default of WAHA_IMAGE in docker-compose.prod.yml and the word used in AGENTS.md/CLAUDE.md agree (Core vs Plus)

### L26 · FALSA · gravidade alta · pendencia

> job `ci` runs 22, but `perf` still builds at 20 — divergence with `engines`, registered as a bug

**Measures with:**

```bash
grep -rn "node-version" .github/workflows/
```

**Deu:**

```
.github/workflows/perf.yml:22:          node-version: 22
.github/workflows/ci.yml:19:          node-version: 22
.github/workflows/ci.yml:69:          node-version: 22
.github/workflows/e2e.yml:164:          node-version: 22

(perf.yml traz o comentário: "# 22 como o job `ci` e o `.nvmrc`. Buildar numa versão que o `engines` (>=22) não suporta esconde quebra ou inventa falha.")
```

**Suggestion:** Runtime: **Node ≥22** (`.nvmrc` = 22; all CI jobs fix the same version). Check it out: `grep -rn 'node-version' .github/workflows/`.

**Becomes test:** tests/unit: all `node-version:` in .github/workflows/ is equal to the contents of .nvmrc

### L28 · FALSA · gravidade alta · data-versao

> Product version: **1.0.0** (`CHANGELOG.md`, SemVer — change that affects anyone running VPS).

**Measures with:**

```bash
grep -nE '^## \[' CHANGELOG.md | head -6 ; git tag --list | tail -6 ; node -e "console.log(require('./package.json').version)"
```

**Deu:**

```
9:## [Não lançado]
11:## [1.3.0] — 2026-08-13
72:## [1.2.1] — 2026-08-12
117:## [1.2.0] — 2026-08-11
258:## [1.1.0] — 2026-07-30
280:## [1.0.0] — 2026-07-27

tags: v1.0.0 v1.1.0 v1.1.1-jmpo.1 v1.2.0 v1.2.1 v1.3.0
package.json version: 0.1.0
```

**Suggestion:** Product version: the latest **released** is the top of `CHANGELOG.md` (`grep -m2 -E '^## \[' CHANGELOG.md`) and has the corresponding git tag (`git tag --list 'v*' | tail -1`). SemVer — change that affects those who run VPS. (`package.json` follows `0.1.0` and is **not** the source of the product version.)

**Becomes test:** tests/unit: the top version of CHANGELOG.md has a corresponding git tag `v<versão>`

### L34 · FALSA · gravidade media · contagem

> 166 route handlers REST (versionado por path) — 169 contando `app/api/**`

**Measures with:**

```bash
git ls-files 'app/api/v1/**/route.ts' | wc -l ; git ls-files 'app/api/**/route.ts' | wc -l ; git ls-tree -r 741c4ec8 --name-only | grep -cE '^app/api/v1/.*/route\.ts$'
```

**Deu:**

```
201
203
(no SHA 741c4ec8 que o doc cita noutro bloco: 200)
```

**Suggestion:** versioned REST route handlers per path — count with `git ls-files 'app/api/v1/**/route.ts' | wc -l` (and `git ls-files 'app/api/**/route.ts' | wc -l` for the total of `app/api/**`).

### L54 · FRAGIL · gravidade baixa · sobre-o-codigo

> pnpm test:unit # vitest — EXCLUDES tests/invariants and tests/e2e

**Measures with:**

```bash
sed -n '25,33p' vitest.config.ts
```

**Deu:**

```
exclude: [
  "**/node_modules/**", ".next", "dist", ".claude/**",
  "tests/e2e/**", "tests/invariants/**", "tests/journeys/**",
]
```

**Suggestion:** pnpm test:unit # vitest — EXCLUDES tests/invariants, tests/e2e and tests/journeys (live list in `vitest.config.ts → exclude`)

### L57 · FALSA · gravidade media · sobre-o-codigo

> pnpm gov:verify # typecheck + lint + test:unit ← current single check

**Measures with:**

```bash
node -e "console.log(require('./package.json').scripts['gov:verify'])"
```

**Deu:**

```
pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit
```

**Suggestion:** pnpm gov:verify # typecheck + lint + lint:channels + test:unit ← current single check # (check the actual thread: `node -e \"console.log(require('./package.json').scripts['gov:verify'])\"`)

**Test becomes:** tests/unit: the list of steps described in AGENTS.md/CLAUDE.md for `gov:verify` matches the script in package.json

### L64 · FALSA · gravidade alta · sobre-o-codigo

> `.github/workflows/ci.yml`: `verify` = typecheck + lint + test:unit

**Measures with:**

```bash
sed -n '9,58p' .github/workflows/ci.yml
```

**Deu:**

```
Steps do job `verify`: Typecheck (pnpm typecheck) · Lint (pnpm lint) · Channel provider leak (pnpm lint:channels) · Unit tests (pnpm test:unit) · Kit self-host (bash) (pnpm test:shell) — cinco passos, não três.
```

**Suggestion:** `.github/workflows/ci.yml`: `verify` = typecheck + lint + lint:channels + test:unit + test:shell (**five** steps — `pnpm lint` alone does not cover `lint:channels` nor the self-host kit). Recheck with `awk '/^  verify:/,/^  invariants:/' .github/workflows/ci.yml | grep -A1 'name:'`.

**Becomes test:** tests/unit: the steps `run:` of the verify job of ci.yml are all mentioned in the CI block of AGENTS.md

### L67 · FALSA · gravidade alta · contagem

> runs **45 out of 46 specs** Playwright against a real local Supabase

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l ; awk '/^      SPECS_PARTE_1:/{f=1;next} /^      SPECS_PARTE_2:/{f=0} f' .github/workflows/e2e.yml | grep -coE '[a-z0-9-]+\.spec\.ts' ; awk '/^      SPECS_PARTE_2:/{f=1;next} /^      # Cada item aqui/{f=0} f' .github/workflows/e2e.yml | grep -coE '[a-z0-9-]+\.spec\.ts'
```

**Deu:**

```
disco = 48
SPECS_PARTE_1 = 25
SPECS_PARTE_2 = 22
FORA_DO_CI = 1
rodam = 47, soma = 48 (bate com o disco)
```

**Suggestion:** runs **all specs Playwright except those declared in `FORA_DO_CI`** against a real Supabase location with `baseline.sql` applied. The number is not written here on purpose — it has already rotted four times. Measure: `ls tests/e2e/*.spec.ts | wc -l` (disk) and `echo $SPECS_PARTE_1 $SPECS_PARTE_2 | wc -w` in the `.github/workflows/e2e.yml` lists.

**Test becomes:** tests/unit: SPECS_PARTE_1 + SPECS_PARTE_2 + FORA_DO_CI == ls tests/e2e/*.spec.ts (the repo already has tests/unit/e2e-cobertura-completa.test.ts for the sum; the gate on the NUMBER mentioned in the docs is missing)

### L69 · FRAGILE · medium severity · active-obligatory

> **Checking is mandatory since 2026-08-08.**

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' ; sed -n '10,17p' .github/workflows/e2e.yml
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok

(mas o cabeçalho do PRÓPRIO e2e.yml ainda afirma o contrário: "# NÃO-BLOQUEANTE por ausência, não por mordaça: `e2e` não está na lista de checks obrigatórios da branch protection, então falhar aqui não segura merge.")
```

**Suggestion:** Check is mandatory — confirm before quoting: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'`. (The go-live date is not auditable by the repo; and the `.github/workflows/e2e.yml` header still says that `e2e` is NOT required — that comment is rotten and contradicts branch protection.)

**Becomes a test:** tests/unit: no comments in .github/workflows/ states that a check is outside the mandatory checks without matching the branch protection list (or, more simply: the text 'not in the list of mandatory checks' does not appear in e2e.yml)

### L114 · FALSA · gravidade media · contagem

> **`lib/supabase/admin.ts`** — service role **bypassa RLS**. 89 rotas o usam

**Measures with:**

```bash
grep -rl "createAdminClient" app/api --include='route.ts' | wc -l ; git ls-files 'app/api/**/route.ts' | wc -l
```

**Deu:**

```
119
203
```

**Suggestion:** **`lib/supabase/admin.ts`** — service role **bypasses RLS**. Most `app/api/**` handlers use it (recount: `grep -rl createAdminClient app/api --include=route.ts | wc -l` versus `git ls-files 'app/api/**/route.ts' | wc -l`); every query needs to filter `organization_id` manually, resolved from a trusted source (cookie/JWT/webhook secret/path token), **never from the body**.

### L130 · FALSA · gravidade baixa · contagem

> `lib/database.types.ts` (6.1k lines — generated from schema Supabase)

**Measures with:**

```bash
wc -l < lib/database.types.ts
```

**Deu:**

```
7023
```

**Suggestion:** `lib/database.types.ts` (generated from schema Supabase — `wc -l lib/database.types.ts` if you want today's size)

### L131 · FRAGIL · gravidade baixa · ponteiro

> `graphify-out/` (knowledge graph; regenerated by `/graphify .`)

**Measures with:**

```bash
test -d graphify-out && echo existe || echo ausente ; grep -n graphify .gitignore
```

**Deu:**

```
ausente
100:# graphify (análise local de knowledge graph)
101:graphify-out/
```

**Suggestion:** `graphify-out/` (local knowledge graph; ignored by git and **missing in a fresh clone** — only exists after running `/graphify .`)

### L153 · FRAGIL · gravidade media · contagem

> **257** unit test files in `tests/unit/` ... Repo has **491** `*.test.ts(x)` files in total

**Measures with:**

```bash
git ls-files 'tests/unit/*.test.ts' 'tests/unit/*.test.tsx' | wc -l ; git ls-files '*.test.ts' '*.test.tsx' | wc -l ; git ls-tree -r 741c4ec8 --name-only | grep -cE '^tests/unit/.*\.test\.tsx?$' ; git rev-list --count 741c4ec8..HEAD
```

**Deu:**

```
HEAD (840917ed): 264 e 511
741c4ec8 (o SHA declarado): 257 e 491
commits desde o SHA declarado: 45
```

**Suggestion:** Unit test files in `tests/unit/` and the entire repo — **count, don't quote**: `git ls-files 'tests/unit/*.test.ts' 'tests/unit/*.test.tsx' | wc -l` and `git ls-files '*.test.ts' '*.test.tsx' | wc -l`. The difference lives in the code, outside of `tests/`, and also runs in `test:unit`.

### L154 · FRAGIL · gravidade baixa · contagem

> **102** bank invariant files at `tests/invariants/`

**Measures with:**

```bash
git ls-files 'tests/invariants/*.test.ts' | wc -l ; git ls-tree -r 741c4ec8 --name-only | grep -cE '^tests/invariants/.*\.test\.ts$'
```

**Deu:**

```
HEAD: 103
741c4ec8: 102
```

**Suggestion:** Bank invariant files in `tests/invariants/` (`git ls-files 'tests/invariants/*.test.ts' | wc -l`) — RLS/cross-tenant isolation, RBAC, governance (G1–G6). Excluded from `test:unit` on purpose; run via `pnpm test:db` **and in the CI job `invariants`**.

### L157 · FALSA · gravidade alta · contagem

> **46** specs Playwright on `tests/e2e/` (`ls tests/e2e/*.spec.ts | wc -l`). **45 run on CI**

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l ; awk '/^      FORA_DO_CI:/{f=1;next} /^    steps:/{f=0} f' .github/workflows/e2e.yml | grep -oE '[a-z0-9-]+\.spec\.ts'
```

**Deu:**

```
48 no disco; 47 nas listas de execução; FORA_DO_CI = vps-fresh-onboarding.spec.ts (1)
```

**Suggestion:** Specs Playwright in `tests/e2e/` — **recount before quoting** (`ls tests/e2e/*.spec.ts | wc -l`), and how much of this runs on the CI comes from `echo $SPECS_PARTE_1 $SPECS_PARTE_2 | wc -w` in `.github/workflows/e2e.yml` (**mandatory check**). The only one outside is declared at `FORA_DO_CI` — today `vps-fresh-onboarding`, due to dependence on external service (WAHA/Redis/Resend/Nuvemshop).

**Test turns:** tests/unit: no literal number of e2e specs survive AGENTS.md/CLAUDE.md without crashing `ls tests/e2e/*.spec.ts | wc -l`

### L159 · FRAGIL · gravidade media · ponteiro

> Ver issue #63.

**Measures with:**

```bash
gh issue view 63 --repo melgarafael/DeskcommCRM --json number,title,state
```

**Deu:**

```
{"number":63,"state":"CLOSED","title":"E2E: 3 das 33 specs fora do CI (inclui a vps-fresh-onboarding, P0) + e2e ainda não é gate"}
```

**Suggestion:** The deletion and the measured reason live in the block `FORA_DO_CI` of `.github/workflows/e2e.yml` — the issue #63, which originated the discussion, is **closed** and its title describes a state that is no longer valid ("3 of 33 specs", "e2e is not yet a gate").

### L161 · FRAGIL · gravidade media · data-versao

> ## Known limitations (state as of 2026-07-29, against `origin/main` @789dfa6)

**Measures with:**

```bash
git log --oneline -1 789dfa6 ; git rev-list --count 789dfa6..HEAD
```

**Deu:**

```
789dfa6f fix(audit): nenhuma acao via MCP era auditada, e o silencio escondia isso
(o cabeçalho declara 2026-07-29, mas o próprio bloco traz uma correção datada de 2026-08-14 na linha 166 — o SHA declarado não descreve o conteúdo do bloco)
```

**Suggestion:** ## Known limitations > Each item below carries the command that measures it. An unmanaged item is suspected of being rotten — measure before re-patching. The rule of dating the entire block in a SHA was abandoned: items aged at different rates and the header began to lie across all of them.

### L163 · FALSA · gravidade media · contagem

> **1 of the 46 E2E specs remains outside the CI** (`vps-fresh-onboarding`), and `e2e` **is** mandatory check since 2026-08-08

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l ; gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
48
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** **Exactly 1 E2E spec remains outside the CI** (`vps-fresh-onboarding` — the live list is `FORA_DO_CI` in `.github/workflows/e2e.yml`), and the `e2e` **is** mandatory check. In other words: a PR that breaks `e2e` does not enter — but the journey of fresh installation, which is the product that is sold, continues without a gate. If you messed with it, the proof is yours.

### L168 · FALSA · gravidade alta · pendencia

> Rate limit HTTP exists in **2** points of the code (capture webhook and AI dispatcher); login, signup, invitation acceptance, crons and MCP are missing. There is no account lockout at login.

**Measures with:**

```bash
grep -rn 'auth/rate-limit' app/ lib/ proxy.ts --include='*.ts' --include='*.tsx' | grep -v '\.test\.' ; grep -n 'contaBloqueadaPorFalhas\|registrarFalhaDeLogin' app/actions/auth/signInWithPassword.ts ; sed -n '136,142p' lib/auth/rate-limit.ts
```

**Deu:**

```
app/team/accept-invite/[token]/page.tsx:14:import { authRateLimited, AUTH_LIMITS }
app/actions/auth/signUp.ts:14:import { authRateLimited, AUTH_LIMITS }
app/actions/auth/requestPasswordReset.ts:8:import { authRateLimited, AUTH_LIMITS }
app/actions/auth/signInWithPassword.ts:13: contaBloqueadaPorFalhas / 14: registrarFalhaDeLogin / 58: (await authRateLimited("login", null, AUTH_LIMITS.login)) || (await contaBloqueadaPorFalhas(...)) / 78: await registrarFalhaDeLogin(...)

AUTH_LIMITS = { login: {ip: loginIpLimit(), id: 5, windowSec: 300}, signup: {ip:20, windowSec:3600}, reset: {ip:30, id:3, windowSec:3600}, invite_accept: {ip:60, windowSec:3600} }

(além disso: app/api/v1/webhooks/in/[token]/
```

**Suggestion:** Rate limit HTTP currently covers the capture webhook, the AI dispatcher and the four auth ports — login, signup, password recovery and invitation acceptance (`AUTH_LIMITS` on `lib/auth/rate-limit.ts`). **There is** lockout per account at login: 5 wrong passwords on the same account in 5 minutes lock the window, including against attacks distributed by many IPs (`contaBloqueadaPorFalhas` / `registrarFalhaDeLogin`, called `app/actions/auth/signInWithPassword.ts`). They continue without a limiter: crons and MCP. Recheck who imports the module: `grep -rn 'auth/rate-limit' app/ lib/ --include='*.ts*' | grep -v '\.test\.'`.

**Test becomes:** tests/unit: signInWithPassword calls contaBloqueadaPorFalhas before the provider and registrarFalhaDeLogin after the wrong password (saves the behavior, not the name)

### L170 · FRAGIL · gravidade media · sobre-o-codigo

> Fallback of the rate limit is **in memory** — without Upstash configured the limit is per process.

**Measures with:**

```bash
grep -n 'UPSTASH' lib/env.ts ; sed -n '44,62p' lib/ai/dispatcher/rate-limit.ts
```

**Deu:**

```
lib/env.ts:83:  UPSTASH_REDIS_REST_URL: required("UPSTASH_REDIS_REST_URL"),
lib/env.ts:84:  UPSTASH_REDIS_REST_TOKEN: required("UPSTASH_REDIS_REST_TOKEN"),

comentário do próprio módulo: "A versão anterior dizia que as duas variáveis do Upstash são 'opcionais no kit self-host, então sem elas este é o caminho normal': falso, e medido — `lib/env.ts:83-84` as declara `required()`, o app não sobe sem elas. O que de fato leva para cá é Redis INALCANÇÁVEL com a variável presente"
```

**Suggestion:** Rate limit fallback is **in memory** — but the trigger is not "without Upstash configured": `lib/env.ts` declares the two Upstash variables as `required()` and the app does not launch without them. What falls into memory is **Redis unreachable with the variable present** (container `srh` stopped, network down, wrong URL) — and then the limit becomes per process.

### L172 · FALSA · gravidade alta · pendencia

> **6 vars de `lib/env.ts` faltam no `.env.example`**, incluindo 3 secrets.

**Measures with:**

```bash
comm -23 <(grep -oE '^\s{2}[A-Z][A-Z0-9_]+:' lib/env.ts | tr -d ' :' | sort -u) <(grep -oE '^[A-Z][A-Z0-9_]+' .env.example | sort -u)
```

**Deu:**

```
NODE_ENV

(45 chaves em lib/env.ts; 54 no .env.example; única ausente é NODE_ENV, que não é secret nem var de configuração do operador. Spot-check dos secrets: AI_CRED_AES_KEY:40, CPF_ENCRYPTION_KEY:33, LGPD_SIGNING_KEY:132, IMPERSONATE_COOKIE_SECRET:124, NUVEMSHOP_OAUTH_ENCRYPTION_KEY:35, WAHA_BYO_ENCRYPTION_KEY:37, INTERNAL_SECRET:18, INTERNAL_CRON_SECRET:20, WAHA_HMAC_SECRET:50 — todos presentes)
```

**Suggestion:** Every var from `lib/env.ts` is in `.env.example` except `NODE_ENV` (which the runtime defines, not the operator). If you add env var, add it in both places (DoD item 9) — and check with `comm -23 <(grep -oE '^\s{2}[A-Z][A-Z0-9_]+:' lib/env.ts | tr -d ' :' | sort -u) <(grep -oE '^[A-Z][A-Z0-9_]+' .env.example | sort -u)`.

**Becomes a test:** tests/unit: every schema key from lib/env.ts appears in .env.example (explicit allowlist for NODE_ENV) — gate that replaces the count in prose

### L176 · FALSA · gravidade media · contagem

> **89 of `app/api/**`'s 169 handlers use service role** — no automatic gate for `organization_id`'s filter

**Measures with:**

```bash
grep -rl "createAdminClient" app/api --include='route.ts' | wc -l ; git ls-files 'app/api/**/route.ts' | wc -l
```

**Deu:**

```
119
203
```

**Suggestion:** Most `app/api/**` handlers use service role — **without automatic gate** for the `organization_id` filter. Measure today: `grep -rl createAdminClient app/api --include=route.ts | wc -l` of `git ls-files 'app/api/**/route.ts' | wc -l`. Writing new handler, the filter is your responsibility.


## `CLAUDE.md` — 14

### L8 · FALSA · gravidade media · contagem

> index of 149 docs

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && git ls-files 'docs/**/*.md' | wc -l && git ls-files 'docs/*.md' 'docs/**/*.md' | sort -u | wc -l && sed -n '13p' docs/index.md
```

**Deu:**

```
Régua declarada pelo próprio índice (`git ls-files 'docs/**/*.md' | wc -l`): 151. Contando também os 10 `.md` da raiz de docs/ (`git ls-files 'docs/*.md' 'docs/**/*.md' | sort -u | wc -l`): 161. docs/index.md:13 ainda diz "Mapa dos **149** arquivos `.md` de `docs/`, espalhados por **24** subpastas" — e `find docs -mindepth 1 -type d | wc -l` devolve 30. O cabeçalho do índice declara `audited_against: origin/main @ 789dfa6 (v1.0.0, 2026-07-27)`.
```

**Suggestion:** - [`docs/index.md`]\(docs/index.md\) — index of `docs/`'s docs, with precedence rule when two docs disagree. Use before going out sweeping `docs/`. **The total mentioned inside is frozen at 2026-07-27** — if you need the number, count: `git ls-files 'docs/*.md' 'docs/**/*.md' | sort -u | wc -l`.

**Test becomes:** tests/unit/doc-index.test.ts: extract the bold number from docs/index.md:13 and compare it with the ruler that the line itself declares; disapprove of the divergence.

### L31 · FALSA · gravidade media · sobre-o-codigo

> **Rate limit:** Upstash Redis sliding window

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && sed -n '17,20p' lib/auth/rate-limit.ts && sed -n '4p' lib/ai/dispatcher/rate-limit.ts
```

**Deu:**

```
lib/auth/rate-limit.ts:17-19: "Janela FIXA (é o que `checkRateLimit` implementa: `INCR` + `EXPIRE`), então uma rajada na virada da janela passa em dobro." lib/ai/dispatcher/rate-limit.ts:4: "Fixed-window counter on Upstash Redis: `ai-runs:<org>:<window-start>` with …". Nenhuma implementação de sliding window na superfície de rate limit.
```

**Suggestion:** - **Rate limit:** **fixed window counter** at Upstash Redis (`INCR` + `EXPIRE`, `lib/ai/dispatcher/rate-limit.ts`), with degradation to counter in process memory when Upstash is not configured. Fixed window allows gusts to pass when turning — this is a limit for abuse, not precision. Sliding window was never implemented; where the old docs say this, they copied the PRD.

### L32 · FRAGIL · gravidade baixa · data-versao

> strings tipo `"anthropic/claude-sonnet-4-6"`

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && sed -n '24,34p' lib/ai/gateway.ts
```

**Deu:**

```
lib/ai/gateway.ts:24-33 — `export type ModelId = "anthropic/claude-sonnet-5" | "anthropic/claude-opus-5" | "anthropic/claude-haiku-4-5" | "openai/text-embedding-3-small" | (string & {})`; `DEFAULT_BOT_MODEL = "anthropic/claude-sonnet-5"`. O ID citado no doc (`claude-sonnet-4-6`) não está mais na união canônica — sobrevive só em fixtures de teste (lib/followup/plano-de-tempo.test.ts) e no comentário do próprio gateway.ts:5.
```

**Suggestion:** - **AI:** Vercel AI Gateway (Anthropic primary; OpenAI backup for embeddings). The canonical IDs live in the union `ModelId` of `lib/ai/gateway.ts` — read there instead of copying an example from here; Today the chat default is `DEFAULT_BOT_MODEL`.

### L49 · FALSA · gravidade alta · sobre-o-codigo

> POSTs API creation accepts header `Idempotency-Key: <uuid>` (TTL 24h via Upstash)

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && grep -rln 'export async function POST' app/api/v1/ | wc -l && grep -rln 'Idempotency-Key' app/api/v1/ && grep -rn 'redis|upstash' 'app/api/v1/lgpd/requests/[id]/approve/route.ts'
```

**Deu:**

```
95 arquivos de rota declaram POST em app/api/v1/. Exatamente 1 lê o header: app/api/v1/lgpd/requests/[id]/approve/route.ts (linhas 41-45). E ele NÃO usa Upstash — persiste na tabela Postgres `idempotency_keys` (linha 81: `.from("idempotency_keys")`). Grep por redis/upstash nesse arquivo: 0 ocorrências.
```

**Suggestion:** - POST idempotence **is not general**: today only `POST /api/v1/lgpd/requests/{id}/approve` requires `Idempotency-Key`, and it writes to the Postgres `idempotency_keys` table (not Upstash). Before assuming that your new route inherits this, measure: `grep -rln 'Idempotency-Key' app/api/v1/`. Extending it to the other POSTs of creation is an open work, not the current state.

### L56 · FALSA · gravidade alta · sobre-o-codigo

> Pagination: opaque cursor base64+HMAC by default

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && grep -rn 'base64url' app/api/v1/leads/_handler.ts app/api/v1/messages/_handler.ts && for f in app/api/v1/messages/_handler.ts app/api/v1/leads/_handler.ts app/api/v1/admin/inbox/conversations/route.ts; do printf '%s createHmac=' $f; grep -c createHmac $f; done && grep -rln createHmac app/api/v1/
```

**Deu:**

```
leads/_handler.ts:125 e messages/_handler.ts:143 decodificam com `JSON.parse(Buffer.from(raw,"base64url").toString("utf8"))` — JSON em base64url, sem assinatura. createHmac = 0 nos três handlers de cursor. Em toda a app/api/v1 só 3 arquivos usam createHmac, e os três são webhooks da Nuvemshop (store-redact, customer-data-request, customer-redact).
```

**Suggestion:** - Pagination: opaque cursor in **base64url of a JSON** — today **without HMAC**. The cursor is guessable and forgeable; treat it as untrusted input and validate the decoded payload before use. Subscribing the cursor is open debt, not the state of the code: `grep -rln createHmac app/api/v1/` only returns webhooks from Nuvemshop.

**Test becomes:** tests/unit/cursor-assinado.test.ts: assemble a cursor with base64url(JSON) altered by hand and assert that the handler REJECTS it. Today it is born red — it is the ratchet that holds the correction.

### L60 · FALSA · gravidade media · sobre-o-codigo

> Rate limit headers: `X-RateLimit-*` + `Retry-After` em 429

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && grep -rin 'x-ratelimit' --include='*.ts' --include='*.tsx' . | grep -v node_modules && grep -rn 'Retry-After' --include='*.ts' lib/ app/ | grep -v test
```

**Deu:**

```
`X-RateLimit` não aparece em NENHUM arquivo .ts/.tsx do repo — só em CLAUDE.md:60, docs/prd, docs/specs, docs/business-rules e lib/api/README.md. `Retry-After` é emitido em exatamente 1 rota: app/api/v1/webhooks/in/[token]/route.ts:62 (`"Retry-After": "60"`); lib/api/client.ts:152 só o LÊ. Bônus: lib/api/README.md:25 aponta para um `rate-limit.ts` que não existe em lib/api/ (o diretório tem client, errors, handlers, recusa, types, wrappers).
```

**Suggestion:** - Rate limit: today the product returns `Retry-After` on **one** route (`app/api/v1/webhooks/in/[token]`) and **none** header `X-RateLimit-*` — the entire family only exists in PRDs/specs. If you are going to implement it, do it at `fail()` of `lib/api/wrappers.ts` to be valid on all routes at once; Until then, don't promise the header to the integrator. Check it out: `grep -rin 'x-ratelimit' --include='*.ts' .`

**Test becomes:** tests/unit/wrappers.test.ts: assert that `fail("rate_limited", …, { status: 429 })` responds with `Retry-After` and `X-RateLimit-Limit`. It is born red and turns into a ratchet.

### L61 · FRAGIL · gravidade baixa · sobre-o-codigo

> `X-Request-Id` in every response (correlates with audit log)

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && grep -rln 'NextResponse.json' app/api/v1/ && grep -rln 'from "@/lib/api/wrappers"' app/api/v1/ | wc -l && grep -n 'X-Request-Id' lib/api/wrappers.ts
```

**Deu:**

```
lib/api/wrappers.ts seta o header em 3 pontos (linhas 56, 81, 91) — ok()/fail(). 211 arquivos de app/api/v1 importam os wrappers. Mas 3 rotas respondem por fora deles: app/api/v1/health/route.ts, app/api/v1/webhooks/meta/[token]/route.ts, app/api/v1/onboarding/whatsapp/session/route.ts — essas saem sem X-Request-Id.
```

**Suggestion:** - `X-Request-Id` in every response **that goes through `ok()`/`fail()`** (it is the wrapper that injects it). Three routes respond with direct `NextResponse.json` and escape — `health`, `webhooks/meta/[token]`, and `onboarding/whatsapp/session`. New route uses the wrapper; if you don't use it, it's not correlatable.

**Test becomes:** tests/unit/rotas-usam-wrappers.test.ts: scan app/api/v1/**/route.ts, fail `NextResponse.json` outside a named allowlist (ratchet that only shrinks).

### L76 · FALSA · gravidade media · pendencia

> Retention 5 years. Hot 90 days, cold (S3) the rest

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && grep -rin 's3' --include='*.ts' --include='*.sql' lib/ app/api/v1/cron/ supabase/baseline.sql | grep -i 'audit\|cold\|arquiv' && grep -rn 'Retencao 5 anos' supabase/baseline.sql
```

**Deu:**

```
Zero ocorrências de arquivamento em S3 ligado ao audit log. O único vestígio da política é um COMMENT: supabase/baseline.sql:1276 — `COMMENT ON TABLE "public"."api_audit_log" IS 'L-10: Append-only. Retencao 5 anos.'`. Nenhum cron/worker de expurgo ou de cold storage existe (nada em app/api/v1/cron/ toca retenção de audit).
```

**Suggestion:** - Intended retention: 5 years (registered as COMMENT in `api_audit_log`). **None of this runs today**: there is no 90-day purge or cold archiving to S3 — the table just grows. Treat it as a declared pending issue, not as behavior; Anyone who sizes a VPS disk needs to know this.

### L92 · FRAGIL · gravidade media · sobre-o-codigo

> STOP detection: regex `/STOP|PARAR|SAIR|UNSUBSCRIBE/i` no inbound → `is_blocked=true` automaticamente

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && grep -rn 'UNSUBSCRIBE' --include='*.ts' lib/ app/ workers/
```

**Deu:**

```
lib/channels/pos-entrada.ts:73 — `export const STOP_RX = /(?<![\p{L}\p{N}])(STOP|PARAR|SAIR|UNSUBSCRIBE)(?![\p{L}\p{N}])/iu;`. A regex real tem lookarounds de borda unicode que a do doc não tem: a do doc casa dentro de palavra ("PARARIA", "SAIRAM", "desistop") e bloquearia o contato por engano.
```

**Suggestion:** - STOP detection: `STOP_RX` in `lib/channels/pos-entrada.ts` — the words STOP/STOP/EXIT/UNSUBSCRIBE **with unicode word border** (`(?<![\p{L}\p{N}])…(?![\p{L}\p{N}])`), otherwise "PARARIA" and "SAIRAM" block the contact. Import the constant; **never** retype the regex.

**Becomes a test:** tests/unit/pos-entrada.test.ts: assert that STOP_RX DOES NOT match 'PARARIA'/'SAIRAM'/'desistop' and matches 'PARAR'/'stop'.

### L250 · FRAGIL · gravidade baixa · sobre-o-codigo

> pnpm typecheck   # tsc --noEmit (estrito)

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && python3 -c "import json;print(json.load(open('package.json'))['scripts']['typecheck'])" && ls tsconfig*.json
```

**Deu:**

```
typecheck = `tsc --noEmit -p tsconfig.typecheck.json`. Existem DOIS tsconfig: tsconfig.json (com `"strict": true`, linha 11) e tsconfig.typecheck.json — o gate roda contra o segundo, não contra o default.
```

**Suggestion:** pnpm typecheck # tsc --noEmit -p tsconfig.typecheck.json (own project, not the default tsconfig.json)

### L253 · FALSA · gravidade media · contagem

> pnpm test:db # Postgres ephemeral + baseline install/update + 364 invariants

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && gh run view --job 94858059457 --log | grep -a 'Test Files\|Tests '
```

**Deu:**

```
Job `invariants` do run 31828419528 (ci.yml, main, HEAD 840917ed, 2026-08-14T18:26): "Test Files 103 passed (103)" e "Tests 760 passed | 1 expected fail | 1 skipped (762)". Controle local: `ls tests/invariants/*.ts | wc -l` = 107 arquivos.
```

**Suggestion:** pnpm test:db # Postgres ephemeral + baseline install/update + the invariant suite (count: the job `invariants` prints "Test Files"/"Tests" at the end of the log)

### L254 · FALSA · gravidade media · sobre-o-codigo

> pnpm test:e2e # Playwright (requires dev server)

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && sed -n '118,140p' playwright.config.ts
```

**Deu:**

```
playwright.config.ts:118-138 — `webServer: { command: \`pnpm exec next start --port ${PORT}\`, …, reuseExistingServer: false }`, com o comentário: "Produção (`next build` antes!): dev-server compila por rota (40-80s) e Turbopack dev quebra cookies() fora do request scope — inviável p/ e2e." Ou seja: a suíte SOBE o próprio servidor de produção e recusa reusar qualquer processo na porta. Contradiz o próprio CLAUDE.md:303, que manda usar `next build` + `next start`.
```

**Suggestion:** pnpm test:e2e # Playwright — requires `pnpm build` before; it goes up `next start` itself (never reuses the server on the port)

### L261 · FALSE · high severity · active-required

> - **`verify`** (`ci.yml`) — typecheck + lint + test:unit.

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && grep -n '      - name:' .github/workflows/ci.yml
```

**Deu:**

```
verify tem 5 passos executáveis: 'Typecheck' (pnpm typecheck), 'Lint' (pnpm lint), 'Channel provider leak' (pnpm lint:channels, ci.yml:35), 'Unit tests' (pnpm test:unit, ci.yml:38), 'Kit self-host (bash)' (pnpm test:shell, ci.yml:50). A descrição do CLAUDE.md nomeia 3 de 5.
```

**Suggestion:** - **`verify`** (`ci.yml`) — five steps, not three: `typecheck`, `lint`, `lint:channels`, `test:unit` and `test:shell` (the self-host kit in bash). Check the list in the source, which is where it changes: `grep -n '      - name:' .github/workflows/ci.yml`.

**Becomes a test:** tests/unit/doutrina-ci.test.ts: read .github/workflows/ci.yml, extract the `- name:` from job `verify`, and fail when a step exists in the workflow and is not mentioned in the 'Tests' block of CLAUDE.md

### L264 · FALSA · gravidade media · contagem

> runs **45 of 46 specs** Playwright (measured on 2026-08-14 @ `741c4ec8`; **count before quoting**

**Measures with:**

```bash
cd "$(git rev-parse --show-toplevel)" && ls tests/e2e/*.spec.ts | wc -l && python3 -c "import yaml;e=yaml.safe_load(open('.github/workflows/e2e.yml'))['jobs']['e2e']['env'];print('RODOU',len(e['SPECS_PARTE_1'].split())+len(e['SPECS_PARTE_2'].split()),'FORA',len(e['FORA_DO_CI'].split()))"
```

**Deu:**

```
48 specs no disco. SPECS_PARTE_1 = 25, SPECS_PARTE_2 = 22 → RODOU 47; FORA_DO_CI = 1 (vps-fresh-onboarding.spec.ts). Ou seja: 47 de 48, não 45 de 46. Nenhuma spec fora das três listas (a soma fecha).
```

**Suggestion:** - **`e2e`** (`e2e.yml`) — go up Supabase local, apply `baseline.sql` and run all specs from `tests/e2e/` except those declared in `FORA_DO_CI`. **Do not quote the number here** — it has already rotted four times. Measure: `ls tests/e2e/*.spec.ts | wc -l` for the disk, and the "Declare what this job does NOT yet cover" step from the job itself, which COUNTS rather than asserts. Today's exclusion is `vps-fresh-onboarding` (needs WAHA + Redis + Resend + Nuvemshop) — and it is the **P0** of the Visual QA doctrine, that is, `e2e` green **does not** prove the fresh installation journey, which is the product that is sold.

**Test becomes:** tests/unit/e2e-cobertura-completa.test.ts already guarantees the SUM of the three lists. The complement is missing: fail when CLAUDE.md contains the string 'das NN specs' — the number must not exist in the doctrine.


## `CONTRIBUTING.md` — 11

### L7 · FRAGIL · gravidade media · ponteiro

> Identify the originating epic in [`docs/stories/epics/MASTER.md`]\(docs/stories/epics/MASTER.md\).

**Measures with:**

```bash
git log -1 --format='%h %ad %s' --date=short -- docs/stories/epics/ ; git log --since="2026-05-14" --oneline -- docs/stories/epics/ | wc -l ; git log -1 --format=%ad --date=short
```

**Deu:**

```
Último toque: `3eb57cf4 2026-05-06 feat(epic-13): UI Lista agentes + Credentials [wave 10]`. Commits nos últimos 3 meses: **0**. HEAD é de 2026-08-14 — o diretório está parado há 3 meses e 8 dias. O arquivo EXISTE (257 linhas), mas o processo que ele descreve morreu.
```

**Suggestion:** 3. If your change arises from an issue, mention its number in the PR. (`docs/stories/epics/` is a historical record of MVP construction — last commit on 2026-05-06; no longer the starting point for contributions.)

**Test becomes:** assert that CONTRIBUTING.md does not order "identify the origin epic" if `git log -1 --format=%ct -- docs/stories/epics/` is older than N days — or, more simply, mark the directory as historical and prohibit the instruction

### L22 · FALSA · gravidade media · sobre-o-codigo

> Conventional commits + scope `EPIC-XX`

**Measures with:**

```bash
git log -60 --format=%s | grep -oE '^[a-z]+\(([^)]+)\)' | sed -E 's/^[a-z]+\(//;s/\)$//' | sort | uniq -c | sort -rn | head -12
```

**Deu:**

```
15 marca / 12 onboarding / 3 kit / 2 runbook / 2 ci / 2 auth / 1 vocabulário / 1 u6c / 1 u6b / 1 p4 / 1 merge / 1 J1.21 — **zero** commits com escopo `EPIC-XX` nos últimos 60.
```

**Suggestion:** Conventional commits. The scope is the **actual subject of the change** — the area (`marca`, `onboarding`, `kit`, `ci`, `auth`) or the issue number (`#184`). Examples of what is in `main`: ``` fix(#184): o gate de idempotência deixa de ser decorativo feat(packaging): o worker e o scheduler viram imagem publicada docs(runbook): deploy com os dois arquivos de compose ``` Check the current standard before copying from here: `git log -30 --format=%s`.

### L30 · FALSA · gravidade baixa · sobre-o-codigo

> The subject must be imperative and ≤72 chars.

**Measures with:**

```bash
git log -60 --format=%s | awk 'length($0)>72' | wc -l
```

**Deu:**

```
35 (de 60 commits, 58% estouram os 72 chars — inclusive os da própria `main` recente)
```

**Suggestion:** Messages in PT-BR are accepted and the subject must be imperative. **There is no character limit imposed** — `main` has long subjects on purpose, because the sentence that explains the change is worth more than column 72. If you want to check the current practice: `git log -30 --format=%s | awk '{print length($0)}' | sort -n | tail -1`.

### L34 · FRAGIL · gravidade media · ponteiro

> The `epic-executor` consumes the frontmatter (`epic_id`, `priority`, `depends_on`, `status`) and performs wave-by-wave with continuous E2E validation.

**Measures with:**

```bash
ls .claude/skills/ ; test -e .claude/skills/epic-executor && echo existe || echo AUSENTE_NO_REPO ; grep -rn 'epic_id\|priority\|depends_on' ~/.claude/skills/epic-executor/scripts/*.py | head -5
```

**Deu:**

```
`.claude/skills/` do repo contém apenas `DeskcommCRM` e `sistema-vivo` → `AUSENTE_NO_REPO`. A skill só existe em `~/.claude/skills/epic-executor/` (instalação pessoal do mantenedor); os campos são de fato lidos lá (`init_epic_state.py:29,54,87,144`). Frontmatter: 15/15 arquivos `EPIC-*.md` têm `epic_id`, `priority`, `depends_on` e `status`.
```

**Suggestion:** Remove the `### epic-executor` section. She describes a tool that **is not in the repository** (`.claude/skills/` only brings `DeskcommCRM` and `sistema-vivo`) and a flow stopped since 2026-05-06 — anyone coming from outside has no way to run it and will spend time looking for it. If it stays, it needs to say in one line: "maintainer's internal tool, not distributed in the clone".

**Test:** for each tool mentioned as part of the flow in CONTRIBUTING.md, assert that it exists in the repository (`.claude/skills/<nome>` or `package.json` scripts)

### L38 · FRAGIL · gravidade baixa · pendencia

> When finishing an epic: 1. Update front matter `status: pending → completed (partial: ...)` ... 3. Update the corresponding row in `docs/stories/epics/MASTER.md`.

**Measures with:**

```bash
git log --since="2026-05-14" --oneline -- docs/stories/epics/ | wc -l
```

**Deu:**

```
0 — nenhum commit atualizou frontmatter ou MASTER.md em 3 meses, apesar de a `main` ter recebido dezenas de features nesse período (packaging, marca própria, onboarding, MFA opcional).
```

**Suggestion:** Remove together with the `### epic-executor` section (same process, same death). If there is an intention to revive, the step is an issue with an owner — not a paragraph in a doc that no one executes.

### L50 · FRAGILE · medium severity · active-obligatory

> **What the CI fails on its own** — run it before opening the PR and you won't be surprised:

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' ; grep -n 'run: pnpm' .github/workflows/ci.yml .github/workflows/perf.yml
```

**Deu:**

```
Obrigatórios: verify, build-and-size, invariants, e2e, imagens-ok. O bloco local cobre `verify` (typecheck, lint, lint:channels, test:unit, test:shell), `build-and-size` (pnpm build) e `invariants` (pnpm test:db) — **3 dos 5**. `e2e` e `imagens-ok` não são exercitados por nenhum comando desse bloco.
```

**Suggestion:** **What you can reproduce on your machine** — covers 3 of the 5 mandatory checks (`verify`, `build-and-size`, `invariants`): ```bash pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell && pnpm build pnpm test:db   # precisa de Docker; sobe um Postgres limpo e aplica o baseline ``` The other two — `e2e` and `imagens-ok` — only run on CI and can surprise you in PR: `e2e` goes up Supabase local, and `imagens-ok` builds the three images Docker (the `next build` inside the image doesn't see `tests/`, so he picks up things that the `pnpm build` here doesn't get).

### L69 · FALSE · medium severity · active-required

> No CI job checks this

**Measures with:**

```bash
pnpm vitest run tests/unit/manifest-x-migrations.test.ts 2>&1 | tail -5 ; grep -n 'run: pnpm test:unit' .github/workflows/ci.yml
```

**Deu:**

```
Test Files 1 passed (1) / Tests 6 passed (6) — e `.github/workflows/ci.yml:38: run: pnpm test:unit` dentro do job `verify` (required check). O arquivo guarda os DOIS sentidos: linha do MANIFEST sem arquivo e arquivo sem linha no MANIFEST.
```

**Suggestion:** The CI checks TWO of the three legs: `tests/unit/manifest-x-migrations.test.ts` (runs on `verify`) fails migration without a line in the MANIFEST and a line in the MANIFEST without a file. The leg that **no job checks** is the baseline: migration without appendix in `supabase/baseline.sql` goes green and simply doesn't reach anyone who installed it on a VPS. Check it out with `pnpm vitest run tests/unit/manifest-x-migrations.test.ts`

**Becomes test:** grep in CONTRIBUTING.md for "No CI job matches" crossed with the existence of tests/unit/manifest-x-migrations.test.ts — if the test exists, the sentence is false

### L72 · FALSA · gravidade alta · pendencia

> CI deprecates `build:`-only service and installation on mobile tag (broken image still does not block merge)

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' ; sed -n '70,79p' CONTRIBUTING.md
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
(e, 5 linhas abaixo, o próprio CONTRIBUTING.md já lista imagens-ok como obrigatório: "Obrigatórios: `verify`, `invariants` (isolamento RLS), `build-and-size`, `e2e` e `imagens-ok`.")
```

**Suggestion:** The CI disapproves service `build:`-only, installation on mobile tag and broken image (`imagens-ok` check from `main` is required);

**Test becomes:** the same textual test as found in line 390 — the phrase was replanted in the brother, and the file contradicts itself five lines below

### L72 · FALSA · gravidade alta · pendencia

> CI deprecates `build:`-only service and installation on mobile tag (broken image still does not block merge)

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** CI deprecates service `build:`-only, installation on mobile tag **and image that does not build** — all three things block merge. Check out the live list with `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'`;

**Test becomes:** expect(contexts).toContain('images-ok') — assert that the parenthesis "does not block yet" does not survive the activation of the check; or a doc test that disallows the string "does not block merge yet" in CONTRIBUTING.md while images-ok is in the protection branch

### L82 · FRAGIL · gravidade baixa · ponteiro

> The `imagens-ok` (at `.github/workflows/publish-image.yml`) builds the three images that the self-hoster installs

**Measures with:**

```bash
grep -rn 'imagens-ok' .github/workflows/ ; sed -n '160,180p' .github/workflows/publish-image.yml ; sed -n '58,90p' .github/workflows/publish-image.yml | grep 'name:\|dockerfile:'
```

**Deu:**

```
`.github/workflows/publish-image.yml:160:  imagens-ok:` — existe e o path está certo. Mas o job é fachada: `needs: [build-and-push]`, `permissions: {}`, e o único step roda `[ "${{ needs.build-and-push.result }}" = "success" ]`. Quem constrói é `build-and-push`, matriz de 3: deskcommcrm/Dockerfile, deskcomm-worker/Dockerfile.worker, deskcomm-scheduler/Dockerfile.scheduler.
```

**Suggestion:** `publish-image.yml` builds the three images that the self-hoster installs (`deskcommcrm`, `deskcomm-worker`, `deskcomm-scheduler`); check `imagens-ok` is the facade job that fails when any of them fail. Runs in PR and **blocks** since 2026-08-13.

**Test becomes:** assert that the job `imagens-ok` exists in .github/workflows/publish-image.yml and that its list `needs` covers the job in the 3-image matrix

### L139 · FALSA · gravidade media · ponteiro

> See [`README.md`]\(README.md\) §How to run local.

**Measures with:**

```bash
grep -n 'Como rodar local' README.md ; grep -n '^#' README.md
```

**Deu:**

```
grep 'Como rodar local' → sem saída (0 ocorrências). Seções reais do README: `## ⚡ Instalar na sua VPS`, `## 🔄 Atualizar`, `## 🧑‍💻 Desenvolvimento (só pra contribuir com o código)` (linha 265), `## 🧪 Testes` (321).
```

**Suggestion:** See [`README.md`]\(README.md\) §🧑‍💻 Development — includes schema recipe (apply `baseline.sql`, **not** `migrations/`).

**Test:** for each markdown link with anchor `§<texto>` in a document, assert that `<texto>` appears as a heading in the pointed file


## `README.en.md` — 14

### L123 · FALSE · high severity · active-required

> have **Google Authenticator** or **Authy** at hand — the first admin login requires MFA

**Measures with:**

```bash
npx tsx <chama exigeCadastroDeMfa({role:'admin',isPlatformAdmin:true,plataformaExige:false,empresaExige:false})> ; grep -n 'mfa_required' scripts/bootstrap-owner.ts
```

**Deu:**

```
dono do install.sh exige MFA? false
scripts/bootstrap-owner.ts:215: mfa_required: false,
```

**Suggestion:** (pt-br: same correction as README.md, translated.) Ready text: "Open `https://<your-domain>` (the padlock takes ~1 min to appear) and sign in as the admin. **Two-factor authentication is not required by default** — `install.sh` creates the owner with `mfa_required = false`, on purpose: a full-screen blocker right after onboarding was where fresh installs died. Want to enforce it? Turn it on under **Settings › Security** (the rule lives in `lib/auth/politica-mfa.ts`). During onboarding, scan the QR code with your WhatsApp number."

**Test:** the same test as README.md, scanning the three files

### L167 · FALSA · gravidade media · data-versao

> **The target is the latest published release** (`v1.2.3`), not the tip of `main`

**Measures with:**

```bash
git tag -l 'v*' --sort=-v:refname | head -1 ; grep -n '1.3.0' CHANGELOG.md
```

**Deu:**

```
v1.3.0 ; CHANGELOG.md:11 "## [1.3.0] — 2026-08-13" ; nenhuma tag nem seção v1.2.3 existe
```

**Suggestion:** (pt-br: delete the invented number.) Ready text: "**The target is the latest published release** — the newest tag, the same one `git tag -l 'v*' --sort=-v:refname | head -1` returns — not the type of `main`."

### L174 · FRAGIL · gravidade baixa · sobre-o-codigo

> If you see `⚠ avisos que não são os esperados`, that one is worth keeping.

**Measures with:**

```bash
grep -rn 'avisos que' hostgator-setup-kit/ ; sed -n '144,151p' hostgator-setup-kit/update.sh
```

**Deu:**

```
ZERO ocorrências de 'avisos que'. A string real é update.sh:146 "⚠ Apareceram avisos no banco que NÃO são os esperados:"
```

**Suggestion:** (pt-br: quote the literal string from the script.) Ready text: "If you see `⚠ Apareceram avisos no banco que NÃO são os esperados:`, that one is worth keeping."

### L234 · FALSA · gravidade media · sobre-o-codigo

> | **CRM** | **Kanban** (where each deal sits in the funnel) · **Contacts** · **Pipelines** (stages, business vocabulary and loss reasons) |

**Measures with:**

```bash
grep -oE 'label: "[^"]+"' lib/navigation/registry.ts ; sed -n '166,210p' lib/navigation/registry.ts
```

**Deu:**

```
grupo crm: "Funis" (/app/kanban), "Contatos", "Etapas do funil" (/app/settings/tenant/pipelines). Comentário no registry: "ERA Kanban ... o produto tinha CINCO vocabulários para a mesma coisa"; e "Pipeline é palavra de quem construiu o sistema; funil de vendas é palavra de quem vende".
```

**Suggestion:** (pt-br: the product banned "Kanban"/"Pipeline" from the interface; the README teaches the wrong vocabulary.) Ready text: "| **CRM** | **Funis** / Funnels (your sales funnels — click one to open its board) · **Contacts** · **pipeline stages** / pipeline stages (each pipeline's columns, business vocabulary and loss reasons) |"

**Test becomes:** tests/unit/readme-telas.test.ts covering the three files

### L238 · FALSA · gravidade baixa · contagem

> | **Organization** | **Team** · **Support distribution** · **Organization** · **LGPD** · **API Tokens** · **Security** ... |

**Measures with:**

```bash
grep -oE 'label: "[^"]+"' lib/navigation/registry.ts | sed 's/label: //'
```

**Deu:**

```
... "Equipe" "Distribuição de atendimento" "Organização" "Marca" "Billing" "LGPD" "API Tokens" => a tela "Marca" (/app/settings/marca) falta na tabela
```

**Suggestion:** (pt-br: add the Marca screen.) Ready text: "| **Organization** | **Team** · **Support distribution** · **Organization** · **Marca** (white-label: name, logo and accent of the installation) · **LGPD** · **API Tokens** · **Security** (MFA, recovery codes, sessions) · Profile, Notifications, Billing |"

### L240 · FRAGILE · low severity · active-required

> Every screen has a door in the navigation — CI fails a screen that exists but can only be reached by typing its URL.

**Measures with:**

```bash
npx vitest run tests/unit/navegacao-completude.test.ts ; sed -n '19,46p' tests/unit/navegacao-completude.test.ts
```

**Deu:**

```
Tests 6 passed (6). ESCOPO declarado: "só app/app/** ... O admin de plataforma (app/admin/), o onboarding e as páginas públicas têm navegação própria". NAV_ALLOWLIST com 7 rotas isentas.
```

**Suggestion:** (pt-br: declare the scope and the allowlist.) Ready text: "Every `app/app/**` screen has a door in the navigation — or an entry in the allowlist of `tests/unit/navegacao-completude.test.ts` with a written justification. CI fails a new screen that has neither."

### L308 · FALSE · high severity · active-required

> **Four checks are required** to merge into `main` — all verified in branch protection, not just on paper

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** (pt-br: replace the numeral with the ruler and add the `imagens-ok` line.) Ready text: "**The required checks** to merge into `main` are whatever branch protection says — that is the ruler, not this table: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(\", \")'`" + new table line: "| `imagens-ok` | fails when any of the three published Docker images (`app`, `worker`, `scheduler`) does not build — job `imagens-ok` in `.github/workflows/publish-image.yml` |"

**Test becomes:** tests/unit/readme-checks-obrigatorios.test.ts covering the three files

### L313 · FALSA · gravidade media · contagem

> runs **618 invariants across 98 files**

**Measures with:**

```bash
TEST_DB_CONTAINER=fake npx vitest list --config vitest.db.config.ts | grep -c ' > ' ; ls tests/invariants/*.test.ts | wc -l
```

**Deu:**

```
761 ; 103
```

**Suggestion:** (pt-br: change the number to the command.) Ready text: "...and runs the `tests/invariants/**` suite — RBAC, assignment, scoping, routing, follow-up, webhooks and automations. For today's number: `TEST_DB_CONTAINER=x npx vitest list --config vitest.db.config.ts | grep -c ' > '`"

### L315 · FALSA · gravidade media · contagem

> runs **44 of the 45** Playwright specs through the frontend

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l ; python3 <soma SPECS_PARTE_1+SPECS_PARTE_2+FORA_DO_CI>
```

**Deu:**

```
disco: 48 ; rodam 47 (25+22) ; fora 1 (vps-fresh-onboarding) ; nao listadas: []
```

**Suggestion:** (pt-br: remove the pair of numbers.) Ready text: "| `e2e` | boots a local Supabase, applies `baseline.sql` and runs **every spec in `tests/e2e/` but one** through the frontend — the job itself fails if a spec on disk is in none of the three lists. Recount with `ls tests/e2e/*.spec.ts | wc -l` |"

### L319 · FRAGIL · gravidade baixa · sobre-o-codigo

> proves a user of org A sees **zero rows** of org B in `conversations`, `messages`, `contacts` and `crm_leads`. A control case first proves org B's rows actually exist

**Measures with:**

```bash
sed -n '200,258p' tests/invariants/rls-isolation.test.ts
```

**Deu:**

```
TABLES tem 12 entradas (conversations ... org_guardrail_layers), não 4. O caso "superuser sees both orgs (seed sanity)" roda DEPOIS do laço, não antes.
```

**Suggestion:** (pt-br: 12 tables and the control comes later.) Ready text: "...proves a user of org A sees **zero rows** of org B in every table of the `TABLES` list in `tests/invariants/rls-isolation.test.ts` — 12 today, from `conversations` to `org_guardrail_layers`. Each table carries a positive control (user A still reads their own org's rows), and the suite closes by checking both orgs' rows really exist — without that, the test would pass against an empty table."

### L336 · FALSA · gravidade media · contagem

> Index of all 157 documents, with a precedence rule

**Measures with:**

```bash
git ls-files 'docs/**/*.md' | wc -l ; find docs -name '*.md' | wc -l ; grep -n '149' docs/index.md
```

**Deu:**

```
151 ; 161 ; docs/index.md:13 "Mapa dos **149** arquivos .md de docs/ ... régua: git ls-files 'docs/**/*.md' | wc -l"
```

**Suggestion:** (pt-br: replace the total with the ruler.) Ready text: "| [`docs/index.md`]\(docs/index.md\) | Index of the `docs/` documents, with a precedence rule for when two docs disagree (the index itself carries the ruler: `git ls-files 'docs/**/*.md' | wc -l`) |"

### L361 · FALSE · high severity · active-required

> That line is the **complete** list of required gates on purpose

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' ; sed -n '356,358p' README.en.md
```

**Deu:**

```
protection: verify, build-and-size, invariants, e2e, imagens-ok
README.en.md:356: pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell && pnpm build
README.en.md:357: pnpm test:db
=> cobre verify + build-and-size + invariants; NÃO cobre e2e nem imagens-ok.
```

**Suggestion:** (pt-br: say that the line is only what runs locally.) Ready text: "That line is everything you can run on **your own machine**, on purpose: running half of them and discovering the rest as a red surprise after hours of waiting is the worst first experience this repository knows how to deliver. It covers `verify`, `build-and-size` and `invariants`; the other two required checks (`e2e` and `imagens-ok`) only run in CI. The live list comes from `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(\", \")'`."

### L379 · FRAGIL · gravidade baixa · pendencia

> **Foundation & platform** — auth (MFA for admins), multi-tenancy with RLS + isolation test

**Measures with:**

```bash
npx tsx <exigeCadastroDeMfa com o estado do install.sh> ; grep -n mfa_required scripts/bootstrap-owner.ts
```

**Deu:**

```
dono do install.sh exige MFA? false ; bootstrap-owner.ts:215 mfa_required: false
```

**Suggestion:** (pt-br: MFA has become optional.) Ready text: "**Foundation & platform** — auth (**optional** two-factor, enforceable per organization or platform-wide under Settings › Security), multi-tenancy with RLS + isolation test, 4-role RBAC, append-only audit log, tenant onboarding."

### L422 · FRAGIL · gravidade media · sobre-o-codigo

> **no** performance tracing and **no** session replay, both pinned to 0 on that path

**Measures with:**

```bash
cat instrumentation-client.ts
```

**Deu:**

```
tracesSampleRate: community ? 0 : 1 ; replaysSessionSampleRate: community ? 0 : 0.1 ; replaysOnErrorSampleRate: 1.0  <-- não depende de `community`
```

**Suggestion:** (pt-br: ERROR replay remains on — omitting this in a privacy paragraph is the worst place to omit it.) Ready text: "— **no** performance tracing and **no** session replay (both pinned to 0 on that path). Error replay stays on, deliberately: it only records when there is an error, it is what explains the stack trace, and it ships with `maskAllText`/`blockAllMedia`."


## `README.es.md` — 14

### L124 · FALSE · high severity · active-required

> bro **Google Authenticator** or **Authy** — the first admin login requires MFA

**Measures with:**

```bash
npx tsx <chama exigeCadastroDeMfa({role:'admin',isPlatformAdmin:true,plataformaExige:false,empresaExige:false})> ; grep -n 'mfa_required' scripts/bootstrap-owner.ts
```

**Deu:**

```
dono do install.sh exige MFA? false
scripts/bootstrap-owner.ts:215: mfa_required: false,
```

**Suggestion:** (pt-br: same correction as README.md, translated.) Ready text: "Abre `https://<tu-dominio>` (el candado tarda ~1 min en aparecer) y entra con el admin. La **verificación en dos pasos no se exige por defecto** — el `install.sh` crea al dueño con `mfa_required = false`, a propósito: un bloqueador de pantalla completa justo después del onboarding era donde moría la instalación nueva. ¿Quieres exigirla? Actívala en **Configuración › Seguridad** (la regla vive en `lib/auth/politica-mfa.ts`). En el onboarding, escanea el código QR con el WhatsApp de tu número."

**Test:** the same test as README.md, scanning the three files

### L167 · FALSA · gravidade media · data-versao

> **The objective is the last published version** (`v1.2.3`), at the point of `main`

**Measures with:**

```bash
git tag -l 'v*' --sort=-v:refname | head -1 ; grep -n '1.3.0' CHANGELOG.md
```

**Deu:**

```
v1.3.0 ; CHANGELOG.md:11 "## [1.3.0] — 2026-08-13" ; nenhuma tag nem seção v1.2.3 existe
```

**Suggestion:** (pt-br: delete the invented number.) Ready text: "**The objective is the last published version** — the most new tag, the same thing that returns `git tag -l 'v*' --sort=-v:refname | head -1` —, at the point of `main`."

### L174 · FRAGIL · gravidade baixa · sobre-o-codigo

> If `⚠ avisos que não são os esperados` appears, then save the message.

**Measures with:**

```bash
grep -rn 'avisos que' hostgator-setup-kit/ ; sed -n '144,151p' hostgator-setup-kit/update.sh
```

**Deu:**

```
ZERO ocorrências de 'avisos que'. A string real é update.sh:146 "⚠ Apareceram avisos no banco que NÃO são os esperados:"
```

**Suggestion:** (pt-br: quote the literal string of the script.) Ready text: "If `⚠ Apareceram avisos no banco que NÃO são os esperados:` appears, then just save the message."

### L235 · FALSA · gravidade media · sobre-o-codigo

> | **CRM** | **Kanban** (where each business is in the embudo) · **Contacts** · **Embudos** (steps, business vocabulary and reasons for loss) |

**Measures with:**

```bash
grep -oE 'label: "[^"]+"' lib/navigation/registry.ts ; sed -n '166,210p' lib/navigation/registry.ts
```

**Deu:**

```
grupo crm: "Funis" (/app/kanban), "Contatos", "Etapas do funil" (/app/settings/tenant/pipelines). Comentário: "ERA Kanban ... o nome saiu da interface"
```

**Suggestion:** (pt-br: the product banned "Kanban" from the interface and separated "Funnels" from "pipeline Steps".) Ready text: "| **CRM** | **Funnels** / Embudos (your sales embudos — click on one to open your table) · **Contacts** · **pipeline Stages** / Embudo Stages (the columns of each embudo, el business vocabulary and reasons for loss) |"

**Test becomes:** tests/unit/readme-telas.test.ts covering the three files

### L239 · FALSA · gravidade baixa · contagem

> | **Organization** | **Team** · **Attention distribution** · **Organization** · **LGPD** · **API Tokens** · **Security** ... |

**Measures with:**

```bash
grep -oE 'label: "[^"]+"' lib/navigation/registry.ts | sed 's/label: //'
```

**Deu:**

```
... "Equipe" "Distribuição de atendimento" "Organização" "Marca" "Billing" "LGPD" "API Tokens" => a tela "Marca" (/app/settings/marca) falta na tabela
```

**Suggestion:** (pt-br: add the Brand screen.) Ready text: "| **Organization** | **Team** · **Distribution of attention** · **Organization** · **Brand** (white-label: name, logo and color of the installation) · **LGPD** · **API Tokens** · **Security** (MFA, recovery codes, sessions) · Profile, Notifications, Billing |"

### L241 · FRAGILE · low severity · active-obligatory

> Every screen has a port on navigation — the IC re-screens a screen that exists but only reaches it by writing the URL.

**Measures with:**

```bash
npx vitest run tests/unit/navegacao-completude.test.ts ; sed -n '19,46p' tests/unit/navegacao-completude.test.ts
```

**Deu:**

```
Tests 6 passed (6). ESCOPO: "só app/app/**"; NAV_ALLOWLIST com 7 rotas isentas.
```

**Suggestion:** (pt-br: declare the scope and the allowlist.) Ready text: "Every screen of `app/app/**` has a door on navigation — or an entry in the allowlist of `tests/unit/navegacao-completude.test.ts` with written justification. The CI reprueba a new screen that doesn't have anything to do with it."

### L309 · FALSE · high severity · active-required

> **Four checks are mandatory** to merge into `main` — all checked on branch protection, on the ground on paper

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** (pt-br: replace the numeral with the ruler and add the `imagens-ok` line.) Ready text: "**Los obligatorios** para mergear en `main` son de la branch protection — that's the rule, not this table: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(\", \")'`" + new queue: "| `imagens-ok` | recheck when one of the three images Docker published (`app`, `worker`, `scheduler`) in construye — job `imagens-ok` in `.github/workflows/publish-image.yml` |"

**Test becomes:** tests/unit/readme-checks-obrigatorios.test.ts covering the three files

### L314 · FALSA · gravidade media · contagem

> corre **618 invariantes en 98 archivos**

**Measures with:**

```bash
TEST_DB_CONTAINER=fake npx vitest list --config vitest.db.config.ts | grep -c ' > ' ; ls tests/invariants/*.test.ts | wc -l
```

**Deu:**

```
761 ; 103
```

**Suggestion:** (pt-br: change the number to the command.) Ready text: "...y runs the `tests/invariants/**` suite — RBAC, assignment, reach, enrutamiento, follow-up, webhooks and automation. For the day's number: `TEST_DB_CONTAINER=x npx vitest list --config vitest.db.config.ts | grep -c ' > '`"

### L316 · FALSA · gravidade media · contagem

> runs **44 of 45** specs of Playwright by the frontend

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l ; python3 <soma SPECS_PARTE_1+SPECS_PARTE_2+FORA_DO_CI>
```

**Deu:**

```
disco: 48 ; rodam 47 (25+22) ; fora 1 (vps-fresh-onboarding) ; nao listadas: []
```

**Suggestion:** (pt-br: remove the pair of numbers.) Ready text: "| `e2e` | raise a local Supabase, apply `baseline.sql` and run **all specs of `tests/e2e/` except one** for the frontend — the job itself retests if a disk spec is not in anyone in the three lists. Recuenta con `ls tests/e2e/*.spec.ts | wc -l` |"

### L320 · FRAGIL · gravidade baixa · sobre-o-codigo

> check that a user of the org A sees **cero queues** of the org B at `conversations`, `messages`, `contacts` and `crm_leads`. Before, a control case tests that the queues of org B actually exist

**Measures with:**

```bash
sed -n '200,258p' tests/invariants/rls-isolation.test.ts
```

**Deu:**

```
TABLES tem 12 entradas (conversations ... org_guardrail_layers), não 4. O caso "superuser sees both orgs (seed sanity)" roda DEPOIS do laço, não antes.
```

**Suggestion:** (pt-br: 12 tables and the control comes later.) Ready text: "...check that a user of the org A sees **zero queues** of the org B in each table of the list `TABLES` of `tests/invariants/rls-isolation.test.ts` — today 12, from `conversations` to `org_guardrail_layers`. Each table takes its positive control (the user A continues reading the queues of your own org), and the suite opens proving that the queues of both orgs actually exist — therefore, the test passes with the empty table."

### L337 · FALSA · gravidade media · contagem

> Index of 157 documents, rule of precedence

**Measures with:**

```bash
git ls-files 'docs/**/*.md' | wc -l ; find docs -name '*.md' | wc -l ; grep -n '149' docs/index.md
```

**Deu:**

```
151 ; 161 ; docs/index.md:13 "Mapa dos **149** arquivos .md de docs/ ... régua: git ls-files 'docs/**/*.md' | wc -l"
```

**Suggestion:** (pt-br: replace the total with the ruler.) Ready text: "| [`docs/index.md`]\(docs/index.md\) | Index of documents from `docs/`, with rule of precedence when the documents are discrepant (the index itself shows the rule: `git ls-files 'docs/**/*.md' | wc -l`) |"

### L362 · FALSE · high severity · active-required

> This line is the **complete** list of mandatory gates, by the way

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' ; sed -n '357,358p' README.es.md
```

**Deu:**

```
protection: verify, build-and-size, invariants, e2e, imagens-ok
README.es.md:357: pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell && pnpm build
README.es.md:358: pnpm test:db
=> cobre verify + build-and-size + invariants; NÃO cobre e2e nem imagens-ok.
```

**Suggestion:** (pt-br: say that the line is only what runs locally.) Ready text: "Esa línea es todo lo que puedes correr en **tu propia máquina**, a propósito: correr solo la mitad y descubrir el resto como sorpresa roja después de horas de espera es la peor primera experiencia que este repositorio sabe entregar. Cubre `verify`, `build-and-size` e `invariants`; los otros dos checks obligatorios (`e2e` e `imagens-ok`) solo corren en el CI. La lista viva sale de `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(\", \")'`."

### L380 · FRAGIL · gravidade baixa · pendencia

> **Foundation and platform** — auth (MFA for admin), multi-tenancy with RLS + isolation test

**Measures with:**

```bash
npx tsx <exigeCadastroDeMfa com o estado do install.sh> ; grep -n mfa_required scripts/bootstrap-owner.ts
```

**Deu:**

```
dono do install.sh exige MFA? false ; bootstrap-owner.ts:215 mfa_required: false
```

**Suggestion:** (pt-br: MFA has become optional.) Ready text: "**Foundation and platform** — auth (verification of steps **optional**, required by organization or by platform in Configuration › Security), multi-tenancy with RLS + insulation test, RBAC of 4 roles, audit log append-only, tenant onboarding."

### L423 · FRAGIL · gravidade media · sobre-o-codigo

> **sin** performance tracking and **sin** session replay, which drops to 0 on this path

**Measures with:**

```bash
cat instrumentation-client.ts
```

**Deu:**

```
tracesSampleRate: community ? 0 : 1 ; replaysSessionSampleRate: community ? 0 : 0.1 ; replaysOnErrorSampleRate: 1.0  <-- não depende de `community`
```

**Suggestion:** (pt-br: the ERROR replay is still on.) Ready text: "— **no** performance track and **no** session replay (these are 0 on this path). The replay **of error** is still active, by the way: it only captures when there is an error, that's what explains the stack trace, and it goes up with `maskAllText`/`blockAllMedia`."


## `README.md` — 15

### L121 · FALSE · high severity · active-required

> first admin login requires MFA

**Measures with:**

```bash
cat lib/auth/politica-mfa.ts; sed -n '195,225p' scripts/bootstrap-owner.ts; npx tsx <script que chama exigeCadastroDeMfa({role:'admin', isPlatformAdmin:true, plataformaExige:false, empresaExige:empresaExigeMfa(null)})>
```

**Deu:**

```
dono do install.sh exige MFA? false

scripts/bootstrap-owner.ts:215:    mfa_required: false,   (comentario acima: "`mfa_required: false` EXPLICITO, contra o default `true` da coluna ... deixa-la em `true` significaria ... TODA instalacao nova voltaria a receber o bloqueador de tela cheia")

lib/auth/politica-mfa.ts:67 exigeCadastroDeMfa: `if (p.isPlatformAdmin && p.plataformaExige === true) return true; if (p.role === "admin" && p.empresaExige) return true; return false;`
lib/auth/server.ts:176 requiresMfa() consulta essa politica.
```

**Suggestion:** Open `https://<seu-domínio>` (the padlock takes ~1 min to appear) and log in with admin. **Two-step verification is not required by default** — `install.sh` creates the owner with `mfa_required = false`, on purpose: a full screen blocker right after onboarding is where the fresh install dies. Do you want to demand it? Call **Settings › Security** (the rule lives in `lib/auth/politica-mfa.ts`). Upon onboarding, scan the QR code with the WhatsApp of your number.

**Vira teste:** tests/unit/readme-x-politica-mfa.test.ts: `expect(readFileSync('README.md','utf8')).not.toMatch(/exige MFA/)` enquanto `exigeCadastroDeMfa({role:'admin',isPlatformAdmin:true,plataformaExige:false,empresaExige:false}) === false`

### L164 · FALSA · gravidade media · data-versao

> **Target is the latest published version** (`v1.2.3`), not the top of `main`

**Measures with:**

```bash
git tag -l 'v*' --sort=-v:refname | head -1 ; gh release list --limit 3 ; grep -n "TARGET_TAG=\"\$(git tag" hostgator-setup-kit/update.sh
```

**Deu:**

```
v1.3.0
v1.3.0 — o worker que nunca era atualizado	Latest	v1.3.0	2026-08-13T19:58:03Z
v1.2.1 — correções de segurança		v1.2.1	2026-08-12
hostgator-setup-kit/update.sh:39: [ -n "$TARGET_TAG" ] || TARGET_TAG="$(git tag -l 'v*' --sort=-v:refname | head -1)"
=> o mecanismo ("tag mais nova") está CERTO; o número v1.2.3 nunca existiu — não há tag nem seção no CHANGELOG.
```

**Suggestion:** **The target is the latest published version** — the newest tag, the same as `git tag -l 'v*' --sort=-v:refname | head -1` returns —, not the top of `main`: updating always leads to a version marked and described in [`CHANGELOG.md`]\(CHANGELOG.md\), never to an untested commit.

**Becomes a test:** tests/unit/readme-ponteiros.test.ts: every string `v<x>.<y>.<z>` mentioned in READMEs exists in `git tag -l`

### L171 · FRAGIL · gravidade baixa · sobre-o-codigo

> If `⚠ avisos que não são os esperados` appears, then save the message.

**Measures with:**

```bash
grep -rn 'avisos que' hostgator-setup-kit/ ; sed -n '144,151p' hostgator-setup-kit/update.sh
```

**Deu:**

```
grep 'avisos que' em hostgator-setup-kit/: ZERO ocorrências.
update.sh:146: c_ylw "⚠ Apareceram avisos no banco que NÃO são os esperados:"
update.sh:149: c_grn "✓ banco atualizado (e conversas reorganizadas, se havia bagunça)."
```

**Suggestion:** The script filters this noise and displays `✓ banco atualizado`. If `⚠ Apareceram avisos no banco que NÃO são os esperados:` appears, then save the message.

**Becomes a test:** tests/shell/update-guard.test.sh: every string between backticks in READMEs that presents itself as an output from `update.sh` literally exists in `hostgator-setup-kit/update.sh`

### L233 · FALSA · gravidade media · sobre-o-codigo

> | **CRM** | **Kanban** (where each deal is in the pipeline) · **Contacts** · **Funnels** (steps, business vocabulary and reasons for loss) |

**Measures with:**

```bash
grep -oE 'label: "[^"]+"' lib/navigation/registry.ts ; sed -n '166,210p' lib/navigation/registry.ts
```

**Deu:**

```
labels do grupo crm: "Funis" (href /app/kanban) e "Etapas do funil" (href /app/settings/tenant/pipelines) e "Contatos".
registry.ts:168 comentário: "⚠️ ERA \"Kanban\", e a URL continua sendo. O nome saiu da interface porque o produto tinha CINCO vocabulários para a mesma coisa ... Ficou \"Funis\" porque é o que esta tela É"
registry.ts:196 comentário: "⚠️ ERA \"Funis\" ... lá se ABRE o funil, aqui se CONFIGURA o que ele significa"
```

**Suggestion:** | **CRM** | **Funnels** (your sales funnels — click on one to open the customer table) · **Contacts** · **pipeline stages** (the columns of each pipeline, business vocabulary and reasons for loss) |

**Test becomes:** tests/unit/readme-telas.test.ts: all `label` of `NAV_DESTINATIONS` with `sidebar: true` appears in the screen table of the three READMEs, and no banned labels ("Kanban", "Pipeline") appear

### L237 · FALSA · gravidade baixa · contagem

> | **Organization** | **Team** · **Service Distribution** · **Organization** · **LGPD** · **API Tokens** · **Security** ... |

**Measures with:**

```bash
grep -oE 'label: "[^"]+"' lib/navigation/registry.ts | sed 's/label: //'
```

**Deu:**

```
... "Equipe" "Distribuição de atendimento" "Organização" "Marca" "Billing" "LGPD" "API Tokens"
=> a tela **Marca** (href /app/settings/marca) está no registro de navegação e falta na tabela do README.
```

**Suggestion:** | **Organization** | **Team** · **Service distribution** · **Organization** · **Brand** (white-label: name, logo and color of the installation) · **LGPD** · **API Tokens** · **Security** (MFA, recovery codes, sessions) · Profile, Notifications, Billing |

**Test becomes:** same test as the previous finding: every label from `NAV_DESTINATIONS` appears in the screen table

### L239 · FRAGILE · low severity · active-obligatory

> Every screen has a navigation port — the CI rejects a screen that exists but can only be reached by typing the URL.

**Measures with:**

```bash
npx vitest run tests/unit/navegacao-completude.test.ts ; sed -n '19,46p' tests/unit/navegacao-completude.test.ts
```

**Deu:**

```
Test Files 1 passed (1) / Tests 6 passed (6)
MAS: "ESCOPO: só `app/app/**` — a navegação do tenant. O admin de plataforma (`app/admin/`), o onboarding e as páginas públicas têm navegação própria."
E `const NAV_ALLOWLIST` tem 7 rotas isentas (/app, /app/ai/agents/new, /app/team/invite, /app/settings/tenant/whatsapp, /app/settings/canal-oficial, /app/settings/templates, /app/settings/atualizacao).
```

**Suggestion:** Every `app/app/**` screen has a port in the navigation — or an entry in the `tests/unit/navegacao-completude.test.ts` allowlist with written justification. The IC disapproves new screens that have neither one thing nor the other.

### L307 · FALSA · gravidade baixa · contagem

> │ └── api/v1/ # Canonical REST API (196 route handlers)

**Measures with:**

```bash
find app/api/v1 -name 'route.ts' | wc -l
```

**Deu:**

```
201
```

**Suggestion:** │ └── api/v1/ # Canonical REST API (`find app/api/v1 -name route.ts | wc -l`)

### L331 · FALSE · high severity · active-required

> **Four checks are mandatory** to merge into `main` — all checked in branch protection, not just on paper

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** **The mandatory checks** to merge into `main` are those from branch protection — and that's the ruler, not this table: ```console $ gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' verify, build-and-size, invariants, e2e, imagens-ok ``` (and add the missing line in the table) | `imagens-ok` | fails when any of the three Docker published images (`app`, `worker`, `scheduler`) do not build — job `imagens-ok` in `.github/workflows/publish-image.yml` |

**Test becomes:** tests/unit/readme-checks-obrigatorios.test.ts: for each check mentioned in the README table, `expect(jobsDeWorkflows()).toContain(check)`; and the README cannot declare a numeral ("Four"/"Four"/"Four") of checks

### L336 · FALSA · gravidade media · contagem

> runs **618 invariants in 98 files**

**Measures with:**

```bash
TEST_DB_CONTAINER=fake npx vitest list --config vitest.db.config.ts 2>&1 | grep -c ' > ' ; TEST_DB_CONTAINER=fake npx vitest list --config vitest.db.config.ts 2>&1 | grep ' > ' | cut -d' ' -f1 | sort -u | wc -l ; ls tests/invariants/*.test.ts | wc -l
```

**Deu:**

```
761
     103
     103
```

**Suggestion:** | `invariants` | uploads a clean Postgres, applies `baseline.sql` in **install** mode (`ON_ERROR_STOP=1`) and then in **update** mode (proving idempotency), and runs the suite of `tests/invariants/**` — RBAC, assignment, scope, routing, follow-up, webhooks and automations. For the number of the day: `TEST_DB_CONTAINER=x npx vitest list --config vitest.db.config.ts \| grep -c ' > '` |

**Test becomes:** tests/unit/readme-sem-contagem-podre.test.ts: the README cannot contain an invariant count literal that differs from `vitest list --config vitest.db.config.ts`

### L338 · FALSA · gravidade media · contagem

> runs **44 of 45 specs** Playwright via the frontend

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l ; python3 -c "conta SPECS_PARTE_1 + SPECS_PARTE_2 + FORA_DO_CI de .github/workflows/e2e.yml"
```

**Deu:**

```
disco: 48
parte1 25  parte2 22  rodam 47  fora 1 ['vps-fresh-onboarding.spec.ts']
nao listadas: []
```

**Suggestion:** | `e2e` | goes up Supabase local, applies `baseline.sql` and runs **all specs from `tests/e2e/` except one** through the frontend — the job itself fails if any spec on the disk is not in any of the three lists. Recount with `ls tests/e2e/*.spec.ts \| wc -l` |

**Test:** the gate already exists within e2e.yml (compare NO_DISCO with the three lists); the new test is: the README cannot quote a pair of spec numbers — or, if it does, it matches `ls tests/e2e/*.spec.ts | wc -l`

### L342 · FRAGIL · gravidade baixa · sobre-o-codigo

> proves that a user of org A sees **zero lines** from org B at `conversations`, `messages`, `contacts` and `crm_leads`. Before that, a control case proves that org B's lines actually exist

**Measures with:**

```bash
sed -n '200,258p' tests/invariants/rls-isolation.test.ts
```

**Deu:**

```
const TABLES = [conversations, messages, contacts, crm_leads, org_memory_versions, org_memory_entries, skill_activations, ai_routers, ai_router_decisions, knowledge_searches, contact_field_proposals, org_guardrail_layers] => 12 tabelas, não 4.
O caso "superuser sees both orgs (seed sanity...)" está DEPOIS do laço, não antes; o controle por tabela é `user of org A still reads their own org rows in ${table} (positive control)`.
```

**Suggestion:** Among the invariants is the **RLS isolation test**: creates 2 organizations, simulates JWT claims using the same path `auth.uid()` / `fn_user_org_ids()` that the production policies use, and proves that a user from org A sees **zero rows** from org B in each table in the list `TABLES` of `tests/invariants/rls-isolation.test.ts` — today 12, from `conversations` to `org_guardrail_layers`. Each table carries a positive control (user A continues reading the lines from the org itself) and the suite closes, checking that the lines from the two orgs actually exist — without this, the test would pass with the table empty.

### L360 · FALSA · gravidade media · contagem

> Index of 157 documents, with precedence rule

**Measures with:**

```bash
git ls-files 'docs/**/*.md' | wc -l ; find docs -name '*.md' | wc -l ; grep -n '149' docs/index.md
```

**Deu:**

```
151   (régua declarada dentro do próprio docs/index.md)
161   (todos os .md de docs/, incluindo os 10 da raiz)
docs/index.md:13:Mapa dos **149** arquivos `.md` de `docs/` ... régua: `git ls-files 'docs/**/*.md' | wc -l`
=> 157 não é nenhum dos três números; o próprio índice diz 149 e a régua dele devolve 151.
```

**Suggestion:** | [`docs/index.md`]\(docs/index.md\) | Index of `docs/` documents, with precedence rule when two docs disagree (the index itself has the ruler: `git ls-files 'docs/**/*.md' \| wc -l`) |

**Test becomes:** tests/unit/readme-ponteiros.test.ts: none of READMEs cites a total of docs; or, if you quote, it is equal to `git ls-files('docs/**/*.md').length`

### L386 · FALSE · high severity · active-required

> This line is the **complete** list of mandatory gates, on purpose

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'; grep -n 'pnpm typecheck && pnpm lint' README.md
```

**Deu:**

```
protection: verify, build-and-size, invariants, e2e, imagens-ok
README.md:380: pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell && pnpm build
README.md:381: pnpm test:db
=> a linha cobre `verify` + `build-and-size` + `invariants`. NAO cobre `e2e` nem `imagens-ok`, que sao obrigatorios.
```

**Suggestion:** This line is everything you can run on **your** machine, on purpose: running only half of it and discovering the rest as a red surprise after hours of waiting is the worst first experience this repository knows how to deliver. It covers `verify`, `build-and-size` and `invariants` — the other two mandatory checks (`e2e` and `imagens-ok`) only run on the CI. The live list leaves `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'`.

**Test becomes:** tests/unit/readme-checks-obrigatorios.test.ts: the phrase "complete list of mandatory gates" can only exist if the local command covers ALL contexts in the protection branch

### L406 · FRAGIL · gravidade baixa · pendencia

> **Foundation & platform** — auth (MFA for admin), multi-tenancy with RLS + isolation testing

**Measures with:**

```bash
npx tsx <chama exigeCadastroDeMfa com o estado do install.sh> ; grep -n 'mfa_required' scripts/bootstrap-owner.ts
```

**Deu:**

```
dono do install.sh exige MFA? false
scripts/bootstrap-owner.ts:215: mfa_required: false,
lib/auth/politica-mfa.ts: "o cadastro passa a ser OPCIONAL e ligado numa tela de Configurações"
```

**Suggestion:** **Foundation & platform** — auth (two-step verification **optional**, required by organization or platform in Settings › Security), multi-tenancy with RLS + isolation test, RBAC 4 roles, audit log append-only, tenant onboarding.

### L465 · FRAGIL · gravidade media · sobre-o-codigo

> **without** performance tracking and **without** session replay, which are 0 in this path

**Measures with:**

```bash
cat instrumentation-client.ts ; grep -n 'tracesSampleRate' sentry.server.config.ts sentry.edge.config.ts
```

**Deu:**

```
instrumentation-client.ts:30  tracesSampleRate: community ? 0 : 1,
instrumentation-client.ts:33  replaysSessionSampleRate: community ? 0 : 0.1,
instrumentation-client.ts:34  replaysOnErrorSampleRate: 1.0,      <-- NÃO depende de `community`
sentry.server.config.ts:16 tracesSampleRate: community ? 0 : 1,
Comentário no próprio arquivo: "O replay DE ERRO continua, porque é o que explica o stack trace".
```

**Suggestion:** — **no** performance tracking and **no** session replay (both 0 in this path). The **error** replay remains on, on purpose: it only records when there is an error, which explains the stack trace, and it already goes up with `maskAllText`/`blockAllMedia`.

**Becomes test:** tests/unit/sentry-comunidade.test.ts: with community DSN, `tracesSampleRate === 0 && replaysSessionSampleRate === 0 && replaysOnErrorSampleRate === 1`


## `SECURITY.md` — 4

### L5 · FALSA · gravidade media · sobre-o-codigo

> DeskcommCRM is distributed in rolling release from the `main` branch.

**Measures with:**

```bash
grep -n 'TARGET_TAG="$(git tag' hostgator-setup-kit/update.sh ; gh release list --limit 6 ; sed -n '163,164p' README.md
```

**Deu:**

```
update.sh:39 → `[ -n "$TARGET_TAG" ] || TARGET_TAG="$(git tag -l 'v*' --sort=-v:refname | head -1)"`. Releases: v1.3.0 (2026-08-13), v1.2.1, v1.2.0, v1.1.0, v1.0.0. README:163 → "**O alvo é a última versão publicada** (`v1.2.3`), não o topo da `main`".
```

**Suggestion:** DeskcommCRM is distributed by **marked versions** (`v1.x.y`), published as a release and described in [`CHANGELOG.md`]\(CHANGELOG.md\). `update.sh` always points to the last published version — never to the top of `main`. Security fixes are included in the next version; keep your installation up to date (`bash hostgator-setup-kit/update.sh` on self-host). To find out which is the last one: `gh release list --limit 1`.

**Test becomes:** assert that SECURITY.md does not assert "from the main branch" while hostgator-setup-kit/update.sh resolves the target by `git tag -l 'v*'`

### L9 · FRAGILE · medium severity · active-obligatory

> | `main` (latest) | ✅ |

**Measures with:**

```bash
gh release list --limit 6 ; grep -n 'TARGET_TAG=' hostgator-setup-kit/update.sh | head -3
```

**Deu:**

```
5 releases publicadas (v1.0.0 … v1.3.0, a última em 2026-08-13); o update.sh faz `git checkout "$TARGET_TAG"` da tag mais recente. Nenhuma instalação de cliente roda a `main`.
```

**Suggestion:** | Version | Supported | | --- | --- | | Latest published release (`v1.x.y` most recent) | ✅ | | Previous releases | ❌ |  What's the latest today: `gh release list --limit 1` (or the Releases page).

### L20 · NAO_VERIFICAVEL · low severity · active-required

> **Confirmation of receipt** within 7 days. **Evaluation and response** within 30 days... **Credit** in published advisory

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/security-advisories --jq '.[] | "\(.ghsa_id) criado=\(.created_at) estado=\(.state)"'
```

**Deu:**

```
GHSA-cwqh-j5j7-prrm criado=2026-08-12 estado=triage; GHSA-87qq-3c7m-p22c criado=2026-08-12 estado=triage; GHSA-qmw2-qf85-57vf criado=2026-08-04 estado=triage. Três abertos, **zero publicados** — o mais velho tem 10 dias (dentro dos 30, então o SLA não está violado). O canal de confirmação (comentário no advisory) não é visível pela API.
```

### L29 · FRAGIL · gravidade baixa · sobre-o-codigo

> Authentication bypass/RBAC (roles `viewer`/`agent`/`manager`/`admin`, super-admin)

**Measures with:**

```bash
grep -n 'export type Role\|PAPEIS_HUMANOS' lib/auth/types.ts
```

**Deu:**

```
lib/auth/types.ts:20 → `export type Role = "viewer" | "agent" | "ai_operator" | "manager" | "admin";` (5 papéis). lib/auth/types.ts:30 → `PAPEIS_HUMANOS = ["viewer", "agent", "manager", "admin"]`. O `ai_operator` existe no tipo e não está listado no escopo.
```

**Suggestion:** Authentication/RBAC bypass (tenant roles — the human `viewer`/`agent`/`manager`/`admin` and the agent `ai_operator` — and the platform super admin)

**Test becomes:** assert that every member of `Role` in lib/auth/types.ts appears mentioned in SECURITY.md §Scope


## `docs/DEPLOY-CHECKLIST.md` — 4

### L8 · FRAGIL · gravidade baixa · sobre-o-codigo

> Supabase cloud provisionado pelo `install.sh`

**Measures with:**

```bash
grep -n 'SUPABASE_ACCESS_TOKEN\|Criando o projeto Supabase' hostgator-setup-kit/install.sh | head
```

**Deu:**

```
913:# Com SUPABASE_ACCESS_TOKEN no ambiente e as credenciais ainda vazias, o
916:if [ -z "${NEXT_PUBLIC_SUPABASE_URL:-}" ] && [ -n "${SUPABASE_ACCESS_TOKEN:-}" ]; then
917:  step "Criando o projeto Supabase automaticamente"
919:  || die "Não consegui criar o projeto Supabase. Crie no painel e rode de novo sem SUPABASE_ACCESS_TOKEN."
```

**Suggestion:** | **THE. Self-host VPS** | **the product** — what the customer buys and what the doctrine governs | Supabase cloud: `install.sh` provisions alone **when there is `SUPABASE_ACCESS_TOKEN` in the environment** (L916); without the token, the project is created in the panel and the installer only asks for the credentials |

### L46 · FALSA · gravidade alta · pendencia

> **After release**, `stable` and `X.Y.Z` are the same digest in all three images.

**Measures with:**

```bash
for i in deskcommcrm deskcomm-worker deskcomm-scheduler; do for t in 1.3.0 stable; do echo -n "$i:$t "; docker buildx imagetools inspect ghcr.io/melgarafael/$i:$t --format '{{.Manifest.Digest}}'; done; done
```

**Deu:**

```
os três pares divergem (fc10b029 vs c4bc70b6; 81e5af56 vs 3fe292ca; 4396263b vs a0d5c3ad). O texto narra a divergência como episódio de 19:53→19:58 e o commit 648df229 removeu o gatilho `release:` do workflow — mas NADA reparou a 1.3.0 no registry: a condição de `stable` no metadata-action exige `event_name=='push' && ref_type=='tag'`, então o rebuild das 19:58 moveu `1.3.0` e não moveu `stable`.
```

**Suggestion:** - [ ] **After release**, `stable` and `X.Y.Z` are the same digest in the three images.       In this order, and not before: in v1.3.0 the conference ran before `gh release create`, passed, and `release` himself republished the version above — green at 19:53, divergent at 19:58. **The trigger was removed, but the 1.3.0 divergence was NEVER fixed in the registry: `stable` is still in the 19:53 build and `1.3.0` in the 19:58 build. Do not instruct anyone to use `stable` as "a 1.3.0" without looping doctrine item 10 first.**

### L63 · FALSA · gravidade media · sobre-o-codigo

> The previous version is noted (it is a line from `.env`: `APP_IMAGE`)

**Measures with:**

```bash
grep -rn 'APP_IMAGE\|WORKER_IMAGE\|SCHEDULER_IMAGE' hostgator-setup-kit/update.sh
```

**Deu:**

```
190:# antigo grava só `APP_IMAGE`, e o worker fica seguindo um canal móvel.
194:export APP_IMAGE="${IMG_APP}:${VERSAO_ALVO}"
195:export WORKER_IMAGE="${IMG_WORKER}:${VERSAO_ALVO}"
196:export SCHEDULER_IMAGE="${IMG_SCHEDULER}:${VERSAO_ALVO}"
```

**Suggestion:** - [ ] The previous version is noted — there are **three** lines of `.env`: `APP_IMAGE`, `WORKER_IMAGE` and `SCHEDULER_IMAGE` (`update.sh` records all three, L194-196). Noting only the first one is the defect that the three pin came to fix: the rollback would return the app and leave the worker and scheduler in the new version

**Test becomes:** assert: every variable `*_IMAGE` that hostgator-setup-kit/update.sh exports appears in the Rollback block of docs/DEPLOY-CHECKLIST.md

### L77 · FRAGIL · gravidade baixa · sobre-o-codigo

> Vercel's pipeline deploys every push to `main` and **does not apply any migration**

**Measures with:**

```bash
ls vercel.json ; grep -rn 'supabase db push\|db push\|migration' .github/workflows/*.yml
```

**Deu:**

```
ls: vercel.json: No such file or directory
.github/workflows/e2e.yml:181: - name: Subir Supabase local (sem a cadeia de migrations)
.github/workflows/e2e.yml:183: mv supabase/migrations /tmp/migrations-off
(nenhum workflow aplica migration em banco remoto)
```

**Suggestion:** - [ ] **Migrations applied in the Vercel** database — `supabase/migrations/`, and **check**: no repo artifact applies migration (`ls vercel.json` → absent; `grep -rn 'db push' .github/workflows/` → empty), and the deploy trigger is Vercel configuration, outside the repo. On 2026-08-04, production ran code in front of the bank and the inbox returned 500 (`42703`)


## `docs/adr/0001-packaging-and-distribution.md` — 7

### L24 · FRAGIL · gravidade media · contagem

> it has existed since 2026-07-02, with 258 publication workflow executions and 4 releases

**Measures with:**

```bash
gh run list --workflow=publish-image.yml --limit 500 --json conclusion --jq 'length' ; gh release list --limit 50 --json tagName --jq 'length'
```

**Deu:**

```
285
5
```

**Suggestion:** Investigating the repository showed otherwise: it has existed since 2026-07-02 (commit `7edd153f`, which created `.github/workflows/publish-image.yml`), with hundreds of green runs and published releases. The numbers rot with each push, so the ruler goes together: `gh run list --workflow=publish-image.yml --limit 500 --json conclusion --jq 'length'` and `gh release list --limit 50 --json tagName --jq 'length'`. What was missing wasn't the pipeline — it was the **rule** that decides what goes into it, and a gate that enforces it.

### L34 · FALSA · gravidade media · sobre-o-codigo

> is the namespace that CI already publishes (`IMAGE_NAME: ${{ github.repository }}`)

**Measures with:**

```bash
grep -rn 'IMAGE_NAME' .github/ ; grep -n 'images:' .github/workflows/publish-image.yml
```

**Deu:**

```
(grep IMAGE_NAME: zero linhas)
103:          images: ${{ env.REGISTRY }}/${{ github.repository_owner }}/${{ matrix.name }}
```

**Suggestion:** **Chosen because** it is the namespace that CI already publishes (`images: ${{ env.REGISTRY }}/${{ github.repository_owner }}/${{ matrix.name }}`, in `.github/workflows/publish-image.yml`), that compose already consumes, and — decisively — that is **recorded in `.env` of each installed client**, in `install.sh` and in `update.sh`, as a literal string.

### L46 · FALSA · gravidade media · sobre-o-codigo

> the tests that match the string (`tests/shell/update-guard.test.sh`, `hostgator-setup-kit/test-validators.sh`, `tests/unit/packaging-artefato-do-cliente.test.ts`)

**Measures with:**

```bash
grep -c 'melgarafael' tests/unit/packaging-artefato-do-cliente.test.ts ; grep -rln 'ghcr.io/melgarafael' --exclude-dir=node_modules . | grep -E 'tests/|hostgator-setup-kit/test'
```

**Deu:**

```
0
tests/shell/update-guard.test.sh
hostgator-setup-kit/test-validators.sh
```

**Suggestion:** ... the tests that match the string (`tests/shell/update-guard.test.sh`, `hostgator-setup-kit/test-validators.sh`) and the docs — **plus** the `.env` of each live installation, which is the part that no commit reaches. (`tests/unit/packaging-artefato-do-cliente.test.ts` goes into the cost for another reason: it stores the compose shape and workflow triggers, not the namespace string.) Ruler to double-check before quoting this paragraph: `grep -rln "ghcr.io/melgarafael" --exclude-dir=node_modules .`

**Becomes a test:** tests/unit/packaging-artefato-do-cliente.test.ts: it("the ADR only lists files that contain the string as a namespace guard") — for each path mentioned in §D1 as a test that 'matches the string', require grep('ghcr.io/melgarafael') > 0

### L126 · FALSA · gravidade alta · pendencia

> **We haven't won yet:** the image gate only fails the merge after `imagens-ok` enters branch protection... Meanwhile, the job runs in PR and reports, but does not block.

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** **We also gained the gate:** `imagens-ok` is a mandatory status check for `main` — merges with a broken image do not pass. Ruler, because this line has spent a whole day stating the opposite after the check already blocked: ```console $ gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' verify, build-and-size, invariants, e2e, imagens-ok ``` In PR the image is built and discarded: the gate is the build, not the publication (`push: ${{ github.event_name != 'pull_request' }}`).

**Turns into a test:** tests/unit/packaging-artefato-do-cliente.test.ts: it("the ADR does not state that imagens-ok is non-blocking") — read docs/adr/0001-packaging-and-distribution.md and fail if married /images-ok[^\n]*(does not block|not yet|enter the protection branch)/i, since the job exists in .github/workflows/publish-image.yml

### L144 · FRAGIL · gravidade baixa · contagem

> 10 published and public tags; `tags/list` anonymous responds, manifest from `latest` = 200

**Measures with:**

```bash
TOKEN=$(curl -s 'https://ghcr.io/token?scope=repository:melgarafael/deskcommcrm:pull&service=ghcr.io' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])'); curl -s -H "Authorization: Bearer $TOKEN" https://ghcr.io/v2/melgarafael/deskcommcrm/tags/list | python3 -c 'import sys,json;t=json.load(sys.stdin)["tags"];print(len(t),sorted(t))' ; curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" https://ghcr.io/v2/melgarafael/deskcommcrm/manifests/latest
```

**Deu:**

```
13 ['1.0', '1.0.0', '1.1', '1.1.0', '1.2', '1.2.0', '1.2.1', '1.3', '1.3.0', 'latest', 'main', 'quebrada-teste', 'stable']
200
```

**Suggestion:** published and public tags — `tags/list` anonymous responds and `latest`'s manifest returns 200 (the number grows with each release; count in the registry, not here). Probable cause of error: `gh api users/…/packages` returns **403** without scope `read:packages` — blind instrument read as absence

### L146 · FRAGIL · gravidade baixa · contagem

> existe desde 2026-07-02; 258 runs, 252 verdes

**Measures with:**

```bash
git log --diff-filter=A --format='%h %ad' --date=short -- .github/workflows/publish-image.yml ; gh run list --workflow=publish-image.yml --limit 500 --json conclusion --jq 'length, ([.[]|select(.conclusion=="success")]|length)'
```

**Deu:**

```
7edd153f 2026-07-02
285
278
```

**Suggestion:** exists since 2026-07-02 (`7edd153f` created the workflow); the overwhelming majority of rums are green — count with `gh run list --workflow=publish-image.yml --limit 500 --json conclusion --jq 'length, ([.[]|select(.conclusion=="success")]|length)'` before citing a number

### L150 · FALSA · gravidade media · ponteiro

> the repo already documented this failure mode in `_common.sh:294-299`

**Measures with:**

```bash
sed -n '294,299p' hostgator-setup-kit/_common.sh ; grep -n 'up -d` FALHA' hostgator-setup-kit/_common.sh
```

**Deu:**

```
294:    val="${val//\"'\\''\"/\"'\"}"
295:    ;;
296:  esac
297:  printf -v "$key" '%s' "$val"
298:  export "${key?}"
299:  done < "$file"
---
483:# referência, o `up -d` FALHA e o contêiner não sobe, mesmo com a imagem já no
```

**Suggestion:** ... The real trigger is `up -d` — and the repo already documented this failure mode in `gravar_imagens`'s comment, in `hostgator-setup-kit/_common.sh`. Line number rots with each edit of the script; the ruler is `grep -n 'up -d\` FAIL' hostgator-setup-kit/_common.sh`.

**Becomes test:** tests/unit/docs-ponteiros.test.ts: it("pointer file:ADR line points to the right subject") — for each `<arquivo>:<n>-<m>` cited, require that the excerpt contains a term from the context ('up -d'), otherwise fail


## `docs/doctrine/packaging.md` — 10

### L42 · FRAGIL · gravidade baixa · contagem

> | Exemplos | `deskcommcrm`, `deskcomm-worker` |

**Measures with:**

```bash
grep -n -A12 'matrix:' .github/workflows/publish-image.yml | grep 'name:'
```

**Deu:**

```
- name: deskcommcrm
- name: deskcomm-worker
- name: deskcomm-scheduler
```

**Suggestion:** | Examples | `deskcommcrm`, `deskcomm-worker`, `deskcomm-scheduler` |

**Becomes a test:** tests/unit/packaging-artefato-do-cliente.test.ts: the entire `name:` of the publish-image.yml matrix appears cited in docs/doctrine/packaging.md — a fourth image, one day, enters the gate and disappears from the doctrine

### L51 · FRAGIL · gravidade media · sobre-o-codigo

> `waha` and `srh` — which play WhatsApp and rate limit — are actually pinned (exact tag and digest)

**Measures with:**

```bash
grep -n 'image:' docker-compose.prod.yml
```

**Deu:**

```
132: image: ${WAHA_IMAGE:-devlikeapro/waha:latest-2026.7.2}
153: image: redis:7-alpine
175: image: hiett/serverless-redis-http@sha256:5b0bb9239fce53abf87b2018a7a0deb9ec7bd900c5360738fe5fbeeb426f9150
212: image: caddy:2-alpine
```

**Suggestion:** `waha` and `srh` — which play WhatsApp and rate limit — are actually pinned: the WAHA by exact tag (`devlikeapro/waha:latest-2026.7.2`) and the `srh` by digest. Neither of them walks alone inside a major. Check it out: `grep -n 'image:' docker-compose.prod.yml`.

### L133 · FRAGIL · gravidade baixa · data-versao

> writes a **version tag** (`1.2.1`) to the client's `.env`, never `latest`, `main` or `stable`

**Measures with:**

```bash
ghcr_status deskcomm-worker 1.2.1 ; ghcr_status deskcomm-scheduler 1.2.1
```

**Deu:**

```
deskcomm-worker:1.2.1 -> 404
deskcomm-scheduler:1.2.1 -> 404
```

**Suggestion:** Change the example to a version that exists in the three images: "write a **version tag** (`1.3.0`) to the client's `.env`, never `latest`, `main` or `stable`" — and the same in the first line of the channel table (line 254). Using `1.2.1` as an example of the desired state contradicts the paragraph 13 lines below, which says that `deskcomm-worker:1.2.1` will never exist: no installation can be created pinned to that number.

### L136 · FALSA · gravidade alta · contagem

> Two exceptions, both deliberate and both with on-screen warning

**Measures with:**

```bash
grep -n 'VERSAO_ALVO=\|trio_publicado' hostgator-setup-kit/install.sh | sed -n '1,12p' ; sed -n '1036,1060p' hostgator-setup-kit/install.sh
```

**Deu:**

```
1024: VERSAO_ALVO="$(ultima_versao_publicada …)"
1037: if [ -n "$VERSAO_ALVO" ] && trio_publicado "$VERSAO_ALVO"; then   # pina a versão
1039: elif trio_publicado "stable"; then
1042:   VERSAO_ALVO="stable"        <-- 3º caminho, grava TAG MÓVEL no .env
1045: elif [ -n "$VERSAO_ALVO" ]; then  # constrói worker/scheduler na VPS
1056:   VERSAO_ALVO="latest"
```

**Suggestion:** Three exceptions, all deliberate and all with a warning on the screen — because failing closed here would be refusing to install due to not being able to resolve a number: 1. **The most recent version does not yet have the three images published** (the git tag is born minutes before them): it goes to channel `stable` and warns. It is the most likely path in the first minutes of a release. 2. **No network or no tag on the remote**, it goes to `latest` and notifies you. Trading predictability for availability is the wrong thing to do in an installation that has already started. 3. **Whoever fills out `.env` by hand** from `.env.hostgator.example` onwards receives `stable` — the safe ground for those who will not take part in the interview. `--yes` with the template preserves this value.  The entire cascade is at `grep -n 'VERSAO_ALVO=' hostgator-setup-kit/install.sh` — read there before trusting this list.

**Test becomes:** tests/shell: for each assignment of VERSAO_ALVO to a mobile tag in install.sh, the doctrine needs to name the exception — assert that the set {stable, latest} extracted from `grep -oE 'VERSAO_ALVO="(stable|latest)"' install.sh` is fully cited in the exception block of invariant 3

### L230 · FALSA · gravidade alta · pendencia

> **Valid from the next release.** No images already published load `APP_VERSION` … The entire park installed today responds `desconhecido`

**Measures with:**

```bash
# config blob das imagens no GHCR (docker daemon fora do ar; li o registry direto)
python3 scratchpad/ghcr_cfg.py deskcommcrm 1.2.1 ; python3 scratchpad/ghcr_cfg.py deskcommcrm 1.3.0 ; python3 scratchpad/ghcr_cfg.py deskcomm-worker 1.3.0 ; gh release list --limit 2
```

**Deu:**

```
deskcommcrm:1.2.1  APP_VERSION env: AUSENTE
deskcommcrm:1.3.0  APP_VERSION env: ['APP_VERSION=1.3.0']
deskcomm-worker:1.3.0  APP_VERSION env: ['APP_VERSION=1.3.0']
deskcommcrm:stable APP_VERSION=1.3.0 | deskcommcrm:latest APP_VERSION=840917e
gh release list: v1.3.0 … Latest … 2026-08-13T19:58:03Z
```

**Suggestion:** > **Where it already applies.** Every image published from v1.3.0 onwards carries `APP_VERSION` — measured on 2026-08-14 directly in the registry: `deskcommcrm:1.3.0` and `deskcomm-worker:1.3.0` bring `APP_VERSION=1.3.0`; `1.2.1` doesn't bring any. Those who still run images prior to 1.3.0 respond `desconhecido`, which is the honest answer and the reason why fallback is no longer a plausible number. To find out what YOUR image carries: `docker run --rm ghcr.io/melgarafael/deskcommcrm:<tag> node -e 'console.log(process.env.APP_VERSION)'`.

### L234 · FALSA · gravidade media · ponteiro

> Item 9 of the release checklist fails against 1.2.1 on purpose.

**Measures with:**

```bash
grep -n '^\[ \] [0-9]' docs/doctrine/packaging.md | sed -n '8,10p'
```

**Deu:**

```
[ ] 8. A imagem reporta a versão certa: docker run … node -e 'console.log(process.env.APP_VERSION)' → X.Y.Z
[ ] 9. `gh release create vX.Y.Z` com as notas do CHANGELOG
[ ] 10. SÓ AGORA: `stable` e X.Y.Z são o MESMO digest
```

**Suggestion:** Item 8 of the release checklist fails against 1.2.1 on purpose.

**Becomes a test:** tests/unit: parse the items `[ ] N.` from the checklist and assert that the item mentioned in invariant 7 is the one that contains `APP_VERSION` — pointer by number breaks silently when someone inserts an item in the middle

### L256 · FRAGIL · gravidade media · data-versao

> | `stable` | implementer validating before updating clients | yes | `always` | the **last release** published |

**Measures with:**

```bash
for i in deskcommcrm deskcomm-worker deskcomm-scheduler; do for t in 1.3.0 stable; do python3 scratchpad/ghcr_cfg.py $i $t | head -1; done; done
```

**Deu:**

```
deskcommcrm:1.3.0  top-digest=sha256:fc10b029…  | deskcommcrm:stable  top-digest=sha256:c4bc70b6…
deskcomm-worker:1.3.0 sha256:81e5af56… | deskcomm-worker:stable sha256:3fe292ca…
deskcomm-scheduler:1.3.0 sha256:4396263b… | deskcomm-scheduler:stable sha256:a0d5c3ad…
(os dois lados carregam revision=9bd59e9 e APP_VERSION=1.3.0 — builds distintos do mesmo commit)
```

**Suggestion:** Add to the note in item 10 (after "The trigger was removed..."): **The v1.3.0 divergence is still alive in the registry.** Measured on 2026-08-14, `stable` and `1.3.0` are DIFFERENT digests in the three images — same `revision` (9bd59e9) and even `APP_VERSION` (1.3.0), different builds. The fix was in the trigger, not in what was already published: running item 10 against 1.3.0 today fails, and that is as expected. The first release in which item 10 should hit is the next one.

### L350 · FRAGIL · gravidade baixa · data-versao

> Delete branch tags from the three packages — `docs-doutrina-packaging` and any others that were born from a test `workflow_dispatch`.

**Measures with:**

```bash
ghcr_status() { … }; for i in deskcommcrm deskcomm-worker deskcomm-scheduler; do for t in docs-doutrina-packaging quebrada-teste; do echo "$i:$t -> $(ghcr_status $i $t)"; done; done
```

**Deu:**

```
deskcommcrm:docs-doutrina-packaging -> 404
deskcommcrm:quebrada-teste -> 200
deskcomm-worker:docs-doutrina-packaging -> 404 | quebrada-teste -> 404
deskcomm-scheduler:docs-doutrina-packaging -> 404 | quebrada-teste -> 404
```

**Suggestion:** Delete branch tags from all three packages — any born from a test `workflow_dispatch`. Branch tag is a work artifact: if it stays, it becomes an orphan channel that someone mistakenly pins thinking it is a release, and it never moves again. To list what exists: `ghcr_status <imagem> <tag>` above, or `gh api /user/packages/container/<imagem>/versions --jq '.[].metadata.container.tags'`. The registry still loads `quebrada-teste` (only in `deskcommcrm`) as a reminder; `docs-doutrina-packaging` has already been deleted — 404 in all three on 2026-08-14.

### L367 · FRAGIL · gravidade baixa · data-versao

> REQUIRES SCOPE THAT THE DEFAULT `gh` TOKEN DOES NOT HAVE. Measured in the 1.3.0 cutoff: with `gist, read:org, repo, workflow` the API returns 403

**Measures with:**

```bash
gh auth status 2>&1 | grep -i 'scopes'
```

**Deu:**

```
- Token scopes: 'delete:packages', 'gist', 'read:org', 'read:packages', 'repo', 'workflow'
```

**Suggestion:** REQUIRES SCOPE THAT THE DEFAULT `gh` TOKEN DOES NOT HAVE — in the 1.3.0 cut, with `gist, read:org, repo, workflow`, the API returned 403 for both listing and deleting package version. Check YOUR token before arriving here: `gh auth status | grep -i scopes` needs to show `read:packages` and `delete:packages`; if missing, `gh auth refresh -h github.com -s read:packages,delete:packages`.

### L390 · FALSA · gravidade alta · pendencia

> broken image fails — **as soon as the check enters the protection branch** (see invariant 2)

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** | CI (mechanical) | `imagens-ok` in `publish-image.yml` | broken image fails the merge — check from `main` is required. Check the source before trusting this line: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'` |

**Test becomes:** tests/unit/packaging-artefato-do-cliente.test.ts: the text of docs/doctrine/packaging.md and CONTRIBUTING.md cannot contain /as soon as the check enters|still does not block merge|not yet mandatory/ — freezes the pending sentence that has already rotted twice in this same file


## `docs/index.md` — 10

### L5 · FALSA · gravidade media · data-versao

> last_updated: 2026-07-29

**Measures with:**

```bash
git log -1 --format='%h %ad %s' --date=short -- docs/index.md
```

**Deu:**

```
64ff6f3e 2026-08-13 docs(incidente): runbook de remediação do worker congelado — declarado NÃO ENSAIADO
```

**Suggestion:** last_updated: 2026-08-13 # ruler: git log -1 --format=%ad --date=short -- docs/index.md

**Becomes test:** tests/unit/docs-ponteiros.test.ts: it("last_updated of the index matches the last commit that touched it") — compare the field with git log -1 --format=%ad --date=short -- docs/index.md

### L8 · FALSA · gravidade media · data-versao

> audited_against: origin/main @ 789dfa6 (v1.0.0, 2026-07-27)

**Measures with:**

```bash
git rev-list -n1 v1.0.0 ; git log -1 --format='%h %ad' --date=short 789dfa6
```

**Deu:**

```
3ae07056055b8a8a3ab00e53d641e954e10f3480
789dfa6f 2026-07-29
```

**Suggestion:** audited_against: origin/main @ 789dfa6 (2026-07-29 — two days and a few commits AFTER the v1.0.0 tag, which is 3ae07056 from 2026-07-27)

**Becomes a test:** tests/unit/docs-ponteiros.test.ts: it("the front-matter of the index does not label the audited SHA with a tag that is not its own") — if `audited_against` cites `vX.Y.Z`, requires `git rev-list -n1 vX.Y.Z` == the SHA cited

### L13 · FALSA · gravidade media · contagem

> Map of **149** files `.md` from `docs/`, spread across **24** subfolders — ruler: `git ls-files 'docs/**/*.md' | wc -l`.

**Measures with:**

```bash
git ls-files 'docs/**/*.md' | wc -l ; git ls-files -- docs/ | grep -c '\.md$' ; git ls-files 'docs/**/*.md' | xargs -n1 dirname | sort -u | wc -l
```

**Deu:**

```
151
161
24
```

**Suggestion:** Map of `.md` files from `docs/`. The number rots with each new doc, so it doesn't live here — **count**: `git ls-files 'docs/**/*.md' | wc -l` (subfolders with doc: `git ls-files 'docs/**/*.md' | xargs -n1 dirname | sort -u | wc -l`). It exists because documentation grew without an entry point: without this index, humans and agents cannot find what has already been decided and rewrite over it.

**Test becomes:** tests/unit/docs-ponteiros.test.ts: it("index does not fix doc count") — fail if line 13 of docs/index.md contains a 2+ digit numeric literal before 'files `.md`'

### L113 · FALSA · gravidade alta · pendencia

> measured impact and the two remediation routes. **Not yet tested**

**Measures with:**

```bash
sed -n '1,12p' docs/runbooks/remediar-worker-congelado.md; grep -c '\[ENSAIADO\]' docs/runbooks/remediar-worker-congelado.md
```

**Deu:**

```
> ## Estado do ensaio: **U6-b EXECUTADO em 2026-08-13, com uma ressalva que muda o procedimento**
> O ensaio rodou numa VPS real, com estado legado **reproduzido** (não simulado): clone no commit `ee520110` ... o worker migrou de imagem local (`2174fb4f`) para a publicada ... 69 → 73 tabelas
(marcadores [ENSAIADO] nas seções 5.0/A1/A3/A4/A5)
```

**Suggestion:** | [`runbooks/remediar-worker-congelado.md`]\(runbooks/remediar-worker-congelado.md\) | **Incident: frozen worker** — diagnosis (`diagnostico.sh`), measured impact and the two remediation routes. **Tested on a real VPS (U6-b, 2026-08-13)**, with a caveat that changes the procedure: the **first** execution of `update.sh` does not change the worker. Read the runbook header before operating |

**Becomes a test:** tests/unit/docs-ponteiros.test.ts: it("the index does not declare untested a runbook that declares itself tested") — if docs/index.md matches /Not yet tested/ on the line that mentions remediar-worker-congelado.md, fail when the runbook contains /EXECUTED in \d{4}-\d{2}-\d{2}/

### L113 · FALSA · gravidade media · pendencia

> **Incident: frozen worker** — diagnosis (`diagnostico.sh`), measured impact and the two remediation routes. **Not yet tested**

**Measures with:**

```bash
grep -n 'remediar-worker-congelado' docs/index.md docs/testing/user-journey-map.md
```

**Deu:**

```
docs/index.md:113  … **Ainda não ensaiado**
docs/testing/user-journey-map.md:585  | U6 `[P0]` | … | **EXECUTADO 2026-08-13** (U6-b, U6-c e **aplicado em produção**) …
```

**Suggestion:** | [`runbooks/remediar-worker-congelado.md`]\(runbooks/remediar-worker-congelado.md\) | **Incident: frozen worker** — diagnosis (`diagnostico.sh`), measured impact and the two remediation routes. **Tested (U6-b/U6-c) and applied in project production on 2026-08-13**; what the essays didn't cover is in §6 |

### L114 · FALSA · gravidade media · pendencia

> **Activation of the packaging doctrine** — the 3 steps that do not fit in a PR (public package, mandatory check, first release)

**Measures with:**

```bash
sed -n '1,13p' docs/runbooks/ativar-packaging.md
```

**Deu:**

```
> **CONCLUÍDO em 2026-08-14. Este runbook é histórico** — guardado porque descreve o procedimento e as armadilhas de cada passo, não porque haja algo a fazer.
> | 1–2. Pacotes públicos | feito | ... | 3. `imagens-ok` obrigatório | feito | ... | 4. Primeira release completa | feito | v1.3.0 | 5. Tag de ensaio apagada | feito |
```

**Suggestion:** | [`runbooks/ativar-packaging.md`]\(runbooks/ativar-packaging.md\) | **Activation of packaging doctrine — COMPLETED on 2026-08-14.** History: saves the procedure and pitfalls of steps that did not fit into a PR (public package, `imagens-ok` mandatory, first release complete, test tag deleted) |

### L135 · FALSA · gravidade alta · contagem

> **Raiz (em voo):** `HANDOFF.md` (follow-up), `HANDOFF-harness-evolution.md`, `HANDOFF-operacao-visivel.md`

**Measures with:**

```bash
ls HANDOFF*.md
```

**Deu:**

```
HANDOFF-conversa-vira-lead.md  HANDOFF-followup-vivo.md  HANDOFF-fv-w1-fila.md  HANDOFF-harness-evolution.md  HANDOFF-ia-360.md  HANDOFF-marca-propria.md  HANDOFF-operacao-visivel.md  HANDOFF-sistema-vivo-consertos.md  HANDOFF-tres-papeis.md  HANDOFF.md   (10 arquivos; a lista do índice cita 3)
```

**Suggestion:** - **Root (in flight):** the list doesn't fit here without rotting — the signal is the file, not this line. List with `ls HANDOFF*.md`; everything that appears is in flight, and what was closed has migrated to [`handoffs/`]\(handoffs/\).

**Test becomes:** tests/unit/docs-ponteiros.test.ts: it("the index does not enumerate HANDOFF from the root") — fail if docs/index.md lists by name a proper subset of ls('HANDOFF*.md') in section 8

### L138 · FRAGIL · gravidade baixa · contagem

> [`superpowers/`]\(superpowers/\) — `plans/` and `specs/` wave-dated, plus `handoffs/`

**Measures with:**

```bash
ls docs/superpowers/
```

**Deu:**

```
handoffs  plans  reports  specs
```

**Suggestion:** - [`superpowers/`]\(superpowers/\) — `plans/`, `specs/` and `reports/` dated by wave, plus `handoffs/`

### L146 · FALSA · gravidade media · ponteiro

> `graphify-out/` — repository graph (7310 nodes, 17705 edges, 538 communities in the last generation).

**Measures with:**

```bash
ls graphify-out/ ; git ls-files | grep -c '^graphify-out/' ; grep -n graphify .gitignore
```

**Deu:**

```
ls: graphify-out/: No such file or directory
0
100:# graphify (análise local de knowledge graph)
101:graphify-out/
```

**Suggestion:** `graphify-out/` — repository graph, **generated locally and outside of git** (`.gitignore:101`): in a new clone the directory does not exist. Generate with `/graphify .` before querying; we, edges and communities come from the `GRAPH_REPORT.md` of that generation, not this index — which has no way to measure them. `GRAPH_REPORT.md` brings god nodes, hyperedges and communities. **Generated — do not edit.**

**Becomes a test:** tests/unit/docs-ponteiros.test.ts: it("doc pointer does not point to gitignored path without saying so") — if docs/index.md cites a path that `git check-ignore` resolves, require the word 'generated'/'outside git' on the same line

### L160 · FALSA · gravidade alta · pendencia

> `docs/architecture/` contains only the agent-turn diagram; the doctrine... calls for the "living map" of architecture to reflect every new piece with ≥2 edges — **UNIDENTIFIED** if this is being fulfilled, and is the most relevant documentary gap left.

**Measures with:**

```bash
ls docs/architecture/ && ls docs/architecture/*.architecture.json | wc -l
```

**Deu:**

```
agent-turn.html  agent-turn.workflow.json  atualizacao-self-service.architecture.json  crm-vivo.architecture.json  escalacao-ciclo-humano.architecture.json  followup-dossie.architecture.json  gestao-funis.architecture.json  ia-360-organizar.architecture.json  ia-360-retencao.architecture.json  indice-de-atrito.architecture.json  marca-propria.architecture.json  README.md
10
```

**Suggestion:** - `docs/architecture/` **no longer a gap**: in addition to the agent-turn diagram, it brings together the living maps `*.architecture.json` required by item 13 of the DoD, with its own `README.md`. Check the coverage before stating that the doctrine is or is not being fulfilled: `ls docs/architecture/*.architecture.json | wc -l`.

**Becomes test:** tests/unit/mapas-de-arquitetura.test.ts (already exists): add it("the index does not declare docs/architecture/ empty") — fail if docs/index.md matches /architecture\/` only contains/ while there is >1 file *.architecture.json


## `docs/runbooks/ativar-packaging.md` — 9

### L3 · FRAGIL · gravidade alta · pendencia

> **COMPLETED on 2026-08-14. This runbook is historic** — saved because it describes the procedure and pitfalls of each step, not because there is anything to do.

**Measures with:**

```bash
docker buildx imagetools inspect ghcr.io/melgarafael/deskcommcrm:stable --format '{{.Manifest.Digest}}' ; docker buildx imagetools inspect ghcr.io/melgarafael/deskcommcrm:1.3.0 --format '{{.Manifest.Digest}}'
```

**Deu:**

```
stable → sha256:c4bc70b606c8e63f3fc9557ed31b1a211b58beaac3b67509eb0c8acbc0dbaead
1.3.0  → sha256:fc10b029e326792e9972bb712b7392f9c7ba7014c749f2ba5e59f6a3b7a7f0ad
(item 10 do §Checklist de release, docs/doctrine/packaging.md:341, reprova)
```

**Suggestion:** > **The five steps were taken (the last one on 2026-08-14). This runbook is historical** — > saved because it describes the procedure and pitfalls of each step. > **It does not confirm that the state continues to be valid**, and one item remains open: `stable` > and `1.3.0` are in different digests in the three packages (§4). Recheck each line with the corresponding section command before trusting it.

### L10 · FRAGIL · gravidade alta · pendencia

> 4. First complete release | done | v1.3.0; `1.3.0` and `stable` in all three packages

**Measures with:**

```bash
for i in deskcommcrm deskcomm-worker deskcomm-scheduler; do for t in 1.3.0 stable; do echo -n "$i:$t "; docker buildx imagetools inspect ghcr.io/melgarafael/$i:$t --format '{{.Manifest.Digest}}'; done; done
```

**Deu:**

```
deskcommcrm:1.3.0 sha256:fc10b029e326… / deskcommcrm:stable sha256:c4bc70b606c8…
deskcomm-worker:1.3.0 sha256:81e5af567cc8… / deskcomm-worker:stable sha256:3fe292cad2bd…
deskcomm-scheduler:1.3.0 sha256:4396263ba807… / deskcomm-scheduler:stable sha256:a0d5c3ad2296…
(pares divergentes nas TRÊS; até as camadas amd64 diferem: 42d064f0… vs 198c494e…)
```

**Suggestion:** > | 4. First complete release | **partial** | v1.3.0 published in all three packages; **item 10** of the doctrine checklist (`stable` and `1.3.0` in the SAME digest) **doesn't match** — `stable` still points to the 19:53 build. Run the Release Checklist loop before trusting the channel |

### L11 · FALSA · gravidade media · ponteiro

> | 5. Test tag deleted | done | `docs-doutrina-packaging` → 404 in all three |

**Measures with:**

```bash
grep -n '^#\+ ' docs/runbooks/ativar-packaging.md
```

**Deu:**

```
52:## 1. Merge do PR na `main`
67:## 2. Tornar os dois pacotes novos PÚBLICOS
91:## 3. `imagens-ok` vira status check obrigatório
125:## 4. Primeira release completa
144:## 5. Ensaio numa VPS real
(a linha 5 da tabela NÃO é o §5 do corpo — "tag de ensaio apagada" é o item 11 do checklist da doutrina; o §5 do corpo, o ensaio na VPS, não tem linha nenhuma na tabela)
```

**Suggestion:** > | 5. Testing on a real VPS (§5) | done | U6-c on 2026-08-13: `/api/v1/health` → `1.3.0` in updated installation; evidence in [`remediar-worker-congelado.md`]\(remediar-worker-congelado.md\) §6 | > | Extra: essay tag deleted (item 11 of the doctrine) | done | `docs-doutrina-packaging` → 404 in all three |

**Test:** assert: each numbered line of the runbook status table matches a heading `## N.` of the file itself

### L19 · FALSA · gravidade media · pendencia

> As long as they are not given, part of the doctrine is advice, not gate — and the text says so wherever that is the case.

**Measures with:**

```bash
grep -rn 'Pendência de ativação' docs/doctrine/packaging.md CLAUDE.md CONTRIBUTING.md ; sed -n '112,116p' docs/doctrine/packaging.md
```

**Deu:**

```
(grep: nenhuma ocorrência)
112: > **Ativado.** `imagens-ok` **é** required check da `main`. Medido em 2026-08-14:
116: > verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** This document exists because the delivery of the [packaging doctrine]\(../doctrine/packaging.md\) had three steps that **could not be within the PR**: two depended on repository administration and one depended on the images existing. All three were given, and the text of the doctrine no longer carries a pending reservation — invariant 2 says **Activated** (check with `grep -n 'Ativado' docs/doctrine/packaging.md`).

### L119 · FRAGIL · gravidade baixa · pendencia

> Having done this, **remove the "Activation Pending"** from invariant 2 in [`../doctrine/packaging.md`]\(../doctrine/packaging.md\) and the corresponding caveats in `CLAUDE.md` and `CONTRIBUTING.md`.

**Measures with:**

```bash
grep -rn 'Pendência de ativação' docs/doctrine/packaging.md CLAUDE.md CONTRIBUTING.md AGENTS.md
```

**Deu:**

```
(nenhuma ocorrência nos quatro arquivos)
```

**Suggestion:** This **has already been done** — `grep -rn 'Pendência de ativação' docs/doctrine/packaging.md CLAUDE.md CONTRIBUTING.md` returns nothing, and invariant 2 today opens with **Enabled**. The paragraph remains as a record of why: leaving the reservation standing after the pending issue has been resolved transforms the doctrine into a document that underestimates itself — the mirrored defect of what it came to fix.

### L145 · FALSA · gravidade media · ponteiro

> Item 11 of the release checklist, and the only one that the CI does not exercise.

**Measures with:**

```bash
grep -n '^\[ \] 1[12]\.' docs/doctrine/packaging.md ; grep -n 'O item 12 é o único' docs/doctrine/packaging.md
```

**Deu:**

```
341:[ ] 10. SÓ AGORA: `stable` e X.Y.Z são o MESMO digest, nas três imagens:
(item 11) "Apagar tags de branch dos três pacotes — `docs-doutrina-packaging` …"
(item 12) "Ensaio de atualização numa instalação real (não fresca): update.sh …"
+ packaging.md: "O item 12 é o único que exige VPS."
```

**Suggestion:** Item **12** of the release checklist — the only one that requires VPS, and the only one that the CI suite does not exercise. (Item 11 is something else: deleting the branch tags of the three packages.)

**Becomes a test:** assert: every pointer of type "release checklist item N" in docs/ matches the line `[ ] N.` of docs/doctrine/packaging.md

### L159 · FALSA · gravidade alta · sobre-o-codigo

> This is the U6 case of [`../testing/user-journey-map.md`]\(../testing/user-journey-map.md\), declared as not covered on purpose.

**Measures with:**

```bash
grep -n "U6" docs/testing/user-journey-map.md | head -10
```

**Deu:**

```
585:| U6 `[P0]` | **Ensaio de atualização numa VPS real…** | **EXECUTADO 2026-08-13** (U6-b, U6-c e **aplicado em produção**) … |
587:U6 deixou de ser buraco em 2026-08-13, e o ensaio pagou o próprio custo
```

**Suggestion:** This is the U6 case of [`../testing/user-journey-map.md`]\(../testing/user-journey-map.md\), **executed on 2026-08-13** (U6-b, U6-c and applied in production), with a caveat that only the test could reveal: the 1st execution of `update.sh` does not fix the worker while the channel `stable` does not exist; the 2nd fixes it. Evidence and limits in [`remediar-worker-congelado.md`]\(remediar-worker-congelado.md\) §6. It remains outside the IC's coverage — what the map records is the handmade test, not a gate.

### L164 · FALSA · gravidade alta · pendencia

> ## While steps 1–4 do not happen

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")' ; ghcr_status deskcommcrm stable
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
deskcommcrm latest=200 stable=200 1.3.0=200 (idem worker e scheduler)
```

**Suggestion:** ## What it was like while steps 1–4 hadn't happened (history — they happened on 2026-08-14) Nothing broke, and that was by construction. **No line in the table below describes today's state**: the four steps have been taken. It remains as a record of the drawing — for the current state, run the commands for each section.

### L173 · FALSE · high severity · active-required

> | Contributor PR | `imagens-ok` runs and reports; does not block until step 3 |

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** | Contributor PR | `imagens-ok` ran and reported; it didn't block. **Since 2026-08-14 blocks** — check from `main` (`gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts\|join(", ")'`) is required |


## `docs/runbooks/deploy.md` — 7

### L12 · FALSA · gravidade media · ponteiro

> cd /var/www/crm

**Measures with:**

```bash
grep -n "REPO_DIR=\|git clone\|PROJECT_DIR=" hostgator-setup-kit/install.sh ; grep -rn "/var/www" hostgator-setup-kit/*.sh ; grep -rn "^cd " docs/runbooks/*.md
```

**Deu:**

```
install.sh:22: REPO_DIR="${REPO_DIR:-deskcommcrm}"
install.sh:728: git clone --depth 1 "$REPO_URL" "$REPO_DIR"  → cd "$REPO_DIR" ; PROJECT_DIR="$(pwd)"
/var/www no kit: só diagnostico.sh:46, como ÚLTIMO palpite de uma lista de 6 candidatos.
Runbook irmão: docs/runbooks/remediar-worker-congelado.md:81,101,110,218 usam `cd /caminho/do/projeto`.
```

**Suggestion:** ```bash cd /caminho/do/projeto      # o install.sh clona em ./deskcommcrm — normalmente /root/deskcommcrm.                             # Não sabe onde está? find /root /opt /home -maxdepth 4 -name docker-compose.prod.yml docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d app ```

### L25 · FALSA · gravidade alta · ponteiro

> associates the container with the network that Traefik sees (`TRAEFIK_DOCKER_NETWORK`)

**Measures with:**

```bash
grep -rn "TRAEFIK_DOCKER_NETWORK" . --exclude-dir=node_modules --exclude-dir=.git ; grep -rln "TRAEFIK_NETWORK" . --exclude-dir=node_modules --exclude-dir=.git
```

**Deu:**

```
TRAEFIK_DOCKER_NETWORK -> 1 ocorrência em TODO o repo: docs/runbooks/deploy.md:25 (a própria frase).
TRAEFIK_NETWORK -> .env.hostgator.example, docker-compose.traefik.yml, hostgator-setup-kit/install.sh, _common.sh, test-validators.sh.
docker-compose.traefik.yml: traefik.docker.network: "${TRAEFIK_NETWORK:-traefik}" e networks.proxy.name: "${TRAEFIK_NETWORK:-traefik}".
.env.hostgator.example:75: #TRAEFIK_NETWORK=traefik
```

**Suggestion:** - associates the container with the network where Traefik finds it — `TRAEFIK_NETWORK` on `.env`, which `install.sh` discovers and records. The variable name is in the override itself, don't trust this line: `grep -n TRAEFIK docker-compose.traefik.yml`;

**Test:** extract from docs/runbooks/deploy.md every token `[A-Z][A-Z0-9_]{3,}` between backticks and assert that each one appears in docker-compose*.yml, .env.example or .env.hostgator.example — expect(orfaos).toEqual([])

### L46 · NAO_VERIFICAVEL · low severity · about-the-code

> measured: with -f or both, returns the SAME container

**Measures with:**

```bash
docker version --format '{{.Server.Version}}'
```

**Deu:**

```
Sem resposta — o comando estourou 120s e foi para background; o daemon Docker não está de pé nesta máquina. `docker compose config` (que não precisa do daemon) roda, mas `ps -q` precisa. Afirmação NÃO reproduzida aqui.
```

**Suggestion:** The way that does not depend on the statement: use both `-f` also in `inspect` and delete the justification. A runbook does not need to defend an economy that saves nothing.  ```bash docker inspect "$(docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml ps -q app)" \   --format '{{.Config.Labels}}' | grep -o 'traefik.enable:[^ ]*' # esperado: traefik.enable:true   (vazio = roteamento quebrado) ```

### L54 · FRAGIL · gravidade baixa · sobre-o-codigo

> # esperado: 307 (redireciona pro login)

**Measures with:**

```bash
cat lib/auth/public-paths.ts ; cat app/page.tsx ; sed -n '60,90p' proxy.ts
```

**Deu:**

```
lib/auth/public-paths.ts: PUBLIC_PATHS começa com /^\/$/ → a raiz É pública, o proxy a deixa passar sem checar sessão.
app/page.tsx: export default function HomePage() { redirect("/app"); }
proxy.ts:83-86: só depois, em /app, é que o não-autenticado vira NextResponse.redirect(/login?next=...).
app/app/layout.tsx:28: if (!user) redirect("/login");
```

**Suggestion:** # expected: 307 — the first hop goes to `/app` (`app/page.tsx`), because the root is # public path (`lib/auth/public-paths.ts`). Anyone who follows redirects # (`curl -L`) ends up at `/login`. # 404 = lost labels, re-deploy with both -f

### L63 · FALSA · gravidade alta · sobre-o-codigo

> commit → push → PR → merge na main → CI publica imagem → VPS puxa

**Measures with:**

```bash
grep -n "TARGET_TAG" hostgator-setup-kit/update.sh | head -3 ; grep -n "stable" docker-compose.prod.yml ; grep -rn "gh release create" docs/ .github/
```

**Deu:**

```
update.sh:39: [ -n "$TARGET_TAG" ] || TARGET_TAG="$(git tag -l 'v*' --sort=-v:refname | head -1)"
docker-compose.prod.yml:35 image: ${APP_IMAGE:-ghcr.io/melgarafael/deskcommcrm:stable} (idem worker:92 e scheduler:196)
docs/DEPLOY-CHECKLIST.md:45: - [ ] `gh release create vX.Y.Z` com as notas do CHANGELOG
docs/doctrine/packaging.md:340: [ ] 9. `gh release create vX.Y.Z`
Medido no GHCR: deskcommcrm:latest revision=840917ed (topo da main) vs deskcommcrm:stable version=1.3.0 revision=9bd59e9.
```

**Suggestion:** ``` commit → push → PR → merge na main → CI publica `latest`             → `gh release create vX.Y.Z` → CI publica a versão + `stable` → VPS puxa ``` The merge at `main` does NOT reach any installation. It publishes `latest`, and no one consumes `latest`: `docker-compose.prod.yml` has `:stable` as default in all three images, and `update.sh` targets the largest tag `v*` (`git tag -l 'v*' --sort=-v:refname | head -1`). Without cutting the release, the fix is stuck in the registry. The release checklist is at [`../DEPLOY-CHECKLIST.md`]\(../DEPLOY-CHECKLIST.md\).

### L72 · FRAGIL · gravidade media · contagem

> publishes **three** images — `deskcommcrm`, `deskcomm-worker` and `deskcomm-scheduler` — always in the same version

**Measures with:**

```bash
grep -n "fail-fast\|push: \|- name: deskcomm" .github/workflows/publish-image.yml ; grep -n -A8 'if ! dc pull' hostgator-setup-kit/update.sh
```

**Deu:**

```
publish-image.yml: strategy.fail-fast: false ; matrix com deskcommcrm, deskcomm-worker, deskcomm-scheduler ; push: ${{ github.event_name != 'pull_request' }} em cada job da matriz.
update.sh:200: "if ! dc pull; then ... se um run de publicação quebrou ... o compose ainda tem build: ao lado do image: do worker e do scheduler"
GHCR (medido agora): as três respondem HTTP 200 em :latest e :stable.
```

**Suggestion:** publish **three** images — `deskcommcrm`, `deskcomm-worker`, and `deskcomm-scheduler` — under the same version tag. Under the same tag, not necessarily all three: the matrix runs with `fail-fast: false` and each job pushes its own, so a version can exist for two images and be missing in the third (this is exactly the case that `dc pull` of `update.sh` deals with). Before announcing a version, confirm all three: `for i in deskcommcrm deskcomm-worker deskcomm-scheduler; do docker buildx imagetools inspect ghcr.io/melgarafael/$i:<versão> --format '{{.Manifest.Digest}}'; done`

### L108 · FRAGIL · gravidade media · contagem

> Requirements: >= 4 GB RAM **or** swap (measured: ~4min on a 3.8 GB VPS with 4 GB swap)

**Measures with:**

```bash
grep -rn "15-25min\|~4min" docker-compose.build.yml docs/
```

**Deu:**

```
docker-compose.build.yml:2: # Uso (avançado — requer VPS >=4GB RAM ou swap; build leva ~15-25min num VPS):
docs/runbooks/deploy.md:108: (medido: ~4min num VPS de 3.8 GB com 4 GB de swap)
docs/superpowers/specs/2026-07-02-hostgator-deploy-design.md:64: webpack 34min vs ~4min do turbopack  ← o ~4min ali é do `pnpm build`, não da imagem
docs/adr/0001-packaging-and-distribution.md:148: "4–34 min" não existe no repo
```

**Suggestion:** Requirements: >= 4 GB of RAM **or** swap. How long it takes, measure it immediately (`time docker compose ... build app`) — the two numbers that the repo carries do not measure the same thing: `docker-compose.build.yml` speaks of ~15-25min for the **entire image**, and the ~4min of `docs/superpowers/specs/2026-07-02-hostgator-deploy-design.md` is just the `pnpm build` with turbopack, inside it. And this is the requirement of **this exception path**, not the normal operation.


## `docs/runbooks/remediar-worker-congelado.md` — 11

### L17 · FRAGILE · medium severity · active-obligatory

> **The caveat, and this is why this warning remains here:** the **first** run of `update.sh` did NOT fix the worker.

**Measures with:**

```bash
docker buildx imagetools inspect ghcr.io/melgarafael/deskcomm-worker:stable 2>&1 | awk '/^Digest:/{print $2; exit}'
```

**Deu:**

```
sha256:3fe292cad2bd8aa6ed0182e67a7bafd6e857e0fff14cedcb53694254dca0ef95  (o canal `stable` EXISTE — a precondição do U6-b não vale mais)
```

**Suggestion:** **The caveat, and it changed its reason:** with a published release — the `stable` channel has existed since v1.3.0 —, the **first** execution already changes the worker image, but leaves it **without a pin**, following a mobile channel. Without a published release (the case of U6-b), the first run does not change anything. In both cases, the **second** execution is mandatory: it is what makes all three in the same version. See §5.0.

### L54 · FRAGIL · gravidade baixa · contagem

> Between the date of the worker image and the installed version of the app, **9 commits and 399 lines** in `workers/` never arrived.

**Measures with:**

```bash
git log --oneline --since=2026-07-31 --until=2026-08-13 -- workers/ | wc -l; git log --numstat --format='' --since=2026-07-31 --until=2026-08-13 -- workers/ | awk '{i+=$1;d+=$2} END{print i+d}'; git log --oneline ee520110..v1.2.1 -- workers/ | wc -l; git log --numstat --format='' ee520110..v1.2.1 -- workers/ | awk '{i+=$1;d+=$2} END{print i+d}'; git diff --shortstat ee520110 v1.2.1 -- workers/
```

**Deu:**

```
janela por data: 9 commits, 439 linhas (406+/33-)
ee520110..v1.2.1: 11 commits, 397 linhas (364+/33-)
diff líquido ee520110→v1.2.1: 4 files changed, 354 insertions(+), 23 deletions(-)
```

**Suggestion:** Between the date of the worker image (31/07) and the installed version of the app (1.2.1, from 12/08), the commits that touched `workers/` never arrived. The number depends on the cut — retell instead of going over: ```bash git log --oneline --since=2026-07-31 --until=2026-08-13 -- workers/ | wc -l    # 9 git log --numstat --format='' ee520110..v1.2.1 -- workers/ \   | awk '{i+=$1;d+=$2} END{print i+d}'                                          # 397 ```

### L87 · FRAGIL · gravidade media · sobre-o-codigo

> until the version that fixes this, it reads `npm_package_version`, which is `undefined` under `CMD ["node","server.js"]`. Every installation responds `0.1.0` — affected or not.

**Measures with:**

```bash
git show v1.2.1:app/api/v1/health/route.ts | grep -n 'npm_package_version'; git show v1.3.0:app/api/v1/health/route.ts | grep -n 'APP_VERSION'; grep -n 'version:' app/api/v1/health/route.ts
```

**Deu:**

```
v1.2.1:227  version: process.env.npm_package_version ?? "0.1.0",
v1.3.0:236  version: process.env.APP_VERSION || "desconhecido",
HEAD  :236  version: process.env.APP_VERSION || "desconhecido",
```

**Suggestion:** **Why not just look at `/api/v1/health`:** on an affected installation (app ≤ 1.2.1) it reads `npm_package_version`, which is `undefined` under `CMD ["node","server.js"]` — then responds `0.1.0` whether it is affected or not. It was measured in production. **Since 1.3.0** the field comes from `APP_VERSION` (injected in the build) and the fallback is `desconhecido`, never a plausible number — that's why it serves as a check **after** remediation (A4), but never as a diagnosis **before**.

### L134 · FALSA · gravidade alta · sobre-o-codigo

> bank backup before, `baseline.sql` idempotent, healthcheck at the end, and automatic rollback of the app if it doesn't come back.

**Measures with:**

```bash
sed -n '250,270p' hostgator-setup-kit/update.sh; grep -n 'set_env_var .env APP_IMAGE "$PREV_IMAGE"' hostgator-setup-kit/agent.sh
```

**Deu:**

```
update.sh:264  c_ylw "⚠ Atualizei, mas o app não respondeu 'ok'. Veja os logs:"
update.sh:266  # Código de saída != 0: é o que o agent.sh usa pra saber que precisa voltar
update.sh:269  exit 1
agent.sh:299        set_env_var .env APP_IMAGE "$PREV_IMAGE"
```

**Suggestion:** Route A is longer and is the path that `update.sh` already takes in every update: bank backup before, `baseline.sql` idempotent and healthcheck at the end. **The automatic rollback is NOT from `update.sh`** — executed by hand it only exits with code 1 if the app does not return; `agent.sh` (the path of the screen button) saves the previous image and reverts it. Running the `update.sh` by hand, rollback is the A3's manual. (§5 itself, step A3, already says this — this paragraph disagreed with it.)

### L283 · FALSA · gravidade media · contagem

> `update.sh` changes exactly three keys of `.env` (`APP_IMAGE`, `APP_PULL_POLICY` and — since this version — those of the worker and the scheduler)

**Measures with:**

```bash
grep -n -A 13 '^gravar_imagens()' hostgator-setup-kit/_common.sh; grep -n 'ensure_encryption_key\|NUVEMSHOP_OAUTH_ENCRYPTION_KEY' hostgator-setup-kit/update.sh hostgator-setup-kit/_common.sh
```

**Deu:**

```
_common.sh:495-500  set_env_var … APP_IMAGE / APP_PULL_POLICY / WORKER_IMAGE / WORKER_PULL_POLICY / SCHEDULER_IMAGE / SCHEDULER_PULL_POLICY   → 6 chaves
update.sh:274  ensure_encryption_key .env
_common.sh:638  printf '\nNUVEMSHOP_OAUTH_ENCRYPTION_KEY=%s\n' "$key" >> "$envfile"   → 7ª chave possível
```

**Hint:** `update.sh` rewrites **six** image keys in `.env` — `APP_IMAGE`, `APP_PULL_POLICY`, `WORKER_IMAGE`, `WORKER_PULL_POLICY`, `SCHEDULER_IMAGE`, `SCHEDULER_PULL_POLICY` (all in `gravar_imagens`, `hostgator-setup-kit/_common.sh`) — and adds `NUVEMSHOP_OAUTH_ENCRYPTION_KEY` if it is missing. Everything else remains intact, including what the operator added by hand. Check it out without depending on this number: `diff /root/.env.antes-remediacao .env`.

**Test becomes:** tests/unit/packaging-artefato-do-cliente.test.ts: extract the keys that `gravar_imagens` writes to `_common.sh` and assert `expect(chaves).toEqual(['APP_IMAGE','APP_PULL_POLICY','WORKER_IMAGE','WORKER_PULL_POLICY','SCHEDULER_IMAGE','SCHEDULER_PULL_POLICY'])` — whoever adds the fourth image fails and will update the runbook.

### L286 · FALSA · gravidade media · pendencia

> **The A5's `diff` is what proves this, and it's one of the things the U6-b needs to confirm.**

**Measures with:**

```bash
sed -n '290,312p' docs/runbooks/remediar-worker-congelado.md; sed -n '372,376p' docs/runbooks/remediar-worker-congelado.md
```

**Deu:**

```
§6 (mesmo arquivo): "| customização do operador no `.env` | presente | **presente** | ✅ |"
P4 (mesmo arquivo): "**nenhuma** chave do `.env` sumiu (39 → 43: as 4 novas são as de imagem)"
```

**Suggestion:** **The `diff` of A5 is what proves this, and has already been confirmed twice:** in U6-b the operator customization survived the cycle (§6) and, in the real execution, none of the `.env` keys disappeared (39 → 43 — the 4 new ones are the image ones).

### L345 · FRAGIL · gravidade baixa · data-versao

> `revision=9bd59e93`, `version=1.3.0` — the digest matches the release

**Measures with:**

```bash
docker buildx imagetools inspect ghcr.io/melgarafael/deskcomm-worker:stable 2>&1 | awk '/^Digest:/{print $2;exit}'; docker buildx imagetools inspect ghcr.io/melgarafael/deskcomm-worker:1.3.0 2>&1 | awk '/^Digest:/{print $2;exit}'; git rev-parse v1.3.0^{commit}
```

**Deu:**

```
stable → sha256:3fe292cad2bd8aa6ed0182e67a7bafd6e857e0fff14cedcb53694254dca0ef95
1.3.0  → sha256:81e5af567cc8b72b6e0aa75295029b0c5b51d35d49a242827574a77b3c1b5cca
git    → 9bd59e9361811ad1609969a9887fa46e84db343d  (= label revision das DUAS imagens)
```

**Suggestion:** `revision=9bd59e93`, `version=1.3.0` — **the revision matches the commit of the tag `v1.3.0`** (`git rev-parse v1.3.0^{commit}` → `9bd59e9361811ad1…`), which is what proves content identity. The index digest of `:stable` and that of `:1.3.0` are **different** (different pushes of the same content), so comparing digests between tags measures the wrong thing.

### L419 · FALSA · gravidade alta · data-versao

> Both tags point to the **same image**. Applying the pin today doesn't change a byte of what runs

**Measures with:**

```bash
for t in latest latest-2026.7.2; do printf 'devlikeapro/waha:%-18s -> ' "$t"; docker buildx imagetools inspect devlikeapro/waha:$t 2>&1 | awk '/^Digest:/{print $2; exit}'; done; docker buildx imagetools inspect devlikeapro/waha:latest --format '{{json .Image}}' | head -c 60
```

**Deu:**

```
devlikeapro/waha:latest             -> sha256:d52ad4f394d2e48eb92d58e0f04924ff6c7621a883d08ff64176479ecd77c9ca
devlikeapro/waha:latest-2026.7.2    -> sha256:65e593e30bb702f891550b9da5d65e9e0eff8a926f5451fac6a582db84d3a323
{ "created": "2026-08-14T12:14:01.705395726Z", ...
```

**Suggestion:** **Not fixed yet — and the window CLOSED.** Upstream published a new `:latest` on 2026-08-14T12:14Z, and both tags no longer point to the same image. Measure before deciding, instead of relying on this paragraph: ```bash for t in latest latest-2026.7.2; do   printf 'devlikeapro/waha:%s -> ' "$t"   docker buildx imagetools inspect devlikeapro/waha:$t | awk '/^Digest:/{print $2; exit}' done ``` As long as the digests are **equal**, applying the pin is just a restart of WAHA — the string changes, the `config-hash` changes, the content doesn't. When they are **different** — as they are now —, the next `update.sh` of any legacy installation SWITCHES the version of WhatsApp without anyone asking, because `dc pull` without an argument includes `waha`.

### L435 · FALSA · gravidade alta · data-versao

> A restart of WhatsApp, not a version change.

**Measures with:**

```bash
docker buildx imagetools inspect devlikeapro/waha:latest 2>&1 | awk '/^Digest:/{print $2; exit}'
```

**Deu:**

```
sha256:d52ad4f394d2e48eb92d58e0f04924ff6c7621a883d08ff64176479ecd77c9ca  (≠ latest-2026.7.2 = sha256:65e593e30bb7…)
```

**Suggestion:** The real cost of applying the pin has two parts, and the second part changed sign. (1) Changing the **string** of the image changes the `config-hash` of the service, so `up -d` recreates the container even with identical digest — this is still valid, and is measured below. (2) Since 2026-08-14 the digests are **no longer** identical: applying the pin to a legacy installation now SWITCHES the WAHA version, not just restarts. **NOT MEASURED:** if a paired session returns `WORKING` after a restart — and even less so after a version change.

### L439 · FALSA · gravidade alta · ponteiro

> the framework and options are in the residue issue.

**Measures with:**

```bash
gh issue list --state all --limit 100 --json number,title | grep -i 'waha\|resíduo\|residuo\|pin'; gh issue list --state all --search 'created:>=2026-08-12' --json number,title
```

**Deu:**

```
nenhuma issue com WAHA/resíduo/pin no título; as 5 issues criadas desde 2026-08-12 são #235-#239 (Tailwind 4, pdf-parse, Zod em webhooks, credencial de canal, AGENTS.md) — nenhuma sobre o resíduo do WAHA
```

**Suggestion:** It remains unrepaired because the decision is made by the operator. **There is no open issue on this** — whoever decides opens one first, with the two options (rewrite `WAHA_IMAGE` in `.env` legacy × leave as is) and the measured cost of each one, and replace this sentence with its number.

**Becomes test:** tests/unit/evidencia-citada.test.ts (same template): scan `docs/**/*.md` for references to issue without number ("a issue do …", "na issue de …") and fail — pointer without nameable target is not a pointer.

### L460 · FRAGIL · gravidade media · sobre-o-codigo

> Nothing here runs alone. There is no automatic or compulsory update: the screen update agent only acts when someone clicks on "Update now"

**Measures with:**

```bash
grep -n 'PIN_CORRIGIDO=\|update_requested' hostgator-setup-kit/agent.sh; grep -n -A 5 '^completar_pin_ausente()' hostgator-setup-kit/_common.sh
```

**Deu:**

```
agent.sh:180  PIN_CORRIGIDO="$(completar_pin_ausente .env)" || PIN_CORRIGIDO=""     ← roda ANTES do heartbeat, sem clique
agent.sh:196  [ "$(json_field "$RESP" update_requested)" = "true" ] || exit 0   ← só o update.sh depende do clique
_common.sh:470  set_env_var "$envfile" "$chave" "${IMG_NS}/${repo}:${ver}"
```

**Suggestion:** Nothing here **updates** on its own: there is no automatic or compulsory update — `update.sh` only runs when someone runs it, and the screen agent only launches it when someone clicks on "Update now". The only writing that the agent does on its own is to close the pin gap (§5.0, item 2): if `WORKER_IMAGE`/`SCHEDULER_IMAGE` are **absent**, it writes the version that the container already runs. Value that already exists in `.env` it never touches.


# RETRATO — 60 achados


## `docs/current-state.md` — 40

### L5 · FALSA · gravidade media · data-versao

> last_updated: 2026-07-29

**Measures with:**

```bash
git log -1 --format='%ad' --date=short -- docs/current-state.md
```

**Deu:**

```
2026-08-14
```

**Suggestion:** `last_updated: 2026-08-14` — and, since the body carries blocks dated 2026-08-13 and 2026-08-14 while the frontmatter said 2026-07-29, it's worth noting: the frontmatter is an expiration date, and one who lies against his own body is worse than none. Ruler: `git log -1 --format=%ad --date=short -- docs/current-state.md`.

**Test becomes:** tests/unit: the `last_updated` of the frontmatter of docs/current-state.md and docs/harness-audit.md cannot be before the date of the last commit that touched the file.

### L8 · FALSA · gravidade media · data-versao

> audited_against: origin/main @ 789dfa6 (v1.0.0, 2026-07-27)

**Measures with:**

```bash
git log --oneline -1; grep -m2 -E '^## \[[0-9]' CHANGELOG.md
```

**Deu:**

```
840917ed Merge pull request #251 from melgarafael/fix/canal-stable-divergente
## [1.3.0] — 2026-08-13
```

**Suggestion:** `audited_against: origin/main @ 840917ed (v1.3.0, 2026-08-13)` — and each block that is remediated later carries its own inline SHA, as §4.1 already does. A global `audited_against` in a document amended on five different dates describes only the first.

### L33 · FALSA · gravidade media · data-versao

> **Version:** `1.0.0`, marked 2026-07-27 (`CHANGELOG.md`). First versioned release

**Measures with:**

```bash
grep -nE '^## ' CHANGELOG.md | head -4
```

**Deu:**

```
9:## [Não lançado]
11:## [1.3.0] — 2026-08-13
72:## [1.2.1] — 2026-08-12
117:## [1.2.0] — 2026-08-11
```

**Suggestion:** **Version:** the latest release is at the top of `CHANGELOG.md` (`grep -m2 -E '^## \[[0-9]' CHANGELOG.md`). The first versioned release was `1.0.0`, on 2026-07-27; the project had been publicly developed since April 2026 without tags.

### L38 · FALSA · gravidade media · contagem

> | TS/TSX files in `app`+`lib`+`components`+`workers` | 987 |

**Measures with:**

```bash
find app lib components workers -name '*.ts' -o -name '*.tsx' | wc -l
```

**Deu:**

```
1305
```

**Suggestion:** Replace the "Value" column with "Ruler": `find app lib components workers -name '*.ts' -o -name '*.tsx' \| wc -l`. A doc that tells you how to count doesn't rot; one that says the total rots in the next merge — this entire table aged in a span of two weeks.

### L39 · FALSA · gravidade media · contagem

> | Route handlers (`app/api/**/route.ts`) | 169 |

**Measures with:**

```bash
find app/api -name 'route.ts' | wc -l
```

**Deu:**

```
203
```

**Suggestion:** | Route handlers | `find app/api -name 'route.ts' \| wc -l` |

### L40 · FALSA · gravidade media · contagem

> | Migrations at `supabase/migrations/` | 81 files, up to `0092_stage_names_acentos` |

**Measures with:**

```bash
ls supabase/migrations/*.sql | wc -l; ls supabase/migrations/*.sql | tail -1
```

**Deu:**

```
147
supabase/migrations/20260814090000_0157_marca_por_organizacao.sql
```

**Suggestion:** | Migrations | `ls supabase/migrations/*.sql \| wc -l`; the last one is `ls supabase/migrations/*.sql \| tail -1` |

### L41 · FALSA · gravidade media · contagem

> | Unit tests (`*.test.ts(x)`) | 221 files |

**Measures with:**

```bash
git ls-files | grep -cE '\.test\.(ts|tsx)$'
```

**Deu:**

```
511
```

**Suggestion:** | Tests (`*.test.ts(x)`) | `git ls-files \| grep -cE '\\.test\\.(ts\|tsx)$'` |

### L42 · FALSA · gravidade media · contagem

> | Bank invariants (`tests/invariants/`) | 56 files |

**Measures with:**

```bash
ls tests/invariants/*.test.ts | wc -l; ls tests/invariants/*.ts | wc -l
```

**Deu:**

```
103 (arquivos .test.ts)
107 (todos .ts)
```

**Suggestion:** | Bank invariants | `ls tests/invariants/*.test.ts \| wc -l` — and declare the ruler together, because "files" and "cases" differ by an order of magnitude (the `CLAUDE.md` cites cases) |

### L43 · FALSA · gravidade media · contagem

> | Specs E2E (`tests/e2e/`) | 19 |

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l
```

**Deu:**

```
48
```

**Suggestion:** | Specs E2E | `ls tests/e2e/*.spec.ts \| wc -l` — this number has already rotted four times; never copy from another doc |

### L44 · FALSA · gravidade media · contagem

> | Documents `.md` in `docs/` | 119 (in 23 subfolders) |

**Measures with:**

```bash
git ls-files docs | grep -c '\.md$'; find docs -mindepth 1 -maxdepth 1 -type d | wc -l
```

**Deu:**

```
161
20 subpastas de 1º nível (30 contando aninhadas)
```

**Suggestion:** | Documents `.md` in `docs/` | `git ls-files docs \| grep -c '\.md$'` — and declare the ruler: `docs/index.md` uses `git ls-files 'docs/**/*.md'`, which **doesn't** count the `.md` on top of `docs/` and returns a smaller number |

### L45 · NAO_VERIFICAVEL · gravidade media · contagem

> | Import cycles | **0** (graphify, measured in previous tree) |

**Measures with:**

```bash
ls -d graphify-out
```

**Deu:**

```
ls: graphify-out: No such file or directory — o artefato que produziu o número não está no repo, e o próprio texto admite "árvore anterior"
```

**Suggestion:** Remove the row from the table. The number came from a `graphify-out/` that no longer exists in this repo and from a tree that is not this one; "0 cycles measured in another tree" is not given on the HEAD. If the invariant matters, it becomes a gate (`madge --circular` in a step of `verify`), not a table line.

**Test becomes:** CI: `npx madge --circular --extensions ts,tsx app lib components workers` failing a new cycle — then the doc can say "zero, and the gate guarantees it".

### L47 · FALSA · gravidade baixa · contagem

> | `: any` / `as any` | 7 |

**Measures with:**

```bash
grep -rnE "(: any\b|as any\b)" app lib components workers --include='*.ts' --include='*.tsx' | wc -l
```

**Deu:**

```
12
```

**Suggestion:** | `: any` / `as any` | `grep -rnE '(: any\\b\|as any\\b)' app lib components workers --include='*.ts' --include='*.tsx' \| wc -l` |

### L54 · FALSA · gravidade media · contagem

> the idempotent appendage of `baseline.sql` covers up to `migration 0092`, which is the last in `supabase/migrations/`

**Measures with:**

```bash
grep -oE 'migration [0-9]{4}' supabase/baseline.sql | sort -u | tail -3; ls supabase/migrations/*.sql | tail -1
```

**Deu:**

```
migration 0155 / migration 0156 / migration 0157
supabase/migrations/20260814090000_0157_marca_por_organizacao.sql
```

**Suggestion:** the idempotent appendix of `baseline.sql` covers up to the **last** migration of `supabase/migrations/` — the invariant still stands. Check without mentioning number: `diff <(grep -oE 'migration [0-9]{4}' supabase/baseline.sql | sort -u | tail -1) <(ls supabase/migrations/*.sql | tail -1 | grep -oE '_[0-9]{4}_' | tr -d _ | sed 's/^/migration /')`.

**Becomes a test:** tests/invariants: the largest migration in supabase/migrations/ has a corresponding appendix in baseline.sql. It is the invariant that the paragraph itself says is the easiest to break.

### L66 · FALSA · gravidade media · sobre-o-codigo

> **Foundation & Platform** — auth with MFA for admin, multi-tenancy with RLS + isolation testing

**Measures with:**

```bash
grep -n 'export function' lib/auth/politica-mfa.ts
```

**Deu:**

```
67:export function exigeCadastroDeMfa(p: PoliticaDeMfa): boolean;
81:export function empresaExigeMfa(settings: unknown): boolean — a política soma platform_admins.mfa_required e organizations.settings.security.mfa_required, ambas com padrão NÃO exigir
```

**Suggestion:** **Foundation & platform** — auth with MFA TOTP **optional and switched on by the administrator** (two independent policies that add up, both with a non-require default; rule at `lib/auth/politica-mfa.ts`), multi-tenancy with RLS + isolation test, RBAC of 4 roles, audit log append-only, tenant onboarding.

### L97 · FALSA · gravidade media · pendencia

> | **Follow-up inteligente** (`HANDOFF.md`) | Ondas 1–7 ✅; Onda 8 **em andamento** […] | gatilho `stage_change`, flywheel, e o fechamento do checklist DoD/PRD da 8.3 |

**Measures with:**

```bash
ls tests/e2e/gatilho-de-etapa.spec.ts tests/e2e/gatilho-de-caso.spec.ts
```

**Deu:**

```
tests/e2e/gatilho-de-etapa.spec.ts
tests/e2e/gatilho-de-caso.spec.ts — ambas nas listas de execução do e2e.yml (linha 128)
```

**Suggestion:** The stage change trigger is no longer a pending issue: `tests/e2e/gatilho-de-etapa.spec.ts` exists and runs on `e2e.yml`. Rewrite the line listing only what is still missing (flywheel and the closing of the 8.3 checklist), or — better — replace the "what's missing" column with a pointer to HANDOFF, because the progress table in a separate doc from the epic rots by construction.

### L100 · NAO_VERIFICAVEL · gravidade media · pendencia

> | **Human cases** […] | Wave 7 (E2E test) reported PARTIAL […] | **TO BE CONFIRMED** closed |

**Suggestion:** The four "TO CONFIRM" entries in table §3 (Human cases, Multimodal Inbox waves 4–6, FG Phase, credential Anthropic/Google) have been pending since 2026-07-29 and none have a declared rule. Either each one gets a command that responds to it, or they leave the table and become an issue with an owner — "CONFIRMING" without an instrument is a pending issue that no one can close, and it is the most rotten state that a status doc can carry.

### L112 · FALSA · gravidade alta · pendencia

> **layout overflow at 390px on any screen** and **there is no pipeline creation path** (only steps).

**Measures with:**

```bash
ls tests/e2e/pipelines-gestao.spec.ts docs/architecture/management-pipelines.architecture.json
```

**Deu:**

```
tests/e2e/pipelines-gestao.spec.ts
docs/architecture/management-pipelines.architecture.json
```

**Suggestion:** The **pipeline creation** finding was addressed: pipeline management via the screen exists, with a live map (`docs/architecture/management-pipelines.architecture.json`) and E2E spec (`tests/e2e/pipelines-gestao.spec.ts`) that runs on `e2e.yml`. It remains registered and **not** addressed only the **layout overflow at 390px**, which is a first impression bug on mobile.

### L147 · FALSA · gravidade alta · contagem

> `e2e.yml` runs **45 of the 46 specs**, and `e2e` **is a mandatory check** in the protection branch since 2026-08-08 (along with `verify`, `build-and-size`, `invariants` and `imagens-ok` — **five**)

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l; awk '/SPECS_PARTE_1:/,/FORA_DO_CI:/' .github/workflows/e2e.yml | grep -v '^ *#' | grep -oE '[a-z0-9-]+\.spec\.ts' | wc -l; gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
48
47
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** `e2e.yml` runs **all specs except one**, and `e2e` **is a mandatory check** in the protection branch (along with `verify`, `build-and-size`, `invariants` and `imagens-ok` — **five**). The only one out is `vps-fresh-onboarding`. Do not copy the number from here: `ls tests/e2e/*.spec.ts | wc -l` against the `FORA_DO_CI` of `.github/workflows/e2e.yml`; the sum is given by `tests/unit/e2e-cobertura-completa.test.ts`. This number has already rotted **four** times — the fourth was this line, written on 2026-08-14 and wrong within two days.

### L163 · FALSA · gravidade media · contagem

> applies `baseline.sql` in install and update mode, and runs the 56 files from `tests/invariants/`

**Measures with:**

```bash
ls tests/invariants/*.test.ts | wc -l
```

**Deu:**

```
103
```

**Suggestion:** apply `baseline.sql` in install and update mode, and run **all** files from `tests/invariants/` (`ls tests/invariants/*.test.ts | wc -l`). That hole is closed.

### L165 · FALSA · gravidade media · contagem

> What remains out (2026-08-14): **1 of 46 specs Playwright**.

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l; grep -n 'FORA_DO_CI' -A2 .github/workflows/e2e.yml | tail -2
```

**Deu:**

```
48
      FORA_DO_CI: >-
        vps-fresh-onboarding.spec.ts
```

**Suggestion:** What remains outside: **a** spec Playwright — the `vps-fresh-onboarding.spec.ts`, the journey that the Visual QA doctrine classifies as the most critical path of the product, because it requires WAHA + Redis + Resend + Nuvemshop in the runner. The disc total changes every week; count on the spot (`ls tests/e2e/*.spec.ts | wc -l`).

### L174 · FALSA · gravidade baixa · ponteiro

> `vitest.config.ts:12` excludes `tests/invariants/**` and `tests/e2e/**` from `test:unit`.

**Measures with:**

```bash
grep -n 'invariants\|tests/e2e\|tests/journeys\|exclude' vitest.config.ts
```

**Deu:**

```
25:    exclude: [
30:      "tests/e2e/**",
31:      "tests/invariants/**",
32:      "tests/journeys/**"  — a linha 12 é comentário sobre testTimeout
```

**Suggestion:** The block `exclude` from `vitest.config.ts` takes away `tests/e2e/**`, `tests/invariants/**` and `tests/journeys/**` from `test:unit` (`grep -n 'exclude' -A6 vitest.config.ts`). Line number in pointer ages with each edit of the file — quote the symbol, not the line.

### L179 · FALSA · gravidade media · sobre-o-codigo

> `gov:verify` = `typecheck && lint && test:unit`. Omits `test:db` and `test:e2e`.

**Measures with:**

```bash
node -e "console.log(require('./package.json').scripts['gov:verify'])"; grep -n 'name: ' .github/workflows/ci.yml | head -8
```

**Deu:**

```
pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit
— e o job `verify` do ci.yml roda CINCO passos: Typecheck, Lint, Channel provider leak, Unit tests, Kit self-host (bash / pnpm test:shell)
```

**Suggestion:** `gov:verify` = `typecheck && lint && lint:channels && test:unit`. It omits `test:db`, `test:e2e` **and `test:shell`** — the latter is the only gate that exercises the `update.sh` of the self-host kit, and the CI job `verify` runs it. In other words: `gov:verify` green is weaker than the check `verify` itself. An agent that treats `gov:verify` green as "ready" will declare a schema change complete without ever testing RLS, and a kit change without ever running the installer. Ruler: `node -e "console.log(require('./package.json').scripts['gov:verify'])"`.

**Becomes a test:** tests/unit: assert that every step `run: pnpm <script>` of the verify job of ci.yml is contained in gov:verify — or that the doc declares the difference.

### L187 · FALSA · gravidade alta · contagem

> `checkRateLimit` (`lib/ai/dispatcher/rate-limit.ts`) is called in **2** places: the public pickup webhook and the AI dispatcher.

**Measures with:**

```bash
grep -rn "checkRateLimit" app lib workers --include='*.ts' | grep -v '\.test\.' | grep -v '^lib/ai/dispatcher/rate-limit.ts'
```

**Deu:**

```
app/api/v1/webhooks/in/[token]/route.ts:58 · lib/auth/rate-limit.ts:89, :94, :165 · lib/ai/dispatcher/index.ts:298 — 3 módulos de produção, 5 chamadas
```

**Suggestion:** `checkRateLimit` (`lib/ai/dispatcher/rate-limit.ts`) is called by three production modules: the public capture webhook, the AI dispatcher and `lib/auth/rate-limit.ts` (which applies it to login, signup, password recovery and invitation acceptance). Recount before quoting: `grep -rn "checkRateLimit" app lib workers --include='*.ts' | grep -v '\.test\.'`.

### L188 · FALSE · high severity · active-required

> No protection: `/login`, `/signup`, `/team/accept-invite/:token`, the crons, `/api/internal/*`, `/api/mcp`, webhooks WAHA and Nuvemshop.

**Measures with:**

```bash
grep -rn "auth/rate-limit" app lib --include='*.ts' --include='*.tsx' | grep -v '\.test\.'
```

**Deu:**

```
app/team/accept-invite/[token]/page.tsx:14:import { authRateLimited, AUTH_LIMITS } from "@/lib/auth/rate-limit";
app/actions/auth/requestPasswordReset.ts:8:import { authRateLimited, AUTH_LIMITS }...
app/actions/auth/signUp.ts:14:import { authRateLimited, AUTH_LIMITS }...
app/actions/auth/signInWithPassword.ts:16:} from "@/lib/auth/rate-limit";
```

**Suggestion:** Without protection: crons, `/api/internal/*`, `/api/mcp`, webhooks WAHA and Nuvemshop. Already protected by `lib/auth/rate-limit.ts` (which wraps the `checkRateLimit` with limit by IP **and** by identity): `/login`, `/signup`, `/team/accept-invite/:token` and the password recovery request. Ruler: `grep -rn "auth/rate-limit" app lib --include='*.ts' | grep -v '\.test\.'`.

**Becomes a test:** tests/unit: for each route in the "unprotected" list, assert that the module does NOT import lib/auth/rate-limit — and the opposite for protected ones. This way the list cannot lie without disapproving.

### L193 · FALSA · gravidade alta · sobre-o-codigo

> ### 4.4 `node_modules` of this checkout is incomplete 🟠 70 packages, without `typescript` — `pnpm typecheck` fails with `MODULE_NOT_FOUND`.

**Measures with:**

```bash
ls -la node_modules/typescript | head -1; node_modules/.bin/tsc --version
```

**Deu:**

```
node_modules/typescript -> .pnpm/typescript@6.0.3/node_modules/typescript
Version 6.0.3
```

**Suggestion:** Remove section 4.4. It described the disk of an audit session, not the project: in this checkout `node_modules/typescript` resolves to 6.0.3 and `node_modules/.bin/tsc --version` responds. State of `node_modules` is property of the reader's machine, not found in the repository — if it is missing again, the fix is `pnpm install`, not a line of doc.

### L200 · FALSA · gravidade alta · pendencia

> 6 variables declared in `lib/env.ts` and absent from the template — including **three secrets**: `IMPERSONATE_COOKIE_SECRET`, `INTERNAL_CRON_SECRET`, `LGPD_SIGNING_KEY`

**Measures with:**

```bash
for v in IMPERSONATE_COOKIE_SECRET INTERNAL_CRON_SECRET LGPD_SIGNING_KEY LGPD_DPO_EMAIL LGPD_EXPORT_EXPIRES_HOURS NUVEMSHOP_ENABLED; do printf "%s env.ts=%s .env.example=%s\n" $v $(grep -c $v lib/env.ts) $(grep -c $v .env.example); done
```

**Deu:**

```
IMPERSONATE_COOKIE_SECRET env.ts=3 .env.example=1
INTERNAL_CRON_SECRET env.ts=1 .env.example=1
LGPD_SIGNING_KEY env.ts=1 .env.example=1
LGPD_DPO_EMAIL env.ts=1 .env.example=1
LGPD_EXPORT_EXPIRES_HOURS env.ts=1 .env.example=1
NUVEMSHOP_ENABLED env.ts=3 .env.example=1
```

**Suggestion:** ### 4.5 ✅ `.env.example` — reconciled The 6 missing variables (including the three secrets `IMPERSONATE_COOKIE_SECRET`, `INTERNAL_CRON_SECRET` and `LGPD_SIGNING_KEY`) are now in the template. It is registered as closed, not as pending. Ruler to recheck: `for v in $(grep -oE '[A-Z_]{6,}' lib/env.ts | sort -u); do grep -q "$v" .env.example || echo "ausente: $v"; done`.  Inverse, and still open: `FLYWHEEL_*` and `WATCHDOG_*` are in the template (commented) and not in `lib/env.ts` — read directly from `process.env`, therefore without Zod validation.

**Becomes test:** tests/unit: every var referenced in lib/env.ts appears in .env.example. It's the only way DoD Item 9 will stop rotting.

### L212 · FALSA · gravidade baixa · data-versao

> Corrected in this audit: it said Next.js 15 (it's 16.2)

**Measures with:**

```bash
node -e "console.log(require('./package.json').dependencies.next)"
```

**Deu:**

```
^16.3.0
```

**Suggestion:** Corrected in this audit: it said Next.js 15 (the real version is in `package.json → dependencies.next`), "rate limit sliding window" (it is fixed-window) and "`Idempotency-Key` for POSTs of creation" (exists in **1** route). Citing the minor of a framework in a state doc is guaranteeing that it will make a mistake in the next `pnpm up`.

### L225 · FALSA · gravidade baixa · contagem

> evidence lives in `evidence/` (85, counting subfolders), `docs/evidence/` (18), and `loop/checkpoints/evidence/` (13) — **116** in total.

**Measures with:**

```bash
git ls-files -- '*.png' | grep -v / | wc -l; git ls-files evidence | grep -c '\.png$'; git ls-files docs/evidence | grep -c '\.png$'; git ls-files loop/checkpoints/evidence | grep -c '\.png$'
```

**Deu:**

```
0 (PNGs na raiz)
239 (evidence/)
18 (docs/evidence/)
13 (loop/checkpoints/evidence/)
```

**Hint:** today there are **zero** PNGs traced to the root (`git ls-files -- '*.png' | grep -v / | wc -l`) — the evidence lives in `evidence/`, `docs/evidence/`, and `loop/checkpoints/evidence/`. Totals grow with each QA session; tell it straight away instead of quoting.

**Becomes test:** tests/unit or CI: `git ls-files -- '*.png' | grep -v /` must return empty. The clean root becomes a gate instead of a note.

### L228 · FALSA · gravidade media · contagem

> There are 3 left at the root (`HANDOFF.md`, `-harness-evolution`, `-operacao-visivel`), which is consistent with "live epic becomes visible, closed epic is archived".

**Measures with:**

```bash
ls HANDOFF*.md
```

**Deu:**

```
HANDOFF-conversa-vira-lead.md HANDOFF-followup-vivo.md HANDOFF-fv-w1-fila.md HANDOFF-harness-evolution.md HANDOFF-ia-360.md HANDOFF-marca-propria.md HANDOFF-operacao-visivel.md HANDOFF-sistema-vivo-consertos.md HANDOFF-tres-papeis.md HANDOFF.md — 10 arquivos
```

**Suggestion:** Today there are **ten** HANDOFFs in the root (`ls HANDOFF*.md | wc -l`) against two filed in `docs/handoffs/`. The rule "live epic is visible, closed epic is archived" is no longer a description and has become an intention: the root accumulates closed epics (`ia-360`, `marca-propria`, `tres-papeis`, `followup-vivo`…) without anyone moving. It's pending, not compliance.

### L234 · FALSA · gravidade media · contagem

> but the repo already has migrations up to **0092**. There are 34 drift migrations.

**Measures with:**

```bash
grep -n '0058\|Migration seguinte' HANDOFF.md | head -2; ls supabase/migrations/*.sql | tail -1
```

**Deu:**

```
33:- **Migration seguinte livre:** 0058.
supabase/migrations/20260814090000_0157_marca_por_organizacao.sql
```

**Suggestion:** `HANDOFF.md:33` still states "Free Next Migration: **0058**" — and the repo is already past **0157** (`ls supabase/migrations/*.sql | tail -1`). The drift has almost tripled since the previous measurement, which reinforces the rule rather than weakening it: **HANDOFF is not a source of schema truth** — `supabase/migrations/` and `baseline.sql` are.

### L244 · FALSA · gravidade media · contagem

> **89 of the 169 handlers use `createAdminClient`** (service role, RLS bypass).

**Measures with:**

```bash
grep -rl 'createAdminClient' app/api --include='route.ts' | wc -l; find app/api -name route.ts | wc -l
```

**Deu:**

```
119
203
```

**Suggestion:** **More than half of handlers use `createAdminClient`** (service role, bypass RLS) — ruler: `grep -rl 'createAdminClient' app/api --include='route.ts' | wc -l` over `find app/api -name route.ts | wc -l`. The rule "filter `organization_id` manually, never from the body" has no *automatic enforcement* in writing. The invariants cover serious isolation and **run in CI** (`invariants` is a mandatory check), which mitigates a lot; What's missing is the gate that prevents a new handler from being created incorrectly.

**Becomes test:** lint rule or diff test: route.ts new that imports createAdminClient and does not reference organization_id fails. It is the gate that the paragraph itself says is missing.

### L253 · FALSA · gravidade baixa · ponteiro

> `Dockerfile:55` does `apk add --no-cache ffmpeg`

**Measures with:**

```bash
grep -n 'ffmpeg' Dockerfile
```

**Deu:**

```
69: # ffmpeg: a derivação de vídeo (Onda 3.1) roda no processo do app — o cron
72: RUN apk add --no-cache ffmpeg
```

**Suggestion:** `Dockerfile` does `apk add --no-cache ffmpeg` (`grep -n ffmpeg Dockerfile`), with a comment explaining that the video derivation runs in the app process via cron `event-log-drain`. Registered as closed.

### L258 · NAO_VERIFICAVEL · gravidade media · pendencia

> **Dependence on third-party credentials to prove AI**: if Anthropic continues with a placeholder credential and Google with an invalid gateway key […] **TO CONFIRM** is still valid.

**Suggestion:** Credential state lives outside the repo; no checkout commands respond. Replace with a pointer to the place where the answer lives (provider panel, covered by `tests/e2e/prova-painel-provedores.spec.ts`) and a last check date — or remove from the doc and become an issue. Risk without a measuring instrument is not tracked risk, it is a reminder.

### L259 · FALSA · gravidade media · contagem

> **`lib/agent-engine/agent/inbound-turn.ts` with 1789 lines** — 2.4× the second largest logic file (`AgentForm.tsx`, 746)

**Measures with:**

```bash
find app lib components workers -name '*.ts' -o -name '*.tsx' | xargs wc -l | sort -rn | head -5
```

**Deu:**

```
7023 lib/database.types.ts (gerado)
2449 lib/agent-engine/agent/inbound-turn.ts
1318 lib/followup/graph-schema.test.ts
960 app/app/ai/agents/[id]/_components/AgentForm.tsx
959 lib/agent-engine/guardrails/before-send.ts
```

**Hint:** **`lib/agent-engine/agent/inbound-turn.ts` is the largest handwritten logic file in the repo** (the only larger one is `lib/database.types.ts`, generated) and is the hot path of the product. It has grown ~660 lines since the first measurement of this audit — and the growth is the data, not the total. Ruler: `find app lib components workers -name '*.ts' -o -name '*.tsx' | xargs wc -l | sort -rn | head -5`.

### L266 · FALSA · gravidade baixa · contagem

> The 14 crons of the product are scheduled exclusively by `crond` of the `scheduler` service

**Measures with:**

```bash
ls app/api/v1/cron/ | wc -l; ls -d vercel.json
```

**Deu:**

```
16
ls: vercel.json: No such file or directory
```

**Suggestion:** Product crons (`ls app/api/v1/cron/ | wc -l`) are scheduled exclusively by `crond` of the service `scheduler` of `docker-compose.prod.yml` — the list lives at `docker/scheduler/entrypoint.sh` — and **there is no `vercel.json` in this repo** (`ls vercel.json` → missing). The rest of the paragraph remains valid.

**Test becomes:** tests/unit: every app/api/v1/cron/ directory has an entry in docker/scheduler/entrypoint.sh. Cron without a scheduler is an event without a consumer.

### L288 · FALSA · gravidade alta · pendencia

> 7. Do the branch protection rules require both green CI checks for merge? This decides whether the RLS gate is blocking or decorative.

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** Delete question 7. It is answered: there are five mandatory checks (`verify, build-and-size, invariants, e2e, imagens-ok`), and the RLS gate (`invariants`) is blocking. The ruler is in place of the answer: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'`.

### L295 · FALSA · gravidade alta · pendencia

> If `pnpm typecheck` / `lint` / `test:unit` pass **today** — the `node_modules` of this checkout is incomplete and the audit does not install dependencies.

**Measures with:**

```bash
node_modules/.bin/tsc --version; gh run list --workflow=ci.yml --branch=main --limit 5 --json conclusion --jq '.[].conclusion'
```

**Deu:**

```
Version 6.0.3
success
success
success
success
success
```

**Suggestion:** Replace with: "If `typecheck`/`lint`/`test:unit` pass today — **pass**: the last five executions of `ci.yml` in `main` concluded `success`. Ruler: `gh run list --workflow=ci.yml --branch=main --limit 5 --json conclusion --jq '.[].conclusion'`." The stated reason (`node_modules` incomplete) is no longer valid.

### L296 · FALSA · gravidade media · pendencia

> If CI job `invariants` is passing — we know it exists, not that it is green.

**Measures with:**

```bash
gh run list --workflow=ci.yml --branch=main --limit 5 --json conclusion,displayTitle --jq '.[]|"\(.conclusion) \(.displayTitle)"'
```

**Deu:**

```
success Merge pull request #251…
success Merge pull request #249…
success Merge pull request #250…
success Merge pull request #248…
success Merge pull request #247…
```

**Suggestion:** Remove from the "could not be confirmed" block. `ci.yml` (which carries jobs `verify` and `invariants`) is green in the last five executions of `main`, and is a single call: `gh run list --workflow=ci.yml --branch=main --limit 5 --json conclusion --jq '.[].conclusion'`.

### L301 · FALSA · gravidade media · contagem

> I counted **221** unit test files and **56** invariant files, compatible with more than a thousand cases, but does not validate a specific number.

**Measures with:**

```bash
git ls-files | grep -cE '\.test\.(ts|tsx)$'; ls tests/invariants/*.test.ts | wc -l
```

**Deu:**

```
511
103
```

**Hint:** Test numbers quoted in HANDOFFs are self-reported and do not reconcile with each other. Count on the spot, and declare the ruler together — file and case are different things: `git ls-files | grep -cE '\.test\.(ts|tsx)$'` for files, `ls tests/invariants/*.test.ts | wc -l` for invariants.

### L304 · FALSA · gravidade media · sobre-o-codigo

> If `docs/architecture/` meets the "living map" required by DoD item 13 (contains only the agent-turn diagram).

**Measures with:**

```bash
ls docs/architecture/
```

**Deu:**

```
agent-turn.html · agent-turn.workflow.json · atualizacao-self-service · crm-vivo · escalacao-ciclo-humano · followup-dossie · gestao-funis · ia-360-organizar · ia-360-retencao · indice-de-atrito · marca-propria (.architecture.json) · README.md
```

**Suggestion:** Remove from the "could not be confirmed" block. `docs/architecture/` currently has ten live maps in addition to the agent-turn diagram, one per epic (`ls docs/architecture/`) — DoD item 13 is being fulfilled in practice. What remains ungated is the requirement of "≥2 edges" for a new part.


## `docs/harness-audit.md` — 20

### L5 · FALSA · gravidade media · data-versao

> last_updated: 2026-07-29

**Measures with:**

```bash
git log -1 --format='%ad' --date=short -- docs/harness-audit.md
```

**Deu:**

```
2026-08-14
```

**Suggestion:** `last_updated: 2026-08-14` and `audited_against: origin/main @ 840917ed (v1.3.0)`. The body already has a block dated 2026-08-14 ("Numbers retold on 2026-08-14 @ 741c4ec8"), so the frontmatter contradicts the text itself.

### L26 · FALSA · gravidade media · contagem

> 119 docs in `docs/`, 302-line README in 3 languages

**Measures with:**

```bash
git ls-files docs | grep -c '\.md$'; wc -l README.md; ls README*.md
```

**Deu:**

```
161
490 README.md
README.en.md README.es.md README.md
```

**Suggestion:** Abundant documentation at `docs/` (`git ls-files docs | grep -c '\.md$'`), README translated into 3 languages (`ls README*.md`), PRDs, specs, `CHANGELOG.md`. No fixed number: both have already rotted.

### L29 · FALSE · medium severity · active-required

> | H3 — Verifiable | ✅ | `lint` + `typecheck` + `test:unit` + `build`; CI runs top 3 in PR |

**Measures with:**

```bash
grep -n 'name: ' .github/workflows/ci.yml
```

**Deu:**

```
Typecheck / Lint / Channel provider leak / Unit tests / Kit self-host (bash) — cinco passos, não três
```

**Suggestion:** | H3 — Verifiable | ✅ | `typecheck` + `lint` + `lint:channels` + `test:unit` + `test:shell` in job `verify`; `build` on `perf.yml`. They all run in PR and are mandatory checks |

### L31 · FALSA · gravidade media · contagem

> Missing: **1 of the 46 E2E specs outside the CI** (45 run via `e2e.yml`, **mandatory since 2026-08-08**; the one outside is `vps-fresh-onboarding`, which is precisely P0)

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l; awk '/SPECS_PARTE_1:/,/FORA_DO_CI:/' .github/workflows/e2e.yml | grep -v '^ *#' | grep -oE '[a-z0-9-]+\.spec\.ts' | wc -l
```

**Deu:**

```
48
47
```

**Suggestion:** Missing: **one** E2E spec outside the CI (`vps-fresh-onboarding`, at P0, due to dependence on WAHA/Redis/Resend/Nuvemshop); `format:check` outside the IC; and the local single command (`gov:verify`) does not cover `test:db`/`test:e2e`/`test:shell`. Don't quote the album's total here — it changes every week and `tests/unit/e2e-cobertura-completa.test.ts` already guarantees the sum.

### L39 · FALSA · gravidade alta · contagem

> What separates it from H5 is narrow: **16 of the 19 E2E do not run on CI** (`e2e.yml` covers `smoke`, `auth` and `error-pages` since 2026-07-30)

**Measures with:**

```bash
grep -c 'spec.ts' <(awk '/SPECS_PARTE_1:/,/FORA_DO_CI:/' .github/workflows/e2e.yml | grep -v '^ *#'); ls tests/e2e/*.spec.ts | wc -l
```

**Deu:**

```
47 specs nas listas de execução; 48 no disco. `e2e.yml` cobre muito além de smoke/auth/error-pages.
```

**Suggestion:** What separates it from H5 is narrow: **1 E2E spec outside the CI** — `vps-fresh-onboarding`, which protects precisely the first impression that the doctrine classifies as the most critical path of the product. And `pnpm gov:verify`, the single command that an agent naturally uses as a ready criterion, **does not** include `test:db`, `test:e2e` nor `test:shell`: the CI picks up what it misses, but only after the push.

### L46 · FALSA · gravidade media · contagem

> written and specific doctrine (`CLAUDE.md`), 13-item Definition of Done, **56 bank invariant files**

**Measures with:**

```bash
awk '/^## Definition of Done/,/^Um staff engineer/' CLAUDE.md | grep -cE '^[0-9]+\.'; ls tests/invariants/*.test.ts | wc -l
```

**Deu:**

```
15 (itens do DoD)
103 (arquivos de invariante)
```

**Suggestion:** written and specific doctrine (`CLAUDE.md`), long and checkable Definition of Done (`awk '/^## Definition of Done/,/^Um staff engineer/' CLAUDE.md | grep -cE '^[0-9]+\.'`), bank invariants in the hundreds (`ls tests/invariants/*.test.ts | wc -l`), `baseline.sql` install+update gate on a disposable Postgres running on CI...

### L59 · FALSA · gravidade baixa · contagem

> 302 lines: what it is, 5 min quickstart, stack, structure, tests, roadmap, support. Translated (EN/ES).

**Measures with:**

```bash
wc -l README.md
```

**Deu:**

```
490 README.md
```

**Suggestion:** | 1 | Useful README | ✅ | What is it, 5 min quickstart, stack, structure, tests, roadmap, support. Translated (EN/ES). More `CHANGELOG.md` with "⚠️ Requires attention" warning per version, aimed at those running VPS |

### L62 · FRAGIL · gravidade baixa · contagem

> `pnpm-lock.yaml`, and both CI jobs use `--frozen-lockfile`

**Measures with:**

```bash
grep -rc 'frozen-lockfile' .github/workflows/*.yml
```

**Deu:**

```
ci.yml:2 · e2e.yml:1 · perf.yml:1 · publish-image.yml:0
```

**Suggestion:** | 4 | Lockfile | ✅ | `pnpm-lock.yaml`, and every job that installs dependencies uses `--frozen-lockfile` (`grep -rc 'frozen-lockfile' .github/workflows/*.yml`). "Both jobs" described a two-job CI; today there are five, in four workflows |

### L63 · FALSA · gravidade alta · pendencia

> Exists (+ `.env.hostgator.example`), but **6 vars of `lib/env.ts` are still missing**, including 3 secrets

**Measures with:**

```bash
grep -c IMPERSONATE_COOKIE_SECRET .env.example; grep -c INTERNAL_CRON_SECRET .env.example; grep -c LGPD_SIGNING_KEY .env.example
```

**Deu:**

```
1
1
1 — as três presentes (idem LGPD_DPO_EMAIL, LGPD_EXPORT_EXPIRES_HOURS, NUVEMSHOP_ENABLED)
```

**Suggestion:** | 5 | `.env.example` | ✅ | There is (+ `.env.hostgator.example`) and it covers the vars of `lib/env.ts`, secrets included. Ruler: `for v in $(grep -oE '[A-Z_]{6,}' lib/env.ts | sort -u); do grep -q "$v" .env.example || echo "ausente: $v"; done` |

### L68 · FRAGIL · gravidade baixa · sobre-o-codigo

> `pnpm typecheck` (`tsc --noEmit`, TS 6 strict), runs on CI

**Measures with:**

```bash
node -e "console.log(require('./package.json').scripts.typecheck)"; node_modules/.bin/tsc --version
```

**Deu:**

```
tsc --noEmit -p tsconfig.typecheck.json
Version 6.0.3
```

**Suggestion:** | 10 | Type checking | ✅ | `pnpm typecheck` = `tsc --noEmit -p tsconfig.typecheck.json` (TS 6 strict), runs on IC. The `-p` matters: the scope checked is that of this tsconfig, not that of the root |

### L70 · FALSA · gravidade media · contagem

> **56 files** of invariants in `tests/invariants/` + `tests/api/`. Deleted from `test:unit` on purpose (`vitest.config.ts:12`)

**Measures with:**

```bash
ls tests/invariants/*.test.ts | wc -l; grep -n 'exclude' vitest.config.ts
```

**Deu:**

```
103
25:    exclude: [  (não a linha 12)
```

**Suggestion:** | 12 | Integration Tests | ✅ | Invariants in `tests/invariants/` (`ls tests/invariants/*.test.ts \| wc -l`) + `tests/api/`. Deleted from `test:unit` on purpose (block `exclude` from `vitest.config.ts`) and run by CI job `invariants` via `pnpm test:db` |

### L71 · FALSA · gravidade alta · contagem

> 20 specs Playwright. **10 run on CI** (`e2e.yml`, not yet mandatory), including P0 `vps-webhook-outbound-ssrf`; P0 `vps-fresh-onboarding` is still out (issue #63)

**Measures with:**

```bash
ls tests/e2e/*.spec.ts | wc -l; awk '/SPECS_PARTE_1:/,/FORA_DO_CI:/' .github/workflows/e2e.yml | grep -v '^ *#' | grep -oE '[a-z0-9-]+\.spec\.ts' | wc -l; gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
48 (no disco)
47 (nas listas de execução)
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** | 13 | E2E Tests | ⚠️ | All specs on the disk except one run on `e2e.yml`, which **is a mandatory check**. The only one left out is P0 `vps-fresh-onboarding` (needs WAHA + Redis + Resend + Nuvemshop) — therefore, `e2e` green **doesn't** prove a fresh installation. Recount before citing number: `ls tests/e2e/*.spec.ts \| wc -l` against `FORA_DO_CI` in `.github/workflows/e2e.yml`; the sum is already checked by `tests/unit/e2e-cobertura-completa.test.ts` |

**Becomes test:** Already exists: tests/unit/e2e-cobertura-completa.test.ts fails spec on disk outside the three lists. What's missing is for the doc to stop repeating the number by hand.

### L72 · FALSA · gravidade media · sobre-o-codigo

> `pnpm gov:verify` = `typecheck && lint && test:unit`. **Omits `test:db` and `test:e2e`**

**Measures with:**

```bash
node -e "console.log(require('./package.json').scripts['gov:verify'])"
```

**Deu:**

```
pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit
```

**Suggestion:** | 14 | Single check command | ⚠️ | `pnpm gov:verify` = `typecheck && lint && lint:channels && test:unit`. **Omits `test:db`, `test:e2e` and `test:shell`** — locally green is weaker than the CI's `verify` check, which runs all five steps. Ruler: `node -e "console.log(require('./package.json').scripts['gov:verify'])"` |

### L73 · FALSE · high severity · active-required

> `ci.yml` has 2 jobs: `verify` (typecheck + lint + test:unit) and **`invariants`** […] Missing E2E and `format:check`. `perf.yml` does build + bundle size; `publish-image.yml` publishes on GHCR

**Measures with:**

```bash
grep -n 'name: ' .github/workflows/ci.yml; for f in .github/workflows/*.yml; do echo "-- $f"; awk '/^jobs:/{j=1;next} j && /^  [a-zA-Z0-9_-]+:/{print $0}' $f; done
```

**Deu:**

```
verify roda: Typecheck, Lint, Channel provider leak, Unit tests, Kit self-host (bash)
ci.yml: verify, invariants | e2e.yml: e2e | perf.yml: build-and-size | publish-image.yml: build-and-push, imagens-ok
```

**Suggestion:** | 15 | CI running checks | ✅ | `ci.yml` has 2 jobs: `verify` (typecheck + lint + lint:channels + test:unit + **test:shell**, the only gate that exercises the kit's `update.sh`) and `invariants` (`pnpm test:db` — RLS isolation + governance invariants, parallel job, 20min timeout). `e2e.yml` runs the Playwright, `perf.yml` does build + bundle size, `publish-image.yml` publishes to GHCR **and loads the job `imagens-ok`**. Only `format:check` left. The five mandatory checks: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts\|join(", ")'` |

### L75 · FALSA · gravidade media · ponteiro

> `ARCHITECTURE.md` (1 page) + `docs/specs/` (16 docs with schema and payloads) + `docs/architecture/agent-turn` + `graphify-out/`

**Measures with:**

```bash
ls -d graphify-out; git ls-files docs/specs | grep -c '\.md$'; ls docs/architecture/ | wc -l
```

**Deu:**

```
ls: graphify-out: No such file or directory
19
12
```

**Suggestion:** | 17 | Architectural documentation | ✅ | `ARCHITECTURE.md` (99 lines) + `docs/specs/` (`git ls-files docs/specs \| grep -c '\.md$'`) + `docs/architecture/` with agent-turn diagram and live maps by epic (`ls docs/architecture/`). **`graphify-out/` does not exist in this repo** — previous pointer pointed to nothing |

**Test becomes:** tests/unit: every path mentioned in docs/harness-audit.md and docs/current-state.md exists on disk. Dead pointer is the cheapest glitch to catch and the most expensive to read.

### L77 · FALSA · gravidade media · contagem

> Definition of Done of 13 items in `CLAUDE.md`

**Measures with:**

```bash
awk '/^## Definition of Done/,/^Um staff engineer/' CLAUDE.md | grep -cE '^[0-9]+\.'
```

**Deu:**

```
15
```

**Suggestion:** | 19 | Task Completion Criteria | ✅ | Definition of Done at `CLAUDE.md` (`awk '/^## Definition of Done/,/^Um staff engineer/' CLAUDE.md \| grep -cE '^[0-9]+\\.'`); `docs/doctrine/living-system.md` with the Living System Checklist; PR template with checklist |

### L78 · FALSA · gravidade media · contagem

> `Dockerfile` + `Dockerfile.worker`, `baseline.sql` self-healing covering up to migration 0092

**Measures with:**

```bash
ls Dockerfile*; grep -oE 'migration [0-9]{4}' supabase/baseline.sql | sort -u | tail -1
```

**Deu:**

```
Dockerfile  Dockerfile.scheduler  Dockerfile.worker
migration 0157
```

**Suggestion:** | 20 | Reproducible environment | ✅ | `docker-compose.yml` (dev), `.prod.yml`, **three published Dockerfiles** (`Dockerfile`, `Dockerfile.worker`, `Dockerfile.scheduler` — no production services build on the client machine), `baseline.sql` self-curating covering up to the last migration, `scripts/test-db.sh` with Postgres ephemeral pg17 running on CI. ⚠️ The fresh environment recipe has pitfalls that only exist in doc |

### L94 · FALSA · gravidade alta · pendencia

> ### 1. Add E2E to CI (or a nightly workflow) 🔴 · cost: ~30 lines Biggest hole remaining. […] `vps-webhook-outbound-ssrf.spec.ts` is the only automated SSRF guard proof.

**Measures with:**

```bash
grep -n 'vps-webhook-outbound-ssrf' .github/workflows/e2e.yml
```

**Deu:**

```
108:        degradacao-silenciosa.spec.ts vps-webhook-outbound-ssrf.spec.ts
```

**Suggestion:** ### ✅ ALREADY DONE (partial) — E2E on CI `e2e.yml` runs all specs except one and is a mandatory check on `main`; `vps-webhook-outbound-ssrf.spec.ts` entered. **Remains open** only the case that requires external infrastructure: `vps-fresh-onboarding.spec.ts` (WAHA + Redis + Resend + Nuvemshop), which is P0 of the Visual QA doctrine. A nightly workflow with these services is what is still missing.

### L108 · FALSA · gravidade alta · pendencia

> ### 3. Complete `.env.example` 🟠 · cost: 6 lines The 6 missing vars, with comments on which ones are mandatory. The 3 secrets are the serious case: whoever installs them doesn't know that they need to generate them.

**Measures with:**

```bash
grep -cE 'IMPERSONATE_COOKIE_SECRET|INTERNAL_CRON_SECRET|LGPD_SIGNING_KEY|LGPD_DPO_EMAIL|LGPD_EXPORT_EXPIRES_HOURS|NUVEMSHOP_ENABLED' .env.example
```

**Deu:**

```
6 — todas as seis já estão no template
```

**Suggestion:** ### ✅ ALREADY DONE — `.env.example` reconciled The 6 vars (3 of them secrets) entered the template. Leaves the correction plan and becomes a closed item record.

### L133 · FALSA · gravidade alta · pendencia

> If GitHub's branch protection rules require the two green checks for merge — it is a remote repository config, invisible at checkout. **This decides whether the RLS gate is blocking or just informational**, and is the most important open question about the harness.

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** Remove from this block and record as answered: `main` branch protection requires **five** checks — `verify, build-and-size, invariants, e2e, imagens-ok`. The RLS gate (`invariants`) is **blocking**. It is not invisible at checkout: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'` responds in a command, and it is this line that should be in the doc instead of the list.


# REGISTRO — 15 achados


## `CHANGELOG.md` — 15

### L9 · FALSA · gravidade alta · pendencia

> ## [Unreleased]

**Measures with:**

```bash
git log --oneline v1.3.0..HEAD | wc -l ; git log --oneline v1.3.0..HEAD --no-merges -- app lib hostgator-setup-kit supabase workers | wc -l ; git diff --name-only --diff-filter=A v1.3.0 HEAD -- supabase/migrations/
```

**Deu:**

```
64 commits desde v1.3.0; 38 deles (sem merges) tocam app/lib/hostgator-setup-kit/supabase/workers; 3 migrations novas: 0155_marca_da_instalacao_no_banco.sql, 0156_quadro_do_onboarding.sql, 0157_marca_por_organizacao.sql. Entre os commits: e4963c6e 'feat(auth): a verificação em duas etapas vira escolha, não imposição', 11d87a11 'marca própria (whitelabel)', 6aabe750 'Pipeline e Kanban saem da interface', c2f88e83 'onboarding: sem chave de IA, o passo de treinar era um BECO'. `git tag --contains` de cada um devolve vazio.
```

**Suggestion:** ## [Not released] ### Added - **Own brand.** Name, color and logo of the installation and each organization start to live in the bank, and also reach email, PDF and the authenticator application. - **Onboarding assembles the employee:** the board is created by AI, the key is tested on the spot, and the pipeline vocabulary is chosen in the wizard.  ### Changed - **Two-step verification becomes a choice, not an imposition.** Registration is no longer mandatory for administrators; The one that requires it now is a key in Settings › Security (on the platform and in the organization), and the default is not to require it. Those who ALREADY have the second factor continue proving it in the session. - **"Pipeline" and "Kanban" leave the interface** — on the screen are now "Funnels" and "pipeline steps".  ### ⚠️ Requires attention - **3 bank changes** (migrations 0155 to 0157). `update.sh` applies alone.  > This section cannot be empty while there is comm

**Test becomes:** tests/unit/changelog-nao-lancado.test.ts — given the last tag `T` (`git describe --tags --abbrev=0`), if `git log T..HEAD --no-merges -- app lib hostgator-setup-kit supabase workers` has ≥1 commit, then the block between `## [Não lançado]` and the next `## [` must have ≥1 non-empty line. Failing sabotage: deleting the body of the section with pending product commits.

### L11 · FALSA · gravidade media · ponteiro

> ## [1.3.0] — 2026-08-13

**Measures with:**

```bash
grep -n '^## ' CHANGELOG.md ; grep -n '^\[' CHANGELOG.md
```

**Deu:**

```
Headings: Não lançado, 1.3.0, 1.2.1, 1.2.0, 1.1.0, 1.0.0. Definições de link: Não lançado, 1.2.1, 1.2.0, 1.1.0, 1.0.0. **Falta `[1.3.0]:`** — o único heading de versão sem destino. No GitHub ele renderiza como texto literal `[1.3.0]`, enquanto os vizinhos viram link para o diff.
```

**Suggestion:** Add, between the line `[Não lançado]` and `[1.2.1]`: [1.3.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.2.1...v1.3.0

**Test becomes:** tests/unit/changelog-links.test.ts — every heading `## [X.Y.Z]` has a corresponding `[X.Y.Z]: https://…` line. Sabotage that fails: delete the definition of `[1.2.1]`.

### L32 · FRAGIL · gravidade baixa · data-versao

> the installer records the **version number** (e.g.: `1.2.1`)

**Measures with:**

```bash
git tag --list | sort -V | tail -3 ; grep -n 'ultima_versao_publicada' hostgator-setup-kit/install.sh
```

**Deu:**

```
Tags: v1.2.0, v1.2.1, v1.3.0. install.sh:1025 resolve a última versão publicada — hoje uma instalação nova gravaria `1.3.0`, não `1.2.1`. O exemplo já era o número anterior no dia em que a 1.3.0 saiu.
```

**Suggestion:** Now the installer writes the **most recent published version number** to your `.env`, and it is this version that stays on your server until you decide to update. To see what yours is: `grep APP_IMAGE .env`.

### L44 · FALSA · gravidade alta · sobre-o-codigo

> WhatsApp (WAHA) and the limits service no longer automatically track any new versions published by third parties. They only start to change when we test and launch them.

**Measures with:**

```bash
grep -n 'WAHA_IMAGE' hostgator-setup-kit/*.sh ; grep -nE 'image:|pull_policy' docker-compose.prod.yml ; sed -n '405,440p' docs/runbooks/remediar-worker-congelado.md
```

**Deu:**

```
`WAHA_IMAGE` só aparece em install.sh:1427 (`envq WAHA_IMAGE "${WAHA_IMAGE:-devlikeapro/waha:latest-2026.7.2}"`) e em test-validators.sh. NENHUMA ocorrência em update.sh, agent.sh ou _common.sh — nada reescreve um `.env` legado. O compose pina (`waha:latest-2026.7.2`, srh por digest sha256:5b0bb923…), mas o runbook, medido em 2026-08-14, diz: "o install gravava `WAHA_IMAGE=devlikeapro/waha` (sem tag, isto é `:latest`) por cima: o pin existia e não alcançava ninguém" e "**Ainda não consertado** … no dia em que o devlikeapro publicar, o próximo `update.sh` de qualquer instalação legada troca a versão do WhatsApp sem ninguém pedir".
```

**Suggestion:** - WhatsApp (WAHA) and the limits service are now launched in a fixed version **in a new installation**. In an installation that already existed, the `WAHA_IMAGE` line of your `.env` remains as it was and no script rewrites it — WhatsApp continues following what the supplier publishes. To see where yours stands: `grep WAHA_IMAGE .env`. Without `:` in the line, it is `:latest`, and the procedure to fix (with the measured cost: recreates the WhatsApp container) is at `docs/runbooks/remediar-worker-congelado.md`.

**Test becomes:** tests/shell — the packaging gate today only measures the `.env` of FRESH installation (test-validators.sh:1380). A sister case that starts from a legacy `.env` with `WAHA_IMAGE=devlikeapro/waha`, runs `update.sh` and asserts the state of the line then turns this sentence into a verifiable fact instead of a promise.

### L51 · FALSE · high severity · active-required

> From this version onwards, the update agent fixes part of this on its own, in up to 5 minutes, without you doing anything — it fixes the version that is already running.

**Measures with:**

```bash
git show v1.3.0:hostgator-setup-kit/agent.sh | grep -n 'completar_pin_ausente\|pin_incompleto' ; grep -n 'completar_pin_ausente' hostgator-setup-kit/_common.sh ; git log --oneline -S 'o agente de atualização corrige parte disso sozinho' -- CHANGELOG.md ; git tag --contains 81b3bd5d ; git diff v1.3.0 HEAD -- CHANGELOG.md
```

**Deu:**

```
Em v1.3.0 o agent.sh NÃO tem `completar_pin_ausente` nem `pin_incompleto` (grep vazio). No HEAD: _common.sh:448 `completar_pin_ausente()`. O parágrafo entrou em 81b3bd5d 'feat(kit): o agente completa o pin sozinho', e `git tag --contains 81b3bd5d` devolve VAZIO — o commit não está em release nenhuma. O `git diff v1.3.0 HEAD -- CHANGELOG.md` mostra que a ÚNICA alteração no arquivo desde a tag foi reescrever este bloco de uma seção já publicada.
```

**Suggestion:** Move the entire paragraph to `## [Não lançado] → ### Alterado`, and return to section 1.3.0 the text that the tag actually carries: **If your server was installed before this version, run `update.sh` TWICE.** Measured in testing on a VPS: the first run brings the new agent, but leaves its version "loose" — following the channel instead of remaining fixed, like the rest of the system. This would cause the agent to jump to the next version on its own on a future restart, while the rest of the server would remain where it is. The second run fixes everything to the same version.  And, in Not released: - **The update agent completes the released version on its own**, within 5 minutes, without you doing anything. What he **never** does is change a setting that you wrote by hand: if you chose to follow a channel on purpose, he respects it and just lets you know.

**Test becomes:** tests/unit/changelog-secao-publicada-e-imutavel.test.ts — for each tag `vX.Y.Z`, the block `## [X.Y.Z]` in the CHANGELOG of the HEAD must be byte-identical to that of `git show vX.Y.Z:CHANGELOG.md`. Disapproves any retroactive rewrite of an already published section.

### L69 · FRAGIL · gravidade media · pendencia

> Other than that, nothing requires action from you. An old `.env` still works

**Measures with:**

```bash
grep -n 'WAHA_IMAGE' hostgator-setup-kit/update.sh hostgator-setup-kit/agent.sh hostgator-setup-kit/_common.sh ; grep -n 'Ainda não consertado' docs/runbooks/remediar-worker-congelado.md
```

**Deu:**

```
grep em update.sh/agent.sh/_common.sh: nenhuma ocorrência de WAHA_IMAGE. O runbook traz "**Ainda não consertado — mas a razão que escrevi aqui estava errada, e a medição a derrubou.**" e conclui: "Segue não consertado porque a decisão é de quem opera e a janela ainda está aberta". Existe, portanto, um item que o operador legado precisa decidir e que esta frase manda ele parar de procurar.
```

**Suggestion:** Other than that, `update.sh` does the rest on its own: an old `.env` continues to work, the new settings have a default value and the script itself adds them. **One line he doesn't play on purpose:** that of WhatsApp (`WAHA_IMAGE`). If your `.env` has it without a version number, WhatsApp continues to monitor what the supplier publishes — `diagnostico.sh` points this out, and the procedure (with the cost: recreates the WhatsApp container) is in the runbook.

### L239 · FRAGILE · low severity · active-obligatory

> All closed, with one scan failing the next.

**Measures with:**

```bash
ls -la tests/invariants/hardening-definer-varredura.test.ts ; grep -ciE 'security definer' supabase/baseline.sql
```

**Deu:**

```
tests/invariants/hardening-definer-varredura.test.ts existe (8831 bytes) e está na suíte `invariants`, que é required check na `main`. O baseline tem 51 ocorrências de `security definer`. O "8 de 25" da mesma frase é medição histórica contra a árvore da 1.2.0 e não é reproduzível sem subir o Postgres daquele momento — a varredura, que é a parte que protege daqui pra frente, está de pé.
```

### L254 · FALSA · gravidade media · sobre-o-codigo

> your server already runs this code (installation comes with `main`)

**Measures with:**

```bash
sed -n '1025,1060p;1310,1340p' hostgator-setup-kit/install.sh
```

**Deu:**

```
install.sh:1025 `VERSAO_ALVO="$(ultima_versao_publicada "$REPO_URL")"`; 1330-1339 grava `APP_IMAGE`, `WORKER_IMAGE`, `SCHEDULER_IMAGE` na tag resolvida e `*_PULL_POLICY` derivada (`latest|main|stable → always`, versão fixa → `missing`). A instalação NÃO acompanha mais a `main` — foi exatamente o que a 1.3.0 corrigiu (linhas 28-32 do próprio arquivo).
```

**Suggestion:** If you installed between 07/30 and 08/11, your server already runs this code — at that time the new installation was created following `main`. (As of 1.3.0, it is no longer available: the installer records the version number.) This tag exists so that the update via the screen and `update.sh` once again have a published target to compare.

### L288 · FALSA · gravidade media · sobre-o-codigo

> Authentication via Supabase Auth with MFA TOTP required for administrators.

**Measures with:**

```bash
sed -n '1,40p' lib/auth/politica-mfa.ts ; git tag --contains e4963c6e
```

**Deu:**

```
lib/auth/politica-mfa.ts (existe no HEAD, 3896 bytes): "A regra era uma linha sem opção: `isPlatformAdmin || role === \"admin\"` … o cadastro passa a ser OPCIONAL e ligado numa tela de Configurações". Duas políticas independentes que somam (`platform_admins.mfa_required`, `organizations.settings.security.mfa_required`), padrão não-exigir. `git tag --contains e4963c6e` (o commit que fez a troca) devolve VAZIO — a mudança não está em nenhuma release nem no CHANGELOG.
```

**Suggestion:** Do not rewrite the 1.0.0 line — it is the correct record of that version. The fix is the missing entry in `## [Não lançado] → ### Alterado`: - **The administrator's two-step verification becomes a choice, not an imposition.** Until now, every installation forced the owner to register TOTP immediately after onboarding — a seventh step that the assistant never announced. Now registration is turned on by the administrator, in Settings › Security, and the default is not to require it. **Those who already have the second factor continue to prove it when entering** — turning off the requirement does not turn off the factor for those who activated it willingly.

### L311 · FALSA · gravidade media · contagem

> Chain of 7 checks before each submission, in a fixed order: unsubscribe, LGPD, anti-ban, text variation, deterministic promise, semantic promise and disclosure.

**Measures with:**

```bash
node -e "...conta nome: em CONFERENCIAS_DE_SAIDA..." ; npx vitest run tests/unit/seguranca-lista-casa-com-a-cadeia.test.ts ; git show v1.0.0:lib/agent-engine/guardrails/before-send.ts | head -20
```

**Deu:**

```
HEAD: 10 conferências, nesta ordem — stop, lgpd, pacing, messaging_window, spinning, promise, semantic_promise, case_promise, internal_vocabulary, disclosure. O teste que prova que a lista casa com a cadeia real passa: `Test Files 1 passed (1) / Tests 8 passed (8)`. Em v1.0.0 o cabeçalho de before-send.ts já descrevia OITO gates — os 7 citados mais "(6.5) case promise", que a frase omitiu. A tela não repete o número: `PainelDeSeguranca.tsx:142` imprime `{CONFERENCIAS_DE_SAIDA.length}`.
```

**Suggestion:** - Chain of deterministic checks before each submission, in a fixed and versioned order — the first one that vetoes interrupts the others. The live list (and number) is at `lib/ai/guardrails/lista-de-conferencia.ts` and is what the agent screen shows; a test fails when the list and the actual string diverge. Each evaluation becomes a durable and auditable record — including those that prevent submission.

**It becomes a test:** A new test is not worth it: `tests/unit/seguranca-lista-casa-com-a-cadeia.test.ts` already keeps the chain. The fix is for the prose to stop repeating the number that the code already publishes.

### L336 · FALSA · gravidade baixa · contagem

> 8 operation scripts: `install`, `update`, `backup`, `restore`, `reset-password`, `reset-mfa`, `healthcheck` and the AI installation wizard.

**Measures with:**

```bash
git ls-tree -r --name-only v1.0.0 hostgator-setup-kit/ ; git show v1.0.0:hostgator-setup-kit/README.md | sed -n '44,52p' ; ls hostgator-setup-kit/*.sh | wc -l
```

**Deu:**

```
v1.0.0 tinha 8 arquivos `.sh`, mas um deles é `_common.sh` (biblioteca compartilhada, não operação); o README da tag documenta exatamente **7** scripts. O "assistente de instalação em IA" é `hostgator-setup-kit/CLAUDE.md` — um markdown ("# Você é o assistente de instalação do DeskcommCRM"), não um script. Portanto: 7 scripts + 1 documento, contados como 8 scripts. No HEAD a pasta tem 14 `.sh` (entram agent, comecar, diagnostico, marca-emails, supabase-provision, test-validators).
```

**Suggestion:** - 7 operation scripts — `install`, `update`, `backup`, `restore`, `reset-password`, `reset-mfa` and `healthcheck` — plus `CLAUDE.md`, the script that makes an AI conduct the installation from end to end for those who don't program.

**Becomes a test:** tests/shell or tests/unit/kit-readme-casa-com-a-pasta.test.ts — every `.sh` executable from the `hostgator-setup-kit/` folder that does not begin with `_` appears in the kit's README table. Today 6 of the 14 are out of it, including `diagnostico.sh` that CHANGELOG itself tells the client to run.

### L337 · FALSA · gravidade alta · sobre-o-codigo

> Image published in `ghcr.io/melgarafael/deskcommcrm` — VPS does not compile anything.

**Measures with:**

```bash
git show v1.0.0:docker-compose.prod.yml | grep -nE '^  [a-z0-9_-]+:|image:|build:'
```

**Deu:**

```
Em v1.0.0: `app` (linha 19) tem `image: ${APP_IMAGE:-ghcr.io/melgarafael/deskcommcrm:latest}`; `worker` (linha 42) tem **`build:`** e NENHUM `image:`; `scheduler` (linha 112) é `alpine:3.20` com `apk add` no `command:`. Ou seja, na própria v1.0.0 a VPS compilava o worker. O mesmo arquivo admite isso na linha 22: "O worker … era compilado dentro do seu servidor no dia da instalação".
```

**Suggestion:** - Image published in `ghcr.io/melgarafael/deskcommcrm` — VPS does not compile **the app**. (The worker was still compiled on your server in this version; this was only fixed in 1.3.0.)

**Becomes a test:** tests/unit/packaging-sem-build-only.test.ts (if it does not already exist with this range) — every `docker-compose.prod.yml` service declares `image:`; service with `build:` and without `image:` fails. Sabotage that disapproves: remove the `image:` from the `worker`.

### L341 · FALSE · medium severity · active-required

> CI with two mandatory gates: `verify` (typecheck, lint, unit tests) and `invariants`.

**Measures with:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

**Deu:**

```
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** - CI with mandatory gates in `main` — in 1.0.0 there were two, `verify` (typecheck, lint, unit tests) and `invariants`. The list in force today is always this, measured at the source: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'`.

**It becomes a test:** It is not a test case in CHANGELOG (branch protection does not have queryable history). The right pattern is what CLAUDE.md already uses: publish the command, not the result.

### L342 · FRAGIL · gravidade media · contagem

> runs **364 invariant tests** on 56 files

**Measures with:**

```bash
git ls-tree -r --name-only v1.0.0 tests/invariants/ | grep -c '\.test\.ts$' ; ls tests/invariants/*.test.ts | wc -l ; grep -rhoE '^\s*(it|test)(\.\w+)?\(' tests/invariants/ | wc -l
```

**Deu:**

```
v1.0.0: 56 arquivos (o número da frase confere na tag). HEAD: 103 arquivos, 682 casos `it(`/`test(` declarados. O número 364 é repassado como VIVO em CLAUDE.md:253 e em docs/growth/lp-plan.md:300 — nos dois lugares ele já está velho por um fator de quase 2.
```

**Suggestion:** - The `invariants` gate raises a clean Postgres, applies `baseline.sql` in install and update mode, and runs the suite of invariants — 56 files in this version — including the isolation test between organizations, which proves that a user from one organization does not see any line from another. (For today's number: `ls tests/invariants/*.test.ts | wc -l`.)

### L349 · FALSA · gravidade media · ponteiro

> [Unreleased]: https://github.com/melgarafael/DeskcommCRM/compare/v1.2.1...HEAD

**Measures with:**

```bash
grep -n '^\[' CHANGELOG.md ; git tag --list | sort -V | tail -3
```

**Deu:**

```
Definições presentes: Não lançado (v1.2.1...HEAD), 1.2.1, 1.2.0, 1.1.0, 1.0.0. Tags existentes: v1.2.0, v1.2.1, **v1.3.0**. O comparador de "Não lançado" ainda parte da v1.2.1, então o link mostra a 1.3.0 inteira como se fosse trabalho não lançado.
```

**Suggestion:** [Unreleased]: https://github.com/melgarafael/DeskcommCRM/compare/v1.3.0...HEAD

**Test becomes:** tests/unit/changelog-links.test.ts — the definition of `[Não lançado]` must compare against the LARGEST existing tag (`git tag --sort=-v:refname | head -1`). Sabotage that disapproves: publishing a new tag without updating the line.


---

# Vereditos "VERDADEIRA" derrubados no passe adversarial

Of 69 reexamined, 4 fell. Two were sentences written in the same scanning session.


## `docs/runbooks/remediar-worker-congelado.md`:196 → FALSA

> **Since 1.3.0, the agent completes part of this on its own — in up to 5 minutes.** The `agent.sh` (host cron) … fills in the missing key using **the version the container is already running**

**Why it crashed:** The scanner grepped the WORK TREE (main @ 840917ed) — `_common.sh:464/466` and `cron_line` — to prove a statement that is VERSION SCOPE ("since 1.3.0"). The kit that runs on the client's VPS is the one with the tag: `update.sh` does `git checkout "$TARGET_TAG"` (update.sh:119) and only then does cron call the disk's `agent.sh`. In tag v1.3.0, the function `completar_pin_ausente` DOES NOT EXIST — neither in `_common.sh`, nor a call in `agent.sh`. It was entered at `81b3bd5d` (2026-08-14), one day AFTER the commit of v1.3.0 (2026-08-13 16:52), and is not in any tag: v1.3.0 is the most recent. In other words: no existing installation today has this behavior. Presence of string in main != behavior in the published version. Worse: anyone who reads this runbook to assist an affected customer will tell them "wait 5 minutes and the pin will complete itself" — and nothing happens, forever.

```bash
git show v1.3.0:hostgator-setup-kit/_common.sh | grep -c completar_pin_ausente ; git show v1.3.0:hostgator-setup-kit/agent.sh | grep -c completar_pin_ausente ; grep -n completar_pin_ausente hostgator-setup-kit/agent.sh ; git log --oneline -S completar_pin_ausente -- hostgator-setup-kit/_common.sh ; git log -1 --format='%h %ad' --date=short 81b3bd5d ; git merge-base --is-ancestor 81b3bd5d v1.3.0 && echo 'SIM (está na v1.3.0)' || echo 'NAO — posterior a v1.3.0' ; git tag -l 'v*' --sort=-v:refname | head -1 ; git log -1 --format='%ad' --date=iso v1.3.0
```

```
$ git show v1.3.0:hostgator-setup-kit/_common.sh | grep -c completar_pin_ausente
0
$ git show v1.3.0:hostgator-setup-kit/agent.sh | grep -c completar_pin_ausente
0
$ grep -n completar_pin_ausente hostgator-setup-kit/agent.sh          # HEAD 840917ed
180:PIN_CORRIGIDO="$(completar_pin_ausente .env)" || PIN_CORRIGIDO=""
$ git log --oneline -S completar_pin_ausente -- hostgator-setup-kit/_common.sh
81b3bd5d feat(kit): o agente completa o pin sozinho — só a lacuna, nunca a decisão
$ git log -1 --format='%h %ad' --date=short 81b3bd5d
81b3bd5d 2026-08-14
$ git merge-base --is-ancestor 81b3bd5d v1.3.0 && echo SIM || echo 'NAO — posterior a v1.3.0'
NAO — posterior a v1.3.0
$ git tag -l 'v*' --sort=-v:refname | head -1
v1.3.0
$ git log -1 --format='%ad' --date=iso v1.3.0
2026-08-13 16:52:52 -0300
(controle de que a sonda estava viva: o mesmo grep na main devolve a linha 180 do agent.sh, e `bash t
```


## `docs/runbooks/remediar-worker-congelado.md`:22 → FRAGIL

> **Not covered yet:** the app didn't upload against a real Supabase (the trial used a containerized Postgres as `SUPABASE_DB_URL`) … and the WhatsApp session was represented by a marker file on the volume, not an actual paired number.

**Why it crashed:** The scanner command (`grep -rln 'U6-b|U6-c|remediar-worker-congelado'` in the repo) is blind probe for the category that matters: it looked for a LATER TRIAL in other files and concluded "no records". The rebuttal is 340 lines below, WITHIN THE SAME FILE: §P4 ("the actual execution, in production of the project", 2026-08-13) documents the app running against the production Supabase (`/api/v1/health` → `1.3.0, healthy`, with `supabase: ok`) and a real paired WhatsApp session (volume with 48,607 files, session `noweb` present, `waha: ok`). The top disclaimer — which is the first thing any reader sees — declares not covered exactly what the document itself later measures. §441 ("What these essays did NOT cover") repeats the correctly scoped list ("essays"), which makes the one above the only one lying due to lack of scope.

```bash
sed -n '361,385p' docs/runbooks/remediar-worker-congelado.md
```

```
### P4 — a execução real, na produção do projeto (2026-08-13)

Primeira aplicação em instalação de verdade, com dados de verdade. **A produção reproduziu o
U6-c com exatidão** …
| `/api/v1/health` | `0.1.0` | — | **`1.3.0`, healthy** |
…
**Nada se perdeu, medido item a item:** volume WAHA com **48.607 arquivos** antes e depois,
sessão `noweb` presente, 4 volumes intactos, **nenhuma** chave do `.env` sumiu (39 → 43 …).
De fora da VPS: `HTTP 307`, e o health com `supabase: ok`, `redis: ok`, `waha: ok`.
```


## `docs/runbooks/deploy.md`:110 → NAO_VERIFICAVEL

> The operation ruler (7 containers, ~150 MB per number of WhatsApp, `mem_limit` adding up to 2560m between app+worker+waha)

**Why it fell:** The command measured two of the three portions (7 services, 768+512+1280 = 2560m) and missed the third — `~150 MB por número de WhatsApp`, which is precisely the one that supports the commercial recommendation of 4 GB and the `install.sh` warning threshold. No scan command, and no repo artifact, measures consumption per session WAHA: the number only exists in prose, in 7 places that cite each other, and the oldest occurrence is inherited from the course summary WAHA (`docs/research/reference-synthesis.md`, "NOWEB … ~150MB"), not from a measurement of this project. It's a number that piggybacks: counting the containers again doesn't calibrate the portion that no one measured.

```bash
grep -rn '150 MB\|150MB' --include='*.md' . | grep -v node_modules ; git log --format='%h %ad %s' --date=short -S '150 MB' -- docs/ hostgator-setup-kit/ CHANGELOG.md | tail -3
```

```
CHANGELOG.md:18 · docs/white-label.md:183 · docs/research/reference-synthesis.md:117 · docs/runbooks/waha-hostgator.md:20 · docs/runbooks/deploy.md:110 · docs/doctrine/packaging.md:413 · hostgator-setup-kit/README.md:93   → 7 ocorrências, TODAS prosa; zero teste, zero saída de `docker stats`, zero anexo de medição
$ git log -S '150 MB' … | tail -3
efe82e50 2026-08-03 feat(kit): porta de entrada para quem ainda não tem servidor
fb103fad 2026-07-28 fix(vps): a recomendação passa a ser 4 GB, e o kit para de dizer que 2 GB bastam
8cd723b8 2026-05-05 docs(waha): switch production hosting recommendation Hetzner → Hostgator   ← origem: prosa herdada, não medição
```


## `docs/index.md`:29 → NAO_VERIFICAVEL

> all relative links from the input table (README, VISION, ARCHITECTURE, AGENTS, CLAUDE, CONTRIBUTING, CHANGELOG, current-state and the 74 others)

**Why it fell:** The quote does not exist in the file. `docs/index.md:29` is a table line ("| [`README.md`](../README.md) | What is it, 5 min quickstart… |") — the quoted phrase was synthesized by the scanner, so the report line is not auditable by anyone rechecking it: they open the file, can't find the phrase, and don't know if the divergence is from the doc or the report. Worse, the arithmetic of the quote itself does not match the measurement itself: 8 nominees + "the remaining 74" = 82 targets, and the repo has 75 relative links with repetition / 74 unique ones. What IS true (and I reproduced) is the measured property — no broken relative links; What falls is the statement as it is written and anchored.

```bash
sed -n '29p' docs/index.md ; python3 -c "import re,os;s=open('docs/index.md').read();ls=[l for l in re.findall(r'\]\(([^)]+)\)',s) if not l.startswith(('http','mailto'))];print('totais:',len(ls),'unicos:',len(set(ls)));print('QUEBRADOS:',[l for l in set(ls) if not os.path.exists(os.path.normpath(os.path.join('docs',l.split('#')[0])))])"
```

```
$ sed -n '29p' docs/index.md
| [`README.md`](../README.md) | O que é, quickstart de 5 min, stack, roadmap. Também em [EN](../README.en.md) / [ES](../README.es.md) |
$ python3 …
totais: 75 unicos: 74
QUEBRADOS: []
```


---

# Documents that the scan did NOT cover

- ARCHITECTURE.md — 1-page architectural view, linked by README/CLAUDE; dense in counts and gate assertions. No sweeper read it. It's the doc that a dev opens BEFORE coding.
- docs/threat-model.md — attack surface inventory; cited as authority by CLAUDE.md and ARCHITECTURE.md. The front-matter declares `audited_against: origin/main @ 789dfa6 (2026-07-27)`, but the body says present and 4 items have already been closed in the code.
- triage/TRIAGEM.md — the PR screening procedure (the very workflow that ran this scan). Lists mandatory branch protection checks. CLAUDE.md warns that measuring against the wrong ruler is 'screening procedure failure mode #1'.
- triage/references/complemento-do-ci.md — TRIAGEM.md attachment with 'what the gates don't prove'.
- docs/deploy-hostgator/README.md — purchasing + installation guide for the layman (P0 first impression). Name a VPS plan and teach an MFA step that no longer exists.
- docs/testing/user-journey-map.md — the journey map that DoD 12 orders to update; product QA source of truth.
- tests/invariants/README.md — invariant harness contract that every contributor reads before adding one.
- tests/e2e/README.md and tests/unit/README.md — lists of 'suites to create' written before implementation.
- lib/waha/README.md, lib/ai/README.md, lib/api/README.md — READMEs of module marked 'Placeholder'.
- supabase/migrations/MANIFEST.md — the mandatory ledger of item 11 of the Definition of Done.
- docs/deploy-selfhost/README.md — AUDITED WITHOUT FINDING: the 10 paths and 12 env vars that you mention exist; the flow matches update.sh.
- docs/UPDATING.md — AUDITED WITHOUT FINDING: checked against hostgator-setup-kit/update.sh line by line; the 6 steps, the backup and the 3 scripts mentioned check out.
- docs/architecture/README.md — AUDITED WITHOUT FINDING: the table of 10 maps matches `ls docs/architecture/*.json` (10).
- docs/doctrine/living-system.md — AUDITED WITH NO FINDINGS: '10 gates before-send' matches BEFORE_SEND_GATES (10 entries).
- docs/white-label.md — AUDITED WITHOUT FINDING: /admin/marca, /app/settings/marca, X-Deskcomm-Signature and 'the budget alarm does not have a cron' match.
- docs/SETUP.md, docs/runbooks/waha-hostgator.md, docs/runbooks/ai-credentials-rotation.md, VISION.md, docs/business-rules/, docs/doctrine/channel-restriction.md, docs/doctrine/separacao-utterance-and-operations.md — scanned by path existence and by count; zero dead path, zero count. The rotation runbook cites `scripts/rotate-ai-cred-aes-key.ts` but STATES that it doesn't exist — honestly, it's not found.
- Outside the literal scope of the brief (not root or docs/) but not covered and state asserted: .claude/agents/triage-medidor.md, .claude/skills/sistema-vivo/SKILL.md, hostgator-setup-kit/README.md, hostgator-setup-kit/CLAUDE.md, plan/progress.md, tasks/todo.md.
- ARE NOT FOUND, and it is deliberate: docs/specs/* and docs/stories/epics/* cite 324 non-existent paths (measured). They are plans — they state the future, not the state. Deleting them was my decision, not omission.

# Findings in these documents (19)


## `triage/TRIAGEM.md`:101 · FALSA · gravidade alta

> Required in merge: `verify`, `build-and-size`, `invariants`.

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '{contexts:.required_status_checks.contexts, strict:.required_status_checks.strict, reviews:.required_pull_request_reviews}'
```

```
{"contexts":["verify","build-and-size","invariants","e2e","imagens-ok"],"reviews":null,"strict":false}
```

**Suggestion:** There are FIVE: verify, build-and-size, invariants, e2e, images-ok. The other two statements in the same section (`strict=false` on line 89, without mandatory human review on line 15) were measured and CHECKED — only the list is old. This is the worst possible place for this error: CLAUDE.md records that measuring against the wrong ruler is 'screening procedure failure mode #1', and this is the file that defines the procedure. A screener that reads this line declares 'passed the mandatory' having run 3 out of 5 — and the two that are missing (`e2e`, `imagens-ok`) are precisely the ones that cover the artifact that the self-hoster installs.


## `docs/deploy-hostgator/README.md`:177 · FALSA · gravidade alta

> 3. **2-step security (MFA):** on the first login, the CRM asks you to configure a 6-digit code. Have the **Google Authenticator** or **Authy** app on your cell phone, scan the QR and enter the code. (This protects the admin account.)

```bash
grep -n 'mfa_required' scripts/bootstrap-owner.ts; grep -rn 'exigeCadastroDeMfa' --include='*.ts' app lib | grep -v test
```

```
scripts/bootstrap-owner.ts:215:    mfa_required: false,
  (comentario na linha 201: "`mfa_required: false` EXPLICITO, contra o default `true` da coluna")
lib/auth/politica-mfa.ts:67:export function exigeCadastroDeMfa(p) -> if (p.isPlatformAdmin && p.plataformaExige === true) return true; if (p.role === "admin" && p.empresaExige) return true; return false;
app/actions/auth/mfaPolicy.ts:120 e lib/auth/server.ts:205  (os dois call sites reais)
```

**Suggestion:** install.sh calls bootstrap-owner.ts, which writes explicit `mfa_required: false`, and the gate now READS this column. The owner of a new installation does NOT receive the blocker. This is the P0 first impression guide: the lay buyer is instructed to download an authenticator and wait for a QR that never appears — and when it doesn't appear, he concludes that the installation failed. Rewrite as an optional step by pointing to Settings › Security.


## `ARCHITECTURE.md`:11 · FALSA · gravidade alta

> - **Auth (Supabase Auth + `@supabase/ssr`)**: cookie SameSite=Strict, MFA TOTP forced to admin/super-admin. Always `getUser()` on the server.

```bash
sed -n '60,72p' lib/auth/politica-mfa.ts
```

```
export function exigeCadastroDeMfa(p: PoliticaDeMfa): boolean {
  if (p.isPlatformAdmin && p.plataformaExige === true) return true;
  if (p.role === "admin" && p.empresaExige) return true;
  return false;
}
// empresaExigeMfa(): "AUSENTE e `false`, E ISSO E A DECISAO" — toda org existente chega sem a chave
```

**Suggestion:** CLAUDE.md already loads the new doctrine ('MFA TOTP is optional and switched on by whoever administers'); ARCHITECTURE.md, which is the gateway linked by the README, remained in the old rule `isPlatformAdmin || role === "admin"`. Swap for: two independent policies that SUM (platform_admins.mfa_required and organizations.settings.security.mfa_required), default of both DO NOT require, and register the distinction register≠prove (mfaEmDivida() does not consult the policy).


## `docs/threat-model.md`:56 · FALSA · gravidade alta

> `checkRateLimit` exists (`lib/ai/dispatcher/rate-limit.ts`) and is called at **2** points in the code: `/api/v1/webhooks/in/:token` and the AI dispatcher. Nothing more. / There is **no** attempt limit on: **`/login`** … **`/signup`** … **`/team/accept-invite/:token`**

```bash
grep -rn 'auth/rate-limit' --include='*.ts' --include='*.tsx' app lib | grep -v '\.test\.'; grep -rn 'checkRateLimit(' --include='*.ts' app lib | grep -v '\.test\.'
```

```
app/actions/auth/signUp.ts:14:import { authRateLimited, AUTH_LIMITS } from "@/lib/auth/rate-limit";
app/actions/auth/requestPasswordReset.ts:8:import { authRateLimited, AUTH_LIMITS } ...
app/actions/auth/signInWithPassword.ts:16:} from "@/lib/auth/rate-limit";
app/team/accept-invite/[token]/page.tsx:14:import { authRateLimited, AUTH_LIMITS } ...
--- call sites de checkRateLimit ---
app/api/v1/webhooks/in/[token]/route.ts:58
lib/auth/rate-limit.ts:89 (por IP)
lib/auth/rate-limit.ts:94 (por identificador)
lib/auth/rate-limit.ts:165 (login_fail por conta)
lib/ai/dispatcher/index.ts:298
```

**Hint:** T1 is the only red line in the document, and the entire 'Honest Conclusion' relies on it ('What's missing is narrow and specific: attempt limit in front of guards'). lib/auth/rate-limit.ts was written to do exactly this — its header cites issue #64 and names login, signup, recovery and invitation acceptance. HONEST DISCLAIMER: the sub-statement 'there is no lockout per account' survives — I ran the SAME probe from the doc (grep -rn 'lockout|failed_attempts' app lib supabase workers) and it returns ZERO. But rate-limit.ts:165 account login fails BY ACCOUNT (auth key:login_fail:id:<hash>), so the doc's probe is blind to the mechanism that exists. Demote T1 and rewrite the conclusion.


## `docs/threat-model.md`:139 · FALSA · gravidade media

> ### T5 — Secrets missing from `.env.example` 🟠 CONFIRMED — `IMPERSONATE_COOKIE_SECRET`, `INTERNAL_CRON_SECRET`, `LGPD_SIGNING_KEY` are in `lib/env.ts` and **not** in the template. The operator does not know that he needs to generate them.

```bash
grep -n 'IMPERSONATE_COOKIE_SECRET\|INTERNAL_CRON_SECRET\|LGPD_SIGNING_KEY' .env.example .env.hostgator.example
```

```
.env.example:20:INTERNAL_CRON_SECRET=
.env.example:124:IMPERSONATE_COOKIE_SECRET=
.env.example:132:LGPD_SIGNING_KEY=
.env.hostgator.example:129:INTERNAL_CRON_SECRET=                    # opcional; vazio = usa INTERNAL_SECRET
.env.hostgator.example:133:IMPERSONATE_COOKIE_SECRET=               # openssl rand -hex 32  (>=32 chars)
.env.hostgator.example:134:LGPD_SIGNING_KEY=                        # openssl rand -hex 32
```

**Suggestion:** THE THREE are in BOTH templates, and the production one still has the generation command next to it. T5 is closed; leaves the body and the priority table (line 195). Leaving resolved risk marked 🟠 CONFIRMED wastes attention in the wrong place and makes people doubt the items that are still valid — T4 remains TRUE and deserves the attention that T5 steals (measured: lib/auth/invite-token.ts:16 still has the literal "dev-fallback", and INVITE_TOKEN_SECRET gives 0 occurrences in lib/env.ts, .env.example AND .env.hostgator.example).


## `docs/threat-model.md`:153 · FALSA · gravidade media

> **Caveat:** this E2E **does not run on CI** — and is the only automated proof of the guard. … | T6 | SSRF Guard exists; the E2E that proves it does not run on the CI | 🟢 |

```bash
grep -n 'vps-webhook-outbound-ssrf' .github/workflows/e2e.yml; gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
```

```
.github/workflows/e2e.yml:108:        degradacao-silenciosa.spec.ts vps-webhook-outbound-ssrf.spec.ts
verify, build-and-size, invariants, e2e, imagens-ok
```

**Suggestion:** The spec is in the EXECUTION list of e2e.yml (not in FORA_DO_CI, which contains exactly one item: vps-fresh-onboarding.spec.ts), and the job `e2e` is a mandatory check. The entire caveat fell away — and today it discourages trust in the only defense that the document itself calls 'the best defense of the repo'. Repeat in priority table, line 197.


## `docs/threat-model.md`:91 · FALSA · gravidade media

> `createAdminClient` (service role, **bypass RLS**) is imported into **89 of the 169** route handlers of `app/api/**` (of which 166 are under `/api/v1/`). … the **56 invariant files in `tests/invariants/` run on CI**

```bash
find app/api -name route.ts | wc -l; grep -rl 'createAdminClient' app/api --include=route.ts | wc -l; find app/api/v1 -name route.ts | wc -l; ls tests/invariants/*.test.ts | wc -l
```

```
203   (route.ts em app/api/**)
119   (destes, importam createAdminClient)
201   (sob /api/v1/)
103   (arquivos *.test.ts em tests/invariants/)
```

**Suggestion:** The four numbers aged in the same direction, so the READING does not change sign — but the magnitude does: 30 new handlers with service roles have joined since the audit, in a document that says that the mitigation is 'human review', without a lint rule. The '56 invariant files' reappears on line 202, within the 'Honest Conclusion' — it is the number that supports the downgrading of T3 from 🔴 to 🟠. Recount and re-stamp the front-matter `audited_against` (today 789dfa6, 2026-07-27).


## `docs/threat-model.md`:40 · FALSA · gravidade media

> | `/api/v1/cron/*` (9 rotas) | `Bearer INTERNAL_CRON_SECRET\|INTERNAL_SECRET`, **fail-closed** | ❌ | … **Os 9 crons e `/api/internal/*`**

```bash
find app/api/v1/cron -mindepth 1 -maxdepth 1 -type d | wc -l; grep -oE 'api/v1/cron/[a-z-]+' docker/scheduler/entrypoint.sh | sort -u | wc -l
```

```
16   (diretorios de rota em app/api/v1/cron)
16   (crons agendados em docker/scheduler/entrypoint.sh)
```

**Suggestion:** It's 16, not 9 — and the two independent measurements (disk and scheduler) agree, which in addition confirms that tests/unit/cron-routes-scheduled.test.ts is doing its job. The wrong count appears twice (table §1 and bullet from T1). The SAME error is at ARCHITECTURE.md:65 ('drained by the **10** endpoints at `app/api/v1/cron/`') — two sources, two numbers, none right. Whoever fixes one needs to repair the other.


## `ARCHITECTURE.md`:37 · FALSA · gravidade media

> **Tenant authenticated route** (`/api/v1/*`, 166 handlers):

```bash
find app/api/v1 -name route.ts | wc -l; find app/api/v1 -name route.ts -not -path 'app/api/v1/cron/*' | wc -l; find app/api/v1 -name route.ts -not -path 'app/api/v1/cron/*' -not -path 'app/api/v1/webhooks/*' | wc -l; git log -1 --format='%h %ad %s' --date=short -S'166 handlers' -- ARCHITECTURE.md
```

```
201  (todos os route.ts sob /api/v1)
185  (excluindo cron)
176  (excluindo cron e webhooks — a regua mais generosa para o texto "rota autenticada de tenant")
9152ab27 2026-07-30 docs(auditoria): remede os numeros e declara a regua de cada um
```

**Suggestion:** I measured with three rulers because the doc does not declare his; even the most generous (176) is 10 above 166. The number was written on 2026-07-30 by commit 9152ab27, whose title is literally 'remedies the numbers and declares the rule of each one' — in other words, a deliberate recount rotted in two weeks. The last fix is to declare the ruler IN the text and quote the command, as CLAUDE.md already does for the e2e specs.


## `ARCHITECTURE.md`:16 · FALSA · gravidade media

> ⚠️ Applied today in just 2 points (capture webhook and AI dispatcher) — the public auth surface is missing.

```bash
grep -rn 'auth/rate-limit' --include='*.ts' --include='*.tsx' app | grep -v '\.test\.'
```

```
app/actions/auth/signUp.ts:14
app/actions/auth/requestPasswordReset.ts:8
app/actions/auth/signInWithPassword.ts:16
app/team/accept-invite/[token]/page.tsx:14
```

**Suggestion:** Same family as threat-model T1, propagated to the sister doc. 'The public auth surface is missing' is exactly what lib/auth/rate-limit.ts closed, in all four points. It's the 'where else did I do this' case: whoever fixes the threat-model needs to add 'rate limit' to the other .md files, otherwise the wrong sentence survives here.


## `docs/testing/user-journey-map.md`:28 · FALSA · gravidade media

> Gate: `organizations.onboarded_at`. Mandatory MFA for admin right after the wizard.

```bash
sed -n '65p;73p' docs/testing/user-journey-map.md | cut -c1-200
```

```
linha 65: | J1.33 | A verificacao em duas etapas deixa de ser imposta | ... ambos com padrao nao-exigir - **PASS** (`tests/e2e/mfa-opcional.spec.ts`, `lib/auth/politica-mfa.test.ts`) |
linha 73: > **Achado ABERTO (nao e regressao, e primeira impressao):** ... O MFA obrigatorio para `admin` e decisao de produto e esta correto; o que esta errado e ele aparecer como surpresa ...
```

**Suggestion:** The document internally contradicts itself in three places: line 28 (journey header J1) and line 73 ('Open finding...mandatory MFA for admin is product decision and correct') state the opposite of what line 65 (J1.33, marked PASS) documents to have changed. Whoever reads the map from top to bottom — which is how you read a journey map — finds the old version first and stops there. The 'OPEN FIND' on line 73 was closed by J1.33 itself and needs to become 'resolved in', not remain open.


## `docs/testing/user-journey-map.md`:17 · FALSA · gravidade media

> - Evidence: screenshot/trace at `.superpowers/evidence/vps-qa/`.

```bash
grep -n 'superpowers' .gitignore; git ls-files .superpowers | wc -l; ls -d .superpowers/evidence/vps-qa
```

```
.gitignore:98:.superpowers/
.gitignore:106:.superpowers/evidence/
0   (arquivos rastreados sob .superpowers/)
ls: .superpowers/evidence/vps-qa: No such file or directory
```

**Suggestion:** The doc points the evidence of ALL journeys to a directory that .gitignore excludes twice, which has zero files tracked and which does not even exist on the disk of this tree. Dead pointer is read as evidence: whoever audits concludes 'the evidence exists, I just didn't open it'. Same problem on lines 198 and 214. The project's versioned evidence lives at `evidence/` (239 PNGs tracked) — that's where the three lines should point.


## `triage/references/complemento-do-ci.md`:178 · FALSA · gravidade alta

> **One step left for the maintainer:** include `build-and-push` in the protection branch. While it is not there, the check informs but does not stop it.

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'; sed -n '155,178p' .github/workflows/publish-image.yml
```

```
verify, build-and-size, invariants, e2e, imagens-ok
--- publish-image.yml ---
  # Job de fachada: da UM nome estavel para a branch protection exigir.
  imagens-ok:
    needs: [build-and-push]
    steps:
      - name: Falhar se qualquer imagem nao construiu
        run: [ "${{ needs.build-and-push.result }}" = "success" ]
```

**Suggestion:** The issue was resolved in another way: instead of requiring `build-and-push` directly, the facade job `imagens-ok` was created, which depends on it, fails together, and is a mandatory check. The literal name 'build-and-push' is in fact not in the protection — so anyone who checks the NAME concludes that the pending issue continues. But the stated CONSEQUENCE ('informs but does not prevent') is false, and it is the consequence that decides whether a screener passes a PR that breaks the image. On the same page, line 171 says 'the obligatory four' — there are five.


## `docs/deploy-hostgator/README.md`:49 · FRAGIL · gravidade media

> **Recommended plan: VPS NVMe 4** (2 vCPU / 4 GB / 100 GB NVMe) — this is exactly the minimum that the production runbook states. The stack goes up by NVMe 2, but operates at the limit.

```bash
grep -rniE 'turing|cartesius|nvme 4|nvme 2' --include='*.md' --include='*.sh' . | grep -v node_modules; grep -niE 'vcpu|RAM|GB|mínimo|swap' docs/runbooks/deploy.md
```

```
hostgator-setup-kit/comecar.sh:125:    - Plano VPS Turing (ou superior) - 2 vCPU e 4 GB de RAM
hostgator-setup-kit/comecar.sh:126:      O plano Cartesius (1 vCPU / 2 GB) NAO da conta
hostgator-setup-kit/README.md:7 -> Turing
docs/runbooks/waha-hostgator.md:18 -> Turing
docs/specs/03-spec-whatsapp-waha.md:61 e :1940 -> Turing
docs/specs/08-spec-deploy-observability.md:80 e :1367 -> Turing
docs/prd/03-prd-whatsapp-waha.md:369 -> Turing
docs/presentation/{pitch-deck,HANDOFF}.md -> Turing
docs/deploy-hostgator/README.md:49 -> "VPS NVMe 4"   <-- unica ocorrencia no repo
--- runbook ---
docs/runbook
```

**Hint:** 'VPS NVMe 4' appears ONCE in the entire repo; the executable artifact (comecar.sh:125 — the script that this same guide tells the buyer to run) and 9 other documents name 'VPS Turing'. The lay buyer is sent to a little box with a name that the rest of the product does not know, and the script that he runs then tells him another name. FRAGILE and not FALSE because I can't decide which is right without HostGator's current catalog — but they can't both be right, and the natural ruler is the script. The second half of the sentence also does not hold up: docs/runbooks/deploy.md:108 declares '>= 4 GB of RAM or swap' and explicitly says that it is a requirement of the EXCEPTION PATH (build on the VPS), 'not of the operation'.


## `tests/invariants/README.md`:35 · FALSA · gravidade media

> ## What the suite proves today\n\n- `rls-isolation.test.ts` — creates 2 orgs + 1 user in each and proves that the user from org A reads **0 rows** from org B …

```bash
ls tests/invariants/*.test.ts | wc -l
```

```
103
```

**Hint:** The header promises an inventory of what the suite proves and lists 1 of 103 files. It's the README that every contributor opens before writing a new invariant — the next section is literally 'Rules for adding a new invariant' — then he decides the scope of test:db based on a snapshot of when the suite had a file. Swap the fixed list for 'rode `ls tests/invariants/*.test.ts`' plus the 3-4 structural invariants that deserve to be highlighted; listing 103 by hand only recreates the problem a month from now.


## `tests/e2e/README.md`:5 · FALSE · medium severity

> ## Suites to create\n\n- `auth.spec.ts` — login with MFA, refresh, logout\n- `tenant-isolation.spec.ts` — **MANDATORY GATE**: creates 2 tenants and validates that A does not see data from B on any endpoint\n- `lgpd.spec.ts` … `whatsapp-inbox.spec.ts` … `kanban.spec.ts` … `super-admin.spec.ts`

```bash
ls tests/e2e/*.spec.ts | wc -l; for p in auth tenant-isolation lgpd whatsapp-inbox kanban super-admin; do printf '%-22s ' $p; [ -e tests/e2e/$p.spec.ts ] && echo OK || echo AUSENTE; done
```

```
48   (specs no disco)
auth                   OK
tenant-isolation       AUSENTE
lgpd                   AUSENTE
whatsapp-inbox         AUSENTE
kanban                 AUSENTE
super-admin            AUSENTE
```

**Suggestion:** 48 specs exist; 5 of the 6 'to be created' were never created with these names (the coverage came with others). The worst item is `tenant-isolation.spec.ts`, marked **GATE REQUIRED** — a contributor reads this and concludes that there is an e2e isolation gate that doesn't exist: isolation is proven by tests/invariants/, in job `invariants`, not by Playwright. The doc also sends `npm run test:e2e` in a standardized pnpm repo. tests/unit/README.md has the same defect: I measured the 7 'Focus' files it lists and all 7 are missing.


## `lib/waha/README.md`:3 · FALSA · gravidade baixa

> > Placeholder. Real customer will come from Spec 03 — WhatsApp via WAHA Plus.

```bash
ls lib/waha/*.ts | wc -l; ls lib/waha/; ls lib/ai/ | wc -l; for p in auth idempotency rate-limit pagination audit cors; do printf '%-24s ' lib/api/$p.ts; [ -e lib/api/$p.ts ] && echo OK || echo AUSENTE; done
```

```
10   (arquivos .ts em lib/waha/)
client.ts  ingest.ts  media-send.ts  message-id.ts  send.ts  webhook-auth.ts  (+4 .test.ts)
37   (entradas em lib/ai/: dispatcher, rag, guardrails, runtime, skills, agents, budget, ...)
lib/api/auth.ts          AUSENTE
lib/api/idempotency.ts   AUSENTE
lib/api/rate-limit.ts    AUSENTE
lib/api/pagination.ts    AUSENTE
lib/api/audit.ts         AUSENTE
lib/api/cors.ts          AUSENTE
```

**Suggestion:** lib/waha/ is the ingestion path for WhatsApp in production — ingest.ts is cited by CLAUDE.md and the threat-model as the edge's HMAC guard — and remains labeled 'Placeholder'. Ditto lib/ai/README.md:3 ('Placeholder. Actual implementation will come from Spec 05') with 37 directory entries. Low gravity because no one makes the wrong decision because of it, but it is noise that teaches you to ignore labels. IMPORTANT, in the opposite sense: lib/api/README.md:21 ('To be added (next specs)') looks like the same case and it is NOT — I measured the 6 files listed and the 6 don't really exist. This section is right and should not be 'fixed' together.


## `supabase/migrations/MANIFEST.md`:63 · FALSA · gravidade media

> | `20260428000000` | `0016_lgpd_emergency_scope` | EPIC-08 wave 3: lgpd_requests.emergency (boolean, default false) + scope (text check 'contact'/'tenant', default 'contact') + partial index lgpd_requests_emergency_idx …

```bash
ls supabase/migrations/ | grep -c 0016_lgpd; find supabase -name '*lgpd_emergency*'; grep -in 'emergency' supabase/baseline.sql | head -2
```

```
0   (nenhum arquivo *_0016_lgpd_emergency_scope.sql)
(find: nenhum resultado)
baseline.sql:1626:    "emergency" boolean DEFAULT false NOT NULL,
baseline.sql:2544:CREATE INDEX "lgpd_requests_emergency_idx" ON "public"."lgpd_requests" ...
```

**Suggestion:** MANIFEST declares 0016 in the 'Applied' table, but the migration file does not exist anywhere. The effect IS at baseline.sql, so the self-hoster receives it — but the CLAUDE.md doctrine says that 'whoever cloned an old version of the database needs to be able to update by applying the migrations in order', and this way 0016 never arrives. It's DoD item 11 failure mode, inverted. I diffed the 147 files against the 145 lines: this is the ONLY case. The other two mismatches are harmless and should not be 'fixed' — 0013_ai_faq_items and 0021_incidents are in the MANIFEST with the timestamp column filled with *(wave 5)* / *(wave 11)* instead of the 14-digit stamp, and 00001_initial_schema.sql (extensions only) has no line.


## `docs/handoffs/HANDOFF-atrito-index.md`:571 · FALSE · low severity

> Evidence: [happy path]\(passo4-inbox-demandas.png\) · [under failure]\(passo4-inbox-demandas-falha.png\).

```bash
python3 checklinks.py  (resolve todo link markdown relativo de `git ls-files '*.md'` contra o diretorio do arquivo); find . -name passo4-inbox-demandas.png; sed -n '188p' tests/unit/evidencia-citada.test.ts
```

```
docs/handoffs/HANDOFF-atrito-index.md:571,572,637,638,731,732,918  ->  7 links .png
resolvem para docs/handoffs/<nome>.png  ->  NAO EXISTEM
os arquivos existem em ./evidence/<nome>.png
--- guarda ---
tests/unit/evidencia-citada.test.ts:188:  if (!limpa.includes("/")) return path.posix.join(base, limpa);   // base = "evidence"
--- varredura completa: 18 links relativos quebrados no repo ---
```

**Suggestion:** Guard's blind spot, not absence of guard: tests/unit/evidencia-citada.test.ts resolves name without slash as evidence/<nome> and therefore considers the 7 links valid. It proves that the FILE exists, never that the LINK resolves. Rendered in GitHub, each points to docs/handoffs/<nome>.png and gives 404 to anyone who clicks on 'Evidence'. Total scan across the entire repo: 18 broken relative links — 2 are false positives MY (docs/handoffs/BRIEFING-crm-live.md:1293 and HANDOFF-crm-vivo.md:3019 use the word 'path' as a placeholder when EXPLAINING link syntax), 7 are these, 8 are .md inside evidence/ which write the path from the root of the repo already being in evidence/ (the targets exist; the resolution is what makes the mistake), and 1 is absence real: evidence/ai-360-w4/measurement-leak/RELATORIO.md:126 a
