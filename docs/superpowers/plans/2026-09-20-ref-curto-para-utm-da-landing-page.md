# Short ref to landing page UTM

Data: 2026-09-20
Status: ALL slices in PR and with CI GREEN — mechanism in melgarafael/DeskcommCRM#1405 (19/19), screen at #1409 (19/19, stacked).
Antecessor: `2026-09-18-trackeamento-de-campanha-conjunto-anuncio.md`

## Execution journal

What has ALREADY been done, and how the execution deviated from what is written above.
Deviation without registration becomes a plan that lies.

### Score

| Slice | Status |
|-------|--------|
| F1 migration + RLS invariants | **done** — migration `0381`, PR melgarafael/DeskcommCRM#1405 |
| F2 capture and marriage | **done** — in the same PR #1405, with the tiebreaker rule declared |
| F3 public route | **done** — in the same PR #1405 |
| F4 configuration screen | **done** — PR #1409, stacked at #1405 |
| F5 coexistence with `[dk1:]` | **done** — the screen offers the address as recommended and keeps the `[dk1:]` documented |

### Deviation 1 — F2 was coded WITHOUT the maintainer's response, by decision of the owner

Checked on 2026-09-20: issue #1400 was `OPEN` with zero comments, and the
original order was to wait. The owner decided to follow, as long as the chosen rule
was right for the problem. The rule: **each side looks in OWN table**,
and the marker pattern becomes one, in
`lib/plataformas-de-anuncio/captura-de-clique.ts`.

What was HEAVY and discarded: checking the sister table with each click (save
against the same ref to be born on both axes). It was written and came out - it costs
a query in the path of someone who clicked on a paid ad to cover a risk of
1 in 1 billion per organization whose worst outcome is choosing between two sources
which are both advertisements. It is the same ruler as the 0306 already accepted for the collision
internal. The decision is in #1400's comment and in the body of the PR, and is a function
which changes if the maintainer prefers prefix per axis or single table.

Consumption reached `guardarOrigemDaPagina` (`lib/channels/pos-entrada.ts`),
next to `[dk1:]`, and not on a new path: they both carry the same thing, and
everything after the marker is identical. Two orders that the code declares — the
`[dk1:]` is tried first (resolves in the text, without query), and the ref is NOT
read before saving the first message, because reading is consuming.

### Deviation 2 — the migration created TWO tables, not one

F1 only nominated `meta_ads_click_refs`. Without `meta_ads_landing_pages`, the F3 route
there is nowhere to redirect: the pair "number of WhatsApp + text
pre-populated" needs to exist on the server before any clicks. It is
exactly the pair that 0306 created for Google, and it entered mirrored.

### Deviation 3 — three pieces moved up a step instead of becoming a copy

F2 predicted `lib/plataformas-de-anuncio/meta/captura-de-clique.ts` "mirroring the
from Google". Measured in the code, what would be mirrored is identical on both axes:
the token generator with collision retry, reading the configuration of the
landing and route browser parts (client IP, `wa.me` link, page
output). The three went from `google/` to `lib/plataformas-de-anuncio/`, with
the table as a closed type parameter. Cost: diff touches four files that
were already in the air (the route of Google, the capture of Google, the configuration of the
landing and `origem-do-site.ts`, which now exports the UTM normalizer).
Ganho: there is no second retry loop to diverge from the first.

### Detour 4 — a defect found along the way, and fixed on both routes

The tokenless path mounted the message with `replace("{token}", "")`, which
left `[ref:]` in the text that the lead sends — an orphan bracket that the ingestion does not
home and whoever receives it reads it as a broken link. The test of the new route took off. How
the function became shared (`textoSemRef`), the repair also reaches the route
from Google Ads, which had the same defect since 0306.

### Deviation 5 — the server-side invariant was generalized, not duplicated

F1 admitted "own brother". What was done: `google-ads-captura-e-server-side`
became `captura-de-clique-e-server-side` and his `describe.each` started to measure
the FOUR tables. Two copies of the same ruler would diverge; the two entries
new ones at `rls-completude-varredura` cite the new file.

### Deviation 6 — two cases of F3 cannot return WhatsApp, and that is right

F3 called for testing with non-existent organization, without UTM and without configuration, "the
three returning the path of WhatsApp". Only the case WITHOUT UTM can: in the other two
there is no WhatsApp number to send it to (that's what the missing configuration
means). They return the neutral page from Google's route, which also doesn't
says "this organization does not exist" to third-party traffic. The seven cases of the route
are at `tests/unit/meta-ads-captura-de-utm.test.ts`.

### The numbering race, again — and this time without losing

`pnpm checar:colisao-de-migration` ran with the commit ready and against
`upstream/main` (the `origin` is the fork: measuring against it is measuring a main that
may be behind). Two collisions appeared BEFORE the push, not after:

- `0376` was already in the open PR **#1392** → went up to `0381`;
- the timestamp `20260921070000` was already in PRs **#1387 and #1389**, which are the
  of this same line of work — the timestamp is the PK of
  `schema_migrations`, then it changed to `20260921080000`.

The PR was opened immediately following the measurement. Next free at the time of
abertura: `0382`.

### Diversion 7 — screen refuses number without country code, and this was not in the plan

F4 said "choose the number (the CRM already knows those connected)". Measured by
write the validation: `11 99999-9999` has ten digits and, with a `+` pasted in
front, becomes a United States number that EXISTS. Paid traffic would go to
there and nothing would break — the owner would find out from the phone that it stopped ringing.
So the action corrects the missing `+`, but REFUSES the missing country code,
with the reason that the screen shows. The connected numbers come in as a suggestion
(`datalist`) and not as a closed list, because the landing page number does not
it needs to be a CRM channel.

Also out of plan, by the same measurement: the URL shown comes from the ORIGIN OF
PAGE and not `NEXT_PUBLIC_APP_URL` — the variable is built into the build and, in a
self-host at Docker, is frozen in the Dockerfile marker. The copied URL
would point to the wrong place, and the defect would only appear on the first click
real.

### What `pnpm test:db` said, and what is not from this work

Entire suite: `3 failed | 251 passed` (254 files), `1 failed | 2103 passed`.
The THREE red files fall into the same import — `Cannot find package
'nodemailer' imported from lib/email/smtp.ts` (`webhooks-inbound`,
`eco-do-proprio-envio-nao-cria-segunda-mensagem` and `triagem194-defeitos-alegados`).
The package is at `package.json` (`nodemailer 10.0.10`) and is NOT at
`node_modules` of this machine: it's environment, not diff. Added to the five files
of `test:unit` that the predecessor plan already registered as prior to this one
work.

After `pnpm install --frozen-lockfile` (the `nodemailer` of the lock simply
was not in the `node_modules` of this machine), the THREE passed again: 46
green tests, 1 skipped. None of them were related to this diff.

The two files that THIS work touches ran by themselves later, in the same
container: `captura-de-clique-e-server-side` and `rls-completude-varredura`,
**116 green tests**, with the baseline applied in install and update.

### What the CI charged, and that the local machine didn't take

Three red ones, and none of them would appear here without the CI:

1. **`TS2322` on `updateCapturaDeUtm.ts`** — `audit()` only accepts action from
   catalog from `lib/audit/actions.ts`, and `captura_de_utm.updated` was not
   there. Dropped `verify`, `build-and-size` and the app image. **The exit to the
   OOM:** a scope `tsconfig` that extends that of the repo and includes only the files
   do diff fits in the memory of this machine and pointed out the exact line. Valid for
   all PR from here on out.

2. **`e2e-parte (3)` disapproving for the CLOCK.** `trunk-sip-config.spec.ts`
   scans the entire body of the screen looking for raw translation key, and the body
   includes the configuration block that the screen tells you to paste. The test host is
   assembled with the timestamp in base36: when it comes out with just letters, the host
   wins three tiny punctuated segments and matches the pattern. Measured in
   two ends, on the SAME base: green at 23:20 (#1405), red at 23:45 and
   00:13 (#1409). Fixed in own commit, removing the block from scanning —
   the guard is on the screen COPY, and configuration file has token
   scored by construction.

3. **`imagens-de-fundo-sobem` no token from Docker Hub** — `failed to fetch
   oauth token`. Network, not the diff. Without permission to `gh run rerun` in upstream, the
   way to repeat is `git commit --amend` + `push --force-with-lease`: same
   content, new SHA, new CI.

And the method deviation is worth noting: the first reading of red 2 was
"seed draw", written in a PR comment before measuring. The measurement
on both ends he denied it, and the comment was corrected on the same thread.
Diagnosis by plausible hypothesis costs the trust of those who review it.

### Open question for F4, raised by code

The route only receives UTM if whoever points to it loads UTMs in the URL. There are two
casos: the ad points DIRECTLY to the CRM address (with the macros in the
parameters — this is what Google Ads does with `{gclid}`), or the landing page points to
the button here **passing the query string itself**. A fixed `href` button
it does not forward anything, and in this case the capture happens without any UTM. The instruction
of F4 needs to say which of the two the user is mounting, otherwise the screen gives
a URL that "works" and doesn't attribute anything.

## The problem

Of the three traffic sources that reach WhatsApp, **two already track themselves** and
one doesn't:

| Source | How Origin Arrives | Status |
|-------|---------------------|--------|
| Conversion campaign for WhatsApp | `referral` native in webhook (`ctwa_clid`, `source_id`) — no link, no text | ready (#1387/#1389 translate the id into name) |
| Form on page | POST directly to the webhook; `lib/webhooks/inbound.ts:78` accepts any key `utm_*` | works today |
| **Page with WhatsApp** button | only the TEXT of the message passes through | **this is the plan** |

The third case is the only one that needs a mechanism, and for a physical reason: the link
`wa.me` **does not speak to the CRM**. He opens the application on the person's device; the
server never sees that click. The only thing that arrives later is the text of the
message — so the origin has to travel within it.

Today this case is handled by the code `[dk1:<base64url>]` (`lib/leads/origem-do-site.ts`),
and it works — measured in production on 2026-09-20, real contact, four levels in
record. Two USE, not fix issues:

1. **The lead sees ~200 base64 characters** in the middle of the message itself:
`Olá! Vim pelo site. [dk1:eyJ1dG1fYWQiOiJ2aWRlby1kZXBvaW1lbnRvLXYzIiwi…]`
2. **Whoever sets up the page needs to write code.** The marker must be generated
per visitor (two visitors coming from different campaigns cannot leave with
the same marker), and a static link generates nothing. Today that means sticking a
script on the landing page — manual work, per installation, that most
users will not do.

## What this plan delivers

An address of the CRM itself that the person pastes into the landing page button, instead of the
`wa.me`. It stores the UTMs on the server side, generates a 6-character ref and
redirects to WhatsApp.

```
Olá! Vim pelo site. [ref:K7M2P9]
```

Eleven characters in the message instead of two hundred. No script on the page.

**It's not a new design.** The product already does exactly this for Google Ads:
`lib/plataformas-de-anuncio/google/captura-de-clique.ts` (6 character token,
alphabet without `0/O/1/I/L`), the table `google_ads_click_refs` (migration 0306) and the
public route `app/api/v1/anuncios/google/[org]/route.ts`. This plan mirrors that
mechanism for the UTMs of the Meta.

## Why does the ref need to go through the server

The natural question is "why not leave the ref ready within the link". Because he
it has to be different per visitor:

```
João  clica (Black Friday)  → precisa de um ref, ligado a Black Friday
Maria clica (Dia das Mães)  → precisa de OUTRO ref, ligado a Dia das Mães
```

A link is still text: it delivers the same value to everyone. For the ref to be born in
click, something has to execute at that moment — either a script on the page (the
that exists today, and it is manual labor that this plan removes) or a redirect
by the server (which Google Ads already does here).

## Fatias

### F1 — Migration: o par ref ↔ UTM

Tabela `meta_ads_click_refs`, espelhando `google_ads_click_refs`:

```
(organization_id, token, utm jsonb, created_at, matched_at, contact_id)
```

- Unique in `(organization_id, token)`, like Google.
- `utm` is jsonb and stores the keys of `CHAVES_DE_UTM` already normalized — the SAME
ten from `[dk1:]`, with no new vocabulary.
- Server-side only, the design of the five axis sisters: RLS on, ZERO policies,
grants from `anon`/`authenticated` revoked. Enter `TABELAS` of
`tests/invariants/google-ads-captura-e-server-side.test.ts` (or own brother) and
as a named exception in `rls-completude-varredura.test.ts`, **in the same commit**.
- Numbering: rotate `pnpm checar:colisao-de-migration` when naming, never
before. See the record of the predecessor plan — two collisions in 40 minutes.

- Check: `pnpm test:db` (the deny-all of the new table, under `set role`).

### F2 — Capture and marriage

New `lib/plataformas-de-anuncio/meta/captura-de-clique.ts`, mirroring that of Google:
`criarClickRef` (generates token, writes UTM) and `casarClickRef` (consumes on first touch).

The marker pattern `[ref:XXXXXX]` **already exists** in
`lib/plataformas-de-anuncio/google/atribuicao.ts` (`PADRAO_DO_TOKEN`). Both
paths start to compete for the same marker format in the text, and this is where the
the risk of this slice: **a Meta token cannot be looked up in the Google table and
vice versa.** Decide and write the tiebreaker rule before coding — the most
simple is to search the two tables by organization and accept the one to match, since the
alphabets and size are identical and the collision between the two is at the same level as
internal collision risk (32^6 per organization).

- Check: unit test of the create/match pair, including token that does not exist,
token from another organization, and token already consumed (`matched_at` non-null).

### F3 — Public redirect route

`app/api/v1/anuncios/meta/[org]/route.ts`, espelhando a do Google, inclusive nas
decisions that that file already documents and that are NOT reinvented here:

- BROWSER return, never JSON — does not use `ok`/`fail`;
- rate limit per IP (public route and without authentication, creates a line in the bank with each hit);
- **failure never turns into an error screen**: every bad path returns a short page with
a "Open WhatsApp" button, without the ref if applicable. Ad click is money
spent; Losing the assignment is acceptable, losing the lead is not.

- Check: route test with non-existent organization, without any UTM in the query, and
with missing configuration — all three returning the WhatsApp path.

### F4 — Configuration and instruction screen

On the Conversions screen, where the "Who arrived via the website" section already lives:

- choose the number (the CRM already knows those connected) and the default text of the message;
- **show the URL ready to paste on the landing page button** — this is delivery to
who operates: he copies an address, does not write code;
- short instruction on what to put in the ad (campaign macros, set,
ad and placement in URL parameters).

This slice is what makes the plan valid for all users, and not just for those who know
paste script. Without it, F1–F3 are a gateless mechanism.

- Check: `pnpm gov:verify`; every new string with Spanish in the dictionary.

### F5 — Coexistence with `[dk1:]`

The current code **continues to work**, with no deprecation in this release. Who has already assembled
link with it cannot break. The screen now offers the ref as the path
recommended, and `[dk1:]` remains documented as a serverless alternative.

## Order, and what each slice hangs on

```
F1 (migration) → F2 (captura) → F3 (rota) → F4 (tela) → F5 (convivência)
```

F4 is the only one the user sees. F1–F3 without F4 doesn't deliver anything to anyone.

## Estimativa

| Fatia | Tempo |
|-------|-------|
| F1 migration + RLS invariants | 2h |
| F2 capture and matching + testing | 3h |
| F3 public route + tests | 2h |
| F4 screen, URL ready and i18n | 3h |
| F5 coexistence and review | 1h |
| **Total** | **~11h, or 1.5 days** |

In PRs: one per slice, or F1+F2+F3 in a mechanism PR and F4+F5 in a screen PR. THE
second form gives two reviewable PRs instead of five.

## Riscos declarados

1. **Migration numbering collision.** The repository has hundreds of commits per
day; the predecessor plan lost the race twice. Rotate
`pnpm checar:colisao-de-migration` immediately before nominating, and opening the PR in
sequence.
2. **The format `[ref:]` now has two owners.** It is the point of F2 and needs a decision
written before the code, not during.
3. **New public route is a surface for abuse.** The rate limit is not optional; the of
Google already addresses this and the reason is written in her header.
4. **Work at `DeskcommCRM-contrib`.** Never in production facility
(`DeskcommCRM-crm-advanx`) — see the incident recorded in the predecessor plan.

## Out of scope

- Depreciar o `[dk1:]`.
- Ref to the form path (no need: POST talks to the CRM).
- Ref for click-to-WhatsApp (no need: Meta sends `referral`).
- Own URL shortener, own redirect domain, QR code.
