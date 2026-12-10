# Investigation A — What impacts: inventory of the bases that condition an extensions marketplace

| Field | Value |
|---|---|
| Worktree | `/Users/rafaelmelgaco/wt/marketplace-ext` |
| Branch | `feat/marketplace-de-extensoes` |
| SHA base | `8ad4e257257f1f30a2d26de59229b93fa8915b6b` (top of `origin/main`) |
| `git status --porcelain` at the beginning | **empty** (0 lines — `git status --porcelain \| wc -l` → `0`) |
| Data | 2026-09-17 |
| Author | Epic Investigation A *Marketplace and Extensions* |

**Confidence ruler.** Each find below is marked:

- **CONFIRMED** — I read the code mentioned (`arquivo:linha`) or ran the command mentioned and transcribed the output.
- **INFERRED** — derives from reading another artifact, without direct execution to prove it.
- **PROPOSED** — my drawing, does not exist in the repository.

Where the statement could become a command is the command — number gets old, `rode isto` doesn't.

> **Status:** complete. Eight sections, ending with what was not measured.

---

## 2. The life cycle that already exists, piece by piece

**CONFIRMED.** The table below was assembled by reading the aforementioned files. Reproduce the skeleton with:

```bash
cd /Users/rafaelmelgaco/wt/marketplace-ext
find app/api/v1/extensions -name route.ts | sort            # as portas HTTP
grep -n '^create or replace function' supabase/migrations/20260917120000_0271_extensoes_declarativas.sql
grep -n 'export async function\|rpc(\|action:' lib/extensions/service.ts
```

| Step | HTTP Port | Bank RPC | Service | Screen/Component | Who has authority |
|---|---|---|---|---|---|
| **Catalogue admission** | `POST /api/v1/extensions/catalogs` (`app/api/v1/extensions/catalogs/route.ts:13`) — body `application/json` up to 512 KiB, `Idempotency-Key` UUID | `fn_extensions_admit_catalog(p_actor,p_operation,p_snapshot,p_digest)` (migration :148) | `admitExtensionCatalog` (`lib/extensions/service.ts:641`) | `components/extensions/ExtensionCatalog.tsx` | **Installation administrator**: `requireSupportWrite()` + `requireExtensionPlatform()` (`lib/extensions/http.ts:29`) — requires `is_platform_admin`, `support` false, `platform_admins.scope = 'full'` and 2FA when `mfa_required` or there is already a factor (`http.ts:43`, `:70`, `:80`) |
| **Preparation (install / update / exchange / reinstallation)** | `POST /api/v1/extensions/install` (`install/route.ts:10`) | `fn_extensions_prepare_install(...,p_expected_installation_revision)` (migration :242) | `installExtension` (`service.ts:683`, RPC at `:689`) | `ExtensionCatalog.tsx` + `ExtensionOperations.tsx` | Same installation guard (`install/route.ts:12-15`) |
| **Download** | — (there is no port; it is server output) | — | `downloadArtifact` (`lib/extensions/download.ts`), call within `installExtension` | — | Server. The UI **cannot** pass package URLs: the body only accepts `catalog_id`/`publisher`/`name`/`version` (`lib/extensions/requests.ts:9-22`) |
| **Conclusion** | same port `install` (same request) | `fn_extensions_finish_install(p_actor,p_operation,p_manifest,p_sha256,p_byte_length,p_document)` (migration :324) | `service.ts:781` | `ExtensionOperations.tsx` | ditto |
| **Preparation failure** | — | `fn_extensions_fail_install(p_actor,p_operation,p_error_code)` (migration :430) | `service.ts:751` | receipt in management | ditto |
| **Cancel preparation** | `POST /api/v1/extensions/operations/:id/cancel` | `fn_extensions_cancel_install(p_actor,p_operation)` (migration :456) | `cancelExtensionInstall` (`service.ts:821`) | `ExtensionOperations.tsx` | Any installation administrator; **resume** is only for those who requested it (the bank checks the actor) — spec §"Recoverable operation" |
| **Activation + configuration per organization** | `PUT /api/v1/extensions/:id/configuration` (`[id]/configuration/route.ts:16`) | `fn_extensions_configure(p_actor,p_organization,p_installation,p_operation,p_expected_revision,p_enabled,p_configuration)` (migration :474) | `configureExtension` (`service.ts:965`, RPC `:1002`) | `components/extensions/InstalledExtensionCard.tsx` | **Organization administrator**: `requireRole("admin", { resource: "organization_extensions" })` (`configuration/route.ts:23`) |
| **Update / change version** | reuse `POST /api/v1/extensions/install` (spec :69) | `prepare_install` + `finish_install` | `service.ts:683` | `ExtensionCatalog.tsx` | Installation Administrator |
| **Undo last change** | `POST /api/v1/extensions/:id/revert` (`[id]/revert/route.ts:15`) | `fn_extensions_revert_install(p_actor,p_operation,p_installation,p_expected_installation_revision)` (migration :537) | `revertExtension` (`service.ts:850`, RPC `:890`) | `InstalledExtensionCard.tsx` | Installation administrator (`revert/route.ts:20-23`). **Does not download anything** — works when the catalog is offline |
| **Remove from installation** | `POST /api/v1/extensions/:id/remove` | `fn_extensions_remove_installation(...)` (migration :597) | `removeExtension` (`service.ts:921`, RPC `:927`) | `InstalledExtensionCard.tsx` | Installation Administrator |
| **Management reading** | `GET /api/v1/extensions` (`extensions/route.ts:8`) | `fn_extensions_installation_counts(p_actor)` (migration :657) when the actor manages | `listExtensions` (`service.ts:292`, RPC `:334`) | `components/extensions/ExtensionsManager.tsx` | `requireRole("viewer", { resource: "extension_installations" })` — **every member sees**; administrative actions are what disappear |
| **Use (guide + action)** | `GET /api/v1/extensions/:id` (`[id]/route.ts:8`) and `POST /api/v1/extensions/:id/open` (`[id]/open/route.ts:15`) | — (reading under RLS) | `loadExtensionGuide` (`service.ts:520`), `loadCrmExtensions` (`service.ts:570`) | `components/extensions/ExtensionGuide.tsx`; cards in the CRM hub | `requireRole("viewer", …)` in both |
| **Receipts** | `GET /api/v1/extensions/operations/:id` (`operations/[id]/route.ts:12`) | — | `readExtensionOperation` (`service.ts:604`) | `ExtensionOperations.tsx` + `components/extensions/receipt-storage.ts` (browser reconciliation UUID) | `requireRole("viewer", { resource: "extension_operations" })` |

**Audit actions that the cycle issues** (CONFIRMED — `grep -n 'action:' lib/extensions/service.ts`): `extension.catalog_admitted` (:662), `extension.install_failed` / `extension.update_failed` (:760), `extension.updated` (:795), `extension.installed` (:809), `extension.preparation_cancelled` (:833), `extension.reverted` (:900), `extension.removed` (:939), `extension.deactivated_by_removal` (:952), `extension.configured` / `extension.deactivated` (:1015).

**What this forces the marketplace to respect:**

- **CONFIRMED** — there is no such thing as "one-click install from URL". The only packet entry is `catalog_id` + identity (`requests.ts:9-22`); the package URL is constructed on the server. A storefront with an "Install" button must **first** make the operator admit one catalog per file.
- **CONFIRMED** — header `Idempotency-Key` is UUID **required** in every mutation (`http.ts:95-105`, 422 when missing). Any new client (CLI, kit script) has to generate it.
- **CONFIRMED** — `X-Expected-Organization-Id` is mandatory in organization routes (`http.ts:112-127`): absence is 400, divergence is `extension_context_changed`. A client outside the browser needs to know the organization before calling.

---

## 3. The package contract today, exhaustive

**CONFIRMED** — everything below comes out of `lib/extensions/manifest.ts` in the base SHA. To reread without relying on this section:

```bash
sed -n '6,20p'   lib/extensions/manifest.ts   # EXTENSION_LIMITS
sed -n '89,134p' lib/extensions/manifest.ts   # slug, semver, ícones, permissões, dependências
sed -n '368,392p' lib/extensions/manifest.ts  # checkCompatibility
```

### 3.1 Closed vocabulary (all values accepted, without exception)

| Field | Values accepted | Where |
|---|---|---|
| `format_version` | `1` and only | `manifest.ts:138` (`z.literal(1)`) |
| `profile` | `"declarative"` and only | `manifest.ts:139` |
| `license` | `"MIT"` and only | `manifest.ts:143` (and `:216` in the catalogue) |
| `permissions` | **exactly one**: `["navigation.tasks"]` — it's `z.tuple([z.literal(...)])`, not array | `manifest.ts:133` |
| `dependencies` | **empty tuple** `[]`; any element is a schema error | `manifest.ts:134` |
| `data.mode` | `"none"` and only | `manifest.ts:147` |
| `display.category` | `"productivity"` \| `"sales"` \| `"service"` | `manifest.ts:121` |
| `display.icon` and `crm_cards[].icon` | `"ListChecks"` \| `"BookOpen"` \| `"Lightbulb"` — **three icons, end** | `manifest.ts:98` |
| `configuration.density` | `"comfortable"` \| `"compact"` | `manifest.ts:128` |
| `configuration.show_description` | boolean | `manifest.ts:129` |
| `contributions.crm_cards[].action.capability` | `"tasks.open"` and only | `manifest.ts:175` |
| `contributions` | **only** the key `crm_cards`; object `.strict()` | `manifest.ts:150-189` |
| `LocalizedText` Languages | `"pt-BR"` mandatory, `es` optional; `.strict()` refuses any other | `manifest.ts:106` |
| `host_api` | `{min,max}` positive integers, `min <= max`; current host = **1** | `manifest.ts:109-115`, `HOST_API_VERSION` in `:87` |
| `publisher`, `name`, `crm_cards[].id` | ASCII slug `^[a-z0-9]+(?:-[a-z0-9]+)*$`, 2–64 | `manifest.ts:89-93` |
| `version` | SemVer strict `x.y.z`, no pre-release, no build, no leading zeros | `manifest.ts:94-97` |
| `sha256` (catalog) | `^[a-f0-9]{64}$` | `manifest.ts:219` |
| `origin` (catalog) | exact origin: http/https, no credential, path `/`, no query/fragment, `url.origin === value` | `manifest.ts:193-208`, used in `:227` |

### 3.2 Numerical limits (`EXTENSION_LIMITS`, `manifest.ts:6-20`)

| Limit | Value | Where to apply |
|---|---|---|
| `packageBytes` | 64 KiB (`64 * 1_024`) | `parseManifest` (`:349`); also ceiling of `byte_length` in the catalog (`:220`) and checked at `validateArtifact` (`:430`) |
| `catalogBytes` | 512 KiB | `parseCatalog` (`:353`); and the ceiling of the HTTP body at `catalogs/route.ts:20` |
| `jsonDepth` | 12 | parser estrito e `validateSnapshotStructure` (`:303`) |
| `jsonNodes` | 20 000 | idem (`:288`, `:307`, `:334`) |
| `objectProperties` | 32 per object | ditto (`:324`) |
| `catalogEntries` | 128 | `catalogSchema` (`:229`) |
| `catalogRevision` | 999 999 999 | `:228` |
| `versionCharacters` | 64 | `semverSchema` (`:96`) |
| `cards` | 4 per package | `:181` |
| `blocksPerCard` | 8 | `:171` |
| `titleCharacters` | 100 (title, block heading, action label) | `:119`, `:159`, `:166`, `:174` |
| `descriptionCharacters` | 400 (card summary and description) | `:120`, `:160` |
| `bodyCharacters` | 2,000 (block body) | `:167` |

Limits **outside** of `EXTENSION_LIMITS`, which also condition: mutation request body = 4 096 bytes, depth 6, 64 nodes, 12 properties (`lib/extensions/requests.ts:43-49`); body reading within 15 s (`lib/extensions/http.ts:170`); `maxDuration = 30` in the installation route (`install/route.ts:8`). Limits declared in the spec but **not** in `manifest.ts`: 8 active extensions per organization, 8 catalogs admitted, 128 identities per instance, download with a total time of 15 s (spec :59) — **INFERRED** that live in migration/`download.ts`, not measured by me.

### 3.3 What a package CANNOT do

**CONFIRMED** due to absence in schema `.strict()` of `manifest.ts:136-191` (unknown property is an error) and for `checkCompatibility` (`:368-388`):

1. **Does not execute code.** There is no field for JS, WASM, script URL or expression. The only content is localized text.
2. **Does not include SQL or create a table.** `data.mode` only accepts `"none"` (`:147`).
3. **Does not read or write CRM data.** No read capability exists; the only one is `tasks.open`, which **opens a screen** and does not return data (doctrine nº 2; spec:106).
4. **Does not ask for any permission other than `navigation.tasks`.** `permissionsSchema` is a tuple of a literal (`:133`); `checkCompatibility` refuses with `permission_unsupported` any other (`:378-380`).
5. **Does not depend on another extension.** `dependencies` is an empty tuple; `dependency_unsupported` (`:381-383`).
6. **No asset.** No image URL, no CSS, no font. Icon is one of three names.
7. **Does not choose where it appears.** The only contribution point is `crm_cards` — cards in the CRM hub. There is no `menu`, `route`, `webhook`, `hook`, `settings_page`, `ai_tool`.
8. **Does not configure anything of its own.** `configuration` is a **host** schema with two fields (`configurationSchema`, `:126-131`); there is no free field, nor publisher configuration text.
9. **Speaks no more than two languages.** `pt-BR` + optional `es` (`:106`).
10. **Does not use `__proto__`/`prototype`/`constructor`** or string with NUL or loose surrogate (`:88`, `:256-270`, `:325`).
11. **There is no price, author, homepage, repository, screenshot, tags, changelog or README.** None of these fields exist in the manifest or in `CatalogEntry` (`:59-62`, `:210-222`). **This is the heaviest finding for a showcase**: today there is nowhere to store anything that a showcase needs to show other than title, summary, category, icon, version, license, publisher, digest and size.

---
## 4. The extension points that the nucleus does NOT have

### 4.1 Navigation is static at compile time — **CONFIRMED**

`NAV_CATALOG` is a frozen literal: `lib/navigation/catalogo.ts:105` opens the array and `:705` closes it with
`] as const satisfies readonly NavMetadata[]`. It's not a function, it doesn't take arguments, it doesn't query anything.

```bash
grep -rnE "await |async |supabase|createClient|fetch\(" lib/navigation/ | wc -l   # → 0
```

Zero. **No file from `lib/navigation/` is asynchronous, plays a bank or makes a network.** An extension does not
can add a port: the only way for a screen to appear in the menu is a commit to core, and
`tests/unit/navegacao-completude.test.ts` fails the CI if a route is born outside of here (comment in
`catalogo.ts:13-14`). The Extensions entry is itself a static line — `catalogo.ts:697`
(`href: "/app/extensions"`).

**Consequence for the epic:** the showcase, if it is a product screen, is another line in
`NAV_CATALOG` (DoD 14). And an installed extension **still has no port of its own** — it only appears
as a card in the CRM hub.

### 4.2 No app route is conditional on active module — **CONFIRMED**

Only **two** files outside the feature import extension code:

```bash
grep -rn --include='*.ts' --include='*.tsx' "@/lib/extensions" app components lib workers hooks \
  | grep -vE "^(lib|components)/extensions/|^app/(api/v1|app)/extensions/"
```

Output (2 files, 4 lines):

- `app/app/crm/page.tsx:4` → `loadCrmExtensions`; `:6` → `type ExtensionGuideView`
- `components/shell/NavHub.tsx:6` → `localize`, `type ExtensionManifest`; `:7` → `type ExtensionGuideView`

They both **consume** contributions to draw cards; none **conditions its own existence** to
an extension. This is exactly the #1 non-negotiable in code.

There are 6 files that cite table `organization_extensions`, and they all belong to the feature or are
generated/test:

```bash
grep -rln --include='*.ts' --include='*.tsx' "organization_extensions" app components lib workers hooks
# app/api/v1/extensions/[id]/{configuration,route,open} · lib/database.types.ts
# lib/extensions/service.ts · lib/extensions/service.test.ts
```

**There is no route middleware in the repository** — `find . -name "middleware.ts" -not -path "*/node_modules/*" | wc -l` → `0`. There is therefore no layer where a gate "active module?" could be applied today.

### 4.3 No AI tools come as an extension — **CONFIRMED**

Catalog MCP is assembled by static `import` into `lib/mcp/tools/index.ts:12-49+`, 188 file
lines without dynamic registration:

```bash
grep -rn "registerTool\|addTool\|push(" lib/mcp/tools/index.ts
# única linha: :94, e é COMENTÁRIO ("cada handler valida no Zod do registerTool")
grep -rn --include='*.ts' -i "extension" lib/ai lib/agent-engine
# 6 linhas, TODAS em lib/ai/skills/package.ts sobre extensão de ARQUIVO (png/jpg/pdf) — falso positivo
```

The spec confirms on the other side (`docs/specs/extensions-declarativas-v1.md:159`): *"Does not create
AI, handoff, dispatch or new authority tools; These integrations belong to the milestones
seguintes."*

**The only capability that exists is `tasks.open`**, and it opens a screen — it does not return data or enter
at the no agent prompt.

### 4.4 Summary of what DOES NOT exist

| Extension point | Is there? | Proof |
|---|---|---|
| Menu item coming from extension | **No** | `lib/navigation/` is 100% static (0 lines async/db/fetch) |
| Route/page coming from extension | **No** | there is no middleware; `app/app/extensions/[id]/page.tsx` is the core route that renders text |
| AI tool coming from extension | **No** | `lib/mcp/tools/index.ts` is static import; zero mention of extensions |
| Webhook/hook/extension event | **No** | `contributions` only accepts `crm_cards` (`manifest.ts:150-189`) |
| Extension table/schema | **No** | `data.mode: "none"` mandatory (`manifest.ts:147`); ADR-0002 accepted but **not built** |
| Asset (image, CSS, font) extension | **No** | no URL field in manifest; 3 named icons |
| 3rd party code execution | **No** | doctrine "What exists today", middle column |

---
## 5. What already exists and can be REUSED by the showcase

### 5.1 Built-in skills: source, mirror, gate and **an installer that already distributes** — CONFIRMED

| Ask | Where | What is |
|---|---|---|
| Source | `.agents/skills/<nome>/SKILL.md` — 7 skills, 42 files (`find .agents/skills -type f \| wc -l` → 42) | open standard Agent Skills; frontmatter `name` + `description` (+ `metadata` free) |
| Espelho | `.claude/skills/<nome>/` — as mesmas 7 | gerado por `pnpm skills:sync` (`scripts/sincronizar-skills.ts`, `package.json:33`) |
| Portable shape | `.agents/skills/<nome>/agents/openai.yaml` — 1 per skill | (`diff -rq` shows that the mirror `.claude/` **doesn't** take the folder `agents/`) |
| Gate | `tests/unit/skills-embutidas.test.ts` (229 lines) | fails divergent mirror, skill hidden by `.gitignore`, non-standard frontmatter, budget of 8,000 Codex characters and skill inside the image Docker |
| Registration | `.agents/rules/deskcomm-guides.md` (`trigger: always_on`) | the "when to use each tab" table |
| **Distribution** | **`scripts/instalar-guias.sh`** (280 lines) + `tests/shell/instalar-guias.test.sh` (21 cases) | `curl -fsSL …/scripts/instalar-guias.sh \| bash` maintains a **sparse clone of `main` in `~/.deskcomm/guias`** and links each `deskcomm-*` by symbolic link in `~/.claude/skills`, `~/.agents/skills` and `~/.gemini/config/skills` |

**This is the most reusable find in the inventory.** There already exists, proven by shell testing, a channel of
distribution of project artifacts to the user's machine, with: no artifact overwriting
foreign, origin mark (`.deskcomm-fonte`), update by re-execution, `--remover` which only
deletes what it created, and copy fallback where there is no symbolic link. A new skill
"create extension" **enters this path without building anything**.

**What this requires:** new skill requires (a) folder in `.agents/skills/`, (b) `pnpm skills:sync` to
the mirror, (c) line at `.agents/rules/deskcomm-guides.md`, (d) fit the budget of 8 000
added description characters, (and) the `--help` of `instalar-guias.sh` cites the guides **by name**
(`scripts/instalar-guias.sh:7-9`) — adding one without updating there leaves the text lying.

**INFERRED:** `.agents/rules/deskcomm-guides.md:6`'s prose says *"guides for five situations"* and
lists 5 bullets + 2 at the end (7 skills on the disc). A new extension skill makes this "five" a
status assertion expired (DoD 16). I didn't measure whether any gate reads this number.

### 5.2 There is no static page generation in this repository — CONFIRMED

```bash
grep -rn --include='*.tsx' --include='*.ts' "generateStaticParams" app lib | wc -l   # → 0
grep -n "output" next.config.ts        # :17 → standalone (ou undefined na Vercel); nada de "export"
```

No `output: "export"`, no `generateStaticParams`. **The repository does not know how to produce a website
static.** A public showcase is not born here without new work — or it is born elsewhere (5.3).

### 5.3 The public "showcase" already exists, with that name, **and lives in another repository** — CONFIRMED

`docs/doctrine/versioning.md:198` opens the section **"The showcase"**: the LP in
`www.deskcomm.com.br`, repository **`deskcomm-site`**, with `/changelog`, `/en/changelog`,
`/es/changelog` (page per version in `/changelog/X.Y.Z`) and **`/guias`**. She reads `CHANGELOG.md`
da `main` of this repo and revalidate every 10 minutes; no one writes a release on the website.

The coupling is audited on both sides: `tests/unit/release-chega-na-lp.test.ts` keeps the SHAPE of the
header `## [X.Y.Z] — AAAA-MM-DD` that `deskcomm-site/lib/changelog.ts` reads, and the job `cortar-tag`
**fails the release** if the release does not appear on all three pages in ~35 attempts.

To find out if the pages are live (command, not phrase — `versionamento.md:213-217`):

```bash
for p in /changelog /en/changelog /es/changelog /guias; do
  echo "$p: $(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://www.deskcomm.com.br$p")"
done
```

**Evidence of how that page was proofed** (reusable as QA template for the new storefront):
`evidence/lp-guides-changelog/2026-09-15/` — `prova.mjs` dirige Chromium em **3 idiomas × 10
larguras** (360…1440 px), verifica vazamento de `undefined`/`NaN`/`[object Object]`, rolagem
horizontal, `lang`/canonical, filter by audience, tabs by keyboard, copy button against the desktop
transfer, and takes the ruler from `CHANGELOG.md` itself instead of a handwritten number. 533
green checks (`run.txt`).

**Hard consequence for the epic:** *"showcase"* is already a busy term, and the natural place of a
public extension showcase is `deskcomm-site` — **outside this repository and out of reach of
gates of this IC**. Any item in the epic that says "public page" crosses a border of
repository.

### 5.4 Public discovery artifact: `public/llms.txt` — CONFIRMED

`public/llms.txt`, 27 lines, **handwritten** (no generator: `grep -rn "llms.txt"` just think
`HANDOFF-marca-propria.md` and `app/icon.tsx`). Includes category, key facts and an `## Docs` section with
absolute links to GitHub. An AI-discoverable marketplace adds lines here — it’s the only
repo file whose stated purpose is to be read by a model.

### 5.5 Fragmentos de release: `.changes/` — CONFIRMADO

There is `CHANGELOG.md` and a directory `.changes/` with fragments by PR (`ls .changes | wc -l`
mostra o estoque atual), consumidos por `pnpm release:conferir` / `release:cortar`
(`scripts/cortar-release.ts`, `package.json:34-35`). It is the channel through which "new capacity" reaches
who operates a VPS — **and where the showcase reaches the public**, via LP.

### 5.6 Installation kit **does not know what extensions exist** — CONFIRMED

```bash
grep -rn -i "extens" hostgator-setup-kit/
```

13 lines, **all** about `create extension` of Postgres (vector/citext/pg_trgm), "yes by
extensive" or "gawk extension". **No kit script** (`install.sh`, `update.sh`, `agent.sh`,
`comecar.sh`, `diagnostico.sh`, `healthcheck.sh`, `backup.sh`, `restore.sh`, …) menciona a feature.

Where an extension command **would fit** (PROPOSED, does not exist):
- `comecar.sh` — the first run menu, where "do you want to install a package?";
- `diagnostico.sh` — does not report admitted catalogues, installations or hanging preparations;
- `update.sh` — does not warn that an ongoing preparation refuses the core update (non-negotiable 10).

The feature's only footprint in the installation is `EXTENSIONS_LOCAL_CATALOG_ORIGIN=` in `.env.example:445`
and `lib/env.ts:80` — empty by default, and **lab**.

---

## 6. The laws that the epic cannot violate

Each line cites `docs/doctrine/extensions.md`'s non-negotiable and says what it **prohibits in
practice** for a marketplace. All **CONFIRMED** (I read the file).

| No. | What the law says | What is prohibited for the marketplace |
|---|---|---|
| **1** | Zero extensions is first class status (:50) | Prohibits the storefront from becoming a dependency: no core screen can require an online catalog, and the extensions page must work with an empty catalog and with the network down |
| **2** | Extension asks for named capability; does not read the bank (:56) | Prohibits the showcase from promising "plugin that integrates with X" — the only capability is `tasks.open`; any showcase card that suggests data access lies |
| **3** | Installing is not authorizing (:61) | Prohibits "one-click install grants permissions"; and prohibits the window from reading, between organizations, anything other than counting (`fn_extensions_installation_counts`) |
| **4** | The instance decides the package; the organization decides the use (:68) | Prohibits the storefront from offering "install" to anyone who is not an installation admin with `scope='full'`, and prohibits reactivating on your own after reinstalling |
| **5** | Every operation is a durable receipt with output via the screen (:75) | Prohibits button from installing without `Idempotency-Key`, without receipt and without resumption/cancellation screen |
| **6** | Every pointer change requires the precondition of what the screen saw (:81) | Prohibits batch "update all" from the storefront without loading `expected_installation_revision` from each installation |
| **7** | Removing is logical and preserves data (:86) | Prohibits "uninstall" in the window that deletes a line; remove is logical and preserves receipts/configuration |
| **8** | The installed one does not depend on the catalog (:90) | It prohibits the showcase from becoming the source of truth for what is installed; and prohibits advertising TUF — manual admission **is not TUF** |
| **9** | Extension scheme follows the doctrine of migrations (:95) | Prohibits third-party packages with SQL. **Official** module table only for the ADR-0002 provisioning function — **accepted on 09/17/2026 and not built** |
| **10** | Publish waits for the system; take away does not wait (:107) | Prohibits the showcase from triggering installation without checking the core update `dispatched` < 15 min (`RUN_STALE_AFTER_MS`) |
| **11** | **Do not advertise what does not exist** (:111) | **The most restrictive of the epic.** Prohibits *"Screen, README or changelog do not promise SDK, isolated code execution, public marketplace or evaluations before testing them."* The word **"public marketplace"** is written in the law as something that is not announced before it exists. A storefront that lists extensions that no one can install, or that shows stars/downloads that are not measured, violates this line directly |
| **12** | Already distributed resource is not extracted from the core without equivalence and migration (:116) | It prohibits the showcase from “modularizing” what is already delivered; nothing leaves the nucleus to become a catalog item |
| **13** | The three policies of DEC-004 (:120) | See below — it is the law that most ties the showcase |

### 6.1 No. 11 in detail — what the window can and cannot say

The text (`docs/doctrine/extensions.md:111-114`) nominally prohibits promising, before the test:
**SDK**, **isolated code execution**, **public marketplace** and **trials**. And define what
To be called an extension, an extension candidate must have: *"installation, permissions,
compatibility, update, retirement, and data preservation"* — declarative profile v1 has
the six; a new plugin that does not have them cannot be listed.

Practice test for the epic: **every word in the showcase must have an artifact.** "Install" has
(`POST /install`). "Evaluate" **no** — there is no table, route or evaluation column
(`grep -rn "rating\|avaliac" lib/extensions/` — see section 8, I didn't measure this). "Download" does not have
accountant.

### 6.2 #13 — the three DEC-004 policies, and what each ties into

1. **Official catalog is revised** (`:121-123`). Any creator can submit; automatic validation
   + review proportional to the profile **precede** publication. **Green test is not a seal**, and
   **alternative catalog does not receive the official seal.**
   → Prohibits automatic publication by PR merge. It requires a human review step and a
   visual distinction between "official" and "third party" in any list.
2. **Warning about version already installed leaves the decision local** (`:124-128`). *"No origin
   silently disconnects, pauses or changes an extension on a VPS."* Automatic sleep only as
   previously authorized local policy, reacting to authenticated communication. *"A statement from
   catalog is never a command on the host."*
   → Prohibits kill-switch, prohibits "unpublish" that shuts down installations, prohibits updating
   automatic pushed through the window. Catalog offline, alone, does not turn off anything (consistent with
   no. 8).
3. **Metrics start with downloads and ratings** (`:129-135`). Any usage telemetry — *"come
   from VPS or another point, with or without identifier"* — **ask for your own decision first**.
   Persistent identifier is a pseudonym, **not included by default**. *"The panel says that downloads
   are not active users, and every metric publishes method and limitations."*
   → Prohibits counting installations from VPS. Downloads can only be counted **on the server
   catalog**, and the panel must say, on the screen, that download ≠ active user. A bar of
   "10k active installs" is double violation (non-decision telemetry + non-method metric).

### 6.3 The laws outside the doctrine of extensions that also reach the epic

- **DoD 18** (`CLAUDE.md:616`) — every epic PR declares target (core / extension / both /
infrastructure) with the ratio measured by the root question. The showcase itself is **core or
infrastructure**, never extension.
- **DoD 14** (`CLAUDE.md:18` of the section) — new screen enters `NAV_CATALOG` (`lib/navigation/catalogo.ts`) or the allowlist with written justification.
- **DoD 13 / living-system** — new part needs input, output, visible register, gate, anti-kill, loopback and ≥2 edges at `docs/architecture/`.
- **DoD 12 / QA Visual** — install/activate/use journey has to be proven **onscreen**, on fresh bank of `baseline.sql` + `bootstrap-owner.ts`, with missing optional envs. `curl` doesn't count.
- **DoD 17 / versioning** — fragment in `.changes/` declaring the effect on the operator.
- **Packaging doctrine** — the storefront cannot request manual editing of `.env`/compose on the VPS; no new service can be `build:`-only.
- **Migrations doctrine** — any new table (e.g. download counter) comes out as migration + idempotent appendage in `baseline.sql` + MANIFEST, with `revoke execute … from public, anon`.
- **SCREENING 2-bis** (`triage/TRIAGEM.md:137`) — already classifies PR by destination today; the same doctrine table, replicated. **Changing the ruler forces you to change both files.**

---
## 7. To deliver X, the epic must touch Y

Ruler: **CONFIRMED** where the "What exists" column cites measured file/line; **PROPOSAL** where the
column says "does not exist".

| The epic wants… | Exists today | What he must play | Law that ties you |
|---|---|---|---|
| **1. Showcase where anyone discovers extensions** | `components/extensions/ExtensionCatalog.tsx` list **only catalogs already admitted to the installation** — there is no public discovery | **Outside this repo:** `deskcomm-site` (the `/guias` and `/changelog` are the template). **Inside:** `public/llms.txt` for AI discovery; no static generation exists here (`generateStaticParams` → 0) | Non-neg. **11** (do not advertise public marketplace before the test); DEC-004 §1 (official seal ≠ alternative catalog) |
| **1a. "Install on my VPS" button from the storefront** | Impossible today: `install` only accepts `catalog_id` catalog **admitted by file** (`lib/extensions/requests.ts:11`) | `POST /api/v1/extensions/catalogs` + `ExtensionCatalog.tsx` (admission flow); or a new admission path, which changes the trust model | Non-neg. **8** (manual admission is not TUF; public distribution awaits verifier); spec :88-94 |
| **1b. Download count on the storefront** | **Does not exist** — `grep -rnwiE "rating\|avaliacao\|review\|download_count\|downloads\|install_count"` over the entire feature returns **1 line, and is a comment** (`components/extensions/ExtensionsManager.test.tsx:1334`) | Catalog server (separate process, SQLite — spec :98), **never** to VPS | DEC-004 §3: metric with published method; "downloads are not active users" printed on the panel |
| **1c. Reviews / stars** | **Does not exist** (same command as above) | Catalog server + moderation | Non-neg. **11** (do not promise evaluations before the test) + DEC-004 §1 |
| **1d. Rich page/description of each extension** | **Impossible with the current contract**: `ExtensionManifest` has no homepage, repository, author, screenshot, tags, changelog or README (`lib/extensions/manifest.ts:29-57`) | `lib/extensions/manifest.ts` (schema `.strict()`), `CatalogEntry`, the migration (persisted manifest is revalidated) and **all existing installation** | Non-neg. **6** (pointer exchange with precondition) + migrations doctrine (triple) |
| **2. Doctrine + built-in skill that teaches how to create extension** | 7 skills in `.agents/skills/`; `deskcomm-contribuir` is the template (`references/` + `scripts/` + `agents/openai.yaml`); doctrine already written in `docs/doctrine/extensions.md` | `.agents/skills/<nova>/SKILL.md`; `pnpm skills:sync`; `.agents/rules/deskcomm-guides.md`; `tests/unit/skills-embutidas.test.ts` (budget of 8,000 characters); `scripts/instalar-guias.sh` (the `--help` nominates the guides) | DoD 16 (the rules' "five situations" becomes an unsuccessful statement) |
| **2a. Redirect PR-in-core contributor to extension** | `triage/TRIAGEM.md:137` (2-bis) already classifies; `deskcomm-contribuir` is "the triage mirror" | `triage/TRIAGEM.md` §2-bis **e** `docs/doctrine/extensions.md` (the table is duplicated — changing one without the other causes them to diverge) | DoD 18 |
| **2b. An SDK / package creation kit** | **Does not exist.** The only authoring artifact is the JSON of the manifest | — | Non-neg. **11** prohibits **announcing** SDK before the test |
| **3. Excellent install/activate/use journey for laymen** | Implemented and proven: `ExtensionsManager.tsx`, `InstalledExtensionCard.tsx`, `ExtensionOperations.tsx`, `ExtensionGuide.tsx`; E2E `tests/e2e/extensoes-declarativas.spec.ts`, `extensoes-recuperacao.spec.ts`, `extensoes-versao.spec.ts` (J25/J26) | These components + `docs/testing/user-journey-map.md` (new journey) + visual evidence | DoD 12 (fresh bench from `baseline.sql`, missing optional envs) |
| **3a. Navigation door to showcase** | `lib/navigation/catalogo.ts:697` already has `/app/extensions` (Organization group) | `NAV_CATALOG` (`catalogo.ts`) + `lib/navigation/registry.ts` (icon) + `tests/unit/navegacao-completude.test.ts` | DoD 14 |
| **3b. Extension that appears outside the CRM hub** | **Does not exist**: `contributions` only accepts `crm_cards` (`manifest.ts:150-189`); navigation is 100% static | `manifest.ts` (`contributions` new), `lib/navigation/` (would no longer be static) and `checkCompatibility` | Non-neg. **1** (turning off cannot take the journey offline) + **2** |
| **3c. Extension command in the VPS kit** | **None** (`grep -rn -i "extens" hostgator-setup-kit/` → 13 lines, all `create extension` from Postgres) | `hostgator-setup-kit/comecar.sh` and/or `diagnostico.sh`; `pnpm test:shell` is the only gate that exercises the kit | Packaging doctrine + DoD 15 |
| **4. Extension with own data** | **Accepted and not built**: ADR-0002 (09/17/2026). `data.mode` only accepts `"none"` | Provisioner function `security definer` without parameter + test template with modules installed + provisioner invariant (none of this exists) | Non-neg. **9**; ADR-0002 D9 ("third party package still does not include SQL") |
| **5. Extension executing code** | **Does not exist** in the product. There is experimental bench (Wasmtime / container) in `docs/research/extensoes/04` and `07`, and runbook in `experiments/extensions/README.md` | choice of executor based on evidence (PROG-017 §7 and §14) | Non-neg. **11** prohibits promising isolated execution before the test |
| **6. AI tool coming from extension** | **Does not exist**: catalog MCP by static import (`lib/mcp/tools/index.ts`) | `lib/mcp/tools/` integer (would no longer be static), `TETO_TOOLS_POR_AGENTE`, capacity packages (`lib/mcp/tools/pacotes.ts`) | Non-neg. **2** and **3** (installation does not authorize) |
| **7. AI skills distributed as an extension** | **Parallel system already exists**: `lib/ai/skills/package.ts` installs agent skill package `.zip` (limits: 64 files, 5 MiB total, 1 MiB per file, assets in closed list) | Reconcile two "third party package" models that are not spoken of today — the spec already states that *"Facilities and artifacts are not copies of skills"* (`extensoes-declarativas-v1.md:102`) | Non-neg. **11** (do not call an extension something that does not have the six attributes) |

### 7.1 The three things the epic cannot do without changing the contract

**CONFIRMED** by `lib/extensions/manifest.ts` reading:

1. **Show any showcase information other than title, summary, category, icon,
   publisher, name, version, license, `host_api`, digest and size.** The schema is `.strict()`; field
   new is a validation error, and the persisted manifest is **revalidated** with each use.
2. **Distinguish extensions from each other visually.** Three icons (`ListChecks`, `BookOpen`,
   `Lightbulb`) and three categories. A storefront with 50 packages would have 3 repeating icons.
3. **Install from any source other than a file-supported catalog.** The server
   builds `/packages/<sha256>.json` in the supported origin and refuses URLs from the browser.

And there is a **fourth**, which is policy and not schema: changing the permission set between versions
*"today it is impossible, because admission forces `["navigation.tasks"]`"* — and the spec already reserves the
code `extension_permissions_changed` for when it stops being
(`docs/specs/extensions-declarativas-v1.md:86`).

---

## 8. WHAT I DIDN'T MEASURE

Explicit, so that no one reads absence as a negative:

1. **I didn't run any tests.** No `pnpm test:unit`, `test:db`, `test:e2e`, `test:shell`,
   `typecheck` or `lint`. All assertions in this document are **code reading and `grep`**,
   never suite execution. Where I say "proven", I am repeating what the spec or doctrine
   says — I didn’t measure the proof.
2. **I didn't read the body of the 13 migration functions.** I extracted signatures, `grant`/`revoke`, tables and
   policies by `grep`. **I didn't check** what each RPC does inside, nor the `raise`
   (the bank error codes), neither the logic of `applied_now`, nor the lock with the updater
   core. Anyone who needs this read `supabase/migrations/20260917120000_0271_extensoes_declarativas.sql`
   (706 lines) entire.
3. **I didn't check `baseline.sql`'s appendix.** The doctrine requires migration + idempotent appendix
   + MANIFEST; **I didn't** check if the 5 tables and 13 functions are in `supabase/baseline.sql`
nor if there is a line in `MANIFEST.md`. Command to check:
   `grep -n "extension_installations\|fn_extensions_" supabase/baseline.sql | wc -l` e
   `grep -n "0271" supabase/migrations/MANIFEST.md`.
4. **I didn't measure the limits that the spec declares and `manifest.ts` doesn't have**: 8 active extensions per
organization, 8 catalogs admitted, 128 identities per instance, 15 s download time.
I assumed (INFERRED) that they live in migration and `lib/extensions/download.ts`.
5. **I haven't read `lib/extensions/download.ts`, `strict-json.ts`, `errors.ts`, `erros-do-banco.ts`,
   `instalada.ts`, `versao.ts`, `view.ts`, `vocabulario.ts`, `service.ts` (1 000+ linhas) por
integer** — I only grouted symbols. SSRF guarding, DNS rebinding, and code list
bank error **they were not audited by me**.
6. **I haven't read `docs/research/extensions/`**'s 10 reports in addition to `README.md`. In particular, the
`01-o-que-impacta.md` from that folder answers a question similar to mine, in a SHA
previous (`25edc35b0`), and I **did not reconcile** my findings with his.
7. **I didn't open `deskcomm-site`.** Everything I say about the LP comes from `docs/doctrine/versioning.md`,
from `tests/unit/release-chega-na-lp.test.ts` and the evidence at `evidence/lp-guides-changelog/`.
I didn't rotate the `curl` of the four pages; **I don't know if they answer 200 today**.
8. **I have not read the internal decision documents** (PROG-016 to PROG-021, DEC-004). They are **out
of this repository** and the doctrine says that what is valid for PR is the law in `docs/doctrine/extensions.md`.
Where I quote "PROG-017 §11" I am repeating the doctrinal pointer, not the content.
9. **I didn't check the protection branch.** I repeat `CLAUDE.md`'s list; the command that measures it is
   `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'`.
10. **I haven't read `scripts/sincronizar-skills.ts` nor `scripts/bundled-skills/espelho.ts`.** I described the
mirror by the test header and `diff -rq` of a single skill.
11. **I didn't measure the stock of `.changes/`** (I only saw that the directory exists and has fragments), nor did I run it
    `pnpm release:conferir`.
12. **I didn't evaluate performance at all** — not the cost of listing large catalogs, nor the effect of
128 items per catalog on screen.
13. **I haven't read `docs/architecture/extensions-declarativas.architecture.json`**, which is the living map that
    DoD 13 cobra.
