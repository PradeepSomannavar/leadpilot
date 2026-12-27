# Grouped navigation — design

> Date: 2026-08-03 · Branch: `feat/navegacao-agrupada` (base `origin/main` @ `5a8f4a7`)
> Source: The user discovered by chance that "Funnels" existed, buried in Settings.

---

## 1. The problem, measured

The system has **~30 navigable screens**. The sidebar shows 17, in a flat list with no hierarchy. The rest are spread across **three navigation systems that don't talk to each other**:

| Surface | Archive | Screens | Defect |
|---|---|---|---|
| Sidebar | `components/shell/Sidebar.tsx` → `NAV_ITEMS` | 17 | flat list: "AI Memory" has the same visual weight as "Inbox" |
| Settings Hub | `app/app/settings/page.tsx` → `LINKS` | 9 | mixes personal account (Profile, Security) with business design (**Funnels**) |
| AI tabs | `app/app/ai/_components/AiSectionTabs.tsx` → `TABS` | 6 | only render inside `/app/ai/*` — invisible to anyone who isn't there |

The three lists are **handwritten, in separate files, with no common font**. Consequences verified in code:

- **`/app/ai/knowledge/sources`** — the RAG knowledge base, the heart of the agents — only exists as a tab within AI Agents. It's not in the sidebar or in the hub.
- **`/app/ai/credentials`**, **`/app/ai/usage`**, **`/app/ai/cases`**, **`/app/ai/inbox`** — same condition.
- **`/app/integrations/nuvemshop`** — **zero links in entire app**. You can only get there by typing the URL.
- **`/app/audit`** — only accessible via a card in Settings.
- **The top ⌘K search does nothing.** `components/shell/SearchTrigger.tsx:9` is a `console.info` with the comment `"UI not yet implemented"`. The only escape hatch to discovery is an empty promise.

The AI area alone has **11 screens** split between sidebar (6) and tabs (6), with an overlay and **nowhere to show all 11 together**.

---

## 2. Root cause

`CLAUDE.md` already has the Living System Checklist in the Definition of Done, and it asks **"Where do I appear on the screen?"**. All these features responded *"yes, I have a screen"* and passed the gate.

None were forced to answer **"and how do you get to it without knowing the URL?"**.

The feature has a screen. The screen has no port. The checklist doesn't ask for the door — and nothing in CI asks for it.

`docs/doctrine/living-system.md:111` predicted exactly this moment: mechanical enforcement would come in *"only if the doctrine starts to leak into practice"*. Eleven screens without a door is the leak.

---

## 3. Decisions made

| # | Decision | Who decided |
|---|---|---|
| D1 | Sidebar **hybrid**: groups labeled with daily use + hub page per large group | user |
| D2 | Base: **new branch from `origin/main`, own worktree** (`~/DeskcommCRM-nav`) | user |
| D3 | AI in the sidebar: **Agents → Follow-ups → Routers**, in that order of use | user |
| D4 | **AI evolution leaves the AI group** and goes to Analysis — it is system observability, not agent configuration | user |
| D5 | Hub needs to be **organized by journey**, not a grid of cards | user |
| D6 | Scope: registry + nav + hubs + redirects + enforcement test + doctrine + **live ⌘K** | user |
| D7 | Hub only exists where the group goes beyond 4 screens; smaller groups stay 100% in the sidebar | assistant |
| D8 | `permission: string` → **`minRole`**, aligned to the real server-side guard of the pages | assistant |

**D4 is a criterion, not an item.** *Configuring the system* and *observing the system working* are different activities and belong to different groups. This applies to all future screens.

---

## 4. Architecture: one record, several projections

Single source at `lib/navigation/registry.ts`. Sidebar, hubs and ⌘K no longer maintain their own lists and start to **derive** from them.

```ts
export type NavGroupId =
  | "atendimento" | "crm" | "ia" | "canais" | "analise" | "organizacao";

export interface NavDestination {
  href: string;
  label: string;
  description: string;    // usado no hub e como texto buscável no ⌘K
  icon: PhosphorIcon;
  group: NavGroupId;
  section?: string;       // sub-seção dentro do hub — ex.: "Montar o agente"
  minRole?: Role;         // default: viewer (todos veem)
  sidebar?: boolean;      // default: false — só o uso diário sobe
  healthDot?: boolean;
}

export interface NavGroup {
  id: NavGroupId;
  label: string;
  hub?: string;           // href do hub, quando o grupo tem um
}
```

Three pure projections of the same array:

- **Sidebar** — filters `sidebar === true`, groups by `group`, injects hub link when exists.
- **Hub** — filters by `group`, groups by `section`, renders label + description.
- **⌘K** — all destinations, search `label + description`.

**Sidebar and hub showing the same screen is not the duplication we are fixing.** Today the lists differ because there are three handwritten files; with registration there are two *views* of the same data. New screen appears in both without anyone editing two files.

### 4.1 Side effect: permissions if-chain dies

The current `Sidebar.tsx` calls **seven** `usePermission()` hardcoded (lines 44-50) and a seven-branch `if`-chain in the filter (86-94) — because hooks cannot be called in a conditional loop.

Since the registry declares `minRole` (§4.2) instead of an action string, the filter becomes a pure function in the registry itself:

```ts
export function canSee(d: NavDestination, isPlatformAdmin: boolean, role: Role | null): boolean;
```

Seven hooks and seven branches come out; a `useAuth()` and a `.filter()` enter.

> **Decided during implementation:** not to touch `AuthProvider`. The previous version of this spec called for extracting `hasMinRole()` from there, but that was the *means*, not the end — `canSee` in the registry achieves the same result by touching one less file. `usePermission` remains intact, serving granular actions (`ai.agents.write` etc.), which are not navigation.

### 4.2 Why `minRole` and not `permission`

Pages are saved with `ROLE_RANK` directly on the server, not via `ACTION_MIN_ROLE`. Royal guards measurements:

| Screen | Save to page |
|---|---|
| `ai/knowledge/sources` | manager |
| `ai/usage` | manager (admin for budget) |
| `ai/cases`, `ai/inbox` | agent |
| `ai/credentials` | manager (admin p/ escrever) |
| `audit` | manager |
| `settings/tenant/pipelines` | manager (admin p/ escrever) |
| `integrations/nuvemshop` | **none on page**; Server Actions require admin |

`minRole` in the registry mirrors the real guard and avoids the worst navigation bug: **visible link that leads to redirect**.

> **Note about Nuvemshop.** The page does not filter by role, but `connectNuvemshop.ts:30` and `disconnectNuvemshop.ts:27` block non-admin users. It's bad UI, not authorization failure — promoting it to the sidebar doesn't expose anything. Registry declares `minRole: "admin"` to not show a viewer a screen whose buttons fail.

---

## 5. The groups

```
ATENDIMENTO
   Inbox
   Radar
   Respostas rápidas        ← renomeado (hoje "Templates")
CRM
   Kanban
   Contatos
   Funis                    ← sobe de Configurações
AGENTE DE IA
   Agentes
   Follow-ups
   Roteadores
   Ver tudo em IA  →
CANAIS
   Conexões
   Nuvemshop                ← era órfã total
   Webhooks
ANÁLISE
   Desempenho
   Evolução da IA           ← D4: observabilidade, não configuração
   Audit Log                ← sobe de Configurações
ORGANIZAÇÃO
   Equipe
   Configurações   →
```

> **Corrected in the implementation (2026-08-03), after measuring on the screen.** This division did not fit: at 1280×768 the content was **1019px against 663px visible** — seven links and the Analysis and Organization groups outside the fold; at 1080px, Settings was still off. It was to exchange "17 items without hierarchy" for "20 items that don't fit". Two changes resolved the issue, both applying rules that were already in this spec and were not applied:
>
> 1. **Channels (5 screens) gained hub** at `/app/canais` — the "hub from 5 screens" rule was valid and was ignored. Sidebar is with Connections and Official Channel; Templates Meta, Nuvemshop and Webhooks live in the hub (rare use: configured once). Ditto team, in the Settings hub.
> 2. **Settings moved from the scrollable area to the fixed footer** of the sidebar. It is the most sought after item by those who have not found something; leaving it dependent on scroll would recreate the problem. Constant `GRUPO_NO_RODAPE` in the registry.
>
> Measured after: **768px** → 715px content, no groups outside the fold; **900px and 1080px** → does not scroll. The measurement became a non-regression test at `tests/e2e/navigation.spec.ts`.

**"ANALYSIS", not "Observability"** — the word belongs to an engineer, and whoever installs this on a VPS is an SME owner.

### 5.1 Name collision in "Templates"

`/app/templates` is **not** an official WhatsApp template. It is *"scripts saved to respond faster, personal or shared with the team"* (`app/app/templates/page.tsx:20`), consumed by `components/inbox/Composer.tsx`. It's a **service** tool.

PR #105 brings a *second* "Templates" — this one from Meta (HSM), as a Connections sub-tab. Two screens with the same name and opposite purposes.

Resolution: `/app/templates` becomes **"Quick Responses"**. The name "Templates" is free for Meta, where it is the correct technical term.

---

## 6. The hubs, per journey (D5)

### `/app/ai` — AI Agent

| Step | Screens | Question that answers |
|---|---|---|
| **Assemble the agent** | Agents · Routers · Follow-ups · Credentials | who answers, with what instructions, and who picks up what conversation |
| **Teach the agent** | Knowledge · Memory · Skills | what he knows and what he can do |
| **Follow the agent** | Cases · Alerts · Usage and budget | what he did and how much it cost |

"Proposals" **doesn't appear: it's not a screen, it's a tab inside each agent (`AgentTabs.tsx:76`) — it's already in the right place.

### `/app/settings` — Organization

| Section | Screens |
|---|---|
| **Your account** | Profile · Security · Notifications |
| **Your company** | Organization · Team · Billing |
| **Data and access** | LGPD · API Tokens |

Today's duplicate cards (Connections, Audit Log) are out — moved to Channels and Analysis.

`AiSectionTabs.tsx` is **removed**: the hub replaces it, and it was the cause of the six invisible screens.

---

## 7. Old routes: no changes

**No file moves out of place. No redirects are created.** Only the navigation changes.

`/app/settings/tenant/pipelines` remains at this URL even though it appears in the CRM group. The path now disagrees with the grouping — but the URL is not what the user was looking for when they didn't find the Funnels; he was looking for a **door**. Moving a file and creating a redirect is work that doesn't solve anything that was requested, and each renamed route is a redirect to keep forever.

Ditto `/app/templates`: only the label becomes "Quick responses".

> If the URL ever really confuses someone (support, tutorial, pasted link), then yes: move + permanent redirect. Not before.

---

## 8. ⌘K — the search that doesn’t exist today

`SearchTrigger.tsx` starts to open a palette that searches `label + description` of the registry and navigates to Enter.

**Without `cmdk`.** The dependency is not installed, and `components/ui/` already has `dialog`, `input` and `scroll-area`. Palette = Dialog + Input + filtered list + ↑↓/Enter: ~60 lines, zero new dependencies.

Scope v1: **navigation only**. It doesn't search for contacts, conversations or leads — that's another feature, with another data source.

---

## 9. Enforcement — so the mess doesn't come back

### 9.1 The test

`tests/unit/navigation-completeness.test.ts` — static, without Postgres, runs in CI job `verify`:

1. Scans `app/app/**/page.tsx` and derives the route for each.
2. Ignores dynamic segments (`[id]`) and whatever is in `NAV_ALLOWLIST` (legacy redirects, detail screens).
3. **Fails if a route is not in the registry or allowlist** → no port screen.
4. **Fails if a registry entry points to nonexistent `page.tsx`** → dead link.

The allowlist is explicit and commented: deleting a screen becomes a recorded decision, not a forgetfulness.

### 9.2 A doutrina

A new line in the Living System Checklist (`docs/doctrine/living-system.md` + DoD from `CLAUDE.md`):

```
[ ] Por qual porta se chega até mim?  (entrada no registro de navegação, ou allowlist justificada)
```

And the rules that the record materializes, for future features:

- **Every destination declares its group.** No group, no merge.
- **Configuration and observability are different groups** (D4).
- **Hub from 5 screens.** Below that, the entire group fits in the sidebar — 3-item hub is one more click to get to where it already was.
- **Sidebar carries daily use; the hub loads the inventory.** When in doubt, `sidebar: false` — the hub and ⌘K already guarantee discovery.

---

## 10. Out of scope (YAGNI declared)

- **Search for content in ⌘K** (contacts, conversations, leads) — another data source, another feature.
- **To do badge on LGPD** — disappears from the sidebar; If it becomes a real problem, a badge solves it better than a dead line taking up space.
- **State-driven Nav** (hide AI if there is no agent) — hiding is the opposite of the problem we are solving.
- **Statically check `minRole` of the registry against page guard** — would require parsing each page. Good future rung if divergence appears in practice.

---

## 11. Riscos

| Risco | Tratamento |
|---|---|
| **PR #105 open in the same territory** (`feat/canais-oficial`, "Connect channel is no longer in three places") | It **doesn't play `Sidebar.tsx`** — `NAV_ITEMS` is identical. It only collides in `settings/page.tsx`, which I rewrite. Simple semantic merge: his bridge card becomes a registry entry with `group: "canais"`. |
| User trained in the old place no longer finds | No URL changes (section 7), so every saved link and tutorial screenshot remains valid. ⌘K becomes the safety net for anyone searching for the name. |
| AI Group Gets Big Again | "hub from 5 screens" rule + the test, which forces the group declaration |

---

## 12. Acceptance criteria

1. `lib/navigation/registry.ts` is the only destination list; `NAV_ITEMS`, `LINKS` and `TABS` cease to exist.
2. Sidebar renders 6 labeled groups in section 5 order, filtered by `minRole`.
3. `/app/ai` and `/app/settings` render hubs sectioned by journey (section 6).
4. None of the previously invisible screens remain invisible: Knowledge, Credentials, Usage, Cases, Alerts, Nuvemshop and Audit Log reachable through navigation.
5. ⌘K opens, filters by text and navigates.
6. `navegacao-completude.test.ts` passes — and **fails** if I remove an entry from the registry (proof that the test bites).
7. `pnpm typecheck` e `pnpm lint` zerados.
8. **Proved by screen**, in a cool VPS-style environment, with visual evidence — DoD item 12. `curl` does not count.
9. Living System Checklist updated with door line.
