# Channel Restriction Doctrine

> Architecture law for everything that sends a message via an external channel (WhatsApp WAHA,
> WhatsApp Official Cloud API, and any future channels). Complements
> [`sistema-vivo.md`](./sistema-vivo.md) — it's not an aspiration, it's an acceptance criterion.

---

## The root principle

**Every channel restricts what you can upload. The question that decides architecture is not
*"what is the restriction?"* — it is *"who imposes it and what happens if I violate it?"***

Two restriction families, with inverted physics:

| | **Self-restriction** | **Hetero-restriction** |
|---|---|---|
| Who imposes | **you yourself** | **the platform for you** |
| Why | the platform **bans** you if you abuse it | the platform **bans** you and **charges you** |
| If you violate | account dies, silently, after | request fails immediately, with error code |
| Example | WAHA: throttle, jitter, warm-up, daily cap | Meta Cloud: 24h window, approved template, 1 msg/6s per recipient |
| Nature | **preventive and probabilistic** | **deterministic and verifiable** |
| Who detects the breach | nobody — you find out from the loss | the API, in return |

**Neither is a subset of the other.** Generalizing anti-ban in "rate limit" erases the logic of
template. Generalize window into "Can I send?" turn off the warm-up. They live together like **rules
sisters**, never fused.

---

## The 4 invariants (verifiable)

### 1. No feature names a provider

No code outside `lib/channels/` can contain the string `waha`, `graph.facebook.com`,
`meta_cloud` or equivalent. Features ask about **capabilities**, never identity.

```ts
// ERRADO — o if novo é a porta de entrada de toda regressão futura
if (session.provider === 'meta_cloud') { /* ... */ }

// CERTO — a feature descreve o que precisa, não com quem fala
if (!caps.freeformOutsideWindow) { /* ... */ }
```

- **Why:** each `if (provider === ...)` is a chance for someone to write the new branch and
forget the old one. This is how one implementation regresses another.
- **Verification:** `scripts/lint-channels.ts` fails the leak in `gov:verify`. Provider
new does not require touching any feature. Name recognition lives on
`scripts/lint-channels.pattern.ts` — separated precisely to be able to be tested, because the
lint itself scans disk and calls `process.exit` when imported. There are **two** borders,
one per spelling (`waha_session_name` / `WAHA_API_KEY` vs. `WahaClient`); #118 showed that
a turnstile that sees only one of them turns green stating what it has not verified.

### 2. Every restriction declares ORIGIN and PHYSICS

A capability is never a loose boolean. She says what family she's from, because that decides
**what to do when it stops**:

- **self-restriction barred** → postpone and try later (window reopens, cap resets at midnight).
To veto it forever would be to lose the message out of prudence.
- **hetero-restriction barred** → change the form of the message (use template) or scale it to human.
Postponing doesn't solve it: tomorrow the 24-hour window will be even tighter.

- **Check:** the capabilities matrix is exhaustive — capability with no line for some
provider fails the CI. Capability that no provider declares is dead code and leaves.

### 3. Courtesy is not anti-ban

Restriction that exists **so as not to disturb the customer** (business hours, avoid Sundays,
tenant zone) is valid on **all** channels and is never disarmed together with anti-ban.
Restriction that exists **so as not to be banned** (throttle, jitter, warm-up, daily cap) only
weapon where there is a risk of ban.

- **Real counterexample:** `PACING_DEFAULTS` conflated the two. Enabling the official API while disabling the
"pacing" would take business hours with it — and the AI would start waking up customers at 3 am.
- **Verification:** a test proves that, with `banRisk: false`, throttle/warm-up/cap **disarms**
and time/Sunday/time zone **remain armed**. How to separate (distinct types, flag in the decision)
is implementation choice; the invariant is the test.

### 4. Non-applicable restriction is recorded, not omitted

When a gate does not apply to the current provider, it returns `skipped: 'not_applicable'` —
**never** a silent `pass`, and is never removed from the chain.

- **Why:** the difference between "it didn't regress" and "**I can prove** that it didn't regress" is
exactly this line in `before_send_traces`.
- **Verification:** every gate in the chain appears in the trace of every submission, with a verdict
`pass` / `veto` / `skipped` + reason.

---

## Parameter contract — the rule that kills mismatch

Applicable to any channel whose platform hosts the message definition (templates Meta,
third-party transactional email, etc.).

**The definition hosted on the platform IS the schema. The parameter contract is never
retyped — is derived from it by pure function.**

Hard rules:

1. **No one enters the number of parameters.** There is no "number of variables" field in
   screen, in jsonb, nowhere. If it exists, the mismatch is a matter of time.
2. **One derivation, two consumers.** The same pure function feeds the form of
   screen and (b) the send payload assembler. Diverging becomes impossible by construction, no
   for discipline.
3. **Header and buttons count.** The contract covers all components with a variable, not just the
   body. Counting only the body is the number 1 cause of errors in production.
4. **The key is `(nome, idioma)`.** Never just the name — language variants have different bodies.
5. **Bind by hash, not by name.** Every config that points to a definition stores the hash
   of the contract in force when it was saved. Divergent hash = config **obsolete**: does not send,
   don't guess, it becomes visible work with the difference of what has changed.
6. **Platform count error is OUR bug.** If the remote API returns "parameters not
   beat", this is not user error: it is a derivation failure. Goes to Sentry as default,
   do not stop the screen as a warning.

---

## The second frontier: ad platforms

Registered on 2026-08-30, when sending offline conversions (migration 0213) was born.

Invariant 1 says "no code outside `lib/channels/` names a provider". The phrase
treated `lib/channels/` as *the* border because, until now, there was only one type of border
external transport. Reporting sales to the platform that brought the lead is the second — and
**not a channel**.

| | **Channel** (`lib/channels/`) | **Advertising platform** (`lib/plataformas-de-anuncio/`) |
|---|---|---|
| What does it do | deliver MESSAGE to a contact | returns a FACT about a contact |
| Has a recipient | yes | no |
| Physics that governs it | 24h window, template, ban, interval | event age, dedup, identity format |
| Capabilities | the seven of `capabilities.ts` | none of them apply |

A line in `CHANNEL_CAPABILITIES` answering "does not apply" to all seven columns would state
that this is a channel when it is not, and would transform invariant 2 into a form filled with
nothing. Worse: **the two axes are independent**. You can receive ad leads
click-to-WhatsApp on a number served by any transport, then hang the credential
of conversions in `channel_sessions` would tie "reporting sale" to "having an official channel
connected" — and would break precisely those who most use this type of advertisement.

**What does NOT loosen.** The new entry at `ALLOWED` (`scripts/lint-channels.ts`) is a
border of the same nature, not a feature exception. It remains valid that only the border
names the transport: `lib/conversions/` — the feature — asks the registry for the **slug of the
platform** (`meta_ads`, the vocabulary that 0164 has already created for the assignment) and never
transport matters. Proven by construction: plant `graph.facebook.com` in
`lib/conversions/` disapproves `pnpm lint:channels`.

And invariant 4 is valid on this axis. A vocabulary platform that doesn't yet have
transport is **declared in the registry with `null`** — not absent. Declared, she turns
`skipped: 'plataforma_sem_transporte'` in the ledger, which the screen shows; omitted, would turn
`undefined` and the caller would treat it as a bug. Today none are in that state — `meta_ads` and
`google_ads` have transport (that of Google since migrations 0306/0307); to check without
trust this line: `grep -n "TRANSPORTES" -A4 lib/plataformas-de-anuncio/registry.ts`.

---

## Every configuration has a surface

Extends invariant 3 of the living system (*universal and visible log*) to the axis of
**configuration**: log is about what happened; this is about what is **worth**.

**No backend engine can depend on configurable state that does not have a screen to
view, screen to change, and visible failure path.**

- **Real anti-example:** there is a follow-up template trigger without any area to
  view or configure templates. The mechanism works, but only someone who reads the database can operate it —
  that is, it is not operable.
- **Second anti-example, and more expensive (issue #144):** the service rotation
  (`settings.routing.mode`) and visibility restriction per attendant
  (`settings.visibility_mode`) there were INTEGRATES — worker, RLS, invariants, everything — and no
  They had no screen. `visibility_mode` was read in `app/app/layout.tsx` and written by
  nobody. A contributor opened an issue asking for the feature that was already built, because
  outside it did not exist.
- **The trap that the same case revealed:** the write route EXISTED and it was a no-op
  silent. The only writing policy for `organizations` is `fn_is_platform_admin()`; fur
  session client the UPDATE of a manager matches zero lines, and PostgREST returns success.
  The screen said "saved" and nothing was recorded. **Route that records and has never been exercised by a
  screen does not count as surface** — only count what a frontend spec proves.
- **Check:** for every configurable state there is (a) read route in the UI,
  (b) writing route in the UI, and (c) what happens when configuration is missing is **visible**
  (inbox item / banner), never a `return` mute on the worker.

---

## Enforcement

| Layer | Mechanism | Effect |
|---|---|---|
| Lint | `scripts/lint-channels.ts` | provider name outside `lib/channels/` fails |
| Invariant | capability × provider matrix in `tests/unit/` | capability without coverage fails |
| Invariant | frozen channel suite running with legacy provider | silent regression fails |
| Trace | `before_send_traces` with explicit `skipped` | non-enforcement is auditable, not invisible |
| Invariant | scan from `lib/channels/` to `tests/unit/canal-consulta-por-organizacao.test.ts` | query `channel_sessions` by provider identifier without `organization_id` fails |
| Database constraint | partial unique indexes in migration 0165 | two active channels with the same provider identifier are rejected by Postgres |
| Session Gate | item in the Living System Checklist (`sistema-vivo.md`) | no channel task closes without responding |

---

## Embedded Signup does not fit on self-host

Registered on 2026-07-30, after the repo owner questioned an assumption I had
copied without checking.

**Embedded Signup is the tool for those who onboard OTHER companies** — Tech Providers and
Solution Partners. Meta documentation requires, before any customer enters:

- **App Review with Advanced Access** for each permission (`whatsapp_business_management`,
  `whatsapp_business_messaging`);
- **Business Verification** + **Access Verification** — without all three, the ceiling is 10 customers
  per 7-day window.

In a **self-host** product this does not work, and both possible paths are bad:

| Path | Why not |
|---|---|
| Each self-hoster becomes a Tech Provider | App Review and business verification **per installation**. Weeks of process before first shipment — no one installs. |
| The project becomes the central Tech Provider | It stops being a self-host: the project starts running infrastructure, being in the path of onboarding data and having a ceiling of customers. |

**The right architecture for self-host is BYO**, and it is not a limitation: the self-hoster already goes,
necessarily, create your own app at Meta and WABA itself — without that there is no number
official. Pasting the credentials is the natural next step, not a patch.

**What really improves** is not replacing BYO with Embedded Signup; is to surface the
BYO (invariant 6): connection screen that validates the credential instantly (`GET /{phone_number_id}`),
shows the ready webhook URL and verify token, and stores the credential **per session
channel, encrypted** — instead of global env, which currently limits installation to just one WABA.

**Method Lesson:** I wrote "Phase 5 = Embedded Signup" in three plans without asking if
it fit the product model. It came from TomikCRM, which is SaaS — it makes sense there. Premise
copied from another context does not become true because it is written in three places.
