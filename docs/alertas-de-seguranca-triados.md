# Triaged security alerts — decision log

> Where is the reason for each **dismissed** alert on the GitHub dashboard, and what does the scan
> by CLASS thought the scanner didn't see it. Fixed alert does not appear here: he lives in
> commit which fixed it.
>
> An `dismiss` in the panel accepts 280 comment characters. The real reason doesn't fit
> there, and the reason that doesn't fit becomes "someone decided that at some point". This file is the
> destination of the pointer that the dismiss comment carries.

Complements [`threat-model.md`](threat-model.md) (self-host attack surface) and
[`harness-audit.md`](harness-audit.md) (where the check has a hole).

---

## Round 2026-08-12 — 13 alerts (6 Dependabot + 7 CodeQL)

Initial state measured: 6 open alerts from Dependabot and 7 from CodeQL. Twelve were
fixed; **one** was discarded, and is the main subject of this file. The scan for
class found **four** things that were not on alert at all.

### Fixed

| Alerts | What | Commit |
|---|---|---|
| #73, #76, #77, #78, #79, #80 (Dependabot) | 5 transitives with advisory raised by `pnpm.overrides` | `fix(deps): eleva 5 transitivas com advisory` |
| #6, #7 (CodeQL `js/polynomial-redos`) | `parseChatId` stops doing quadratic backtracking over `payload.from` | `fix(waha): parseChatId deixa de ser ReDoS polinomial` |
| #1, #2, #4, #9 (CodeQL `actions/missing-workflow-permissions`) | `permissions: contents: read` in the 3 workflows + gate in `verify` | `fix(ci): jobs declaram o privilegio do GITHUB_TOKEN` |

### Discarded — #5, `js/clear-text-logging` in `scripts/bootstrap-owner.ts:215`

**Logged reason: `won't fix`.** No `false positive` — half of the alert is true, and
recording a "false positive" would be writing a false statement into the auditable record, which
poison the ruler the next time this rule actually triggers.

**The alert has TWO flows to the same sink, not one.** The GitHub screen shows a label
of origin ("process environment") and this is misleading. The SARIF of the analysis at `f9abedd0`
(`gh api -H "Accept: application/sarif+json" .../code-scanning/analyses/<id>`) brings
`codeFlows: 2`:

- **Flow A — `env.NEXT_PUBLIC_APP_URL`** (column 101). **Pure false positive:** the prefix
  `NEXT_PUBLIC_` means, by Next.js contract, that the value goes to the browser. He is
  public by construction.
- **Flow B — `OWNER_EMAIL`** (column 51). Actual PII going to a log sink. True in
  strict sense of CWE-532.

The source of taint is not the variable name: it is the `{ ...process.env }` on line 24. CodeQL
marks the entire environment object as sensitive and the spread propagates to everything read from it.
`env`. This is why line 158 — which prints `process.env.AI_PROVIDER` read straight — does not
is caught, and this is: direct read is sorted by key name; copy reading
inherits the classification of the entire object.

**Why it's not worth patching:**

1. **The fix would not remove a byte of exposure from the product.** The `install.sh` — the path
   which every self-hoster runs — prints the same `${OWNER_EMAIL}` three times (lines 1415,
   1552, 1562), and deliberately chose not to print the password (`senha:  (a que você
   definiu)`, line 1553). CodeQL does not analyze shell: `default-setup` covers
   `actions`/`javascript-typescript`, and there is no bash parser. **The scanner caught the
   copy that no one executes and is blind to the original that everyone executes** —
   `grep bootstrap-owner hostgator-setup-kit/` returns zero occurrences; the kit redeploys
   the inline bootstrap with `curl` + `psql`.
2. **The line has real diagnostic value.** The script is create-**or-update**: it
   overwrites an existing user's password. The echo of the email is the only sign that
   got the math right — and shows the value AFTER the parse, which is what gets the `.env` with quotation marks
   (a defect that this project already had).
3. **Closing the alert would require killing both flows.** Removing just the email (the output
   "obvious") removes the PII and **leaves the alert open**, because flow A enters through the URL that this
   variant preserves. Changing the email with the value returned by Supabase kills flow B and
   leave A. Truly closing costs more change than the finding justifies — and the variant
   with fallback `?? OWNER_EMAIL` reintroduces taint silently, with green typecheck.

**What was measured before deciding**, so the next reader doesn't have to re-derive:

- The 12 `console.*` in the file were enumerated one by one. `OWNER_PASSWORD` and
`SUPABASE_SERVICE_ROLE_KEY` reach none of them.
- The final `catch` (`console.error("❌ Bootstrap falhou:", err)`) was tested with a canary
in the service role key against `@supabase/supabase-js` 2.112.1, in 5 error scenarios (401 from
auth, 401 from postgrest, non-existent host, connection dropped, `fetch` raw with header
`Authorization`). **The canary didn't appear in any.** The worst thing he prints is the
hostname of Supabase, which is already public.

**Side finding, not fixed** (this is robustness, not safety, and is outside the scope of this
rodada): `scripts/bootstrap-owner.ts:67` descarta o `error` de `admin.auth.admin.listUsers`.
Under network failure, `data` returns `{users: []}` and the script continues — the idempotence promised in the
header is not valid when `listUsers` fails via network, and it creates a second owner.

---

## What the CLASS scan found that the scanner didn't have

Triaging the instance that the scanner points to leaves the sisters with an alibi. The four below came out of
scan the class of each alert with an independent instrument.

### 1. Two advisories Dependabot automatically dismissed — fixed

`brace-expansion@1.1.16` carregava `GHSA-mh99-v99m-4gvg` e `GHSA-rgw5-rvv9-x895` (dois
HIGH). Dependabot auto-dismissed the #72/#75 alerts and marked #74 as *fixed* — because the
**another** tree (`5.0.9`, via `@sentry/nextjs`) was indeed corrected. The `1.x` tree
it remained vulnerable and without an owner.

**The method lesson:** GitHub's alert list is a surface **already filtered by
self-dismiss** policy. Treating it as the complete surface is measuring against the ruler
errada.

### 2. A HIGH that even `pnpm audit` can't see — fixed

`path-to-regexp@6.1.0` (`GHSA-9wv6-86v2-598j`, CVSS 7.5) estava no lock e o `pnpm audit`
dizia "No known vulnerabilities found".

**Measured cause:** `pnpm audit` (9.15.9) **collapses packages with the same name and audits only the
last in lockfile order**. The tree `8.4.2`, corrected, masked the `6.1.0`. Proven
with a controlled experiment: in a minimal repro, varying only the name of the alias key (which
changes the alphabetical order), the alert appears or disappears — 3 of 3 stable in both directions.

**Consequence for anyone building a gate:** `pnpm audit` covers the instances it
sees, **not the class**. His blind spot is exactly the multi-tree form, which is the
form of the two findings above. The measurement underpinning this round is OSV.dev on lock
integer, by `name@version`:

```
lock em f9abedd0 (controle positivo) : 5 pacotes / 9 advisories
lock depois dos overrides            : 0
```

### 3. A living credential in log — fixed

`scripts/observar-escalacao-turno-real.ts:227` printed `webhook_path_token` in clear.
It is the credential that authenticates the WAHA webhook and resolves the tenant. Strictly worse than
PII of alert #5, and **invisible to the scanner**: enters as an object property within
`JSON.stringify`, not as an identifier interpolated in a template.

### 4. Six polynomial ReDoS that CodeQL didn't catch — NOT fixed

Dynamic scanning of 8,404 regex literals in 1,909 files (positive control: o
detector catches `lib/waha/ingest.ts`), filtered by quadratic growth confirmed in 3
pontos **e** entrada externa verificada lendo o call site:

| Local | Custo em 64 KB | Entrada |
|---|---|---|
| `lib/ai/anonymize/index.ts:26,59` | ~3.3 s | **The worst.** `anonymize(transcript)` runs on the concatenation of the `messages.body` of the conversation — message body of WhatsApp, with no size ceiling before |
| `lib/sentry/scrub.ts:56` | ~3,2 s | Indireta (dado de evento Sentry) |
| `lib/agent-engine/guardrails/vazamento-interno.ts:398` | ~4.5 s | Partial — by LLM exit token; actual ceiling of `max_tokens` **not measured** |
| `lib/ai/skills/package.ts:84,85` | ~2.9 s | Authenticated (`requireRole("manager")`), but SKILL.md comes unzipped — zip-bomb of spaces gives large N with small upload |
| `lib/mcp/auth.ts:72` (the other occurrence, at `app/api/internal/agents/run/route.ts`, left with the route) | ~160ms | **Not authenticated** — is the auth check itself, and `/api/mcp` is a public route. Limited by Node's 16 KB header ceiling, but ~6 req/s saturates a core |
| `app/api/v1/channels/partner/route.ts:78` | ~166ms | Header `origin`, controlled by the client; behind `adminGate` |

**Why were they left out of this round, and it's not because they were minors:** four of the six are
**PII detection** or **authentication** regex. Losing a match there doesn't degrade
performance — leaks personal data or accepts malformed credentials. The equivalence needs to be
proven case by case, as it was for `parseChatId` (exhaustive corpus of 37,449 strings, with
negative controls), and that is its own work, not an appendix.

**Refuted by measurement** (recorded so no one can "fix" a ghost):
`app/api/v1/channel-sessions/[id]/route.ts:171` — `/@.*/ ` **without `$`** is linear (0.05 ms in
64 KB versus 4,481 ms for the version with anchor; `$` is the entire defect);
`lib/auth/provision.ts:11` and `lib/leads/stage-editing.ts:132` — the previous line collapses the
runs or cuts the input, so the regex never sees the bad case;
`lib/ai/rag/ingest/policy.ts:26` — o flag `/m` faz o match resolver cedo (0,25 ms em 200 KB).

---

## Not measured this round

- **That the 12 alerts actually close.** This requires a new scan of CodeQL and one of
Dependabot after the merge. What is measured is the *cause* of each one removed: the
predicate `jobHasPermissions` satisfied, quadratic regex replaced by sweep
equivalent linear, and the OSV to zero on the lock.
- **`allow: [{dependency-type: "all"}]` into `.github/dependabot.yml`.** The mechanism that
produced the hole still standing: Dependabot did not open PR for any of the 6 transitives
in 4 to 8 days, with `automated-security-fixes` on. If this option would change the
behavior for pnpm is hypothesis not verifiable by CLI.
- **A dependency audit gate in CI.** `pnpm audit` is cheap but proven
blind (item 2 above); `osv-scanner` covers the class but puts a third party action on a check
mandatory, and both turn red when a new GHSA comes out without a code change. It's a decision
CI policy, not patch policy.
