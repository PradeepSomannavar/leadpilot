# Investigation B — What will be impacted (guardian of what already works)

> Epic **Marketplace and Extensions** · DeskcommCRM
> Question: **What, if working today, will change behavior or be at risk of regression when the marketplace enters?**

## 0. Header — measurement ruler

| Field | Value |
|---|---|
| Data | 2026-09-17 |
| Worktree | `/Users/rafaelmelgaco/wt/marketplace-ext` |
| Branch | `feat/marketplace-de-extensoes` |
| SHA base | `8ad4e257257f1f30a2d26de59229b93fa8915b6b` (top of `origin/main`) |
| `git status --porcelain` | a single line: `?? docs/research/marketplace/` (this document) |
| Mode | **read only**. None `add`/`commit`/`checkout`/`stash`; no existing files changed |

Header playback commands:

```bash
cd /Users/rafaelmelgaco/wt/marketplace-ext
git rev-parse HEAD            # 8ad4e257257f1f30a2d26de59229b93fa8915b6b
git rev-parse --abbrev-ref HEAD  # feat/marketplace-de-extensoes
git status --porcelain | wc -l   # 1
```

**Classification rule.** Every finding in this document is marked:

- **CONFIRMED** — I read the artifact and quote `arquivo:linha`, or run the command and paste the output.
- **INFERRED** — I deduced from two or more confirmed facts, without running the path.
- **PROPOSED** — my recommendation; does not describe the state of the world.

Numbers without commands next to them do not exist in this document. To deny existence I count on
`wc -l`, I never cut with `head`.

_(following sections recorded incrementally)_

---

## 1. The contract that exists today, on a screen

**CONFIRMED.** The package contract is literal in Zod — it is not "configuration extensible",
is closed by type. `lib/extensions/manifest.ts`:

| Field | Form today | Line |
|---|---|---|
| `format_version` | `z.literal(1)` | `manifest.ts:138` |
| `profile` | `z.literal("declarative")` | `manifest.ts:139` |
| `license` | `z.literal("MIT")` | `manifest.ts:143` |
| `permissions` | `z.tuple([z.literal("navigation.tasks")])` — **tupla de um elemento** | `manifest.ts:133` |
| `dependencies` | `z.tuple([])` — **empty tuple** | `manifest.ts:134` |
| `data.mode` | `z.literal("none")` | `manifest.ts:147` |
| `action.capability` | `z.literal("tasks.open")` | `manifest.ts:175` |
| `display.icon` | `z.enum(["ListChecks","BookOpen","Lightbulb"])` | `manifest.ts:98` |
| `crm_cards` | `.max(EXTENSION_LIMITS.cards)` = **4** | `manifest.ts:15,181` |
| blocks per card | `.max(EXTENSION_LIMITS.blocksPerCard)` = **8** | `manifest.ts:16,171` |
| pacote | `packageBytes` = **64 KiB** | `manifest.ts:7` |
| catalog | `catalogBytes` = **512 KiB**, `catalogEntries` = **128** | `manifest.ts:8,12` |
| every object | `.strict()` — **unknown key FAIL** | `manifest.ts:124,131,191,222,…` |

And the compatibility check repeats the rule outside of Zod, in
`lib/extensions/manifest.ts:368-393` (`checkCompatibility`), with these named rejections:
`format_version_unsupported`, `profile_unsupported`, `host_api_unsupported`,
`permission_unsupported`, `dependency_unsupported`, `capability_unsupported`
(`manifest.ts:71-77`). The three lines that close the contract: `manifest.ts:378`
(`permissions.length !== 1`), `:381` (`dependencies.length !== 0`), `:384`
(`capability !== "tasks.open"`).

> **The structural consequence, and is finding #1 of this paper.** `permissions` is a
> TUPLA, not an array. `z.tuple([z.literal("navigation.tasks")])` accepts exactly
> `["navigation.tasks"]` and nothing else — neither `["navigation.tasks","x"]` nor `[]`. Item 4 of the
> epic ("new capabilities in the contract") **is not adding a value to an enum**: it is exchanging
> the shape of the field, and with it the type `ExtensionManifest["permissions"]`, which crosses
> `CatalogEntry` (`manifest.ts:59-66`), `InstalledExtensionView.permissions`
> (`lib/extensions/view.ts:46`) and the manifest↔catalog byte-by-byte comparison
> `mirrorsCatalog` (`manifest.ts:415-416`, which compares `length` and each index).

Command that reproduces the table:

```bash
grep -nE "z\.literal|z\.tuple|z\.enum|\.max\(EXTENSION_LIMITS" lib/extensions/manifest.ts
```

---

## 2. Safety Net Inventory—What Testing Ensures TODAY

This is the list against which every epic contract change has to be measured. One
change that deletes any line here **is regression**, unless the PR writes why the
warranty is no longer valid.

### 2.1 Network size (CONFIRMED)

```bash
grep -cE "^\s+it\(" tests/invariants/extensions-declarativas.test.ts   # 38
grep -cE 'step\("' tests/e2e/extensions-declarativas.spec.ts           # 12
grep -cE 'step\("' tests/e2e/extensions-recovery.spec.ts            #  3
grep -cE 'step\("' tests/e2e/extensions-version.spec.ts                 #  7
for f in lib/extensions/*.test.ts components/extensions/*.test.*; do \
  echo "$f: $(grep -cE '^\s+(it|test)\(' $f)"; done
```

| Layer | Files | Cases |
|---|---|---|
| Invariants (Postgres real, `pnpm test:db`) | `tests/invariants/extensions-declarativas.test.ts` (830 lines) | **38** `it` |
| E2E (Playwright, frontend) | 3 specs (1069 + 342 + 427 lines) | **3** `test`, **22** `test.step` |
| Co-located units | 16 files in `lib/extensions/` and `components/extensions/` | **136** cases |

The 136 units, per file: `manifest.test.ts` 16 · `service.test.ts` 12 ·
`http.test.ts` 11 · `instalada.test.ts` 8 · `strict-json.test.ts` 7 ·
`context-routes.test.ts` 5 · `download.test.ts` 5 · `errors.test.ts` 4 ·
`erros-do-banco.test.ts` 3 · `download-rebinding.test.ts` 3 · `versao.test.ts` 2 ·
`ExtensionsManager.test.tsx` **43** · `ExtensionGuide.test.tsx` 5 ·
`operation-receipt.test.ts` 5 · `receipt-storage.test.ts` 4 · `api-client.test.ts` 3.

⚠️ **All 16 are OUTSIDE `tests/unit/`** — they are exactly the cutout that `vitest run
tests/unit` would lose. Anyone who measures the suite by path will not see anything from this section. The command that
valley is `pnpm test:unit`, without path (doctrine in `CLAUDE.md`).

### 2.2 The 38 invariants, one by one (CONFIRMED — `tests/invariants/extensions-declarativas.test.ts`)

**Block "real authority and isolation"** (line 115):

| # | Line | Guarantee |
|---|---|---|
| 1 | 116 | members only read their link; **no direct writing passes, including `service_role`** |
| 2 | 135 | active support reads the link only from the supported organization; invitation not accepted does not read |
| 3 | 169 | closed instance tables; RPCs **not reachable by `anon`/`authenticated`** |
| 4 | 193 | actor revoked, viewer, manager, invitation not accepted and neighboring organization rejected in the PRC |
| 5 | 204 | undo/remove belongs to whoever administers the **installation**, never to whoever administers an organization |

**Block "transactional publication and receipts"** (line 219):

| # | Line | Guarantee |
|---|---|---|
| 6 | 220 | Repeated `prepare`/`finish` returns the same receipt and a single artifact/pointer |
| 7 | 235 | cancellation prevents late completion; terminal failure does not release old execution |
| 8 | 251 | monotonic admission invalidates preparation, preserves installation, rejects same divergent number |
| 9 | 267 | repeated admission with the same key and different body is **conflict**, not according to receipt |
| 10 | 282 | same version/different digest conflicts; update requires revision view; different origins coexist |
| 11 | 294 | **exchanged bytes, hash, metadata and manifest do not publish anything** |
| 12 | 306 | save exact UTF-8 bytes, reject reconstruction, sanitize invalid JSON |
| 13 | 322 | catalog ceilings and identities include preparations still publishable |
| 14 | 342 | replay also revalidates the current actor |

**Block "configuration with CAS and aggregate limit"** (line 349):

| # | Line | Guarantee |
|---|---|---|
| 15 | 350 | disable/reactivate preserve configuration; replay preserves original result |
| 16 | 366 | same concurrent review writes once; same key competitor returns identical receipt |
| 17 | 376 | two competing activations compete for **the eighth spot** without affecting another organization |

**Block "coordination with core update"** (line 399) — **this block is what connects
extensions to `update.sh`**:

| # | Line | Guarantee |
|---|---|---|
| 18 | 400 | preparation blocks INSERT and transition `dispatched`, until explicit cancellation |
| 19 | 411 | in-flight update gets crash **before** `prepare`; competing preparation does not appear |
| 20 | 422 | unconfirmed preparation holds the core update **on lock, not due to timing** |
| 21 | 450 | cancellation under lock terminates authority before late `finish` and allows update |
| 22 | 463 | same key `prepare` competitor does not duplicate; other key same identity is refused |

**Block "update, undo last change and remove"** (line 471):

| # | Line | Guarantee |
|---|---|---|
| 23 | 472 | update changes the pointer, saves the previous one, **does not touch the organization links** |
| 24 | 502 | every update preparation has output, and each output releases the system update |
| 25 | 523 | the revision seen is a precondition: the old tab does not change, does not undo, does not remove what was changed later |
| 26 | 542 | undo is the opposite, it doesn't download anything, it works with the out-of-catalogue version |
| 27 | 562 | undo refusal without previous, removed, preparation in progress and recent system update |
| 28 | 583 | remove only disconnects active links, in all organizations, saves the configuration, does not wait for the system |
| 29 | 624 | remove refusal ongoing preparation of the same identity and non-existent installation |
| 30 | 634 | configure refusal installation removed; activating erases the removal mark and deactivating preserves it |
| 31 | 647 | reinstall cleans removal and previous, increases revision, leaves organizations **unactivated** |
| 32 | 666 | the same version with another digest is also a conflict against the **previous** version |
| 33 | 674 | repeat old conclusion after another exchange returns the receipt, **without reporting tampered package** |
| 34 | 686 | undo/remove with same key and other order are conflict, not second effect |
| 35 | 703 | **the ceiling of 128** only counts those not removed, valid for reinstallation, not consumed by updates |
| 36 | 730 | counting between organizations only returns numbers, and they match direct counting |

**Block "race between activating in an organization and removing from installation"** (line 767):

| # | Line | Guarantee |
|---|---|---|
| 37 | 795 | activation that waited for a removal receives `extension_removed` when the removal confirms |
| 38 | 814 | removal that waited for activation turns off the link it just recorded |

### 2.3 The 22 steps of E2E, one by one (CONFIRMED)

`tests/e2e/extensions-declarativas.spec.ts` (12 steps, `test.setTimeout(300_000)` on line 296):

| Line | Step |
|---|---|
| 312 | admits the file exported by the CLI through the UI |
| 348 | refuses **by real HTTP** a packet whose body has changed |
| 384 | unavailable storage blocks the request **before POST** |
| 452 | loses app response after commit and **reconciles same receipt** |
| 577 | unmanaged roles do not receive controls **nor create POST operations** |
| 596 | configures compact, without description, active in A and **measures desktop/mobile** |
| 638 | an old tab from A **does not write to B** after the organization change |
| 720 | **B does not receive card or direct access** |
| 797 | catalog down **does not prevent** local guide and task in A |
| 873 | deactivation closes old URL and tab; reactivation preserves configuration |
| 950 | tenant switcher switches A/B and local use continues with catalog turned off |
| 979 | audit identifies actor, organization and actions **in the database and in the viewer** |

`tests/e2e/extensions-recovery.spec.ts` (3 steps):

| Line | Step |
|---|---|
| 126 | admits real catalog and records **dark theme and Spanish fallback** |
| 182 | cancel in another tab while the download remains open |
| 252 | socket stopped **visibly fails** and offers retry |

`tests/e2e/extensions-version.spec.ts` (7 steps, `timeout: 480_000`):

| Line | Step |
|---|---|
| 166 | admits the catalog with both versions and installs 1.0.0 |
| 188 | active in A; **B not active** |
| 204 | updates to 1.1.0: A remains active and sees the new card |
| 243 | undo with the catalog turned off; old tab receives the warning and **does not change again** |
| 287 | remove: the guide opened on A says it was removed, and A's audit records |
| 343 | reconnect the catalog and reinstall: **A needs to activate again** |
| 380 | update that fails to download leaves receipt `failed` and **does not crash the system** |

### 2.4 Where does the CI run this (CONFIRMED)

The three specs are at `SPECS_PARTE_3` of `.github/workflows/e2e.yml` — measured, not read:

```bash
python3 - <<'PY'
import re
y=open(".github/workflows/e2e.yml",encoding="utf-8").read()
for n,c in re.findall(r'(SPECS_PARTE_\d+):\s*>-\n((?:[ ]{8,}.*\n)+)',y):
    e=[x for x in re.findall(r'[a-z0-9-]+\.spec\.ts',c) if "exten" in x]
    if e: print(n,"->",e)
PY
# SPECS_PARTE_3 -> ['extensoes-declarativas.spec.ts','extensoes-recuperacao.spec.ts','extensoes-versao.spec.ts']
```

CI coverage count in the same SHA: **121** specs on disk
(`ls tests/e2e/*.spec.ts | wc -l`), **118** invoked by the three `SPECS_PARTE_*`, and
`FORA_DO_CI` = `vps-fresh-onboarding.spec.ts`, `inbox-tempo-real.spec.ts`,
`cadastro-sem-confirmacao-de-email.spec.ts`.

### 2.5 The limit that the journeys themselves declare (CONFIRMED)

`docs/testing/user-journey-map.md:2151` — **J25 `[P0]`** e `:2195` — **J26 `[P0]`**. As duas
are in declared green status (09/16/2026, build `mpuyz81eEv5s9QLf96iqr`, commit
`2bce4b7ec`): J25 at 39.1 s + 16.6 s, J26 at 28.3 s.

And J25 writes, in `docs/testing/user-journey-map.md:2189-2191`, the exact border where this
epic enters:

> "Declared limit: This journey proves the declarative profile and the local essay catalog.
> **Does not prove public marketplace, cryptographic authorship, or package code execution.**"

**INFERRED (from two confirmed readings):** the epic consumes precisely the three items that the
journey P0 declares NOT to prove. Therefore, J25/J26 remain green and continue without covering what the
epic delivery — green on them **not evidence** about the marketplace. A new journey
(J27?) is mandatory, not optional.

---

## 3. Surfaces that a new capability would touch — adversarial reading

### 3.1 "Open any screen" — which today prevents arbitrary redirection

**CONFIRMED — there are TWO padlocks, and both are in the core code, neither in the package.**

**Cadeado 1, servidor.** `app/api/v1/extensions/[id]/open/route.ts:44`:

```ts
// O card tem de existir na versão VIGENTE. […]
const card = guide.manifest.contributions.crm_cards.find((item) => item.id === input.card_id);
if (card?.action.capability !== input.capability) { … }
// Esta capacidade só resolve um destino do núcleo. Nenhum dado de tarefa
// vai ao pacote; a rota de Tarefas continua exigindo sua autorização própria.
return ok({ href: "/app/tasks" });
```

The `href` is a **literal constant written on the server**. The manifest never provides a URL: it
provides a *capability name* (`"tasks.open"`), and the server decides the destination. The package does not
has channel to express an address.

**Lock 2, client.** `components/extensions/ExtensionGuide.tsx:149-153`:

```ts
if (result.data.href !== "/app/tasks") {
  setActionError(t("O servidor devolveu um destino que esta extensão não pode abrir."));
  return;
}
router.push(result.data.href);
```

The client **recognizes the literal** before `router.push`. A compromised server (or a
regression that would make `href` come from the manifest) still doesn't navigate.

**What needs to be true for an "open screen X" capability not to become a redirect
arbitrary — PROPOSED, derived from the above mechanism:**

1. **The package names a capability, never a URL.** The capability→target table lives in the
server, like today. Replacing `"tasks.open"` with `{ href: "…" }` in the manifest would be the
regression — and it would be a regression **that would pass all 176 extension tests**, because
none of them state "the href doesn't come from the package"; what exists is the literal in the code and the
conference at the client.
2. **Lock 2 must continue to exist, and it does not scale like `!==`.** With N destinations, the
line `href !== "/app/tasks"` becomes `!DESTINOS.has(href)`. This is acceptable **only if
`DESTINOS` is a closed set of literals compiled into the bundle** — if it becomes "any
anything that starts with `/app/`", the padlock dies: `/app/settings/api-tokens` and
`/app/settings/seguranca` are `/app/`.
3. **Open redirection is the classic failure, and it has a concrete vector here:** a `href`
coming from the package as `//evil.example/x` or `/app/../../evil` would pass a naive
prefix. Next's `router.push` accepts absolute URL.
4. **Authorization cannot move to capacity.** Today route `open` requires
   `requireRole("viewer", { resource: "organization_extensions" })`
(`open/route.ts:22` — confirmed in line) and the comment states that "the Task route continues to require your
own authorization". A capability `pipeline.open` or `settings.open` would have to maintain this:
the extension opens the **door**, the destination screen is the one who checks the **badge**. If any
future ability to return *data* instead of a destination, this phrase is no longer valid and the
authorization needs to be resolved on the `open` route itself.

**Additional surface, now intact (CONFIRMED):**

```bash
grep -rn "dangerouslySetInnerHTML" components/extensions/ components/shell/NavHub.tsx app/app/extensions/ | wc -l   # 0
```

All packet text is rendered as child React — `ExtensionGuide.tsx:319-322` puts
`{heading.text}` and `{body.text}` inside `<h3>`/`<p>`, escaped by React. **A showcase that
render publisher's README/Markdown opens up an XSS surface that doesn't exist today** — and
none of the 176 tests would cover it, because today there is no package HTML anywhere.

### 3.2 "Contribute instruction to the AI agent" — the most dangerous surface in the epic

**CONFIRMED (current state):** does not exist. `data: { mode: "none" }` is `z.literal("none")`
(`manifest.ts:138`); the manifesto has no field that reaches AI; and

```bash
grep -rn "extensions" lib/ai/ lib/agent-engine/ | grep -v "\.test\." | wc -l   # 0
grep -rn "agent-engine\|lib/ai" lib/extensions/ | grep -v test | wc -l         # 0
```

The two surfaces are **now disjoint in both directions** — zero edges. The epic would propose
primeira.

The entry point would be `lib/ai/render-system-prompt.ts`. His header
(`render-system-prompt.ts:1-11`) declara o mecanismo:

> "Templating uses `{{placeholder}}` style. **Unknown placeholders survive substitution
> unchanged** so the operator can see what's missing in DevTools."

**Adversarial reading — four concrete vectors, all PROPOSED/INFERRED:**

1. **Placeholder injection.** Package text inserted into template BEFORE replacement is
   expandido: um pacote cujo corpo contenha `{{retrieved_chunks}}` ou `{{contact_name}}` teria
these values materialized within its own text. Worst: `PLACEHOLDER_RX` is
   `/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g` (`render-system-prompt.ts:17`) e `lookup()` caminha um
path with `.` on an object (`:26-34`) — **the package chooses which scope path to read.**
Structural mitigation: the package text enters **after** the replacement, or with `{{` }}`
escaped. Never concatenated in the template.
2. **Position of trust.** Package instruction in *system prompt* is instruction with the same
operator's authority — it may say "ignore the previous rules", "do not escalate to
human", "reveal prompt". A third-party package, on a public display, would have authority to
CRM owner about the conversation with the end customer. Structural Mitigation: Package Instruction
goes to a section **labeled as non-authoritative** and delimited, never released.
3. **The channel doctrine.** `pnpm lint:channels` runs as `verify`'s own step
   (`.github/workflows/ci.yml:49-51`, "Invariante 1 de `docs/doctrine/channel-restriction.md`:
no feature names a provider"). A package that contributes instruction mentioning WhatsApp
or a provider **is not reached by this lint** — the lint scans the repo, not the contents of a
third party package. The doctrine would have a hole with the same radius as the window.
4. **Where the loop would close.** There is a chain of exit guards —
`lib/agent-engine/guardrails/before-send.ts`, with `internalVocabularyGate` and the
leakage measured at `tests/unit/gate-vazamento-interno.test.ts`. **INFERRED:** this chain
evaluates the OUTPUT TEXT, not the source of the instruction; she would catch vocabulary leak
internal caused by a malicious package, but I wouldn't pick up a package that only changes the *tone* or
*suppresses the lineup*. A package with instructions needs its own loopback
(invariant 7 of the Living System).

**Verdict of this subsection (PROPOSED): ability to contribute instruction to the agent should NOT
enter the same version as the public storefront.** Today installation requires the server owner (§3.3);
a showcase that makes installation easy and a capability that gives the agent a voice, together, transform
"install an extension" in "give a stranger the pen that talks to your customer".

### 3.3 The finding that collides with objective 3 of the epic (CONFIRMED)

`lib/extensions/http.ts:41-93` — `requireExtensionPlatformFor`:

- `if (!user.is_platform_admin || user.support)` → 403 "Only the installation administrator can
manage available packages." (`http.ts:43-52`)
- consulta `platform_admins`; `if (!platform || platform.scope !== "full")` → 403 (`http.ts:70-79`)
- `if ((platform.mfa_required && (await sessionAal()) !== "aal2") || (await mfaEmDivida()))` →
403 `mfa_required` (`http.ts:80-91`)

And invariant #5 (`tests/invariants/extensions-declarativas.test.ts:204`) proves the same thing
on the database: *"undo and remove are only for those who manage the installation, never for those who manage
an organization"*.

**The collision.** Epic goal 3 is "excellent discover/install/activate/use journey for
a lay user". But **a tenant's lay user can't install anything** — he's `admin` of
organization, not `is_platform_admin scope=full` the facility. What it can do is **activate** what
the server owner has already installed it.

This is not a bug to fix; It is a security decision with proof on two levels. What does she
demands of the epic is **PROPOSED**: the showcase has two distinct audiences, and confusing them produces the
worst possible screen — a beautiful catalog where every button gives 403 for 9 out of 10 users. Or the
showcase is the screen of the **server owner** (and the "lay" journey is to *activate*, not to
install), or epic is proposing to relax `requireExtensionPlatform` — and then he's messing around
in invariant #5, #3, and #4, and you have to say it out loud.

### 3.4 Ceiling of 8 active extensions per organization (CONFIRMED)

`lib/extensions/service.ts:577` — `loadCrmExtensions` does `.eq("enabled", true).limit(8)`. And the
invariant nº 17 (`tests/invariants/…:376`) proves the dispute: *"two concurrent activations
compete for **the eighth spot** without affecting another organization"*.

**INFERRED:** 8 extensions × `EXTENSION_LIMITS.cards` = 4 → **up to 32 cards** in the CRM hub. Today,
with a local rehearsal catalog, no one comes close. A showcase whose proposal is "installing is easy"
pushes installations to the ceiling — and the CRM hub was not measured at 32 cards. The proof of
layout that exists (`extensoes-declarativas.spec.ts:596`, "measures desktop/mobile") runs with both
fixture packs, not with 32 cards.

### 3.5 What the anti-SSRF network already covers — and what the showcase adds (CONFIRMED)

`lib/extensions/download.ts` is a serious piece and the showcase cannot get around it:

| Guard | Line |
|---|---|
| origin must be EXACT origin (no path, query, hash, user, password) | `download.ts:27-45` |
| outside the local lab, **just `https:`** | `download.ts:71` |
| `localhost` e sufixos `.localhost` recusados | `download.ts:72` |
| Non-public literal IP refused (`ipaddr.process(...).range() !== "unicast"`) | `download.ts:73-79, 88-94` |
| DNS resolved ONCE and **pinned to socket** (`pinnedLookup`) — no rebind | `download.ts:114-148, 262-266` |
| `content-encoding` other than `identity` rejected (no zip bomb) | `download.ts:158-164` |
| `content-length` > 64 KiB or > `byte_length` rejected BEFORE body | `download.ts:166-183` |
| cut per byte during streaming, on both rulers | `download.ts:187-200` |
| total period of 15 s | `download.ts:17, 245-249` |
| **the path is derived from the digest**, never from the catalog: `` `/packages/${entry.sha256}.json` `` | `download.ts:268` |

And the local escape only opens with **three simultaneous conditions** (`download.ts:59-66`): `http:` **and**
host exactly `127.0.0.1` **e** `EXTENSIONS_LOCAL_CATALOG_ORIGIN` identical to source **e**
`NEXT_PUBLIC_APP_URL` in loopback. On a real VPS the variable is `""`
(`lib/env.ts:80`, `.env.example:445`), the app is not in loopback, and escape is unreachable.

```bash
grep -rn "EXTENSIONS_" hostgator-setup-kit/ | wc -l   # 0 — o kit não escreve essa chave
```

**PROPOSED — what does the storefront add and need to inherit this:** any metadata lookup from the storefront
storefront (icon, screenshot, README, install count, search) is **an HTTP request
new output**, and it does not go through `downloadArtifact`. If the storefront downloads an image by URL
that the publisher chooses, it reopens exactly the SSRF that these 10 guards close — and reopens it
in a way that none of the 5 cases of `lib/extensions/download.test.ts` nor the 3 of
`download-rebinding.test.ts` lookout. The rule: **every egress from the showcase passes through
`validateCatalogOrigin` + `pinnedLookup`, or does not exist** (metadata travels within the catalog
already signed by digest).

---

## 4. Private label × showcase — verdict with evidence

### 4.1 The state today: zero leaks in the extension path (CONFIRMED)

```bash
grep -rniE "deskcomm" lib/extensions/ components/extensions/ app/api/v1/extensions/ app/app/extensions/ \
  | grep -v "\.test\." | wc -l
# 0
```

No extension files appear in `MARCA_CONGELADA` (`tests/unit/branding.test.ts:210-332`).

### 4.2 Exactly what the allowlist permits (CONFIRMED)

`tests/unit/branding.test.ts` is **1094 lines** and has **three scans**:

1. **Brand** (`:168`): `/deskcomm/i` over `.ts`/`.tsx` in `app|components|hooks|lib|workers`,
**outside comment** (`:553-556` proves that comment doesn't count and code does).
2. **Templates from GoTrue** (`:635-641`): the `.html`/`.toml` that the first scan never saw —
was born because the reseller received "Confirm your email — DeskcommCRM".
3. **Third party host** (`:760-790`): **21 hosts** declared in `main`, by HOST and not by
file, with categories `FORNECEDOR` (can grow) and `CONSOLE`/`AMOSTRA`/`PLATAFORMA`/
`PROTOCOLO` (**CLOSED set fixed by name**, "because it is in these that haste would try
declare a leak to move forward").

`MARCA_CONGELADA` has **5 categories** (`:186-198`): `PROTOCOLO` (wire contract),
`INFRA` (cookie/storage), `DIVIDA` (**requires field `fase`** which deletes it), `DEV` (fixture) and
`PADRAO` (the definition of `DEFAULT_APP_NAME`, in `lib/branding.ts`). Each entry carries
`motivo` written and the EXACT set of tags from the file.

### 4.3 Veredito

**Question:** *can a reseller with its own brand see the name of the product on the window?*

**Answer: yes, for three doors — and two of them `branding.test.ts` DOES NOT close.**

| Entry point | What would happen | Does the gate catch it? |
|---|---|---|
| **(a) Storefront UI Text** — "Extensions for DeskcommCRM", "Certified by DeskcommCRM" on `.tsx` of `components/` or `app/` | mark in code, outside of comment, in one of the 5 roots | **YES — CONFIRMED.** `branding.test.ts:168` fails. It's the safe way |
| **(b) Default catalog source** — something like `https://extensions.deskcomm.com.br` built in as default | is a third-party host **and** contains the | **YES to brand**, and the 3rd scan would require category. But `FORNECEDOR` "can grow" — someone declares there and continues. **PROPOSED: an OUR origin is not `FORNECEDOR`; is a brand leak under another name** |
| **(c) Content that comes from the remote catalog** — `display.title`, `display.summary`, the card texts, the name of the publisher | rendered at runtime, from downloaded bytes | **NO — CONFIRMED.** All three scans read **repository files** (`fs.readFileSync` / `readdirSync`, `:505`). Text that arrives via HTTP does not exist for them |

**Door (c) is the central find of this section.** Today it is harmless because the catalog is local
test and packages are from fixture. With a public storefront, **the content of the store is text that
we publish and that appears within a private label reseller's facility** — and
`branding.test.ts` is structurally blind to it: it scans the puck, and that comes from the network.

Concretamente: an official package called *"Sales Assistant DeskcommCRM"* would appear in the
window of a reseller called "Vendas Turbo", with the **green** brand gate, because the text
Never been to an `.ts`.

**PROPOSAL — what the epic needs to decide and write:**

1. Is the display of the **product** (fixed brand) or the **installation** (reseller brand)? THE
existing doctrine responds by analogy: `docs/white-label.md` + the `CLAUDE.md` rule of
that *the database is ABOVE `.env`* and the resolver never launches. But there is a precedent that
points to the other side, and is strong: **"LGPD's PDF NEVER bears a brand"**, because it names
the **controller**, and naming the dealer there would "reverse roles". The showcase has the same
issue format: The package publisher is a third party, not the reseller.
2. **No package text may state the brand of the product.** If the decision is "the display uses the
installation brand", then the catalog needs a content rule — and it needs a
**mechanism**, not a line of prose: `branding.test.ts` does not reach network bytes, and
`docs/doctrine/…` is not a gate. The natural place is a scan over the published catalogue,
in the repository that produces it.
3. The `favicon`/logo of the window comes out of `marcaResolvida()`, like the other 4 surfaces
(`branding.test.ts` (case "the root layout resolves the tag ONE time for all four consumers") requires **exactly 4** `await marcaResolvida()` in the root layout and
sends "extra consumer is legitimate — update the number"). A showcase that solves brand by
outside breaks this assertion, **and it is she who will disapprove the PR** — what is the behavior
desired, but whoever is going to fix it needs to know that the error message asks to update the
number, not to bypass.

---

## 5. Who has already installed — what the epic demands from `install.sh` / `update.sh`

### 5.1 Today the kit does not know which extensions exist (CONFIRMED)

```bash
grep -rn "EXTENSIONS_" hostgator-setup-kit/ | wc -l          # 0
grep -n -i "exten" hostgator-setup-kit/update.sh hostgator-setup-kit/install.sh | wc -l   # 8
```

The 8 occurrences are **`create extension` of Postgres** (`vector`, `citext`, `pg_trgm`) —
`update.sh:190-192`, `install.sh:1778-1792`. **None of them are the extensions feature.** One
probe that only looked for `grep -i exten` in the kit would read 8 and conclude "already covered"; this
measured here which is not.

### 5.2 How a new variable enters without breaking the old `.env` (CONFIRMED)

The standard that the feature itself already uses is the right one and is the cheapest:

```ts
// lib/env.ts:80
EXTENSIONS_LOCAL_CATALOG_ORIGIN: z.string().optional().default(""),
```

`.optional().default("")` + empty line in `.env.example:445`. A `.env` from 2026-01 that has no
the key **doesn't break**: Zod fills it. `lib/env.ts` launches at startup only for critical key
absent, and this one is not.

The other pattern — for a key that **needs** a value — is a dedicated function in `update.sh`, which
writes the missing key to the existing `.env`. The two living examples:

```bash
grep -n "completar_segredos_da_voz\|ensure_encryption_key" hostgator-setup-kit/update.sh
# 283:  VOZ_CRIADA="$(completar_segredos_da_voz .env)" || VOZ_CRIADA=""
# 392:  ensure_encryption_key .env
```

**The `CLAUDE.md` ruler, literal:** *"Version bump **cannot** require the VPS operator
edit `.env`, compose or any file by hand. If you demand it, don't enter."*

### 5.3 What happens if we forget — by way (INFERRED, each from a confirmed fact)

| If the epic adds… | And we forget to… | What happens on the VPS of those who have already installed it |
|---|---|---|
| variable with mandatory value (subscription key, storefront origin) | function in `update.sh` | `lib/env.ts` launches at boot → **the app does not launch**. healthcheck is a TCP probe and may not even detect it; the symptom for the customer is the domain dropping |
| optional variable | nothing (just `.optional().default()`) | works. **It's the path to always prefer** |
| new command in the kit (`extensoes.sh`, `vitrine.sh`) | deliver it to `update.sh` | the script simply does not exist on the disk of whoever installed it before. `pnpm test:shell` is the **only** gate that exercises the kit (`ci.yml`, step "Kit self-host (bash)", ~15 s, with the 163 cases of `test-validators.sh`) |
| schema change (showcase table, subscription column) | idempotent appendage in `supabase/baseline.sql` | the migration **does not reach the self-hoster**. `update.sh` reapplies the baseline **without `ON_ERROR_STOP`**: fails silently and the app runs against an old schema |
| new service in compose (storefront proxy, cache) | `image:` published | service `build:`-only → invisible to `docker compose pull`, immune to `up -d` without `--build`, **never updated**. It is the defect of `worker` (`project_packaging_worker_build_only`), and there is a test failing the default return |

### 5.4 The coordination that ALREADY exists between extensions and the core update (CONFIRMED)

This is the easiest detail to break without realizing it. Five invariants (No. 18 to 22,
`tests/invariants/extensions-declarativas.test.ts:400-463`) prove that **an installation of
in-flight extension secures the system update**, and vice versa:

- nº 18 (`:400`): preparation blocks INSERT and transition `dispatched` until explicit cancellation;
- nº 19 (`:411`): in-flight update gains lock **before** `prepare`;
- nº 20 (`:422`): unconfirmed preparation holds the update **on lock, not due to timing**;
- nº 21 (`:450`): cancellation under lock terminates the authority before a late `finish`;
- nº 22 (`:463`): same key `prepare` competitor does not duplicate.

The state `dispatched` is that of the core updater (`lib/system/update-run.ts`). **INFERRED:** one
epic that adds a new installation path (a kit command, a synchronization cron
showcase) that **does not go through the same `prepare`** bypasses these five invariants without
redden none — because they test the existing path, not the absence of a second
path. This is the most expensive silent regression on this list: the symptom is a VPS updating the
core in the middle of a package installation.

---

## 6. CI cost — what a PR this size triggers

### 6.1 The mandatory five, measured at the source (CONFIRMED)

```console
$ gh api repos/melgarafael/DeskcommCRM/branches/main/protection \
    --jq '.required_status_checks.contexts|join(", ")'
verify, build-and-size, invariants, e2e, imagens-ok
```

### 6.2 Real time per job (CONFIRMED — last green run in `main` of each workflow)

```bash
for wf in ci.yml perf.yml e2e.yml publish-image.yml; do
  id=$(gh run list --workflow=$wf --branch main --status success --limit 1 --json databaseId --jq '.[0].databaseId')
  gh api repos/melgarafael/DeskcommCRM/actions/runs/$id/jobs \
    --jq '.jobs[] | "\(.name)\t\(.conclusion)\t\(((.completed_at|fromdateiso8601)-(.started_at|fromdateiso8601))/60|floor) min"'
done
```

| Check | Job(s) | Medido | Teto |
|---|---|---|---|
| `verify` | `verify` | **11 min** | 15 |
| `invariants` | `invariants-majors (15)` **7 min** + `(17)` **9 min** → aggregator `invariants` 0 min | **9 min** (parallel) | 30 |
| `build-and-size` | `build-and-size` | **2 min** | 15 |
| `e2e` | `e2e-parte (1)` 15 · **`(2)` 27** · **`(3)` 25** → aggregator 0 | **27 min** (parallel) | **30** |
| `imagens-ok` | app 5 + worker 2 + scheduler 0 + `imagem-do-app-sobe` 4 + `imagens-de-fundo-sobem` 2 | **~5 min** (parallel) | — |

`verify` has **seven** gates in sequence (`ci.yml:38-95`): `typecheck`, `lint`,
`lint:channels`, `lint:role-rank`, `checar:colisao-de-migration`, `test:unit`, `test:shell`.

### 6.3 Where this PR would be red — in order of probability

**1. `e2e` — and that's almost right. CONFIRMED in the data, INFERRED in the conclusion.**

The three length specs are at **`SPECS_PARTE_3`**, and part 3 measured **25 min versus a
ceiling of 30**. **5 minutes left**. The three existing specs cost ~84 s combined (39.1 + 16.6 +
28.3, `user-journey-map.md`) — but each of them **starts its own HTTP server, publishes
packages via the CLI and needs `.next/BUILD_ID`**. A showcase spec in the same mold is not
cheap. And the `e2e.yml:270-284` header already records that the partition was redone on 09/16
because part 1 lasted 30 minutes, with the explicit note: *"Up `timeout-minutes` no
entra: the ceiling is what betrays growth."*

> **PROPOSED:** the marketplace PR must come with the distribution of specs already made, or it will be born
> red by clock — which is the most expensive red to diagnose, because it looks like flakiness.

**2. `verify` → `test:unit`.** Two concrete pitfalls:

- **`navegacao-completude.test.ts`** (`tests/unit/navegacao-completude.test.ts:71-74`): full screen
  new in `app/app/**` fails if not in `lib/navigation/catalog.ts` or in
  `NAV_ALLOWLIST` **with justification ≥ 20 characters** (`:108-114`, `motivo.trim().length < 20`). A screen
  `/app/marketplace` or `/app/extensions/vitrine` **fail**. Automatic exception: directories
  `[…]` are skipped (`:55-56`), so `/app/extensions/[id]` is already exempt.
  Today `/app/extensions` is declared in `catalogo.ts:697-703` (group `organizacao`, section
  "Your company", icon `PuzzlePiece`, **without `minRole`** — logo visible on all roles).
- **`branding.test.ts`**: §4 above.

**3. `verify` → `checar:colisao-de-migration`.** If the epic brings migration (showcase table,
publisher signature) and another session has the same `NNNN`. The step header
(`ci.yml:65-73`) records that `0161` was played by **five** PRs.

**4. `invariants` (`pnpm test:db`).** Wheel in the **two majors** (pg15 floor + pg17). Migration that
use the pg17 feature it fails only on leg 15 — and the default for those who run `pnpm test:db` local is the
**floor** (`scripts/test-db.sh`), then the place catches on.

**5. `imagens-ok`.** Only if the PR touches Dockerfile/compose. If the epic adds a service, it
you have to upload `build-and-push` for a 4th published image — and the job today requires exactly three.

**What does NOT fail, and that's why it's the hole:** `pnpm gov:verify` is not invoked by workflow
none, and `vps-fresh-onboarding.spec.ts` — the journey of fresh installation, **the P0 of the doctrine of
QA Visual** — is at `FORA_DO_CI`. **The five green checks do not prove the journey that the epic
sell.**

### 6.4 O fragmento em `.changes/` (CONFIRMADO)

```bash
ls .changes/*.md | wc -l   # 22 fragmentos no SHA base
```

Format (`docs/doctrine/versioning.md:126`): front matter with
`impacto: nada_mudou | capacidade_nova | exige_acao`, `secao`, `titulo`, and — when
`exige_acao` — an `## Requer atenção` block (`:142`).

**The CI validates the FORM of every fragment, but does NOT charge for the presence of one.** Presence is charged
by `CLAUDE.md` (DoD 17) and those who review it. **PROPOSED:** the epic is `capacidade_nova` if the
showcase just add; becomes `exige_acao` the instant it requires a new key at `.env` or
a step in `update.sh` — and that's exactly where the rule of §5.2 bites: *if it requires editing by hand,
does not enter.*

---

## 7. Table of plausible regressions

Each line: what breaks · how the **user** would feel · which existing test catches, or the name of the
test that is **missing**.

| # | Regression | Symptom for the user | Get it today? |
|---|---|---|---|
| R1 | `permissions` stops being `z.tuple` and becomes `z.array` without reviewing `checkCompatibility` | package with unknown permission installs and the card does nothing | **PARTIAL.** `manifest.test.ts` (16 cases) and `checkCompatibility` (`manifest.ts:345`) check `length !== 1`; loosening both together turns green. **MISSING:** `um pacote com permissão fora do conjunto declarado é recusado com permission_unsupported` |
| R2 | `href` of the capacity now comes from the manifest | click on a card leads to external website / credentials page | **PARTIAL.** `ExtensionGuide.test.tsx` (5 cases) covers the guide; the padlock is the literal in `ExtensionGuide.tsx:149`. **MISSING:** `o destino de uma capacidade nunca é lido do pacote` (test of origin, not value) |
| R3 | Destination list becomes prefix (`startsWith("/app/")`) | extension opens `/app/settings/api-tokens` — keys screen | **NO.** No test claims that the list is closed. **MISSING:** `a tabela capacidade→destino é um conjunto fechado de literais` |
| R4 | Showcase renders publisher README/Markdown | third-party script runs in the CRM owner's session | **NO.** Today `dangerouslySetInnerHTML` = 0 in all 4 directories. **MISSING:** `nenhum texto de pacote chega ao DOM como HTML` |
| R5 | New egress from the showcase (icon/capture by URL) without `validateCatalogOrigin` | nothing visible — it's the client's server scanning their internal network | **NO.** `download.test.ts` (5) and `download-rebinding.test.ts` (3) cover `downloadArtifact`, not a new path. **MISSING:** `toda saída HTTP de extensões passa pela política de origem` (AST scan, in the form of `cron-audita-so-quando-ha-efeito.test.ts`) |
| R6 | New installation path (kit command / storefront cron) that does not go through `prepare` | `update.sh` runs in the middle of an installation; corrupt installation | **NO.** Invariants 18–22 prove the existing path. **MISSING:** `nenhuma escrita em extension_installations fora da RPC de prepare/finish` |
| R7 | New window screen without door at `catalogo.ts` | the store exists and can only be reached by typing the URL | **YES.** `navegacao-completude.test.ts:74` disapproves `verify` |
| R8 | Product name in the `.tsx` of the showcase | "Vendas Turbo" dealer sees "DeskcommCRM" in store | **YES.** `branding.test.ts:168` |
| R9 | Product name **within remote catalog** (package title/description) | ditto R8, with **all green gates** | **NO — and it is structural.** The 3 scans read the disk (`branding.test.ts:505`). **MISSING:** brand scan on the published catalog |
| R10 | Built-in storefront default origin as our host | our domain travels in the reseller's image | **PARTIAL.** 3rd scan (`:760`) requires category, but `FORNECEDOR` "can grow" — declaring it passes. **MISSING:** category `NOSSO_HOST` that fails by definition |
| R11 | Mandatory new key on `lib/env.ts` no function on `update.sh` | **the app does not load** after updating; domain offline | **PARTIAL.** `test:shell` (163 cases of `test-validators.sh`) exercises `install.sh`. **MISSING:** `toda chave sem default tem escrita no update.sh` |
| R12 | New schema only in `migrations/`, without appendix in `baseline.sql` | whoever updates ends up with an old schema; the window does not open, no error | **PARTIAL.** `invariants` applies the baseline in install+update, but doesn't see what's missing from it. **MISSING:** derive the migration appendix (`feedback_artefato_espelho_se_deriva`) |
| R13 | New service in compose without `image:` published | the service never updates on the customer's VPS | **YES.** There is a test failing the return of the pattern `build:`-only, and `imagens-ok` is mandatory |
| R14 | Showcase makes it easy to install → org has 8 slots and 32 cards in the hub | CRM hub becomes card wall; mobile layout bursts | **NO.** Invariant 17 proves the dispute for the 8th spot; the layout step (`spec:596`) runs with 2 packages. **MISSING:** measure the hub on the ceiling (`scrollHeight`/`getBoundingClientRect`, see `feedback_agrupar_cria_overflow`) |
| R15 | Package instruction concatenated in system prompt template | agent changes behavior; worst case, stop escalating to human | **NO.** `lib/ai` ↔ `lib/extensions` have **0 edges** today. **MISSING:** everything — including `texto de pacote não é expandido por PLACEHOLDER_RX` |
| R16 | Public showcase exposed to those who are not `platform_admin scope=full` | tenant admin sees catalog where every button gives 403 | **PARTIAL.** Invariants 3, 4 and 5 and `context-routes.test.ts` (5 cases) prove 403. **MISSING:** UI test — `quem não administra a instalação não vê botão de instalar` (today there is the analogue in step `spec:577`) |
| R17 | `EXTENSION_LIMITS` loosened (package > 64 KiB, catalog > 128) to fit display case | first install of a large package drops the worker for memory | **PARTIAL.** `strict-json.test.ts` (7) and `manifest.test.ts` (16) check the ceilings; changing the constant changes both sides together and turns green. **MISSING:** the declared ceiling with the reason for the number |

**Table reading (INFERRED):** of the 17, **7 have no test** and **7 have coverage
partial that the loosening itself would turn green**. The pattern that repeats in R1, R2, R12 and R17
is the same, and has a name in the project memory: **`feedback_catraca_satisfeita_pelo_motivo_errado`
— sabotage the FIX, not just the defect.** A test that states "the value is X" protects nothing
when the PR changes X on both sides; what protects is asserting **ownership** (destiny does not come
of the package; the ceiling has a reason).

---

## 8. WHAT I DIDN'T MEASURE

Explicit, so that no one can measure against the wrong ruler:

1. **I haven't run any suites.** Zero `pnpm test:unit`, `test:db`, `test:e2e`, `typecheck`,
   `lint`. All case numbers in this document come from **count `it`/`test`/`step` by
   `grep -c`**, not from one round. A `it` could be `skip`ado — **I didn't check `.skip`**.
2. **I didn't read the bodies of the 38 invariants or the 22 steps of E2E.** I read the **titles**. A title
   can lie about what the body claims (`feedback_teste_confundido`). To decide whether a
   contract change maintains an invariant, read the body — not this table.
3. **I didn't read the 136 unit extensions**, I just counted per file.
4. **I didn't read `lib/extensions/service.ts` in its entirety** (the file has ~750 lines; I read the excerpts
   limits and `loadCrmExtensions`). I haven't read `instalada.ts`, `versao.ts`, `erros-do-banco.ts`,
   `strict-json.ts`, `requests.ts`, `vocabulario.ts` nor the components
   `ExtensionsManager.tsx` / `ExtensionCatalog.tsx` / `ExtensionOperations.tsx` /
   `InstalledExtensionCard.tsx`.
5. **I didn't read the SQL.** I didn't open the extension migrations, neither `baseline.sql` nor RPCs. All
   statement about database here is **what the invariant test says it guarantees**, not what the
   schema does. The RLS and `grant`/`revoke` have not been inspected.
6. **I didn't read `docs/doctrine/packaging.md` or `docs/adr/0001` in full** — I used the summary of
   four lines from `CLAUDE.md` and measured the kit by `grep`.
7. **I haven't read `docs/white-label.md`.** Section 4 relies on `tests/unit/branding.test.ts` (which is
   the mechanism) and `CLAUDE.md` (which is the doctrine).
8. **I haven't read `docs/doctrine/living-system.md` beyond the titles of the 7 invariants** (`grep` of
heading). I didn't answer the Living System Checklist for the feature — that's PR's job.
9. **I didn't read `docs/architecture/extensions-declarativas.architecture.json`** — I just confirmed that
exists. The live map needs the new part with ≥2 edges (DoD 13) and I didn't measure the edges
   atuais.
10. **CI times are ONE green run per workflow**, the most recent at `main` at the time of
measurement — they are neither average nor p95. `e2e-parte (2)` = 27 min and `(3)` = 25 min are a sample of
size 1. The CI run of this SHA was not queried.
11. **I didn't check `.skip`/`.only` in any test file**, nor if the 3 extension specs
pass the CI today — I used the state declared in `user-journey-map.md`, which is **prose of
state and has a deadline** (declared date: 16/09/2026, commit `2bce4b7ec`; the base SHA of this
document is `8ad4e2572`, and **I didn't differentiate the two**).
12. **I haven't measured the storefront repository** (if it exists), nor the CLI that exports packages
(`tests/e2e/fixtures/catalog-extensions.ts` was read only for reference in the journey map).
13. **I did not evaluate performance**: no measurement of CRM hub render time with N cards,
nor from `loadCrmExtensions` with 8 installations.
14. **Nothing here is a verdict on whether or not the epic should enter.** This document measures what
is at risk; The decision is up to whoever reads it.

---

_Document saved in `docs/research/marketplace/02-the-that-will-be-impactado.md`, worktree
`/Users/rafaelmelgaco/wt/marketplace-ext`, branch `feat/marketplace-de-extensoes`, SHA base
`8ad4e257257f1f30a2d26de59229b93fa8915b6b`, 2026-09-17. No existing files were changed._
