# Investigation B — What will be impacted by the epic "admin panel + admin mode"

- **Worktree:** `/Users/rafaelmelgaco/wt/painel-admin`
- **Branch:** `feat/painel-de-administracao` · **SHA:** `b264bd2d65539cb415f09f1e64742cdea6eb719a`
- **`git status --porcelain`:** empty (clean tree) — measured at the beginning and end.
- **Important ruler:** `git log --oneline origin/main..HEAD | wc -l` → **0**.
This branch **does not have any commits of its own**: it is the top of `main`. Everything that
is described below is **production** status, not work in progress.

---

## 0. Corrections to the received starting point

### 0.1 The admin panel has 14 screens, not ~10

```console
$ ls app/admin/(protected)/
audit  cadastro  dashboard  google  inbox  incidents  layout.tsx  lgpd
marca  meta  page.tsx  platform-admins  tenants  usage  users
```

In addition to the 10 mentioned, there are **`inbox`**, **`meta`** (Meta App: secret key and
webhook verification token) and **`cadastro`** (who can create account in this
installation). The last three are exactly of the "installation configuration" type.
which today moves to `.env`" — in other words, **the panel that the epic wants to create now
began to exist**, without a name and without a declared doctrine.

### 0.2 "No one reaches the admin" — CONFIRMED, with one exception that the starting point did not have

```console
$ grep -rn 'href="/admin' app components lib --include='*.tsx' --include='*.ts'
app/admin/(protected)/tenants/_client.tsx:35
app/admin/(protected)/lgpd/requests/[id]/_client.tsx:265
app/admin/(protected)/audit/[entryId]/_client.tsx:105
app/admin/(protected)/incidents/[id]/_client.tsx:73
app/admin/(protected)/incidents/[id]/_client.tsx:91
app/admin/(protected)/tenants/[id]/layout.tsx:79
app/admin/(protected)/users/[id]/_client.tsx:102
app/admin/(protected)/users/[id]/_client.tsx:119
components/shell/TenantSwitcher.tsx:94          ← ÚNICA porta vinda do app do tenant
components/admin/lgpd/LgpdRiskBanner.tsx:46
```

```console
$ grep -n 'admin' lib/navigation/registry.ts ; echo exit=$?
exit=1
```

The door exists, but it is **one and hidden**: `components/shell/TenantSwitcher.tsx:94`,
item `"Gerenciar organizações"` within the organization selector dropdown,
condicionado a `user.is_platform_admin` (`TenantSwitcher.tsx:93`). E o seletor
integer only renders under `if (user.organizations.length <= 1 && !user.is_platform_admin) return null;`
(`TenantSwitcher.tsx:40`).

Consequences for the design:
1. The label lies about the destination — "Manage Organizations" leads to `/admin/tenants`,
a 14 screen, not to the panel.
2. In a self-host installation with **one** organization, the owner is platform admin (the
`install.sh` promotes him), so the switcher appears **just** because of him — a
tenant exchange component displayed to those who do not have a tenant to exchange.
3. The starting point ("the only `href="/admin"` comes from within the admin itself")
was wrong by one; the correction **doesn't** weaken the epic's thesis, it reinforces:
the only door that exists is accidental.

### 0.3 Extensions are NOT zero — they are in production at `main`

This is the correction with the biggest impact on the epic's cut. See §7.

---

## 1. Today's admin, inside

### 1.1 The two layout layers

`app/admin/layout.tsx:1-12` is **deliberately empty** (`return <>{children}</>`),
and the comment says why: `app/admin/forbidden` is the brother of the group `(protected)`
and you need to render **without** calling `requirePlatformAdmin`, otherwise the redirect of
denial falls into a loop.

`app/admin/(protected)/layout.tsx:6-20` is where the gate and shell live:

```tsx
const { user } = await requirePlatformAdmin();
const locale = (user.user_metadata?.locale as string | undefined) ?? null;
return (<IdiomaProvider locale={locale}><AdminShell userEmail={user.email ?? ""}>{children}</AdminShell></IdiomaProvider>);
```

The commentary on lines 8-14 records a fact that the epic will inherit:
**"a platform admin is the SAME account as the tenant owner (the install.sh
promotes the owner to platform admin)"**. There are not two users, there are two *modes* of
same person — which is exactly the premise of an "admin mode", not a
"admin login".

### 1.2 O gate exato — `lib/auth/requirePlatformAdmin.ts`

| Step | Line | What |
|---|---|---|
| 1 | `:37-42` | `supabase.auth.getUser()` (JWT validated on the server). No user → `redirect("/login?next=/admin")` |
| 2 | `:45-54` | `select` into `platform_admins` filtering `.is("revoked_at", null)`. No line → `redirect("/admin/forbidden")` |
| 3 | `:56-61` | If `paRow.mfa_required`, requires `mfa.getAuthenticatorAssuranceLevel().currentLevel === "aal2"`; otherwise → `redirect("/login/mfa?next=/admin")` |

Returns `{ user, platformAdmin: { user_id, scope, mfa_required } }`.
The field **`scope`** exists in the table and is read (`:47`, `:67`) but **nothing in the gate o
query** — no `if` over `scope` in the entire file. It is an axis of
authorization already modeled at the database and not exercised; if the new panel needs
"can change credentials" vs "only reads", `scope` is the place that already exists.

The header (`:14-17`) states that **the middleware already performs an early check via
RPC `fn_is_platform_admin`** and that this helper is authoritative validation. Two
layers, then: any new port to `/admin` passes through both.

Header detail that **diverges from current doctrine**: `:7` says
*"Enforce MFA AAL2 if `mfa_required` (default true for platform admins)"*. O
`CLAUDE.md` from the project says that `platform_admins.mfa_required` defaults to
**do not require**, and that `bootstrap-owner.ts` writes explicit `false`. It's prose
expired status within the guard itself — see §6.

### 1.3 Who is not a platform admin — `app/admin/forbidden/page.tsx`

Terminal screen, without the guard (`:11-14` explains that it is the destination itself
redirect). Resolves language directly from `user_metadata.locale` because it is outside the
`IdiomaProvider`. It offers two buttons: `/` and `/app` (`:34-39`).

The text (`:28-31`) states *"This area is restricted to platform administrators
**with active MFA**"* — the second half is false today: whoever arrives here arrived by
no line in `platform_admins` (`requirePlatformAdmin.ts:52-54`); who has
line but there is no `aal2` is sent to `/login/mfa`, never here. message that
describes the wrong cause.

### 1.4 Navigation INSIDE the admin — `components/admin/AdminSidebar.tsx`

It's a **proper, hard-coded list**: `const NAV_ITEMS: NavItem[]` in
`AdminSidebar.tsx:33-59`, 14 entries, each `{ href, label, icon }`. Without
`minRole`, no group, no description, no section — the structure is one-third that of the
tenant registration.

And the file **states the architectural decision** that the epic must face,
in three almost identical comments (`:43-46`, `:48-49`, `:52-54`, `:55-57`):

> `AdminSidebar.tsx:43-46` — "The branded screen door. It does NOT go into
> `lib/navigation/registry.ts`: that record describes tenant navigation
> (`app/app/**`) and the completeness test that the watchman sweeps only that root. O
> platform admin has its own navigation, and it's this list."

In other words: **the separation between the two records is intentional and is written**, and
was reaffirmed three times as installation setup screens were
being added (brand, google, meta, registration). The epic is not discovering
an oblivion; is proposing to revoke a recorded decision.

Sidebar footer (`:121-132`): link `"Voltar pra app"` → `/app`, plus the email address of the
user. **The return exists; the going, no.** Exact asymmetry of the epic's problem.

`components/admin/AdminShell.tsx` is the shell: `PlatformModeBanner` (fixed top),
`AdminSidebar`, mobile drawer via `Sheet` below `lg` (`:76-81`), header with
burger (`:86-98`), `TooltipProvider` at the root (`:71`, with a long comment
`:26-57` explaining which 4 screens were broken without it). The header `:97` writes
`"Admin Plataforma"` — the name the product already uses for the mode.

### 1.5 `NEXT_PUBLIC_ADMIN_URL` — **not** a subdomain, it’s the same host

```console
$ grep -rn 'ADMIN_URL' . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.next
proxy.ts:26   # points `NEXT_PUBLIC_ADMIN_URL` at the same host as the app and maps no `admin.`
.env.example:259   NEXT_PUBLIC_ADMIN_URL=http://localhost:3000
.env.hostgator.example:133   NEXT_PUBLIC_ADMIN_URL=https://crm.seudominio.com.br
docs/runbooks/cloudpanel.md:77   NEXT_PUBLIC_ADMIN_URL=https://cloud.seudominio.com.br
Dockerfile:28   ARG NEXT_PUBLIC_ADMIN_URL=https://placeholder.invalid
```

In every real installation the variable points to **the same host as the app** — the
`.env.hostgator.example` and `cloudpanel.md` use the CRM domain, not a
`admin.`. The comment at `proxy.ts:26` confirms that no `admin.` is mapped.
So **admin is not a separate app**: it is a route of the same Next, in the same
container, behind the same proxy. An "admin mode" does not need to cross origin,
cookie or domain.

⚠️ Note that `SUPABASE_DB_ADMIN_URL` is a **completely different** thing (connection
DDL of the kit, issue #192) and is watched by `tests/unit/env-ddl-app-outside.test.ts`
to **never** be named in app code — don't confuse the two when greasing.

---

## 2. The missing door — the navigation log

### 2.1 The form of an input

The record is `lib/navigation/catalog.ts` (707 lines, **49 destinations** — `grep -c 'href: "/app' lib/navigation/catalog.ts` → 49).
`lib/navigation/registry.ts` **does not declare anything**: import `NAV_CATALOG`, change the
icon name by component (`registry.ts:96-99`) and exposes three projections.

`NavMetadata` (`catalogo.ts:32-46`):

| Field | Mandatory | Meaning |
|---|---|---|
| `href` | sim | a rota |
| `label` | yes | the name in the menu |
| `description` | yes | hub card + searchable text in ⌘K; "Never empty" |
| `icon` | yes | map key `ICONS` of `registry.ts:54-92` |
| `group` | yes | one of 6 `NavGroupId` |
| `section` | only in groups with hub | grouping within the hub |
| `minRole` | no (missing = `viewer`) | tenant scale |
| `sidebar` | no (absent = only in the hub) | go up to the sidebar |
| `healthDot` | no | health point |

Grupos (`catalogo.ts:68-79`): `atendimento`, `crm` (hub `/app/crm`), `ia` (hub
`/app/ai`), `canais`, `analise` (hub `/app/analise`), `organizacao`
(hub `/app/settings`, and it is the **only group that is in the fixed footer** —
`GRUPO_NO_RODAPE`, `catalogo.ts:90`, with the measurement of 1019px×663px that motivated).

### 2.2 `minRole` is the tenant scale — and platform admin is BYPASS, not gate

```ts
// lib/navigation/interface.ts:42-48
export function canSee(d, platform: boolean, role: Role | null): boolean {
  return platform || (!!role && ROLE_RANK[role] >= ROLE_RANK[d.minRole ?? "viewer"]);
}
```

`ROLE_RANK` (`lib/auth/types.ts:24-30`): `viewer:1, agent:2, ai_operator:3, manager:4, admin:5`.

**The `platform` is an opening short circuit**: platform admin sees EVERYTHING,
regardless of `minRole`. There is nowhere in the record a form
to say **"only platform admin"** — the predicate is `platform || …`, never
`platform && …`, and there is no field `platformOnly` or equivalent:

```console
$ grep -n 'platform\|Platform' lib/navigation/catalog.ts ; echo exit=$?
exit=1
```

Zero occurrences in the entire catalogue. Confirmed in the 4 projection functions
(`permitidos`, `destinosDaInterface`, `sidebarGroups`, `hubSections`, `searchable`):
they all derive from `canSee`.

**Direct consequence for "admin mode":** an `{ href: "/admin", … }` entry
at `NAV_CATALOG` it would appear for **every viewer** of the installation. The link would not work
403 (layout gate redirects to `/admin/forbidden`), but navigation
would announce a door that almost no one can open — exactly what
`catalogo.ts:95-96` says that `minRole` exists to avoid: *"So navigation
never shows a link that dies at /403"*.

### 2.3 The repository ALREADY WROTE that this is a hole

`tests/unit/navigation-completeness.test.ts:43-44`, na `NAV_ALLOWLIST`:

```ts
"/app/settings/atualizacao":
  "porta é o rodapé de versão (VersionFooter), que aparece justamente quando há
   versão nova — melhor que um card fixo. Além disso é só do dono do servidor
   (is_platform_admin), papel que o registro não modela",
```

**"role that the registry does not model"** — the phrase is in the CI gate, written as
justification of an exception. And there is a **complete functional precedent** there:

- `app/app/settings/atualizacao/page.tsx:16` → `if (!user?.is_platform_admin) notFound();`
- its port is `components/shell/VersionFooter.tsx`, its own component in
sidebar footer, **outside** of the record.

In other words: when the product needed a platform-admin-only screen within the app
from the tenant, the solution was **screen out of registry + bespoke port + entry into
allowlist justified**. "Admin mode" is the second occurrence of the same class —
and the time to decide whether the record starts to model the role, or whether the pattern is
rethrow the exception.

### 2.4 An `/admin` entry in the registry would FAIL the CI today

It's not an opinion, it's the test case `navegacao-completude.test.ts:92-95`:

```ts
it("todo destino do registro aponta para uma tela que existe", () => {
  const mortos = NAV_DESTINATIONS.map((d) => d.href).filter((h) => !ROTAS.includes(h));
  expect(mortos, `Link morto no registro:\n  ${mortos.join("\n  ")}`).toEqual([]);
});
```

And `ROTAS` comes from `rotasNoDisco(BASE)` with `BASE = path.join(RAIZ, "app", "app")`
(`:23-24`, `:61`). `/admin` is **not** under `app/app/`, therefore it is not under `ROTAS`,
it would soon be reported as **"Dead link in registry"**. The scope is stated in the
file header (`:19-21`): *"SCOPE: `app/app/**` only — tenant navigation.
Platform admin (`app/admin/`), onboarding and public pages have
own navigation."*

**So the epic has to choose between three paths, and none of them are "just add
one line":**

1. **Enlarge record** — new field (`platformOnly`) + `canSee` now has a
delete branch + `rotasNoDisco` now scans `app/admin/` as well. Stir in
gate that protects 49 destinations and in the predicate that decides what **every** user sees.
2. **Bespoke gate**, in the pattern `VersionFooter` — own component, gate
`is_platform_admin`, record untouched. It is the existing precedent, and it is what
4 comments from `AdminSidebar.tsx` ask.
3. **Fix the existing door** — `TenantSwitcher.tsx:93-95`, currently labeled
"Manage Organizations" and pointing to a 14-inch screen.

Path 1 is the only one that makes `/admin` appear in **⌘K** (`searchable`,
`registry.ts:158-167`), which is where a layman looks for what he doesn't know where it is.
That's a real argument in its favor — and it's a gate cost that needs to be said.

---

## 3. The screen configuration precedent — the canonical standard

Two screens, **same pattern**, described by themselves as sisters
(`app/admin/(protected)/google/page.tsx:25-31`: *"It's the same argument as
/admin/marca, and this screen is its sister"*).

### 3.1 The seven pieces of the pattern

| # | Ask | `marca` | `google` |
|---|---|---|---|
| 1 | Screen `page.tsx`, `export const dynamic = "force-dynamic"` | `marca/page.tsx:15` | `google/page.tsx:11` |
| 2 | **Redundant local gate** `if (!usuario?.is_platform_admin) notFound()` | `marca/page.tsx:59` | `google/page.tsx:47` |
| 3 | Reading by **admin client** (table is server-side only) | `instalacao.ts:397` | `google/page.tsx:52-56` |
| 4 | Mutation by **server action**, not API route | `app/actions/settings/updateBranding.ts` | `app/actions/settings/updateGoogleOAuth.ts` |
| 5 | Mutation gate: `requirePlatformAdmin()` (not `loadAuthUser()+flag`) | `updateBranding.ts:80` | `updateGoogleOAuth.ts:68` |
| 6 | Process cache invalidation | `updateBranding.ts:121` | `updateGoogleOAuth.ts:105` |
| 7 | `audit()` with `actingAsPlatformAdmin: true` and `resourceId: null` | `updateBranding.ts:123-152` | `updateGoogleOAuth.ts:108+` |

### 3.2 The seven decisions that the epic inherits (each with the line that writes it)

**(a) `/admin` and not `/app/settings`, and the argument is the RESELLER.**
`updateBranding.ts:20-30`: *"In a reseller that hosts multiple companies, leaving the
admin of a tenant repainting everyone's login would be giving one customer control of the
facade of others."* Derivable rule: **object = installation → `/admin`; object =
organization → `/app/settings`.** (There are both: `/admin/marca` and
`/app/settings/marca`, catalog line 655.)

**(b) `notFound()` and not `redirect('/403')`.** `marca/page.tsx:46-50`: *"for whom
does not manage the installation, this screen is simply not part of the product — the
its existence is not his business."* Interacts with "admin mode": if the port
becomes visible in the tenant app, this argument falls.

**(c) The local gate is redundant ON PURPOSE.** `marca/page.tsx:52-55`: *"It stays
because the guarantee needs to be local: a layout can be moved, and the only rule
which does not depend on a neighbor is what the page itself applies."*

**(d) Server Action is NOT a route, and therefore the gate is `requirePlatformAdmin()`.**
It's the most important paragraph in the entire standard — `updateBranding.ts:45-62`:

> *"Server Action is NOT a route: it does not pass through `requireRole` (whose `mfaEmDivida` has
> a call site only, `lib/auth/require-role.ts`, which only serves `/api/v1`) and not
> goes through the layout of `/admin` — and there is no `middleware.ts` in this repo to
> cover the difference. A POST directly to the action, with a `aal1` session from a
> platform admin, enters: `is_platform_admin` responds 'this person HAS the role',
> which is a REGISTRATION policy, not a SESSION policy. And, unlike the brand by
> organization, here the database has NO way of closing the hole — the writing goes through
> `service_role`, and Postgres does not see the AAL of a GoTrue session."*

**Every new server action on the panel has this hole by construction.** Whoever uses it
`loadAuthUser()` + `is_platform_admin` reopens the hole already closed twice.

**(e) `upsert`, never `update`.** `updateBranding.ts:111-116`: *"a `update`
would match zero lines returning success — the screen would say 'saved' and nothing would be
recorded. This is the same failure mode that issue #144 measured in `organizations`."*

**(f) `audit()` without `organizationId` and with `resourceId: null`.**
`updateBranding.ts:126-139`: no org because *"the installation brand does not belong to
tenant none"*; `resourceId: null` because `api_audit_log.resource_id` is **uuid** and
the natural key `"1"` of the singleton would overflow `22P02` — silently, since
audit is fire-and-forget. There is test: `tests/unit/audit-resource-id-e-uuid.test.ts`,
whose docstring *"records that this class has already recurred three times"*.
The `metadata` takes **which fields changed, never the values** (`:144-151`).

**(g) Secret does not return to the screen.** `google/page.tsx:39-44`: reading requests
`client_id` is a **boolean** (`temSegredoSalvo`), never
`client_secret_encrypted`. *"Returning it to fill in the field would leak it every
render, for any XSS, for the RSC payload and for the browser cache."*
The cipher is `encryptWebhookSecret` (AES-GCM via `fn_encrypt_oauth`,
`updateGoogleOAuth.ts:82-90`), and **fail closed**: without the master key (GUC
`app.nuvemshop_oauth_key`) the action refuses with *"the secret was not written"* in
instead of recording in clear.

### 3.3 The STATE block — invariant 6 of the Living System

`app/admin/(protected)/marca/_state.tsx:3-25` defines what a screen
configuration must show in addition to the fields:

- **where each field came from** (`.env` or the screen — via `seeded_from_env`);
- the objective measure of the effect (here: AA contrast, with verdict);
- **what the system adjusted on its own**, and why;
- **if the configuration has STOPPED being applied** (`fallback_at` + `fallback_reason`,
  alarm that comes on during the render path and **goes off by itself** — `instalacao.ts:467-481`).

And it explicitly separates **what is IN THE FIELD** (live) from **what is RECORDED**
(`_estado.tsx:18-24`): *"a block that mixes the two readings is how to teach
someone not to trust the screen"*.

`/admin/google` does the same in miniature: `atualizadoEm` + the origin of what is in
force, because *"whoever has the pair at `.env` and opens this empty screen concludes that there is no
nothing configured — and the precedence (database first) becomes invisible"*
(`google/page.tsx:62-65`).

### 3.4 Precedence: database > `.env`, and `.env` is NOT deleted

`lib/branding/installation.ts:13-21` — the paragraph the entire epic needs
respeitar:

> *"The kit's `agent.sh`, if the update fails, only reverts the IMAGE (`APP_IMAGE`) —
> not the schema, not the `git checkout`. And `update.sh` applies the baseline BEFORE
> pull the image. In other words: the rollback puts OLD CODE on NEW DATABASE for
> construction. Old code does not know this table; if the brand only existed here,
> she would DISAPPEAR in the middle of a rollback — the worst possible moment for the customer
> discover yet another problem. With the `.env` intact, the brand degrades to the value
> installation and the screen remains the customer's."*

The mechanism that makes the two coexist is the column **`seeded_from_env`**
(`instalacao.ts:169-196`): `.env` sowing only runs when the line is still
copy of it; human writing writes `seeded_from_env: false` and **locks the promotion
forever** — *"even when the person deleted the three fields on purpose
to return to the product default"*.

⚠️ **And `.env` is NOT rewritten by the app.** The contract is: `.env` is **seed and floor
rollback**; the app **only reads** it. Neither action writes to the file.

### 3.5 New column is ALL OR NOTHING — `42703` drops entire row

`instalacao.ts:87-101`:

> *"New code over old schema … makes PostgREST return `42703` for the line
> entire — not a row with a missing column. `lerLinha` treats this as 'the
> database didn't speak' and the resolver falls to `.env`… In other words: whoever didn't apply to 0158
> lose the DATABASE brand, not just the logo, until applied."*

If the new panel puts N configurations in the same singleton table, **one column
unapplied new one drops the N**. This is a strong argument in favor of a table
key→value, or from a table per domain, rather than a fat singleton.

### 3.6 The resolver NEVER throws

`instalacao.ts:321-331` and `saida.ts:31-43`. `marcaDaInstalacao()` is called
`app/layout.tsx`, *"which wraps the entire product — an exception here is 500 in
all screens, including the screen where someone would fix what was broken"*.
Any configuration readers that the new panel puts in the render path
inherits this obligation.

### 3.7 The cache: `globalThis`, not module `let` — and why measured

`instalacao.ts:233-277`. The memo lives at `globalThis.__memoDaMarcaDaInstalacao`
because **the same module is instantiated TWICE in the same process**: measured in
`next build` (Next 16.3, Turbopack), `206/206` `route.js` carregam
`chunks/[turbopack]_runtime.js` e `98/98` `page.js` carregam
`chunks/ssr/[turbopack]_runtime.js`, each with its `moduleCache` and **zero
registration at `globalThis`**.

Real effect, with control: `invalidarMarcaDaInstalacao()` call
`app/api/v1/marca/logo/route.ts` **cleared a memo that no screen read** — the changed
logo only appeared when the 30s TTL expired, behind a green toast. The
The same function called from the server action always worked, because the action compiles in
PAGES runtime. **The variable was the runtime.**

There is also a generation counter (`__geracaoDaMarcaDaInstalacao`,
`instalacao.ts:280-307`, `:337-370`) against *lost update*: an in-flight reading before
from writing it would come back with the pre-written line and reinstall it for a whole TTL —
**measured in the CI trace on 2026-08-20**, 19.6s after POST 200 the screen still
denied the logo. And `"erro"` is **out** of the memo (`:354-369`), otherwise a failure of
reading becomes fact for 30s.

**Rule that the new panel inherits:** all cached configuration needs
(1) memo at `globalThis`, (2) generation counter, (3) short TTL for what the
invalidation does not reach, (4) fails outside of memo. Four pieces, not one.

---

## 4. The three processes — and how (or if) a change achieves them

### 4.1 Confirmed: `app`, `worker`, `scheduler`, all with published image

| Service | Line | `image:` | `pull_policy:` | `env_file` | `mem_limit` |
|---|---|---|---|---|---|
| `app` | `docker-compose.prod.yml:14` | `${APP_IMAGE:-ghcr.io/melgarafael/deskcommcrm:stable}` (`:35`) | `${APP_PULL_POLICY:-always}` (`:36`) | `.env` (`:38`) | 768m |
| `worker` | `:58` | `${WORKER_IMAGE:-ghcr.io/melgarafael/deskcomm-worker:stable}` (`:92`) | `always` (`:93`) | `.env` (`:98`) | 512m |
| `scheduler` | `:203` | `${SCHEDULER_IMAGE:-ghcr.io/melgarafael/deskcomm-scheduler:stable}` (`:213`) | `always` (`:214`) | — (`INTERNAL_SECRET` via `environment:`) | — |

`worker` keeps `build:` **next to** the image (`:94-97`), and the comment
`:58-68` explains: with both present, Compose uses the image when it exists and
builds when not — additive change, registry down falls into behavior
old.

### 4.2 `worker` DOES NOT see the invalidation of `app` — the exact line

`lib/branding/installation.ts:45-52`:

> *"── `worker` is a SECOND process and never sees invalidation ──
> `Dockerfile.worker` creates its own process. It doesn't render mark today —
> measured: none of `lib/branding`'s 8 call sites are at `workers/`. When
> render (e-mail, PDF), the rule is to READ FROM THE DATABASE WHEN SENDING, without memo: a send is
> rare compared to a render, the cost of a read is irrelevant there, and a memo
> that process would deliver the old brand for up to an entire TTL without anyone having
> how to understand."*

⚠️ **The measurement of this paragraph WON.** The worker already renders the mark:

```console
$ grep -rn "lib/branding" workers/
workers/lgpd-export-worker.ts:57:import { marcaDaSaida } from "@/lib/branding/exit";
```

And `marcaDaSaida` calls `marcaDaInstalacao()` (`lib/branding/exit.ts:52`, `:184`) —
which is the function WITH a `globalThis` memo and a TTL of 30s. In other words: the case that the
commentary predicted how the future came, and the rule it prescribed ("read from the database
upon sending, without memo") **was not applied**. The worker's LGPD PDF may come out with the
mark up to 30s ago. Small impact (30s), but it's the **mechanism** that matters:
There is nothing to alert you when a second process starts reading cached config.

### 4.3 The four mechanisms that exist — and which one is valid for what

**(1) `.env` — achieves all three, and is the ONLY one who achieves all three.**
Measured and written in `lib/installation/environment.ts:10-16`:

> *"⚠️ Undoes a premise written in the code: `app/api/v1/ai/providers/route.ts`
> states that 'the web server does not see the worker's env' and therefore never shows it
> the source `variavel_de_ambiente`. Measured: `docker-compose.prod.yml` gives
> `env_file: .env` to the service `app` (line 34) AND to `worker` (line 71) — the SAME
> file."*

Custo: changes to `.env` are only valid **after recreating the container**. It's exactly the
SSH that epic wants to eliminate.

**(2) Reading the database EVERY USE — this is what the AI worker already does, and it works.**
`lib/agent-engine/edge/llm/credentials.ts:15-16`:

> *"The config is read from the DB EVERY call (`resolveOrgLlmConfig`) — change
> modelo/provider/teto is UPDATE in the config, without restart or deploy."*

A credencial BYOK vive em `ai_provider_credentials` (AES-256-GCM, colunas
`api_key_encrypted`/`api_key_iv`/`api_key_tag`), os knobs em
`organizations.settings->'llm'`, the ceiling at `ai_budgets` — all in a round-trip with
`left join` (`:9-13`). **No BYOK key, fallback is the platform key
`.env`** (`:5-6`) — and then (1) goes back into effect.

**This is the drawing answer to the epic's question:** the mechanism by which the
worker knows is **not to cache**. There is no push, there is no invalidation
cross-process, there is no signal. Anyone who needs to see a change immediately reads from the database on
instant of use.

**(3) `event_log` — exists, but is CLOSED for configuration.**
`lib/branding/installation.ts:54-61` and `app/actions/settings/updateBranding.ts:64-71`
say the same thing, with the same measurement:

> *"`lib/event-log/register-handlers.ts` registers 12 handlers and none would cover a
> type `platform_branding.*`. The drain leaves event without handler UNTOUCHED, so the
> linha would be born `pending` forever in every clone — event without consumer is the
> anti-pattern nº 3 do CLAUDE.md."*

(`grep -c register lib/event-log/register-handlers.ts` → 19 occurrences today; the
number "12" of the prose is an affirmation of a state that may have won — the argument does not
it depends on him.)

Using `event_log` to propagate config to the worker **would require registering a handler
new**, which is possible — but it means creating a path that does not exist today, and the
CLAUDE.md prohibits the middle ground (issue without consumer).

**(4) TTL — the floor, which invalidation does not reach.**
`instalacao.ts:223-229`, 30s, justified by *"direct editing in the database (`psql`), and
a second replica on the day it exists"*.

### 4.4 What this means for the dashboard

Operational summary, by configuration type:

| If the panel changes… | `app` sees | `worker` sees | `scheduler` sees |
|---|---|---|---|
| a table read with each use (default `resolveOrgLlmConfig`) | on time | **on time** | n/a (only hits the app via HTTP) |
| a table with memo `globalThis` + TTL (default `marcaDaInstalacao`) | on time (invalidation) | **up to 30s later** | n/a |
| o `.env` | only after recreating the container | only after recreating the container | only after recreating |

`scheduler` is the easy case: it **doesn't run product code** — triggers crons
over HTTP against `app` with `INTERNAL_SECRET` (`docker-compose.prod.yml:203-262`).
Configuration reaches cron because it reaches `app`.

**Drawing conclusion (the most important in the section):** there is no
notification channel between processes, and the repo doctrine pushes against creating a
(`event_log` without consumer is anti-pattern). The path that the product has already validated is
**reading at the point of use, without caching**, and only caching where the invalidation reaches the
reader. A panel that puts the facility's AI credentials into the database must follow
`resolveOrgLlmConfig`, **no** `marcaDaInstalacao`.

---

## 5. The self-host kit — how the new configuration reaches those who have already installed it

### 5.1 The law

`docs/doctrine/packaging.md:207-222` (invariant 6):

> *"New variable is born **optional, with default that preserves the behavior
> previous**; if it needs to exist, `update.sh` adds it, not the
> user."*

And `:350-368` (Backward Compatibility) lists what a bump **cannot** require:
*"edit `.env`, compose or any file by hand"*, *"so the operator knows what
is an image, a tag or a registry"*. Closes with: *"Change that does not fit into these
rules do not apply: it becomes an issue with a migration plan."*

### 5.2 How `update.sh` actually adds a key — two living examples

The helper is `set_env_var` (`hostgator-setup-kit/_common.sh:792-802`): filters the line
old one with `grep -vE "^${key}="`, append the new one, `chmod 600`, `mv`. O
comment `:783-791` explains why it exists: *"`export APP_IMAGE=…` is worth it
while the script runs... a `docker compose up -d` run by hand by the owner weeks
then I would go back to the `APP_IMAGE` recorded in the install and Undo the update"*.

Two "new key arrives alone" patterns, both called by `update.sh`:

- **`completar_segredos_da_voz`** (`_common.sh:762-781`, called at `update.sh:283`)
  — for each missing key, generate and write. Note the discipline: *"`^CHAVE=` home
  including the line with an empty value — which is presence, not a gap. Only the ABSENCE of
  line is filled."* And exits early if `.env` is not writable (`:766`).
- **`ensure_encryption_key`** (`_common.sh:1019-1038`, called at `update.sh:392`)
  — generates `openssl rand -hex 32`, writes to `.env` **and sows in the database**
  (`private.app_secrets`), because *"Supabase does not allow configuring the key via
  database parameter"*. It is the cipher master key that `/admin/google` uses.

**Therefore: the epic has the path ready.** New configuration that requires
secret in `.env` is added to `update.sh` with a helper like these. What does he
What you **can't do is ask the operator to edit.

### 5.3 What `update.sh` does with the existing `.env`

It **preserves and completes**, never bulk overwrites. Measured writings:

- `gravar_imagens .env "$VERSAO_ALVO"` (`update.sh:275`) — pin the **three** images.
Comment `:263-268` records the defect this fixed: *"`update.sh`
old one only records `APP_IMAGE`, and the worker follows a mobile channel."*
- `completar_segredos_da_voz .env` (`:283`) and `ensure_encryption_key .env` (`:392`).
- Re-apply `supabase/baseline.sql` **before** pulling the image (`:189-213`),
without `ON_ERROR_STOP`, via `url_do_schema` (`SUPABASE_DB_ADMIN_URL` when applicable).

### 5.4 The `agent.sh` rollback — what rolls back and what DOESN'T roll back

`hostgator-setup-kit/agent.sh:286-328`. When `update.sh` leaves ≠ 0 (and ≠ the code
refusal):

**Reverts:** the **images of the three services** (`app`, `worker`, `scheduler`), via
`dc up -d` with `*_IMAGE=<ID local anterior>` and `*_PULL_POLICY=missing`, and then
**persists on `.env`** with `set_env_var` (`:316-325`). Comment `:312-315` says
why persist: *"`update.sh` has already recorded the NEW (broken) images on `.env`
before the pull. Without rewriting here, the next `up -d` — the client's, weeks
then — it would bring the broken app back and silently undo the rollback."*

Worker and scheduler only return if `.env` already had `WORKER_IMAGE`/`SCHEDULER_IMAGE`
(`:246-251`), with a concrete reason: in a legacy installation the ID would be from
`alpine:3.20` of the old scheduler, and pinning that would leave *"the 16 crons stopping,
in silence, recorded on `.env`"*.

**DOES NOT revert:** the **schema** (no `down`, no `psql` back), the
**`git checkout`** of the tree, and **no data**. Confirmed by reading the entire block
`:286-328`: the only writings are `set_env_var` on the six image keys.

### 5.5 The consequence for "the panel is the source of truth"

Rollback puts **old code on new database, by construction** — that's the phrase
`lib/branding/installation.ts:13-21`, and she is the reason why the brand continues
being written in `.env` as **floor**.

Translated into epic, in three rules:

1. **Configuration that lives only in the database disappears in a rollback.** The old code
does not know the new table; PostgREST returns `42703` or `42P01`, and the reader
(if written well) falls into the bottom layer. If there is no bottom layer, the
value disappears.
2. **The `.env` is the floor, and the product reads from it — but does not write to it.** None of the
two measured actions write to the file; the column `seeded_from_env` is what
prevents `.env` from undoing the human choice in the next render
(`instalacao.ts:169-196`).
3. **New column in a singleton table is all-or-nothing** (`instalacao.ts:87-101`):
an unapplied column drops the reading of the entire row. Concrete argument
versus stacking N configurations into the same singleton.

⚠️ There is an **asymmetry** that the epic needs to decide: `platform_branding` has the
`.env` as floor; `platform_google_oauth` **also** (the screen shows
`configuracaoDoAmbiente()` — `google/page.tsx:62-65`). If the new panel adopts
settings **without** corresponding at `.env`, it breaks the rollback floor by
first time, and this needs to be a written decision, not a forgetfulness.

### 5.6 The fragment in `.changes/`

DoD 17 from `CLAUDE.md`: PR that changes behavior visible to those who operate a VPS brings
your fragment at `.changes/`, declaring the **effect on the operator**
(`nada_mudou` / `capacidade_nova` / `exige_acao`). A panel that replaces SSH is
`capacidade_nova` by definition. Check with `pnpm release:conferir`.

---

## 6. Audit and screen security

### 6.1 How admin mutations are audited today

Via `audit()` from `lib/audit`, with three platform context-specific tags
(measured in `updateBranding.ts:123-152`, and identical in `updateGoogleOAuth.ts:108+`):

- `actingAsPlatformAdmin: true` — the column that separates platform action from tenant action;
- **without `organizationId`** — *"the installation brand does not belong to any tenant.
Stamping the caller's active organization would make the audit suggest that the
change was for that client, when it affects everyone"*;
- `resourceId: null` — because `api_audit_log.resource_id` is **uuid** and the key is `"1"`
from singleton bursts `22P02` **silent** (audit is fire-and-forget). Saved
  by `tests/unit/audit-resource-id-e-uuid.test.ts`, whose docstring records
**three recurrences**.

The `metadata` takes `fields_changed` (the KEYS) and booleans of "has it been defined?" —
**never the values** (`:144-151`): *"The brand hex is identity, and the audit is
read by whoever operates the platform."* For a credentials panel this is no longer
aesthetic care and becomes a requirement: `metadata` with the value of an API key to
clear writes to a 5-year append-only table.

The consumer is real: `/admin/audit` (+ `app/api/v1/admin/audit`). The `CLAUDE.md`
remember that the table is append-only **by schema** (no role has a GRANT of
UPDATE/DELETE, nor `service_role`) — with the exception of `TRUNCATE`.

### 6.2 MFA: the two questions, and where each is asked

`lib/auth/mfa-policy.ts` responds **"do I need to REGISTER?"** — `exigeCadastroDeMfa`
(`:67-71`): `isPlatformAdmin && plataformaExige === true`, **or**
`role === "admin" && empresaExige`. The two origins **add together, never cancel each other out**
(`:61-65`). The default for both is **not require** (`:76-80`).

`mfaEmDivida()` (`lib/auth/server.ts:378`) responds **"do I need to PROVE it now?"** — and
`politica-mfa.ts:26-31` insists that she **doesn't** consult the policy: *"those who HAVE
registered factor needs to prove. This does NOT depend on the policy… with the registration
optional, this would have turned into a hole: whoever activated the verification willingly
would have the factor ignored in the session."*

⚠️ And there is a fixed decorative control that is worth a warning to the epic
(`politica-mfa.ts:33-37`): *"`platform_admins.mfa_required` ALREADY EXISTED AND NEVER WAS
READ. The column is in the schema, it appears on the platform admin screen with a badge
yes/no, and the gate ignored it... the operator could deselect it and nothing would change."*

### 6.3 The THREE different gates in effect in the admin — measured

| Path | Gate | `scope` | AAL |
|---|---|---|---|
| **Pages** `/admin/**` | `requirePlatformAdmin()` (`lib/auth/requirePlatformAdmin.ts`) | read, **never checked** | `aal2` **if** `mfa_required` |
| Installation **Server actions** | `requirePlatformAdmin()` (`updateBranding.ts:80`, `updateGoogleOAuth.ts:68`) | ditto | ditto |
| **Routes** `/api/v1/**` | `requireRole()` → `mfaEmDivida()` (`lib/auth/require-role.ts:115`) | n/a | verifies who HAS a factor |
| **Extension routes** | `requireExtensionPlatformFor()` (`lib/extensions/http.ts:41-93`) | **`scope !== "full"` → 403** | `(mfa_required && aal≠aal2) \|\| mfaEmDivida()` |

**`lib/extensions/http.ts:80` is the strictest gate in the repo** and is the only one that
combines the two questions:

```ts
if ((platform.mfa_required && (await sessionAal()) !== "aal2") || (await mfaEmDivida())) {
```

He is also the only one who exercises `scope` (`:70`) and who refuses **support sessions**
(`:43`, `!user.is_platform_admin || user.support`). Being the newest gate in the
repo, is the natural candidate for **new panel default** — and the fact that it exists
and the others not using it is, in itself, a find: there are four platform gates with
rigores diferentes.

### 6.4 Changing the facility's AI key should require what?

There is a precedent **from the same day**: commit `28a3e4c43` *"feat(EPIC-13): key
editable and refusal of DELETE that teaches you to repost"* (merge `d73c32cc4`), which created
`PATCH /api/v1/ai/credentials/:id` to rotate the key **in place**, reusing the
AES-GCM encryption from `guardarCredencial` — *"nothing clear, nothing logged"*, response
leaving **safe view**. But this is the key **BYOK of the organization**
(`ai_provider_credentials`), not the installation one.

Today's installation is `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` /
`OPENROUTER_API_KEY` / `AI_GATEWAY_API_KEY` no `.env`
(`lib/installation/environment.ts:51-59`, `lib/env.ts:178-200`), read as **fallback**
by `resolveOrgLlmConfig` (`credentials.ts:5-6`, `:94-96`) and **directly from
`process.env`** by the media worker (`workers/media-derive-worker.ts:118-125`).
**There is no table `platform_ai_credentials`** — the panel would have to create it.

Putting together what the repo has already decided, the minimum gate to change the AI key of the
installation is:

1. **`requirePlatformAdmin()`** — never `loadAuthUser()` + the flag
(`updateBranding.ts:45-62`: without this, a direct POST in the action with session `aal1`
enters, and the database cannot close the hole because the writing goes through `service_role`).
2. **`scope === "full"`**, in the pattern of `lib/extensions/http.ts:70` — the axis exists
at the database and only one call site uses it.
3. **`aal2` in session**, in the pattern of `lib/extensions/http.ts:80` — both
combined conditions, not one. Changing the installation's AI key is repointing the
LLM spend from **all tenants**; is an action with a greater radius than installing a
extension, which already requires this.
4. **Cipher at rest** in the pattern of `client_secret` of Google
(`encryptWebhookSecret`/AES-GCM), **failing closed** when master key
does not exist (`updateGoogleOAuth.ts:82-90`) — never record in clear.
5. **The value NEVER returns to the screen** — just a boolean `temChaveSalva` and the
   `updated_at` (`google/page.tsx:39-44`).
6. **`audit()` with `metadata` without the value** — only `fields_changed` and booleans
   (`updateBranding.ts:144-151`).
7. **Reading at the point of use, without memo**, for `worker` to see
(`credentials.ts:15-16`) — and `.env` maintained as a rollback floor (§5.5).

### 6.5 ⚠️ The "there is no `middleware.ts` in this repo" is false — it's called `proxy.ts`

`app/actions/settings/updateBranding.ts:49-50` states: *"and does not exist
`middleware.ts` in this repo to cover the difference"*. Measured:

```console
$ ls middleware.ts proxy.ts
ls: middleware.ts: No such file or directory
proxy.ts
```

The sentence is right **because of the file name** and wrong **because of the mechanism**. The Next 16
renamed `middleware.ts` → `proxy.ts`, and the file exists in the root, export
`proxy(request)` and a `config.matcher` that covers **all paths** except
static assets (`proxy.ts:124-129`). And he **already gates `/admin`**:

```ts
// proxy.ts:111-118
if (isAdminSurface && pathname.startsWith("/admin") && pathname !== "/admin/forbidden") {
  const { data: isAdmin, error } = await supabase.rpc("fn_is_platform_admin");
  if (error || !isAdmin) {
    return NextResponse.redirect(new URL("/admin/forbidden", request.url));
  }
}
```

What does this change, and what does NOT change, for `updateBranding.ts`'s argument:

- **DOES NOT change the conclusion.** The middleware checks `fn_is_platform_admin`
(it's REGISTRATION), and **nothing** about AAL. The hole that `requirePlatformAdmin()` in
action closes — *"a POST directly to the action, with a session `aal1` from a platform
admin, enter"* — it's still real, because `proxy.ts` doesn't look at AAL.
- **Changes the premise, and the premise matters to the epic.** A server action
rendered in `/admin/**` **goes** through the matcher (the POST goes to the URL itself
page) and you already have the paper check. A server action rendered in
`/app/**` — which is what an "admin mode" within the tenant app would produce —
**doesn't** have any. Whoever draws the panel with the same argument written on the
action will measure against the wrong ruler.
- **And confirm §1.5 by code**, `proxy.ts:25-28`: *"the admin surface is reached
  by PATH (`/admin/*`) — the self-host kit points `NEXT_PUBLIC_ADMIN_URL` at the
  same host as the app and maps no `admin.` sub-domain. The host-based branch below
  stays a NOOP today and only exists as documentation of the intended deploy
topology."* The branch `host.startsWith("admin.")` (`:29-30`) exists and is **NOOP today**.

This is a case of **defeated state prose within a security argument** —
the class that `CLAUDE.md` orders to change by command. The command is `ls` above.

---

## 7. Extensions — the epic's scope CHANGES

### 7.1 The measurement that corrects the starting point

The starting point said "zero in lib/app/components". **Measured in this worktree, in
SHA `b264bd2d6`, which is the top of `main`:**

```console
$ git ls-tree -r --name-only main | grep -i exten | head -20
app/api/v1/extensions/[id]/configuration/route.ts
app/api/v1/extensions/[id]/open/route.ts
app/api/v1/extensions/[id]/remove/route.ts
app/api/v1/extensions/[id]/revert/route.ts
app/api/v1/extensions/[id]/route.ts
app/api/v1/extensions/catalogs/route.ts
app/api/v1/extensions/install/route.ts
app/api/v1/extensions/operations/[id]/cancel/route.ts
app/api/v1/extensions/operations/[id]/route.ts
app/api/v1/extensions/route.ts
app/app/extensions/[id]/page.tsx
app/app/extensions/page.tsx
components/extensions/ExtensionCatalog.tsx
components/extensions/ExtensionGuide.tsx
components/extensions/ExtensionOperations.tsx
components/extensions/ExtensionsManager.tsx
components/extensions/InstalledExtensionCard.tsx
…
$ ls lib/extensions/
context-routes.test.ts  download.ts  errors.ts  erros-do-banco.ts  http.ts
instalada.ts  manifest.ts  requests.ts  service.ts  strict-json.ts
versao.ts  view.ts  vocabulario.ts   (+ 9 arquivos de teste)
```

**Extensions are in production at `main`.** Not spec, not prototype: 10 routes
API, 2 screens, 5 components, 13 `lib` modules, migration applied.

### 7.2 What is committed, and when

| Artefato | Caminho | Commit |
|---|---|---|
| Migration | `supabase/migrations/20260917120000_0271_extensoes_declarativas.sql` | `1e6d4f381`, **2026-09-17** |
| Spec | `docs/specs/extensions-declarativas-v1.md` | na `main` |
| Architecture | `docs/architecture/extensions-declarativas.architecture.json` | at `main` |
| Pesquisa (11 arquivos, ~174 KB) | `docs/research/extensoes/01-…` a `10-…` + `README.md` | `f65d04667`, `e24a2b94e`, `cb72a9f2c`, `213dee0d4`, `0e97e2d79` |

⚠️ **There is already a `02-o-que-sera-impactado.md` in `docs/research/extensions/`** — a
same number as this investigation. Extensions Epic used exactly this
method; It's worth reading before redoing the work.

### 7.3 Five new tables (migration 0271)

`extension_catalogs`, `extension_artifacts`, `extension_installations`,
`organization_extensions`, `extension_operations` — all with
`enable row level security` (`:100-104`). Design declared in the header (`:1-6`):

> *"Local declarative documents; no package execution or dynamic DDL. A
> publishing authority is a receipt `preparing`, without TTL. …update, undo
> the last swap and remove: artifact pointer with ONE step history... and
> logical removal (no lines are deleted)."*

Note that it is **a document catalog**, with a limit of 64 KiB per artifact
(`byte_length between 1 and 65536`), not a marketplace for executable code.
`organization_extensions` is the tenant-aware table (`organization_id … on delete
cascade`, `:37`).

### 7.4 What does this change in the outline of the epic — three things

**(a) Extensions are NOT in the admin panel — they are in the tenant app.**
`app/app/extensions/page.tsx` usa `requireAuth()` + `resolveActiveOrg()` (`:11-13`),
**no** platform gate. And she's at `NAV_CATALOG`:

```
catalogo.ts:697-702
  href: "/app/extensions", label: "Extensões",
  group: "organizacao", section: "Sua empresa"   ← SEM minRole (= viewer)
```

The person who **administers** the catalog (admit, install, remove) is platform admin,
behind `requireExtensionPlatformFor` on ROUTES (`lib/extensions/http.ts:41-93`).
In other words: the screen belongs to the tenant, the power belongs to the platform, and the separation is made **in
API**, not navigation.

**This is the opposite drawing to that of `/admin/marca`** — who placed the screen at `/admin` with the
dealer's argument. Two different answers to the same question,
living in the same `main`. The epic **has to reconcile this**, because a panel
installation administration that ignores `/app/extensions` leaves the
"facility administration" in two places.

**(b) The strictest gate in the repo is already written** — `lib/extensions/http.ts:70,80`
(`scope === "full"` + double AAL + support session decline). See §6.3.

**(c) The epic inherited a vocabulary.** `lib/extensions/vocabulary.ts` and the spec
they talk about "available packages" / "guides", not "plugins" or "marketplace". One
panel that introduces "extensions" with another meaning collides with what exists.

### 7.5 The requested full scan

```console
$ grep -ril "extens|plugin|marketplace|manifest" lib app components hooks workers
```
→ 40 files, of which the extension-relevant ones are the 13 from `lib/extensions/`,
the 10 `app/api/v1/extensions/` routes, the 2 screens and the 5 components. The rest
are legitimate homonyms: `app/manifest.ts` (PWA), `lib/branding/logo.ts`,
`lib/ai/skills/package.ts` (o marketplace **de skills de IA**, migrations
`0068_skills_marketplace` e `0069_seed_platform_skills`), `lib/agent-engine/agent/skills.ts`.

```console
$ grep -ril "extens|plugin|marketplace" supabase/migrations supabase/*.sql
supabase/migrations/20260917120000_0271_extensoes_declarativas.sql   ← o alvo
supabase/migrations/20260724120000_0068_skills_marketplace.sql        ← outro domínio
supabase/migrations/20260724130000_0069_seed_platform_skills.sql      ← outro domínio
supabase/baseline.sql                                                  ← apêndice
supabase/migrations/MANIFEST.md
(+ 5 falsos positivos por "manifest"/"extension" em texto)
```

⚠️ **There is a SECOND "marketplace" in the product** — that of *AI skills*
(`0068_skills_marketplace`, `lib/ai/skills/`). It is previous and has no relation to
`lib/extensions/`. Any conversation about "marketplace" in the epic needs to say
which of the two it is.

---

## What I DIDN'T measure

1. **I haven't run any tests.** Nothing here is "CI pass/fail" observed — the
statements about `tests/unit/navigation-completeness.test.ts` (§2.4) are reading the
test code, not execution. An entry `/admin` in the catalog was **not
   added or run** to observe the red result.
2. **I didn't open any screens.** Zero visual evidence, zero Playwright. Everything is reading
static. `CLAUDE.md`'s DoD 12 was not exercised.
3. **I did not measure the database.** None `psql`: I did not check grants for `platform_branding`,
`platform_google_oauth` or the 5 extension tables, nor the RLS policies.
What I say about "RLS on, zero policies, grants revoked" is **a quote from
comments** from `updateBranding.ts:36-38` and `google/page.tsx:50-52`, not measurement.
4. **I didn't read `lib/auth/server.ts` in its entirety** — just the call sites for `mfaEmDivida` and
`sessionAal`. The implementation of `mfaEmDivida()` (`:378`) was not read line by line
line; her description comes from `politica-mfa.ts`'s docstring.
5. **I didn't read `install.sh`** (2228 lines) or `comecar.sh`. Just `update.sh`
(403), `agent.sh` (337) and the excerpts cited from `_common.sh` (1038). THE
statement "`install.sh` promotes the owner to platform admin" is a **quote** from
`app/admin/(protected)/layout.tsx:11-13` and `politica-mfa.ts:7-9`, not measurement
in the script.
6. **I haven't read the extension spec** (`docs/specs/extensions-declarativas-v1.md`) nor
`docs/research/extensions/`'s 11 files — I only confirmed that they exist, with
path and commit. What I say about the drawing comes from the header of migration 0271 and the
   `lib/extensions/http.ts`.
7. **I did not measure the number of `event_log` handlers accurately.** `grep -c register`
gave 19 occurrences of the token, which is **not** the number of registered handlers; the
repo prose says 12. I did not reconcile — and the argument in §4.3(3) does not depend on it.
8. **I did not investigate `app/admin/(protected)/inbox`, `meta` and `cadastro` from the inside.**
I just noted that they exist and that `AdminSidebar` lists them with the same comment
"It's INSTALLATION configuration".
9. **I MEASURED the middleware** (see §6.5) — but I didn't test its behavior
against a server action POST; the analysis of §6.5 is a reading of `matcher` and
body of `proxy.ts`, not an observed request.
10. **I didn't compare it to the other ~90 worktrees.** Everything here is the SHA `b264bd2d6`.
If another session has admin panel work in progress, I haven't seen it.
