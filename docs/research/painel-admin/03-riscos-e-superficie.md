---
tipo: investigacao-de-risco
epico: installation administration dashboard
medido_em: worktree /Users/rafaelmelgaco/wt/painel-admin
branch: feat/painel-de-administracao
sha: b264bd2d65539cb415f09f1e64742cdea6eb719a
data: 2026-09-17
papel: design adversary — what turns it into a problem
---

# Admin Panel — Risk, Security, and Failure Modes

**What this document is.** An adversarial reading of the epic "Save and Edit the
credentials and installation knobs on the screen". It doesn't evaluate whether the epic is worth it;
assume so and look for what breaks it.

**Ruler of honesty.** Each line is marked **MEASURED** (I read the code/ran the
command, and the evidence is cited in `arquivo:linha`) or **HYPOTHETICAL** (derived from
a drawing that does not yet exist). The final section tells you what I **didn't** measure.

**Nothing was exploited.** No attacks were performed against a live instance. Worth it
same caveat as `docs/threat-model.md`.

---

## Summary — which breaks the epic if ignored

| # | Risco | Sev | Estado |
|---|---|---|---|
| R1 | The cipher that the previous one uses keeps the key **in the same bank** as the cipher | 🔴 | MEASURE |
| R2 | Losing the key makes every secret unrecoverable, and **no rotation** | 🔴 | MEASURE |
| R3 | Audit wrapper writes free `metadata` — request body becomes immutable line | 🟠 | MEASUREMENT (see R6) |
| R4 | Concentration: the panel becomes the single target, and the identity gate is now just password | 🟠 | MEASURE |
| R5 | Config coming from the bank can bring down the entire app if the resolver launches | 🟠 | MEASURE (precedent) |
| R6 | Leak by Sentry/logger/error message | 🟠 | MEASURE |
| R7 | New table at `public` is born **granted to `anon`** | 🟠 | MEASURE |
| R8 | Confusing INSTALLATION configuration with ORGANIZATION = privilege escalation | 🟠 | HYPOTHETICAL (drawing) |
| R9 | Extensions surface: SSRF, bomb, prototype pollution, manifest XSS | 🟡 | MEASURE (guard exists) |

---

## R1 — The previous cipher keeps the key INSIDE the bank 🔴 MEASURE

### What is it

The repo has **two** secret ciphers, and they have security properties
**opposites**. The epic needs to choose consciously, and the closest precedent
escolheu a pior das duas.

**Cipher A — AES-256-GCM in application.** `lib/crypto/aes_gcm.ts`. Key in
`process.env.AI_CRED_AES_KEY`, 32 bytes base64 (`aes_gcm.ts:22-43`). IV de 12 bytes
random by secret (`:58`), tag of 16 (`:61-64`). Writes `ciphertext`, `iv`, `tag`
like `bytea` and a `last4` for the UI (`:65`). **The key never touches the seat.**

**Cifra B — `pgp_sym_encrypt` dentro do Postgres.** `fn_encrypt_oauth` /
`fn_decrypt_oauth`, migration `supabase/migrations/20260718150000_0041_webhook_secret_encryption.sql:47-70`.
`cipher-algo=aes256`. The key comes from `private.fn_oauth_key()` (`0041:33-43`), which reads,
in this order: the GUC `app.nuvemshop_oauth_key`, and — when it does not exist — **the column
`value` from table `private.app_secrets`, in clear text** (`0041:24-28`).

### Evidence that the key lives in the bank on the actual installation

`hostgator-setup-kit/_common.sh:1019-1036` — `ensure_encryption_key()` generates the key
with `openssl rand -hex 32`, write to `.env` **and sow it in the bank**:

```bash
psql_run -c "insert into private.app_secrets (name, value) values ('nuvemshop_oauth_key', '${key}') ..."
```

The comment in the script itself says why (`_common.sh:1031-1032`): *"Seed in
bank — this is where the cipher functions read from (Supabase does not allow you to configure the
key via bank parameter)."* It's a conscious decision, forced by Supabase cloud
(`0041:19-22` registra o `42501`).

### Why does this matter for THIS epic

The central question of the briefing — *"if the key that encrypts lives in `.env` and the encrypted
lives on the bench, what can a striker with just one of the two achieve?"* — he has **two
respostas diferentes** neste repo:

| Atacante tem | Cifra A (`AI_CRED_AES_KEY`) | Cifra B (`fn_encrypt_oauth`) |
|---|---|---|
| Only the bank (dump, `service_role`, SQL injection, replica) | **nothing** — just ciphertext, IV and tag | **all** — the key is at `private.app_secrets` |
| Only `.env` (reading file on host) | key without ciphertext | key without ciphertext |
| Kit backup (`hostgator-setup-kit/backup.sh:19`) | ciphertext only | **everything** |

`backup.sh` runs `pg_dump` via the **schema connection** (`url_do_schema()`,
`_common.sh:433-435`) **without** `--schema=public` — on purpose, so the backup doesn't go out
partial (`backup.sh:15-18`). Consequence not stated anywhere: **the file
`backups/db-*.sql.gz` contains the master key in clear text, on the same dump line as
the material encrypted with it.** A leaked backup is the total loss of the B cipher secrets.

(`scripts/backup-db.sh:26` uses `--schema=public` and therefore **doesn't** take the key — see R2.)

### The precedent that the epic will clone chose the cipher B

`supabase/migrations/20260827200000_0201_credencial_do_google_pela_tela.sql` is the
closest mold to what this epic wants: a singleton of credential **de
installation**, editable on the screen. His drawing is **excellent in everything except this**:

- `0201:48-56` — table `platform_google_oauth`, singleton with `check (id = 1)`.
- `0201:64-67` — `enable row level security` + `revoke all ... from anon, authenticated`
  + `grant` only `service_role`. RLS linked with **zero policies**, and the header
  (`0201:21-32`) explains: *"a table with RLS turned on, without any policy and with the
  grants from revoked `anon`/`authenticated` are not served at all"*. This is
  the right mitigation for R7 and should be copied verbatim.
- `0201:33-42` — **and here's the problem**: choose `fn_encrypt_oauth` and reject the
  AES-GCM explicitly (*"is ORGANIZATION scoped and exposed by view"*). O
  given argument is **surface** (do not create `security definer` new function), and it
  It's good. But the **key separation** argument hasn't been made, and that's what decides.

The measured result: the `client_secret` of the app OAuth of the Google of this installation — which
the comment itself says that *"allows ANYONE to exchange codes and refresh tokens
on behalf of this installation, that is, read the agenda of all attendants"* (`0201:28-32`)
— is stored with a key that lives on the table next to it.

### Gravity

🔴. Not because the B cipher is weak (AES-256 is AES-256), but because it **does not buy
the property by which it is encrypted**. At-rest encryption exists to reach the bank
is not to reach the secrets. In cipher B, reaching the bank **is** reaching the secrets.
And the epic multiplies what is behind that door: today is a `client_secret` of Google;
then it will be the AI key, `X-Api-Key` from WAHA, the Resend token, the Upstash token.

### Concrete mitigation

1. **The panel uses cipher A (AES-GCM in the application), with its own key** — no
   reuse `AI_CRED_AES_KEY`, which is within the scope of the organization and has another cycle of
   life. A new env, e.g. `PLATFORM_SECRETS_AES_KEY`, generated by `install.sh` and
   recorded **only on `.env`**.
2. **The installation key is not seeded in the bank.** If the panel requires a
   SQL function, it receives the already encrypted material — never the key.
3. **Copy from `0201` the form of the table** (singleton, RLS on, zero policies, grants
   revoked from `anon`/`authenticated`, only `service_role`). This part of the precedent is
   the best in the repo.
4. **Document in `backup.sh`** that the dump contains encrypted secrets **and does not**
   the key — and that the operator needs to keep `.env` separately, otherwise it will fall into R2.

---

## R2 — Losing the key means losing everything, and rotation doesn't exist 🔴 MEASURE

### What is it

Neither cipher has key versioning nor a re-encryption path.
Measured: `grep -rn "rotateKey\|key_version\|kid" lib/ app/` returns **zero**. The
only use of the word "rotation" in the repo is `tests/unit/credenciais-ia-rotacao.test.ts`,
and it tests **SECRET rotation** (swapping the AI provider's API key for the
screen, `PATCH /api/v1/ai/credentials/:id`) — **no** rotation of the cipher key.

The kit is explicit about the consequence, in a comment and not in a mechanism
(`hostgator-setup-kit/_common.sh:1016-1018`):

> *"Idempotent: reuses `.env`'s key if it exists (**changing it would invalidate data
> already encrypted**); generate if absent and append to `.env`."*

### The three loss modes, all achievable by the lay operator

1. **`.env` lost / recreated.** `ensure_encryption_key()` don't think so
   `NUVEMSHOP_OAUTH_ENCRYPTION_KEY` in `.env`, **generates a new one** and sows it in
   bank with `on conflict do update` (`_common.sh:1026-1036`) — **overwriting the
   old key**. Every previously encrypted secret becomes indecipherable rubbish, and the only
   signal is a green `✓` saying that the key has been generated. For `AI_CRED_AES_KEY` is
   pior: there isn't even a seeding on the bench, and `decryptKey` will only launch
   `Unsupported state or unable to authenticate data` on first use.
2. **Partial backup restore.** `scripts/backup-db.sh:26` uses
   `--schema=public` — `private.app_secrets` **doesn't** enter. Restore this dump to a
   new bank returns ciphertext without key.
3. **VPS migration.** The operator takes the dump and forgets `.env`.

### Why does this change categories with this epic

Today, what is lost can be recovered by pasting the credential again: there are few
secrets, and whoever has them is the owner. **The epic turns the panel into the place where ALL
installation credential expires.** Losing the key now means "the installation
entire system needs to be reconfigured from scratch, and the operator does not know what the
credentials" — because the panel is exactly the product that stopped him from
store them elsewhere.

And the failure is **silent by construction**: decryption only fails at the moment of
USE the secret (send the message, call the AI), not when opening the panel.
The panel shows "WhatsApp Key: ✓ configured" reading the existence of the line, and the
shipping fails elsewhere, hours later.

### Concrete mitigation

1. **Version the key in the row.** A column `key_version smallint not null` at the
ciphertext side. Without it, rotation is forever impossible; with her, it's a
backfill migration later.
2. **Keep a proof of key, not the secret.** A canary line encrypted with the
current key. `/api/v1/health` (or the panel, when loading) tries to decipher it:
failed ⇒ screen says *"the key protecting your credentials has changed — the secrets
saved can no longer be read"*, BEFORE WhatsApp stops sending.
3. **`ensure_encryption_key()` cannot generate a new key silently when already
there is encrypted material in the bank.** Today he does: it is the difference between
"new installation" and "operator deleted `.env`", and he doesn't ask. The guard is
a count — if there is an encrypted line and there is no key, **stop and warn**, do not generate.
4. **The `backup.sh` of the kit needs to say that the `.env` is part of the backup.** It
today saves bank + WhatsApp sessions and does not mention the file without which the
bank is indecipherable.

---

## R3 — The audit log records `metadata` free, and is append-only for 5 years 🟠 MEASURED

### The direct answer to the briefing question

> *"Today's audit log would record the value of a credential field if the dashboard
> use the default wrapper?"*

**Yes, if the handler passes the field — and the wrapper does nothing to stop it.**

`lib/audit/index.ts:43` declara `metadata?: Record<string, unknown>`; `:91` insere
`metadata: { ...entry.metadata, ...supportMetadata }` **verbatim**. There is no
allowlist, denylist, truncation or redaction anywhere in the path. The only
module sanitizer is `hashEmail()` (`:174`), and it needs to be **called by
handler** — the wrapper does not apply it.

### And the dangerous pattern is already in the repo

`app/api/v1/agenda/configuracao/route.ts:52`:

```ts
void audit({
  action: "agenda.settings_updated",
  ...
  metadata: parsed.data,          // ← o corpo validado INTEIRO
});
```

It's harmless there (`parsed.data` these are deadlines in minutes). But it is **the mold that a
panel implementer will copy**, because it is the only example of "audit the
configuration change" in the repo. Applied to a `PATCH /api/v1/platform/secrets`
with `{ waha_api_key: "..." }`, he writes the credential in clear on the bank.

### Why is it worse than any log

`api_audit_log` is **append-only by schema** — the CLAUDE.md doctrine describes, and
the baseline grants confirm (`supabase/baseline.sql:4550-4552`):

```
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE ON TABLE "public"."api_audit_log" TO "anon";
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE ... TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE ... TO "service_role";
```

**No `UPDATE`, no `DELETE`.** A secret that goes in there doesn't come out: the only
outputs are (a) retention purge, which defaults to **5 years**, and (b) `TRUNCATE`,
which destroys the entire trail. Rotating the leaked credential is the only fix
real — and the layman operator won't know he needs it.

An aggravating scope factor: policy `audit_log_select`
(`supabase/baseline.sql:4031`) allows reads for `fn_is_platform_admin()` **or**
for anyone who is `admin` of the line organization. If the panel stamps a
`organization_id` in the INSTALLATION configuration lines (the natural reflection,
because almost every call to `audit()` in the repo stamps), **every tenant admin
of that organization starts to read `metadata`** — which is the vector of R8.

### Concrete mitigation

1. **Audit the FACT, never the VALUE.** `metadata: { campos_alterados: ["waha_api_key"],
   last4: "…9f2a" }`. What the audit needs to answer is *who changed what and
when*, not *for what value*.
2. **A gate, not a rule.** A test that scans the AST of panel routes and
fails `metadata: parsed.data` / `metadata: body` — the repo already has exactly
this way of guarding `tests/unit/cron-audita-so-quando-ha-efeito.test.ts`,
which scans the entire route of `app/api/v1/cron/`. Copy the shape.
3. **`organization_id` NULL in the installation configuration lines**, so that
`audit_log_select` only deliver them to the platform admin. Measured: with
`organization_id IS NULL`, the second branch of the policy does not match (`NULL IN (...)`
is not true), then `fn_is_platform_admin()` is left. This is a property
that the design needs to **choose**, not inherit.

---

## R4 — Concentration of value with identity proven only by password 🟠 MEASUREMENT

### What is it

The briefing is right: the panel becomes the installation's most valuable target. What to
measurement adds is **how cheap the gate is today**.

`lib/auth/requirePlatformAdmin.ts:56-61` — `aal2` is **conditional**:

```ts
if (paRow.mfa_required) {
  const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalData?.currentLevel !== "aal2") redirect("/login/mfa?next=/admin");
}
```

And CLAUDE.md declares that `bootstrap-owner.ts` records `mfa_required = false`
**explicit**. Therefore, in the newly created self-host installation — the product scenario —
**`/admin/*` integer is password protected and nothing else**.

The same format appears in the extension port, `lib/extensions/http.ts:80`:

```ts
if ((platform.mfa_required && (await sessionAal()) !== "aal2") || (await mfaEmDivida())) {
```

Installing an extension — which is running new code upon installation — falls under the
same conditional.

**This is NOT a criticism of the product decision.** Making MFA optional was the decision
certa: `lib/auth/politica-mfa.ts:6-18`'s comment documents the measured damage
(full screen blocker as unannounced seventh step of the wizard). The problem
Registration is not optional; is **proof of identity at the time of the action** having been
tied to the same key.

### The precedent that resolves, and it is already in the repo

`app/actions/auth/politicaDeMfa.ts:136` — `desativarMfaDaConta()` requires `aal2`
**unconditionally**, and the comment (`:82-85`) gives the entire argument:

> *"REQUIRES TO HAVE PROVED THE FACTOR IN THIS SESSION (`aal2`). Without this, a stolen session —
> which is exactly the scenario that two-step verification exists to counter —
> would turn off protection with one click. It's the same reason why changing your password asks
> the current password."*

The rule there is not "is MFA mandatory?". It is: **when the action destroys or exports the
own protection, whoever HAS the factor proves it, always.** It's the same asymmetry that the
CLAUDE.md mark between REGISTER and PROVE (`mfaEmDivida()` does not consult the policy).

### The ruler I propose for the panel

Three tracks, and the criteria for each is **what the action does with the secret**, not what
role of whoever executes it:

| Track | Actions | Requirement |
|---|---|---|
| **Status reading** | "is the WAHA key configured? `…9f2a`, updated on 12/03" | platformadmin. Nothing more. |
| **Secret writing** | save/change a credential, install extension, change catalog origin | `aal2` **if the person has a registered factor** — the `mfaEmDivida()` rule, not the policy rule |
| **Export / revelation** | show a secret in the clear, export `.env`, turn off the cipher | `aal2` **always**, and if there is no factor registered, the action **does not exist** on the screen |

The argument for the third line being different: an action that reveals the secret
saved is the exact equivalent of `desativarMfaDaConta()` — it undoes the protection
that the entire panel exists to give. If the precedent accepts blocking there, it accepts
here.

And the argument for the **export range simply not existing without a factor**:
the panel does not need to return clear secrecy to be useful. `platform_google_oauth`
you've already proven this — `0201:57-59`: *"The secret never returns to the browser; the screen returns
only if it exists."* **Copy this property and the third track disappears by itself**, the
which is better than protecting her.

### Concrete mitigation

1. Secret **never** returns to the browser. The screen returns presence + `last4` + when
   changed. (Precedent: `0201:57-59`; `ai_provider_credentials_safe`, baseline:1215.)
2. Secret writing requires `aal2` for those who have a factor, according to the `mfaEmDivida()` rule.
3. A warning **on the screen itself**, not in a doc: *"this screen stores the keys to your
   installation. Turning on two-step verification protects them all."* It's the place
   where asking for MFA finally makes sense to the user — because they are seeing the
   what you have to lose. It's the opposite of asking for it in step 7 of a wizard.

---

## R5 — Configuration coming from the bank can bring down the entire app 🟠 MEASUREMENT (precedent)

### The doctrine that already exists

`lib/env.ts:37-48`, about `diasDeRetencao`:

> *"`z.coerce.number().int().positive()` throws to `=0`, which is exactly what the
> VPS operator writes when he wants to turn off pruning — and `lib/env.ts` runs on
> import from Next, so the throw becomes 500 on ALL screens, with the container
> `healthy` and nothing saying why. **ACTION closed failure** (invalid value
> not valid) **and open in INFORMATION** (the app goes up and says out loud what you ignored)."*

`lib/branding/instalacao.ts` is the same principle applied to config that comes from
BANK, which is the case of this epic. The CLAUDE.md seals: *"Resolver NEVER launches —
`branding()` runs on `app/layout.tsx`, and a throw there is 500 on all screens."*

### The four failure modes that the panel MUST respond to

| Mode | What does the panel do today if it copies poorly | What you need to do |
|---|---|---|
| **Bank outside** | reading config launches in layout ⇒ 500 on entire screen, container `healthy` | drop to the value of `.env`, render, and say on the screen that it is on the floor |
| **Garbage value** (hand-edited jsonb, column with invalid text) | Zod Launches in Resolver | refuse the VALUE (not the reading), use the default, record the reason |
| **Decryption failed** (R2) | `decryptKey` throws `unable to authenticate data` inside the render | treat as "missing credential", with the cause being: *key changed*, not *not configured* — **both must be distinguishable on the screen**, otherwise the operator re-registers and the problem returns |
| **Rollback from `agent.sh`** | see below — it's the worst and least obvious | keep `.env` written |

### The failure mode that only this repo has, and that almost no one would predict

`lib/branding/instalacao.ts:15-22`, verbatim:

> *"The `agent.sh` of the kit, if the update fails, only reverts the IMAGE (`APP_IMAGE`) — no
> the schema, not the `git checkout`. And `update.sh` applies the baseline BEFORE pulling the
> image. In other words: **the rollback puts OLD CODE over NEW BANK by construction**.
> Old code does not know this table; If the brand only existed here, it would DISAPPEAR
> in the middle of a rollback — the worst possible time for the customer to discover yet another
> problem."*

Translated into this epic: **an update that fails and rolls back returns an image that
does not know the credentials table.** If the dashboard is the only source, the installation
returns without AI key, without WAHA token, without Resend — at the exact moment the
operator is already dealing with a broken update. The WhatsApp stops.

This is why the private label doctrine says *"the bank is ABOVE the `.env`"* and
**at the same time** *"`APP_NAME`/`APP_LOGO_URL` are seed and rollback floor"*. The
two halves are one thing, and anyone who copies only the first produces this failure.

### Concrete mitigation

1. **The `.env` continues to be written.** Every recording on the panel writes the bank
   (source) **e** reflects on `.env` (rollback floor) — as the kit already does for the brand.
   Encrypted secret in the bank, clear secret in `.env` **which was already his place**:
   This doesn't make anything worse, and it's what survives the rollback.
2. **Resolver doesn't launch, ever.** Same way as `lib/branding/instalacao.ts`.
3. **Degradation is VISIBLE.** `platform_branding` has columns `fallback_at` and
   `fallback_reason` (`lib/branding/instalacao.ts:75-76, 199-214`) instead of a
   `logger.warn` — because a warn in a container no one reads it. Copy the shape: the panel
   needs a field that says *when* it degraded and *why*, read by the screen.

---

## R6 — Leak: Sentry, logger, error returned 🟠 MEASURED

### What is WELL done and should be preserved

`lib/sentry/scrub.ts` is good, and the header tells why it exists (`:1-12`): the logic
lived in triplicate and no one realized that transaction, span and breadcrumb have hooks
own — *"the channel without sanitization was precisely the one with 100% sampling"*.

Measured coverage: `beforeSend`, `beforeSendTransaction`, `beforeSendSpan`,
`beforeBreadcrumb` (`scrub.ts:152-187`). Sensitive headers are deleted **by default
and not by list** (`:46-50`, regex `authorization|cookie|api[-_]?key|token|secret|password|credential`)
— exactly the right design for a credentials panel, because a new header
born protected. `sendDefaultPii: false` (`sentry.server.config.ts:18`).

### The three holes that this epic opens

**(a) The request body is not touched by any hook.** `scrubEventUrls`
(`scrub.ts:130-145`) clears `request.url`, `request.query_string`, `request.headers`
and `transaction`. **`request.data` — the body — does not appear in the file.** Confirmable:
`grep -n "request.data\|\.data\b" lib/sentry/scrub.ts`. Today this is safe for
happy accident: with `sendDefaultPii: false`, the SDK doesn't attach body. But it is a
property of **third party configuration**, not a defense of this repo, and this epic
is the first where the body of a POST is the entire credential. If someone calls
`sendDefaultPii` (or the SDK changes the default), the WAHA key goes to Sentry **da
community** — because the default DSN is that of the project (`lib/sentry/dsn.ts:16-22`).

**(b) `enableLogs: true` in four places, without `beforeSendLog`.** Measured:
`sentry.server.config.ts:17`, `sentry.edge.config.ts:15`,
`instrumentation-client.ts:31`, `workers/agent-worker/main.ts:50`. `sentryScrubHooks`
there is no `beforeSendLog`. **This is HYPOTHETICAL today** and I measure why: `grep -rn
"Sentry.logger" --include="*.ts" --include="*.tsx"` returns **1 line, and it is a
comment** (`next.config.ts:139`, about tree-shaking) — **no call sites**:
nothing writes on this channel. But it is literally the
same class of hole that the `scrub.ts` header describes as having cost the issue
#100: a channel connected, without a hook, waiting for the first sender. If the panel logs
anything there comes out raw.

**(c) The logger does not redact — the ban is a comment.** `lib/logger.ts:8`:
*"Never log secrets, raw tokens, message bodies, CPF, or phone numbers."* And
`:13-20`: `JSON.stringify({level, msg, ts, ...ctx})`, with
`LogContext = Record<string, unknown>` (`:11`). **No writing.** One
`logger.error("falha ao validar chave", { chave })` writes the key in clear
stdout of the container, where it stays at `docker logs` until the daemon rotates. O
CLAUDE.md's anti-pattern #14 prohibits `console.log`, but `logger.error` is the
**recommended** path — and it does not protect.

**(d) `fail()` returns `details` verbatim to the browser.** `lib/api/wrappers.ts:65-80`:
`details?: unknown`, serialized directly in the response. The dominant pattern in the repo is
`details: parsed.error.flatten().fieldErrors` (measured on 8 routes, e.g.
`app/api/v1/tasks/route.ts:77`), which carries **messages** and not values — safe.
But `details` is `unknown` and nothing stops `details: parsed.error.issues`, where some
Zod issue types carry the `received` field. In a credentials panel, a
`received` is the credential.

### Concrete mitigation

1. **A write function in the path, not a rule in the comment.** A
   `redigirSegredos(ctx)` applied within `logger` (not by the caller), marrying
   by the same criteria as `isSensitiveHeader` — which already exists and is already "by default,
   not by list" (`scrub.ts:46`). Reuse it.
2. **`beforeSendLog` added to `sentryScrubHooks`**, before the first sender
exist. The file is already the single point and says this (`scrub.ts:11`).
3. **The panel never sets a field value to `details`.** The error message says the
   field, never the content: *"WAHA's key was refused by the server"*, no
   *"`sk-…` invalid"*.
4. **A smoke test that is worth more than the three above:** send a credential
   synthetic name (e.g. `CANARIO-NAO-DEVE-VAZAR-a1b2`) by the panel, force a
   error, and scan `docker logs`, the Sentry payload, and the HTTP response for the string.
   It's the only way to prove the absence of a leak instead of arguing it.

---

## R7 — New table in `public` is born GRANTED to `anon` 🟠 MEASURED

### The paths that reach the bank today

Listed, as the briefing requests:

| Path | Who reaches | What Panel Design Needs to Do |
|---|---|---|
| **PostgREST + anon key** | anyone with a browser open — the anon key **goes to the client** | panel table **cannot be served**: RLS on, ZERO policies, grants revoked |
| **PostgREST + JWT `authenticated`** | any logged in user from any tenant | ditto — no policy, no grant |
| **`service_role`** | the server. RLS bypass for construction | manual filter + `requirePlatformAdmin()` on the route, always |
| **Function `security definer` in `public`** | exposed as RPC to PostgREST if grants are not revoked | preferably **not create any** (that's what `0201` did) |
| **`psql` /dump/replica** | who has the connection string | see R1 — this is where the cipher had to pay, and didn't |

### What makes this risk real and not theoretical

Two traps measured, and **both of them have already bitten this repo**:

**(a) Function.** `tests/invariants/hardening-definer-varredura.test.ts:14-32`: o
`ALTER DEFAULT PRIVILEGES ... GRANT ALL ON FUNCTIONS TO anon` do baseline
(`supabase/baseline.sql:4716`) applies to **every new appendix**, and grants grant
**direct**, which `revoke all ... from public` does not remove. On the day the scan
was written, **8 of the 25** `security definer` of `public` had EXECUTE for `anon`
**with the six mandatory green gates** — including `fn_publish_ai_agent_version`,
which writes and receives the org by argument without checking membership.

**(b) Table.** The same goes for tables, and the repo logs the literal error
(`supabase/baseline.sql:11605-11609`):

> *"NEW TABLE IS BORN GRANTED, and not just function: the `ALTER DEFAULT PRIVILEGES ...
> GRANT ALL ON TABLES TO anon/authenticated` from this same baseline is valid for all
> table created after it. **The first version of this block said 'no function
> is new, so there is no grant to revoke' — a misreading of the doctrine**, which speaks of
> FUNCTION."*

In other words: someone who knew the CLAUDE.md doctrine applied it and **still**
created a granted table, because the doctrine talks about function and the default reaches
table. The panel creates at least one new table at `public`.

### Concrete mitigation

1. **Copy `0201:64-67` literally** — `enable row level security` + `revoke all
   from anon, authenticated` + `grant` only to `service_role`. Zero policies. The
reasoning is in `0201:21-32` and is the best in the repo: *"a table 'protected by
policy' depends on whether the policy is right; a table with RLS turned on, without policy
none and with the grants revoked **it is not served at all**."*
2. **Also copy the TEST.** `tests/invariants/credencial-do-google-e-server-side.test.ts`
is already the exact template, and his assertions are the right ones: `anon` no privilege
none (`:109`), `authenticated` ditto (`:113`), **`service_role` with privilege
as probe positive control** (`:118`), `anon` barred with *permission denied*
and not with zero lines (`:130`), RLS connected as second rung *"for the day
that the grant returns"* (`:145`), no policy (`:153`), and the encrypted column that does not
reads clearly (`:167`). A new panel test that does not have positive control
(`:118`) is a probe that may be blunt.
3. **If the panel creates any function in `public`**, BOTH revokes (`from public`
and `from anon`), and `hardening-definer-varredura`'s scan already catches it — it
scans them all, not a list.

---

## R8 — Confusing INSTALLATION with ORGANIZATION 🟠 HYPOTHETICAL (the design does not exist yet)

### Why this is the easiest mistake to make

CLAUDE.md already separates the two scopes in the private label (`platform_branding` vs
`organizations.settings.branding`), and `0201:11-19` repeats the criteria for the
Google credential:

> *"O `redirect_uri` sai de `NEXT_PUBLIC_APP_URL`, o `install.sh` grava o par no
> `.env` of the VPS, and the app OAuth is registered on the Google console by the owner of the
> installation. **It is one VPS per customer: the credential pairs 1:1 with the installation.**"*

The scope test, therefore: **who pays the bill and who is responsible for registering on the
third party?** AI key, WAHA token, Resend, Redis, extension catalog — all
are from the INSTALLATION. The temptation to hang on `organizations.settings` is great
because `settings` is `jsonb` free and does not require migration.

`ai_provider_credentials` is the **legitimate** counterexample: it belongs to the organization
because the key is purchased by the tenant. Having both forms in the repo is exactly what
which makes confusion likely.

### The climbing path if confusion happens

A tenant `admin` (level 4 within his organization) achieving configuration
of the scaled installation to control the entire VPS: change the origin of the catalog
extensions, change the WAHA address, read the AI key paid by the owner. Num
single VPS self-host this is usually harmless (one org), **but the product is
multi-tenant since day 1** and the doctrine says so in the first line of conventions.

Three concrete ways for confusion to happen, all cheap to commit:

1. **The route uses `requireRole("admin")` instead of `requirePlatformAdmin()`.**
`requireRole` is the repo's dominant guard — it's what an implementer types by
reflection. It checks role **within the tenant**.
2. **Server Action does not find the gate again.** Measured, and it already happened:
`app/actions/settings/updateBranding.ts:45-57` documents that *"Server Action is NOT
is a route: it does not pass through `requireRole` (whose `mfaEmDivida` has only one call site, which
only serves `/api/v1`) and does not go through the layout of `/admin` — and there is no
`middleware.ts` in this repo to cover the difference. **A POST directly to the action,
with a `aal1` session from a platform admin, it would enter.**"* And the next line is the
that matters most for this epic: *"unlike brand by organization, here the
bank there is NO way to close the hole — the writing goes through `service_role`, and the
Postgres does not see the AAL of a GoTrue session."*
3. **O audit carimba `organization_id`** e, pela policy `audit_log_select`
   (baseline:4031), entrega o `metadata` a todo admin daquele tenant — ver R3.

### Concrete mitigation

1. **Separate table, name that declares scope** — `platform_*`, like
   `platform_branding` and `platform_google_oauth`. No `organization_id`. The absence
   of the column is the defense: there is no way to wrongly filter a column that does not exist.
2. **`requirePlatformAdmin()` within EACH Server Action and EACH panel route**,
   not just in the layout. The guard in the layout protects the screen; direct POST does not go through
   her. This is a bug already paid once in this repo.
3. **`organization_id: null` in the installation configuration audit lines.**
4. **An invariant that fails the column** — if someone adds `organization_id`
   to the panel table, the test fails. Cheap and deterministic.

### LGPD

API key is not personal data, so the panel itself does not expand the access surface
holder. **An exception that the design needs to handle:** `updated_by uuid` (which
`0201:52` has) is user data, and CLAUDE.md's anonymization cascade does not
know this table. If the owner of the facility exercises the right of exclusion, a
`updated_by` leftover orphan pointing to a user that no longer exists. Solve how
the doctrine already resolves: **preserve the timestamp, anonymize the actor**, or `on delete
set null`. It's small, but it's the kind of thing that only shows up in an audit.

---

## R9 — The surface of the extensions 🟡 MEASUREMENT (the guard exists and is good)

**The spec EXISTS in this worktree**: `docs/specs/extensoes-declarativas-v1.md`,
dated 16/Sep/2026, with installation/configuration/recovery declared as
implemented and tested on screen.

### What is already closed — and it must be said, otherwise the report inflates the risk

| Briefing vector | Status | Evidence |
|---|---|---|
| **ZIP bomb** | does not apply | the format is **JSON, no ZIP**, by contract (spec, "Document contract"). Compressed transport is **refused** |
| **JSON bomb** | closed | `lib/extensions/strict-json.ts` — byte ceiling (`:156`), depth 12, 20,000 nodes, 32 props/object; package 64 KiB, catalog 512 KiB |
| **Prototype pollution** | closed, in two places | `strict-json.ts:13` and `manifest.ts:88`, both `new Set(["__proto__","prototype","constructor"])`; `manifest.ts:317` still rejects object with changed prototype |
| **XSS by manifest text** | closed by contract | *"no HTML, script, SQL, CSS, expressions or URLs of assets. **Text is rendered as text**"*; icon is 3-valued closed enum, not URL |
| **SSRF** | dedicated guard | `lib/extensions/download.ts`: HTTPS only (`:71`), exact origin without credential/query (`:27`), special addresses refused (`:88`), **DNS resolved once and tied to the connection** (`pinnedLookup`, `:127`) — closes rebinding —, no redirect, byte ceiling in body read (`:150`), total deadline 15 s (`:17`) |
| **Duplicate key / NUL / Malformed Unicode** | refused before the bank | spec contract; `strict-json.ts` |

This is better than average and should not be reopened.

### Is the webhook anti-SSRF helper reusable? No — and it shouldn't be

`lib/automation/outbound-url.ts` is **textual**, and the header declares the two ceilings
(`:1-14`): (1) IPv6 literals are blocked **entirely**, because a regex
partial does not take `[::ffff:127.0.0.1]` nor `[fc00::1]`; (2) **does not resolve name** — who
judges the IP is `assertDestinoResolvidoSeguro` (`lib/automation/outbound-ip.ts`),
called shortly after at `call-webhook.ts`.

This duo has a **rebinding window** between the resolution they judge and the resolution
that connects. `lib/extensions/download.ts` doesn't have it, because it ties the address to the
connection (`pinnedLookup`). **The extension guard is the stronger of the two** — so
the panel must use the extensions one, not the webhook one. Reuse the webhook here
it would be regression.

### What the epic ADDS, and that's where the remaining risk lies

1. **Admit catalog origin becomes a screen action.** Today the gate is
   `lib/extensions/http.ts:80`, with the same `aal2` conditional as R4. Enter a
   origin is to choose from whom this installation accepts content — belongs to the range
   "secret writing" of the R4 ruler, at the very least.
2. **No gate exercises the real HTTPS path.** `docs/threat-model.md` says
   verbatim, in the T6 addendum: *"the real HTTPS path (SNI, certificate, lookup
   tied) is not exercised by any gate — tests use local HTTP and a double
   lookup."* And webhook SSRF E2E (`tests/e2e/vps-webhook-outbound-ssrf.spec.ts`)
   **does not run on CI**. The logic is proven; integration is not.
3. **`EXTENSIONS_LOCAL_CATALOG_ORIGIN` is an HTTP-in-loopback exception**
   (`lib/env.ts:78-80`), conditional on the app's URL also being loopback
   (`download.ts:47-57`). The drawing is right. The risk is that the panel offers this
   on-screen field: a knob that **turns off HTTPS** cannot be editable on the screen — it
   It's from the laboratory and has to continue only at `.env`.

### Concrete mitigation

1. Admit catalog origin enters the writing range of the R4 ruler.
2. Knobs that **weaken a guard** (`EXTENSIONS_LOCAL_CATALOG_ORIGIN` is the case
   known) are **outside the panel**, per explicit and tested list. A panel that
   edits "every knob from `.env`" ends up editing this one.
3. Before the panel displays catalog admission, put the SSRF E2E on the CI — it is the
   The only time someone will prioritize this, and the cost is low.

---

## What I DIDN'T measure

Declared so that no one reads absence of finding as absence of risk:

1. **Nothing has been exploited.** No attacks performed, no live instances touched,
no tests run. Everything here is reading code in SHA `b264bd2d6`. I didn't ride
   `pnpm test:db`, `test:unit` nem qualquer gate.
2. **I have not confirmed that `service_role` reaches `private.app_secrets`.** I measured that the
baseline does `revoke all on schema private from public` (`:6006-6007`) and that
`ALTER DEFAULT PRIVILEGES` only covers `public` — but I didn't run it
`information_schema.role_table_grants` on a real bench to prove it. **R1 does not
depends on this**: `pg_dump` of `backup.sh` runs via the schema connection, and the
`psql_run` from the kit already writes in the table — both things measured.
3. **I have not measured the actual behavior of the Sentry SDK** regarding attaching `request.data`
with `sendDefaultPii: false`. I read the config and scrub; the guarantee comes from
Third party documentation, not my measurement. Item (a) of R6 is marked
as a configuration property precisely for this reason.
4. **I haven't measured whether the Sentry Logs channel (`enableLogs: true`) sends anything today.**
I measured that `Sentry.logger` has **zero** call sites (the only occurrence of the string is
a comment at `next.config.ts:139`) and that there is no `beforeSendLog`.
This makes part (b) of R6 hypothetical — and I marked it as such.
5. **I didn't read the 89 routes that use `createAdminClient`** (count of
`docs/threat-model.md` T3, not mine). I don't know if anyone is already leaking a secret.
6. **I did not audit the entire `lib/extensions/service.ts`** — 350+ lines. Average
contract, parser, download and HTTP gate. The installation/activation logic
was not read.
7. **I didn't evaluate the screen surface**: CSP, security headers, autocomplete
password form, if the entered value remains in the React state after submit, and
if the credential field is `type="password"`. **It is a relevant gap** — the
`docs/threat-model.md` T8 records that *"if `next.config.ts` defines CSP"* never
has been verified, and the SVG item from the same T8 states that **this repo does not define
CSP**. A credentials dashboard without CSP deserves measurement of its own.
8. **I did not measure the actual size of the audit log** with `metadata` large, nor the cost of
purge of retention on it.
9. **I didn't check the entire `install.sh`** — just `ensure_encryption_key()` and the
`url_do_schema()`/`psql_run` that she uses.
10. **I did not measure rotation of `AI_CRED_AES_KEY`** in addition to noting the absence of
`key_version`/`kid` by `grep`. There may be a manual path documented in
some runbook I haven't read.
