# Investigation C — What could impact

> Role: **drawing opponent**. I assume the *Marketplace and Extensions* epic is worth it
> and I look for what breaks it.

| field | value |
|---|---|
| worktree | `/Users/rafaelmelgaco/wt/marketplace-ext` |
| branch | `feat/marketplace-de-extensoes` |
| SHA base | `8ad4e257257f1f30a2d26de59229b93fa8915b6b` (top of `origin/main`) |
| `git status --porcelain` | 1 line: `?? docs/research/marketplace/` (this document) |
| date | 2026-09-17 |

## The ruler

- **MEASURED** — I read the code/ran the command. Comes with `arquivo:linha` or the command output.
  The statement is about what is in the SHA above and not about what will be there tomorrow.
- **HYPOTHETICAL** — derives from a design that **does not yet exist**. There is no evidence because there is no
  what to measure; it is reasoning about what the epic proposes to construct.

I never present hypotheses as measurements. Where I deny existence, I count on `wc -l` and say the command.

*(document under construction — sections below)*

---

## 1. The installation port

### 1.1 What Today's Endpapers Cover — MEASUREMENT

Li `lib/extensions/download.ts` (276 lines), `lib/extensions/http.ts` (222),
`lib/extensions/download-rebinding.test.ts` (126) and migration
`supabase/migrations/20260917120000_0271_extensoes_declarativas.sql` (706).

**Origin guard (`download.ts`).**

| Copper | Where |
|---|---|
| Origin must be **exact**: no user/password, no path, no query, no fragment, and `url.origin === origin` | `download.ts:34-43` |
| Outside the laboratory, **just `https:`** | `download.ts:71` |
| `localhost` and any subdomain `*.localhost` declined | `download.ts:72` |
| Non-public IP literal (private, loopback, link-local, reserved) refused — `ipaddr.process().range() !== "unicast"` | `download.ts:73-79, 88-94` |
| **DNS resolved once; ALL addresses must be public, or the entire set falls** | `download.ts:114-124` |
| The socket receives **already classified addresses** (`pinnedLookup`), and refuses if the requested hostname changes — there is no second resolution window (anti-rebinding) | `download.ts:127-148`, proven in `download-rebinding.test.ts:44-95` |
| `::ffff:127.0.0.1` (IPv4 mapped) drops the entire set | `download-rebinding.test.ts:97-111` |
| SNI/Host preserved in original hostname when not literal IP | `download.ts:227-229` |
| **No redirect**: only `statusCode === 200` passes | `download.ts:151-156` |
| **No compression**: asks for `identity` and refuses `content-encoding` otherwise — there is no decompression pump | `download.ts:158-164, 223` |
| Byte ceiling applied **in the stream**, not in the header: 64 KiB and also `entry.byte_length` | `download.ts:166-200`, `manifest.ts:7` |
| Total time of 15 s **including DNS** | `download.ts:17, 246-249`, proven in `download-rebinding.test.ts:113-125` |
| The URL is constructed by the server: `/packages/<sha256>.json` in the supported origin. **Browser never chooses package URL** | `download.ts:268` |
| Laboratory exception only opens for `http://127.0.0.1` **when** matches exactly `EXTENSIONS_LOCAL_CATALOG_ORIGIN` **and** `NEXT_PUBLIC_APP_URL` is loopback | `download.ts:59-66`, `service.ts:732-734` |

**Authority guard (`http.ts`).** `requireExtensionPlatformFor` demands, in this order:
session (`loadAuthUser`), `is_platform_admin && !support` (`http.ts:43`), live line in
`platform_admins` with `scope='full'` (`http.ts:53-79`), and `aal2` when
`platform_admins.mfa_required` **or** when the person already has a factor (`mfaEmDivida()`, `http.ts:80`).
Reading failure becomes **503, not 403** (`http.ts:60-69`) — open failure in information, closed in action.
`operationKey` requires `Idempotency-Key` UUID (`http.ts:95-105`); `readExtensionBody` applies the ceiling
**in the bytes read**, not in the header (`http.ts:136-192`).

**Integrity guard (`manifest.ts`).** `validateArtifact` (`manifest.ts:426-443`) checks, in
ordem: `byteLength` exact against input → SHA-256 → strict parser → `mirrorsCatalog` (the manifest
mirrors publisher, name, version, license, `host_api`, permissions and **all `display`** including
`es`) → `checkCompatibility`.

**Bank guard (the migration).** `fn_extensions_assert_actor` confirms, **at the bank**, that the actor
exists in `auth.users` and has `platform_admins.scope='full'` with `revoked_at is null`
(migration:127-141). `fn_extensions_finish_install` **recheck the SQL digest**
(`encode(sha256(convert_to(p_document,'UTF8')),'hex')`, migration:342-346), requires
`document::jsonb = p_manifest`, and requires that the manifest minus structural fields be
**identical** to catalog entry minus `sha256`/`byte_length` (migration:355-367).

### 1.2 What they DON'T cover — MEASUREMENT

1. **The trust anchor is the file that the operator pasted.** `entry.sha256` is what
   `validateArtifact` compares (`manifest.ts:433`), and `entry.sha256` came from the catalog itself
   admitted. The whole apparatus proves **"the package is what the catalog said"**, never *"the catalog is what
   the publisher said"*. Catalog tampered with upstream → package tampered with **all endpapers
   green**. The spec says this in writing: "Copying the hash from the server itself does not prove authorship"
   (`docs/specs/extensions-declarativas-v1.md:90`).
2. **No TLS policy other than the Node default.** There are no `ca:`, `checkServerIdentity` or
   pinning at `download.ts` (entire file is above; count: `grep -c "checkServerIdentity\|ca:" lib/extensions/download.ts`
   → 0). Any CA in the image applies to the origin.
3. **SSRF guarding is client-side.** Public source that *itself* is a proxy for the network
   internal client remains achievable — no local checker solves this.
4. **The SQL source regex is MUCH looser than TypeScript.**
   `p_snapshot->>'origin' !~ '^https?://[^/@?#[:space:]]+$'` (migration:172) **accept**
`http://192.168.1.1:8080` and `http://localhost`. The strict policy
   (`assertCatalogOrigin`) lives **alone** in `lib/extensions/service.ts:647`. The bank doesn't know her.
5. **Audit lives in TypeScript, not in RPC.** `grep -c api_audit_log` in migration → **0**.
   The seven actions (`extension.catalog_admitted`, `.installed`, `.updated`,
   `.preparation_cancelled`, `.reverted`, `.removed`, `.deactivated_by_removal`) are written in
   `service.ts:662, 795, 809, 833, 900, 939, 952`.

### 1.3 If we add a shell command to the kit, what is lost

**MEASURED, with a HYPOTHETICAL consequence.** The RPCs have
`grant execute … to service_role` (migration:698-706), and the `.env` of the guard kit
`SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_DB_URL` (`hostgator-setup-kit/install.sh:760-761, 1245-1246`).
A shell command that talked to the bank — instead of talking to the app — would lose **each item
measured above**:

| Warranty | Lives in | Add it to the direct-shell? |
|---|---|---|
| Origin Policy (https, no localhost, no private IP, exact origin) | `service.ts:647` + `download.ts:68-81` | **Yes** — SQL accepts `http://192.168.1.1` |
| DNS binding / anti-rebinding / special address refusal | `download.ts:114-148` | **Yes** — SQL does not download anything; the caller is the one who downloads |
| Redirect and compression refusal | `download.ts:151-164` | **Yes** |
| 15 s deadline and stream ceiling | `download.ts:17, 187-198` | **Yes** |
| MFA (`aal2`) and Support Session Lock | `http.ts:43, 80` | **Yes** — SQL only sees `platform_admins.scope` |
| `Idempotency-Key` as receipt key | `http.ts:95-105` | Partial — the PRC requires `p_operation`, but the caller chooses it |
| Strict parser (duplicate keys, BOM, loose surrogate, depth, nodes) | `strict-json.ts` | **Yes** — `jsonb` from Postgres **accepts duplicate key** and keeps the last one; `strict-json.ts:137` the refusal |
| `display` content validation (title ≤100, non-empty text, localized form) | `manifest.ts:117-124` | **Yes** — SQL only checks `jsonb_typeof(display)='object'` (migration:186) |
| Line at `api_audit_log` | `service.ts` (7 points) | **Yes — zero audit lines** |

What the direct-shell **wouldn't** be able to circumvent: `fn_extensions_assert_actor` requires an `p_actor` which
be real platform admin at the bank (migration:127-141) — but on a VPS, whoever has the service key reads this
uuid with a line of SQL. The result is an arbitrary installation **assigned to an administrator who
did not do so**, with receipt in `extension_operations` and **no** audit line.

**The mechanism that stops:** the command shell must be a **thin HTTP client** of the routes
`/api/v1/extensions/*`, authenticated as people (session token/bearer), never a bank customer.
Specifically, three conditions — and none of them are optional:

1. **Zero use of `SUPABASE_SERVICE_ROLE_KEY`/`SUPABASE_DB_URL` in command.** A fence test that
   sweep `hostgator-setup-kit/*.sh` and disapprove anything that combines `fn_extensions_` with `psql`
   or with the service key. Cost: ~40 test lines, one afternoon.
2. **Origin policy now exists on BOTH sides.** Porting `assertCatalogOrigin` in
   from `fn_extensions_admit_catalog` as form CHECK (https required outside the lab,
   refusal of private IP literal and `*.localhost`) — SQL does **not** do DNS or HTTP (anti-pattern 9),
   so it never replaces `downloadArtifact`; it just closes the gap between the loose regex of
   migration and real politics. Cost: one migration + appendix to the baseline + MANIFEST, ~1 day.
3. **The `grant execute … to service_role` of the writing RPCs is the surface.** As long as it exists
   (and it needs to exist, that's how the app writes), any process on the VPS with the service key is
   installation administrator. This isn't new to the marketplace — it's the `threat-model.md` of self-host —
   but **a public showcase that invites installation by shell transforms an internal surface into a
   announced port**. The mechanism is to not advertise the port: the kit command is an HTTP client, and the
   packaging doctrine gets the line "kit doesn't talk to the extension bank".

---

## 2. Open publishing

Non-negotiable 13 (`docs/doctrine/extensions.md:120-123`) and DEC-004 §1 say: **official catalog is
revised**, any creator submits, "automatic validation and review proportional to the profile precedes the
publication", "green test is not a seal". The question is what is left for human review.

### What the contract ALREADY says — MEASURED

| Attack | Barred by | Evidence |
|---|---|---|
| **Arbitrary code in package** | There is no field for him. `profile: z.literal("declarative")`, and **every** schema object is `.strict()` — one more key fails | `manifest.ts:136-191` |
| **Permission Escalation** | `permissions` is `z.tuple([z.literal("navigation.tasks")])`; `capability` is `z.literal("tasks.open")`. There is no vocabulary to ask for more | `manifest.ts:133, 175`; mirrored in SQL (migration:195) |
| **Malicious dependency** | `dependencies` is `z.tuple([])` — empty array required | `manifest.ts:134`; SQL: `p_manifest->'dependencies' <> '[]'` (migration:362) |
| **Data access** | `data: {mode:"none"}` literal | `manifest.ts:147`; SQL (migration:362) |
| **Prototype pollution** | `__proto__`/`prototype`/`constructor` rejected in the parser **and** in the snapshot revalidation | `strict-json.ts:13,137`; `manifest.ts:88,325` |
| **Duplicate JSON key** (sign one document and serve another) | `validateKeysAndWidth` refuses repetition | `strict-json.ts:137` |
| **parser DoS** (depth, width, nodes) | limited-cost scan **before** recursive parser | `strict-json.ts:78-123` |
| **Loose Surrogate / NUL** (break `jsonb` downstream) | `isJsonbSafeString` in both layers | `strict-json.ts:58-72`, `manifest.ts:256-270` |
| **GOOD, comment, final comma** | refused | `strict-json.ts:88-94,148,157` |
| **XSS in card text** | zero `dangerouslySetInnerHTML` in `components/extensions/` (`grep -rn dangerouslySetInnerHTML components/extensions/` → empty); body is rendered as JSX text | `ExtensionGuide.tsx:319-321` |
| **Duplicate identity in the same catalog** | `superRefine` in TS and `group by … having count(*) > 1` in SQL | `manifest.ts:232-242`; migration:200-203 |
| **Non-MIT License** | `z.literal("MIT")` and `v_entry->>'license' <> 'MIT'` | `manifest.ts:215`; migration:195 |

### What the contract DOES NOT bar — MEASURED by absence

1. **Publisher typosquatting. Nothing stops it.** `publisher` is
   `z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(2).max(64)` (`manifest.ts:89-93`) — just form.
   There is no publisher registration, proof of name ownership, or list of reserved names:
   `grep -rn -i "reserv\|oficial\|deskcomm" lib/extensions/*.ts` (out of testing) returns **1 line**,
   and it is a comment on something else (`instalada.ts:81`). `deskcomm`, `deskcomm-oficial` and
   `deskcornm` are free.
2. **"Official opinion" in the text. Nothing prevents it.** `display.title` is free text of up to 100
   characters and `summary` up to 400 (`manifest.ts:16-18, 117-124`). The icon set is closed
   in three (`manifest.ts:98`), which removes the logo — but does not remove the word.
3. **Abusive text content rendered on someone's screen.** The cap per package is
   **4 cards × 8 blocks × 2,000 characters = 64,000 characters** of free text
   (`manifest.ts:15-19`), plus titles and descriptions. There is no moderation, filtering, or URL scanning.
   **Measured attenuation:** text is not linked — `{body.text}` in JSX
   (`ExtensionGuide.tsx:321`) — so there is no clickable link, and phishing requires the person to copy and
   paste. It's still arbitrary text from a third party inside someone's CRM.
4. **Identity collision BETWEEN catalogues.** Installation is keyed by
   `catalog_id + publisher + name` (migration:387-388). Two admitted catalogs can bring
   `acme/tarefas` each one, and they saw **two independent installations**. The screen needs to distinguish
   origin; the model does not prevent coexistence.
5. **"Malicious" package in the sense of damaging the CRM: effectively blocked.** No code, no data,
   without permission beyond opening Tasks, the worst thing a v1 declarative package does is **cheat at
   text**. I say this as a measurement, not as a comfort: it's the reason why the declarative profile can
   open the publication before the rest exist.

**Mechanisms that block (1) and (2), in order of cost:**

- **Reserved namespace, verified by testing.** A list of prefixes (`deskcomm*`, `oficial*`,
  `official*`) rejected in `slugSchema` and SQL regex, and a similarity scan
  (Damerau-Levenshtein distance ≤ 1 against the list) on the display side. Cost: ~half a day
  contract + migration + appendix in the baseline. **Exact name and 1 character typosquatting bar;
  does not slash homoglyphs** — and there is no need to slash, because the slug is already `[a-z0-9-]` (without Unicode).
- **Visible seal of origin on the screen, not on the package.** The manifest **cannot** load
  "official" (he is from the third party); the catalog origin can. The screen already stores `catalog.origin`
  (`service.ts:494-499`) — it remains to always display it next to the name and say which origin is the official one.
  Cost: an afternoon of UI work + a case in `ExtensionsManager.test.tsx`.
- **Owning a publisher in the storefront** (account, verified email, one publisher per account). This is
  storefront infrastructure, not CRM. Cost: the entire service — see §6.

---

## 3. Trust without TUF

The spec is explicit (`docs/specs/extensions-declarativas-v1.md:92`): manual admission "is a
strict implementation of point of entry, **not TUF**. Does not offer authenticated discovery
automatic, expiration, delegated key rotation, or offline revocation awareness."

Enumerating, with the scenario in which the lack hurts and what the **public** does with the risk:

| What we don't have | MEASURE where the fault appears | The concrete scenario in which it hurts | What does the public showcase do to him |
|---|---|---|---|
| **Authenticated discovery** | The anchor is the file that the operator pasted; `admitExtensionCatalog` receives bytes from `readExtensionBody` (`catalogs/route.ts:20`) and nothing signs those bytes | Someone posts on the forum "paste this catalogue" with a changed package digest. All guards turn green | **Multiply.** Today the damage is one deceived operator at a time; with showcase, the vector becomes "copy from here" at scale, and the CRM does not distinguish the correct origin from the counterfeit |
| **Metadata expiration** | `extension_catalogs` has no validity column. `grep -c -i "expires\|valid_until\|ttl" supabase/migrations/20260917120000_0271_extensoes_declarativas.sql` → **1**, and the only hit is the comment on line 2 ("receipt `preparing`, **no TTL**") — no column | A catalog admitted in 2026 remains “current” in 2029; the screen shows `admitted_at` but nothing says he is old | **It gets worse.** In a living showcase, "what I have" and "what exists" continually diverge, and nothing measures the distance |
| **Key rotation** | There is no key. No signature on `lib/extensions/` — `grep -rn "verify\|signature\|pubkey" lib/extensions/*.ts` (out of testing) does not return cryptographic provenance verification | Publisher loses count; there is no way to say "as of revision N, the key is different" | **It becomes an obligation.** Without a showcase, not having a key is coherent ("you brought the file"). With a showcase, not having a key is a broken promise of provenance |
| **Offline revocation** | Nothing re-consults the catalog after installation: `loadExtensionGuide` reads **only** local state (`service.ts:519-566`), and `downloadArtifact` is only called on `installExtension` (`service.ts:732` — only non-test call site) | Version 1.2.0 is withdrawn for being abusive. Those who have already installed it never find out. **There is no way in the code to find out** | **Turns into an incident.** This is exactly the DEC-004 §2 scenario, and the approved policy (A) requires an **actionable warning** that does not currently exist as a |
| **Catalogue rollback** | *We partially have.* `v_revision < v_catalog.revision` is rejected, and same review with different content too (migration:206-209) | — | It covers "returning to an old state" **within an origin**; does not cover changing the entire origin |

**The mechanism that stops the worst of them (revocation):** a **version warning**, not a switch.
Specifically — and within policy A of DEC-004:

1. A warning column by identity+version in the admitted catalog (`entries[].advisory`), filled in
   when the operator admits a new revision. Cost: migration + appendix + MANIFEST + UI, ~2 days.
   **Honest limit:** only reaches those who accept a new catalogue. It is not revocation; is "next time
   you look, you see."
2. A **host-pulled**, opt-in check that compares local installs to the review
   current from the source and opens an item in Central. Cost: one cron + one screen, ~3 days. **This changes the
   statement "the installed one does not depend on the catalog"** (non-negotiable 8) invariant for
   "invariant with one exception that the administrator called" — and the text of the doctrine needs to change
   together, otherwise it will expire.
3. **What you CANNOT do:** turn off remote by default. DEC-004 §2 refused B in writing.

---

## 4. Advertising what doesn't exist - **the list of promises that the window would make and the product doesn't deliver**

This is the main deliverable. I compare the desire for the epic with the table "what exists today and what
does not exist yet" (`docs/doctrine/extensions.md:141-149`) and with the code measured above. O
non-negotiable 11 says: "Screen, README or changelog do not promise SDK, isolated code execution,
**public marketplace** or reviews before their test" (`extensoes.md:111-114`).

| # | The promise that the window would make | What actually exists | Status |
|---|---|---|---|
| 1 | "Install it on your VPS as easily as installing CRM" | Installing requires **being an installation administrator, with MFA when applicable** (`http.ts:41-91`), **pasting a catalog file** obtained outside the response to check (spec:90) and knowing the publisher/name/version. There is no "one click from the storefront to my VPS", and the spec **refuses in writing** to accept package URL from the browser (spec:94) | **DOES NOT COMPLY — and the refusal is deliberate** |
| 2 | "Anyone creates and publishes" | There is no publishing service. What exists is `experiments/extensions/catalog/catalog.py` — CLI with SQLite, **in `experiments/`**, running in `127.0.0.1` | **DOES NOT COMPLY** |
| 3 | "Extensions that do X" (any X that is not text) | A v1 extension renders up to 4 text cards and a button that opens Tasks. `capability: z.literal("tasks.open")` (`manifest.ts:175`) is the **entire** vocabulary | **DOES NOT COMPLY** |
| 4 | "Extensions save your data" | `data: {mode:"none"}` literal (`manifest.ts:147`). ADR-0002 was **accepted on 09/17/2026 and "not yet built"** (`extensoes.md:147`) | **DOES NOT COMPLY** |
| 5 | "Community Reviews and Ratings" | Zero code. `grep -rn -i "avalia\|rating\|review" lib/extensions/ app/api/v1/extensions/` → empty | **DOES NOT COMPLY** |
| 6 | "N downloads" / "X installations" | Zero code: `grep -rn -i telemetr lib/extensions/ components/extensions/ app/api/v1/extensions/` → **0**; no download counter exists | **DOES NOT COMPLY** (and see §7) |
| 7 | "Publish in whatever license you want" | `z.literal("MIT")` in TS (`manifest.ts:215`) **and** `v_entry->>'license' <> 'MIT'` in SQL (migration:195). Apache-2.0 and GPL **do not apply** | **DOES NOT COMPLY** |
| 8 | "Catalog with hundreds of extensions" | Ceiling of **128 entries per catalog** (`manifest.ts:12`, migration:189) and **8 catalogs per installation** (migration:213-214) | **DOES NOT MEET above 128** |
| 9 | "In any language" | The manifest accepts **`pt-BR` (required) and `es` (optional)**, and only (`manifest.ts:22, 104-107`) | **DOES NOT COMPLY** |
| 10 | "Isolated execution, sandbox, SDK" | `experiments/extensions/runtime/` has WASM and container probes — it's **bench**, not product. No import of `experiments/` into `lib/`, `app/` or `components/` | **DOES NOT FULFILL — and non-negotiable 11 prohibits promising** |
| 11 | "Version by organization" / "version history" | One version per installation; **undo achieves ONE change** — `previous_artifact_id` is a single column (migration:387-390). History of more than one step is **refused in writing** | **DOES NOT COMPLY** |
| 12 | "If a dangerous version comes out, we'll let you know" | No path in code requeries catalog after install (§3) | **DOES NOT COMPLY** |
| 13 | "Works in upcoming versions of CRM" | `HOST_API_VERSION = 1` fixed (`manifest.ts:87`); see §8 for what happens when it rises | **DOES NOT COMPLY — and the failure mode is silent** |

**Hard reading:** of the thirteen, **eleven** are promises that the window would make by reflex
(that's what every extension store says) and that today's product doesn't support. Two of them — #1 and #10 —
they are not "not yet", they are **registered refusals**: promising them would contradict the spec and the
non-negotiable 11 in the same text.

---

## 5. Vitrine vazia

**MEASURED. There is exactly ONE example package in the repository, and it is generated by code, not versioned as a file.**

```bash
cd /Users/rafaelmelgaco/wt/marketplace-ext
grep -rl --include='*.json' '"declarative"' . | grep -v node_modules | wc -l   # → 0
```

Zero `.json` manifests on disk. The only package is `command_make_example`
(`experiments/extensions/catalog/catalog.py:248-295`): `laboratorio-local/tarefas-praticas` 1.0.0,
**one** card (`organizar-proximo-passo`), **one** block, "Open tasks" action. E2E fixtures
(`tests/e2e/fixtures/catalog-extensions.ts:356-373, 601-636`) call `make-example` and **rewrite
publisher/name/version** to assemble variants — including the "changed package" that exists just to
prove refusal by digestion. They are not extensions; are test cases.

**What would a visitor see on day 1, honestly:** a display case with **one** item called
"Practical tasks", the content of which is a guidance phrase and a button that takes you to a screen that the CRM
already on the menu. The question he would ask — *"and what else does she do?"* — has no answer, because
`tasks.open` is the entire vocabulary.

**A store with a leaflet is worse than no store at all**: it turns "we don't have it yet" (neutral) into
"we have, and that's it" (verdict). And the verdict is on the platform, not the package.

**The mechanism that stops:** do not throw the display case through the display case. Two conditions, in this order:
1. **A minimum number of capabilities, not packages.** As long as `tasks.open` is the only one, every
package is the same package with different text. The rule is: **≥3 different capacities with consumer
real**, each one through the non-negotiable door 2. Cost: by capacity, contract + revalidation in
server + authority test + screen — I estimate 2 to 3 days each, and **none of them are designed**.
2. **≥5 official packages that a layman would install on their own**, written by us, covering
different niches from `VISION.md` (e-commerce, clinic, real estate). Without this, the showcase is a
disguised status page. Cost: low per package (it's JSON), high in product (it's deciding what
extensions *are*).

---

## 6. Operating cost

### Who hosts — HYPOTHETICAL, because it doesn’t exist

There is no storefront infrastructure in the repository. The catalog is a local process with SQLite
(`experiments/extensions/catalog/catalog.py`, spec:98: "separate process, with its own bank SQLite";
"Local publishing and export of the admission file happens via CLI"). There is no public `app/`
showcase, there is no deployment workflow for it, there is no domain.

What the hosting needs to serve, **derived from what `downloadArtifact` requires** (MEASURED):
**exact** HTTPS origin (domain root: `pathname === "/"`, `download.ts:38`), serving
`/packages/<sha256>.json` (`download.ts:268`), **without redirect** (`download.ts:151`) and **without
compression** (`download.ts:158-164`). This eliminates output: a path under the product website
(`site.com/marketplace/` doesn't pass), a CDN that redirects, and automatic compression that
pretty much every CDN turns on by default. **It is a tighter infrastructure requirement than
it seems, and it's in code today.**

### When it falls — MEASURED, and the doctrine confers

Non-negotiable 8 says "downloaded catalog only prevents new downloads". **Confirmed in code:**

- `loadExtensionGuide` (`service.ts:519-566`) — the path that renders an installed guide — reads
`extension_installations`, `organization_extensions` and `extension_artifacts`. **No network.**
  comment on line 519 states this, and the body fulfills it.
- `downloadArtifact` has **a single non-test call site**: `service.ts:732`, within
  `installExtension`.
- Management lists catalogs from table `extension_catalogs` (`service.ts:309-312`), from
  recorded snapshot — not of the source.

**Therefore: storefront down → no CRM screen breaks, no extensions installed for.**
Cost of unavailability: anyone who wants to install something new cannot. This is the drawing, and it
can handle the window falling down.

### The human bottleneck — HYPOTHETICAL, and is the program risk

DEC-004 §1 chose review before publication and recorded the consequence: "Requires ability to
review of maintainers", and "I do not propose review deadline, support or number of extensions
accepted without measuring capacity". **The project memory has already measured this bottleneck in another context:**
PRs screening needed two lanes, a round of skeptic and gates per lot to fit
(`feedback_triagem_peso_do_processo`). Extension review is the same work with less
ferramenta: there is no contributor CI, there is no diff, and what is reviewed is **product text** — for the
which there is no test.

The mechanism that bars: **queue with declared ceiling and automatic refusal above it.** Not an SLA (the
DEC-004 prohibits promising a deadline), but a number of vacancies open per week, visible on the window,
that closes by itself. Cost: low in code, high in discipline. Without this, the failure mode is
known — the queue grows, the review becomes a stamp, and "revised" stops meaning anything,
which is exactly what DEC-004 refused to do when ruling out option B.

---

## 7. LGPD and data

**Rereading of DEC-004 §3 and non-negotiable 13, third indent.** The approved policy (A) is:
"Start with downloads and reviews; then decide usage reporting." And the non-negotiable:
"Any usage telemetry, whether from the VPS or from another point, **with or without an identifier**, requests
own decision before" (`extensoes.md:129-131`).

**What the showcase can measure without asking for a new decision — MEASURED against the approved text:**

| Can | Why |
|---|---|
| **Package deliveries recorded by the service itself** serving `/packages/<sha>.json` — including replays and updates | It is the "downloads" of DEC-004 §3 option A, and PROG-017 §12 defines it exactly like this: "Downloads count recorded package deliveries, including repetitions and updates according to published methodology" |
| **Reviews**, with their own community identity, one per account and extension, with version context and moderation | PROG-017 §12. **Hard condition:** "This identity **is not created from the VPS user list**" |

**What you CANNOT do, without your own decision first:**

1. **Anything the VPS counts back.** Active installs, usage, "X extension is running on
N places." DEC-004 §3: "Knowing whether an installation is still active requires the VPS to count something
back". Today the code doesn't count anything: `grep -rn -i telemetr` in `lib/extensions/`,
   `components/extensions/` e `app/api/v1/extensions/` → **0 linhas**.
2. **Persistent identifier**, whether random or hashed. "Persistent identifier is pseudonym,
not anonymity, and is not included by default" (`extensoes.md:133`).
3. **Reuse Sentry consent.** DEC-004 §3 explicitly says that consent
current is for **errors**, and "Neither automatically authorizes you to create an identity
persistent adoption."

**The concrete trap I see — HYPOTHETICAL, but the mechanism is cheap.** A download counter
on the showcase server **records IP and User-Agent** by default, on any stack (Nginx, Vercel,
Cloudflare). IP of a customer's VPS **is his customer's personal data** under LGPD, and the log of this
request correlates *installation × extension × time* — which is exactly the "adoption report" that the
DEC-004 §3 declined as option B. **The approved policy would be violated by a default of
infrastructure, without anyone deciding anything.**

**The barring mechanism:** the counter is **increment without retention** — the display adds up in one line
aggregated and packet source access log has zero retention (or truncated IP) **for
configuration declared before the first byte served**, with the methodology published in the
page (the non-negotiable 13 already requires: "The panel says downloads are not active users, and every
metric publishes method and limitations"). Cost: an infra decision when going up, and a paragraph.
After moving up, it is a data migration under LGPD.

---

## 8. Compatibility over time

**The question:** what happens to an installed package when the CRM is updated and `host_api` goes up?

**Actual behavior, MEASURED** — `checkCompatibility` (`manifest.ts:368-388`) with
`HOST_API_VERSION = 1` (`manifest.ts:87`):

```
if (subject.host_api.min > HOST_API_VERSION || subject.host_api.max < HOST_API_VERSION)
  return incompatible("host_api_unsupported");
```

It's a **closed window**, not a floor. The example package declares `{min:1, max:1}`
(`catalog.py:256`). When `HOST_API_VERSION` becomes **2**, this package becomes
`host_api.max (1) < 2` → **incompatible**. It's not an edge case: it's the behavior of **every
existing package** on the day the constant rises, unless the publisher has guessed the future
and written `max: 999`.

And what happens then, in both places:

**(a) In the CRM hub — leaves the scene silently.** `loadExtensionGuide` launches
`extension_incompatible` (`service.ts:558-559`), and `loadCrmExtensions` uses `allSettled`: each rejection
becomes **a `logger.warn`** and the guide is **filtered from the list** (`service.ts:581-597`). The installation
`enabled=true` continues on the bench. Only when **all** fail does the hub distinguish failure from list
empty (`service.ts:594-597` + `app/app/crm/page.tsx:37-47`). Therefore: with two active extensions,
one of them is incompatible, **the organization loses a card and no one is notified**. The `logger.warn`
(`service.ts:585-589`) is the only record, and it has no screen port.

**(b) In installation management — appears, with reason and exit.** `montarInstalada`
(`instalada.ts:78-110`) transforms the unreadable/incompatible package into **line incompatible with the
link preserved**, and `InstalledExtensionCard.tsx:221-233` offers to disable
(`extension-disable-incompatible-<id>`). `montarAnterior` marks "undo" as blocked with
reason (`instalada.ts:45-74`). This is covered by testing
(`ExtensionsManager.test.tsx:443, 613, 1562, 1597`). **This half is well done.**

**The hole is the asymmetry between (a) and (b):** whoever manages the installation sees it; who **uses** the
organization sees nothing, only absence. On a self-host VPS, who manages the installation and who uses
the CRM **often not the same person** (it's the private label reseller scenario).
And the symptom on the user's side — "the card disappeared after the update" — is indistinguishable from a bug.

**The mechanism that stops**, in order of cost:

1. **The hub distinguishes "none" from "some could not be read".** `loadCrmExtensions` already has the
information (the rejections in `guias`); All you have to do is return it and the screen says *"an orientation is not
available in this version — talk to whoever administers the installation"*. Cost: ~1 day, and is the lowest
repair with the highest return. It is literally the non-negotiable 5 ("all preparation ends in the
screen") applied to the case that escapes today.
2. **`host_api` becomes a floor, not a window** (`min <= HOST_API_VERSION`, without a roof), and the
incompatibility is now declared by capacity removed instead of by number. Cost:
contract change — requires `format_version 2` or a transition rule, and **cannot** be done
after there are third-party packages in the world. **It's now or it's expensive.**
3. **HYPOTHETICAL, and it is the program risk:** a public marketplace transforms an internal number
(`HOST_API_VERSION`) in a **contractual promise with strangers**. Going up from 1 to 2 is no longer
one line of code and it becomes an ecosystem event. As long as there is an example package,
this is free. After the showcase, it never happens again.

---

## Risk summary table

| # | Risk | Ruler | Severity | What would stop him | Cost of spreading |
|---|---|---|---|---|---|
| R1 | Shell command in the kit talking to the bank bypasses origin, DNS-pinning, MFA, strict parser **and the entire audit** (`grep -c api_audit_log` in migration → 0) | MEASURE (guards and grants); HYPOTHETICAL (the command does not exist) | **High** | Command = routes thin HTTP client `/api/v1/extensions/*`; fence test that fails `fn_extensions_` + service key on `hostgator-setup-kit/*.sh` | ~1 day (about) |
| R2 | SQL source regex (`^https?://…`) accepts `http://192.168.1.1`; strict policy lives only in `service.ts:647` | MEASURE (migration:172 × `download.ts:68-81`) | **Average** | Port policy form to CHECK in RPC (no DNS, no HTTP) | migration + baseline + MANIFEST, ~1 day |
| R3 | Publisher typosquatting: `slug` only validates form; zero registration, zero reserved name | MEASURED by absence | **High** (with window) | List of prefixes reserved in the contract **and** in SQL + similarity ≤1 in the storefront + origin always visible on the screen | ~1 day + UI |
| R4 | Up to 64,000 characters of third-party free text rendered in someone's CRM, without moderation | MEASUREMENT (`manifest.ts:15-19`) | **Medium** (attenuated: unlinked text, `ExtensionGuide.tsx:321`) | Human review before publishing (this is already the policy) + reporting channel + power to unpublish | process, not code |
| R5 | No revocation: nothing re-consults the catalog after installing (`downloadArtifact` has 1 call site) | MEASUREMENT (`service.ts:519, 732`) | **High** | Notice per version in the accepted catalogue; host pull verification, opt-in, opening item in Central | ~2-3 days + change the text of the non-negotiable 8 |
| R6 | Trust anchor = pasted file. Upstream adulterated catalog passes with all green guards | MEASUREMENT (`manifest.ts:433`, spec:90) | **High** | Verifier maintained from PROG-017 §11 (TUF). **Nothing smaller solves** | outside the scope of this epic |
| R7 | Incompatible extension disappears from organization hub **silent** (just `logger.warn`) | MEASUREMENT (`service.ts:581-597`) | **High** — is first impression regression | Hub distinguishes "none" from "some unreadable" and tells you what to do | ~1 day |
| R8 | `host_api` is a closed window: `{min:1,max:1}` dies when `HOST_API_VERSION` becomes 2 | MEASUREMENT (`manifest.ts:87, 375`) | **High** in time | Becoming a floor without a roof — **before** there was a third-party package in the world | change of contract; cheap today, expensive later |
| R9 | Ceiling of 128 entries/catalog and 8 catalogs/installation | MEASURE (`manifest.ts:12`, migration:189, 213) | **Average** | Pagination of catalog or catalog by category — **change of contract** | migration + contract |
| R10 | MIT only; only `pt-BR`/`es` | MEASURE (`manifest.ts:215, 22`; migration:195) | **Average** | Expand license and language vocabulary in contract | migration + contract |
| R11 | Origin must be HTTPS domain root, without redirect and without compression — eliminates path under the site and the default of almost every CDN | MEASUREMENT (`download.ts:38, 151, 158-164, 268`) | **Average** | Decide hosting **against these requirements** before purchasing domain | free now, rework later |
| R12 | Download counter records IP/UA by default and rebuilds adoption — what DEC-004 §3 refused | HYPOTHETICAL (infra does not exist); MEASUREMENT that today there is **0** telemetry | **High** (LGPD) | Aggregate increment without retention, truncated IP, published methodology, decided **before** serving the first byte | a paragraph now; data migration after |
| R13 | Showcase with 1 example package and 1 capacity | MEASUREMENT (`wc -l`/`grep` above) | **High** (product) | ≥3 capacities with real consumer + ≥5 official packages before opening | weeks |
| R14 | Homeless review queue becomes a stamp; "revised" loses meaning | HYPOTHETICAL (DEC-004 §1 has already recorded the consequence) | **Average** | Vacancies per week, visible, that close by themselves. **Never an SLA** (DEC-004 prohibits) | process |
| R15 | Showcase inside the CRM leaks the product brand at a reseller installation | HYPOTHETICAL (the showcase does not exist); MEASURE that the guard exists (`tests/unit/branding.test.ts`, 1,094 lines) | **Average** | Showcase **outside** of the app, or inside with a name resolved by `branding()` and the extended brand test | ~1 day if decided early |

---

## The short list of "don't promise this yet"

The speech that the window **cannot** have — each line contradicts the measured code or a written refusal:

1. ❌ **"Install in one click."** Spec refuses package URL from browser (spec:94). Install
   requires installation administrator, MFA when applicable, and a hand-pasted catalog.
2. ❌ **"As easy as installing the CRM."** Installing the CRM is a `install.sh`. Install an extension
   is to admit catalog + prepare + conclude, with a precondition for review at each exchange.
3. ❌ **"Create your extension and publish."** There is no publishing service. What exists is a CLI in
   `experiments/`.
4. ❌ **"Extensions with own code" / "SDK" / "sandbox".** Non-negotiable 11, verbatim.
5. ❌ **"Your extension stores your data."** `data: {mode:"none"}` is literal in the contract and in SQL.
6. ❌ **"Community Reviews" / "N Downloads".** Zero code on both sides.
7. ❌ **"Publish under your license."** Only MIT, in TS **and** in SQL.
8. ❌ **"In any language."** `pt-BR` mandatory, `es` optional, and that's it.
9. ❌ **"Hundreds of extensions."** 128 per catalog, 8 catalogs.
10. ❌ **"Installed it once, it always works."** `host_api` it's a closed window, and the hub is **silent** today
    when it closes.
11. ❌ **"If a version is dangerous, we will warn you."** No path in the code requeries the
    catalog after installing.
12. ❌ **"Extensions Verified" / any security seal.** The trust anchor is the file
    that the operator pasted. "Copying the hash from the server itself does not prove authorship" (spec:90).
13. ⚠️ **"Official Marketplace"** — the word *official* is only honest if there is a reserved namespace and
    The catalog origin appears on the screen next to each name. Today there is neither one nor the other.

**What the showcase CAN say today, without lying:** that DeskcommCRM has a **extension contract
declarative v1**, open and documented; that the core works entirely with zero extensions; that
installing is a decision of whoever manages the installation, and activating is a decision of whoever manages the organization;
and that public distribution **is under construction**. That's less exciting and it's true — and the
non-negotiable 11 exists exactly to prefer the second thing.

---

## WHAT I DIDN'T MEASURE

Explicitly stated, so no one measures against the wrong ruler:

1. **I haven't run any suites.** Neither `pnpm test:unit`, nor `test:db`, nor `test:e2e`. None
my statement depends on the green suite; they all depend on reading code with `arquivo:linha`.
Every count I give came from `grep`/`wc -l` mentioned in the text itself.
2. **I didn't read the entire `lib/extensions/service.ts`** (1,028 lines). I read the excerpts cited: 244-264,
302-346, 416-520, 515-600, 641-673, 705-800, 880-1000. I didn't read the paths of
`configure`, `revert` and `remove` line by line.
3. **I didn't read the entire migration** (706 lines). Li `fn_extensions_assert_actor`,
`fn_extensions_admit_catalog`, `fn_extensions_finish_install`, grants and declarations of
table. **I haven't read** `fn_extensions_configure`, `fn_extensions_revert_install`,
`fn_extensions_remove_installation` nor RLS policies — so **I'm not saying anything about
isolation between organizations**; this is `tests/invariants/extensions-declarativas.test.ts`, which
I didn't ride.
4. **I haven't checked whether the tests I mention actually pass** the SHA `8ad4e2572`. I quote what they
*they claim* from the names and bodies I read — `download-rebinding.test.ts` I read it in its entirety; of
`ExtensionsManager.test.tsx` (**1,817** lines, `wc -l`) I only read the title lines that `grep`
   devolveu.
5. **I did not measure performance or cost in money.** No numbers on installation latency, load
storefront, bandwidth or hosting price. Where I give "barrier cost", it is **effort estimate
mine**, not measurement.
6. **Didn't explore anything.** No SSRF attempts, no RPC calls, no packets
built. The above problem classes come from reading; the absence of a barrier in the code
**is not proof that the attack works end-to-end**, and I don't have it.
7. **I did not read the entire decision documents.** From PROG-017 I read §11-§14; of DEC-004 I read the file
integer (69 lines). **I have not read** PROG-016, PROG-018, PROG-019, PROG-020, PROG-021 or PROG-023 —
and PROG-018 is precisely "tests and delivery sequence", which may already answer part of what
I raise in §5 and §6.
8. **I have not read the sister documents of this investigation.** I saw that
`01-o-que-impacta.md` and `02-o-que-sera-impactado.md` exist and I only read the header of the first one, to
Do not duplicate ruler. **If any of them contradict a number of mine, redo it — don't assume which one is
right.**
9. **`experiments/extensions/runtime/` and `events/` I only listed the contents.** That no code
product imports them **I measured**: `grep -rn "experiments/" lib/ app/ components/ | wc -l` → **0**.
What I **didn't** measure is what these probes concluded — I didn't read `runtime/probe.mjs`,
`container/engine.mjs` nor `events/worker.mjs`, and PROG-020 ("bench results") was
out of my reading.
10. **I haven't measured the state of branch protection or CI** for anything I propose. All estimate
"stop cost" ignores the time to get the gate through.
