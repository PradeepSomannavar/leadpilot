# Universal Webhooks + Rules Engine — Implementation Plan (Part 2: UI + Kit + E2E)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Webhooks" item in the sidebar with page in 3 tabs (Receive data / Automations / Activity) layman-friendly, crontab of the drain in the kit HostGator, and E2E Playwright of the complete flow.

**Architecture:** Consumes the APIs of the Part 1 plan (`docs/superpowers/plans/2026-07-17-webhooks-backend.md` — PREREQUISITE: Part 1 merged/no branch). Page follows the repo pattern: server page (`requireAuth` + `resolveActiveOrg`) + client component in `_components/`. Design system locked: Sage + Atkinson Hyperlegible + Phosphor + airbrushed aesthetics (see `app/design/lib/` and memory Design System Locked) — no raw shadcn without project tokens.

**Tech Stack:** Next.js 15 App Router, shadcn/ui (components already in `components/ui/`: tabs, dialog, switch, select, table, badge, sonner, tooltip...), Phosphor icons via `@/lib/ui/icons`, Playwright.

## Global Constraints

- Inherits ALL Global Constraints from Part 1 (branch `feat/webhooks-automation`, typecheck/lint reset per task, 1 atomic commit per task).
- TOM layman on ALL UI text: simple pt-br, zero jargon ("capture source", "rule", "when/if/then" — never "payload", "trigger", "HMAC" without explanation). Help texts always present in empty-states.
- Permission: page and sidebar visible to `manager+` via new permission `webhooks.manage`.
- Public URLs displayed mounted with `env.NEXT_PUBLIC_APP_URL` (already validated in `lib/env.ts:121`) ? never hardcode the domain.
- Before coding each screen, read a repo reference page and follow its pattern: `app/app/metrics/page.tsx` + `_components/MetricsClient.tsx` (client-side fetch) and `app/app/ai/agents/` (CRUD with dialogs and `_actions.ts`).

---

### Task 1: Permission + sidebar + page shell with 3 tabs

**Files:**
- Modify: `hooks/auth/AuthProvider.tsx` (mapa `ACTION_MIN_ROLE`)
- Modify: `components/shell/Sidebar.tsx`
- Create: `app/app/webhooks/page.tsx`
- Create: `app/app/webhooks/_components/WebhooksClient.tsx`

**Interfaces:**
- Produces: route `/app/webhooks` with `<Tabs>` of 3 tabs (`sources` | `rules` | `activity`), each tab rendering the Tasks 2/3/4 component (for now empty placeholders that the following tasks replace). Permission `webhooks.manage` → `"manager"`.

- [ ] **Step 1:** In `hooks/auth/AuthProvider.tsx`, add to map `ACTION_MIN_ROLE` (end of object):

```ts
  "webhooks.manage": "manager",
```

- [ ] **Step 2:** Em `components/shell/Sidebar.tsx`:

1. Icon import: add `WebhooksLogo` to the imported list of `@/lib/ui/icons` (if `lib/ui/icons` doesn't reexport `WebhooksLogo`, add the reexport there — it's the Phosphor barrel).
2. `NAV_ITEMS`: insert after "AI Agents":

```ts
  { href: "/app/webhooks", label: "Webhooks", icon: WebhooksLogo, permission: "webhooks.manage" },
```

3. In the component body: `const canWebhooks = usePermission("webhooks.manage");` and in `.filter()` add the branch:

```ts
          if (item.permission === "webhooks.manage") return canWebhooks;
```

- [ ] **Step 3:** `app/app/webhooks/page.tsx` (metrics page default):

```tsx
import { redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { WebhooksClient } from "./_components/WebhooksClient";

export const dynamic = "force-dynamic";

export default async function WebhooksPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const canManage = !!activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  if (!canManage) redirect("/app/inbox");

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Webhooks</h1>
        <p className="text-sm text-muted-foreground">
          Receba contatos de fora (landing pages, formulários) e crie automações que agem sozinhas.
        </p>
      </header>
      <WebhooksClient />
    </div>
  );
}
```

- [ ] **Step 4:** `_components/WebhooksClient.tsx`:

```tsx
"use client";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SourcesTab } from "./SourcesTab";
import { RulesTab } from "./RulesTab";
import { ActivityTab } from "./ActivityTab";

export function WebhooksClient() {
  return (
    <Tabs defaultValue="sources" className="flex-1">
      <TabsList>
        <TabsTrigger value="sources">Receber dados</TabsTrigger>
        <TabsTrigger value="rules">Automações</TabsTrigger>
        <TabsTrigger value="activity">Atividade</TabsTrigger>
      </TabsList>
      <TabsContent value="sources"><SourcesTab /></TabsContent>
      <TabsContent value="rules"><RulesTab /></TabsContent>
      <TabsContent value="activity"><ActivityTab /></TabsContent>
    </Tabs>
  );
}
```

Create `SourcesTab.tsx`, `RulesTab.tsx`, `ActivityTab.tsx` as `export function XTab() { return null; }` stubs — replaced in Tasks 2/3/4.

- [ ] **Step 5:** Verification: `npm run dev`, log in as manager (E2E seed) → "Webhooks" item appears in the sidebar; `/app/webhooks` renders the 3 tabs; log in as agent → item does NOT appear and the direct URL redirects to inbox.

- [ ] **Step 6:** `npm run typecheck && npm run lint` e commit:

```bash
git add hooks/auth/AuthProvider.tsx components/shell/Sidebar.tsx app/app/webhooks/
git commit -m "feat(webhooks): sidebar + shell da página /app/webhooks"
```

---

### Task 2: "Receive data" tab — capture sources

**Files:**
- Create: `app/app/webhooks/_components/SourcesTab.tsx` (substitui o stub)
- Create: `app/app/webhooks/_components/SourceDetail.tsx`
- Create: `app/app/webhooks/_components/CreateSourceDialog.tsx`
- Create: `app/api/v1/webhook-sources/[id]/events/route.ts` (receipt feed)

**Interfaces:**
- Consumes: `GET/POST /api/v1/webhook-sources`, `PATCH/DELETE /api/v1/webhook-sources/[id]` (Part 1 Task 12); `GET /api/v1/pipelines` (existing — check the actual response shape before use).
- Produces: `GET /api/v1/webhook-sources/[id]/events?limit=20` → `{data: Array<{id, created_at, valid_signature, payload_parsed, status}>}` (RLS-scoped select on `webhook_events_log`, filtering `webhook_path_token` = source token; gate `requireRole("manager")`).

- [ ] **Step 1:** Feed route — `app/api/v1/webhook-sources/[id]/events/route.ts`: `requireRole("manager")`, load the source (RLS-scoped; 404 if not from the org), then `webhook_events_log` `.eq("webhook_path_token", source.path_token).order("created_at", {ascending:false}).limit(20)`. Returns with `ok()`.

- [ ] **Step 2:** `SourcesTab.tsx` — behavior (follow `MetricsClient.tsx` fetch/state pattern):

- Fetch `GET /api/v1/webhook-sources` no mount.
- **Empty-state didactic** (no source): central card with title "Connect your landing page in 2 minutes", the 3 numbered steps ("1. Create a source and say which pipeline the contact enters · 2. Copy the address or the ready-made form · 3. Paste on your website — each submission becomes a lead here") and the primary button "Create first source".
- With sources: list in cards (name, active/paused badge, "last received X ago" from `last_received_at` or "never received"), click to open `SourceDetail`.
- "New font" button opens `CreateSourceDialog`.

- [ ] **Step 3:** `CreateSourceDialog.tsx` — `Dialog` with: name (Input), pipeline (Select loaded from `/api/v1/pipelines`), stage (Select dependent on pipeline), optional thank you URL (Input, help: "Where to send the person after they fill out your form"). Submit → `POST /api/v1/webhook-sources` → success toast (sonner) → directly opens the `SourceDetail` of the created source.

- [ ] **Step 4:** `SourceDetail.tsx` — the layman-friendly heart. Sheet/panel with:

1. **Ready URL**: `` `${process.env.NEXT_PUBLIC_APP_URL}/api/v1/webhooks/in/${source.path_token}` `` at `<code>` with copy button (`navigator.clipboard.writeText` + toast "Address copied").
2. **Ready HTML form snippet** (textarea readonly + copy):

```html
<form action="URL_DA_FONTE" method="POST">
  <input name="nome" placeholder="Seu nome" required />
  <input name="telefone" placeholder="Seu WhatsApp" required />
  <input name="email" type="email" placeholder="Seu e-mail" />
  <button type="submit">Quero receber contato</button>
</form>
```

3. **Technical example** (collapsed, `<details>`/accordion "For developers or Zapier"): `curl -X POST <url> -H 'Content-Type: application/json' -d '{"nome":"...","telefone":"..."}'`.
4. **Instructions per scenario** (accordion): WordPress/Elementor ("paste the URL in the Action field of your form"), Zapier/n8n ("use the Webhooks → POST action"), own form (snippet above).
5. **Button "Send test lead"**: does `fetch(urlPublica, {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({nome:"Lead de Teste", telefone:"11999990000", utm_source:"teste"})})`; success → toast "It worked! A test lead entered your pipeline." + link "View on Kanban" (`/app/kanban`); error → clear message with what to check.
6. **Receipts feed**: `GET .../events` — list with relative time + green dot (processed) / red (invalid signature), refresh after test.
7. Actions: switch active/paused (PATCH `is_active`), delete with confirmation `AlertDialog` (DELETE).

- [ ] **Step 5:** Manual verification: create source in browser → copy URL → "Send test lead" → success toast → lead visible in Kanban → feed shows receipt.

- [ ] **Step 6:** `npm run typecheck && npm run lint` e commit:

```bash
git add app/app/webhooks/ app/api/v1/webhook-sources/
git commit -m "feat(webhooks): aba Receber dados — fontes, snippets e lead de teste"
```

---

### Task 3: "Automations" tab — builder WHEN / IF / THEN

**Files:**
- Create: `app/app/webhooks/_components/RulesTab.tsx` (substitui o stub)
- Create: `app/app/webhooks/_components/RuleEditor.tsx`
- Create: `app/app/webhooks/_components/ActionConfigForm.tsx`

**Interfaces:**
- Consumes: `GET/POST /api/v1/automation-rules`, `PATCH/DELETE .../[id]`; `/api/v1/pipelines` (pipelines+stages); list of WhatsApp sessions and team members — discover the routes/sources that pages `app/app/connections` and `app/app/team` already use (read their `_components`) and reuse them.
- Produces: canonical pt-br labels of triggers/actions (freeze here, the UI is the only source of these texts):
  - Triggers: `lead.created` "When a new contact (webhook) enters"; `lead.stage_changed` "When a lead changes stage"; `message.received` "When message arrives at WhatsApp"; `lead.tag_added` "When a lead gets a tag"; `contact.tag_added` "When a contact gets a tag".
  - Actions: `create_or_move_lead` "Create/move lead in the pipeline"; `send_whatsapp_message` "Send message at WhatsApp"; `add_tag` "Add tag"; `assign_owner` "Assign to an attendant"; `call_webhook` "Notify another system (webhook)".

- [ ] **Step 1:** `RulesTab.tsx` — list of rules (name, trigger label, action count, `Switch` active/paused with optimistic PATCH + toast). Empty-state: "Create your first automation — e.g. when a new contact arrives, send a welcome message." "New automation" button opens `RuleEditor` (Wide sheet). Delete with AlertDialog.

- [ ] **Step 2:** `RuleEditor.tsx` — three vertical blocks with large titles:

1. **WHEN** — Select with the 5 triggers (labels above).
2. **IF (optional)** — condition lines `[Select campo] [Select é/não é/contém] [Input valor]` + "add condition" (max 10). Fields offered in Select vary by trigger (fixed curation, not free-text — the layman doesn't know paths):
   - `lead.*`: `lead.title` "Lead name", `lead.tags` "Lead tags" (op contains), `lead.custom_fields.utm_source` "Source (utm_source)", `event.to_stage_id` "Destination step" (only for stage_changed; render as Select from stages, recording the uuid as value);
   - `message.received`: `event.body_preview` "Message text", `contact.tags` "Contact tags";
   - `*.tag_added`: `event.added_tags` "Tag adicionada" (op contains).
A discrete "use advanced field" link exchanges Select for free Input (power without polluting the default).
3. **THEN** — ordered list of actions; "add action" opens Select with 5; each action renders its `ActionConfigForm`; remove/reorder (up/down arrows are enough — no drag-and-drop in v1).

Save → `POST` (create) or `PATCH` (edit); create shows fixed warning: "Automation is paused. Review and call when ready." Validate client-side with the SAME Zod schemas (`import { createAutomationRuleSchema } from "@/lib/schemas/webhooks"`).

- [ ] **Step 3:** `ActionConfigForm.tsx` — por type:

- `create_or_move_lead`: Select pipeline → Select stage.
- `send_whatsapp_message`: Select from session WhatsApp (show name + status; disable non-WORKING with hint) + Template textarea with clickable variable helper (chips `{{nome}}`, `{{telefone}}`, `{{lead.title}}` that insert at the cursor) + fixed hint: "We only send between 7am and 10pm and respect the daily number limit — otherwise the message waits for the next window."
- `add_tag`: Tag input (separated by comma → array).
- `assign_owner`: Select team members.
- `call_webhook`: Input URL (https validation) + optional Input secret (help: "If you fill it in, we will send a signature to the other system to verify that it was us").

- [ ] **Step 4:** Manual verification: create rule "When new contact arrives → Add welcome tag" in the browser, turn on the switch, trigger test lead through tab 1, run cron drain (curl) and check the tag in the lead.

- [ ] **Step 5:** `npm run typecheck && npm run lint` e commit:

```bash
git add app/app/webhooks/
git commit -m "feat(webhooks): aba Automações — builder quando/se/então"
```

---

### Task 4: "Activity" tab — execution timeline

**Files:**
- Create: `app/app/webhooks/_components/ActivityTab.tsx` (substitui o stub)
- Create: `app/api/v1/automation-rules/runs/route.ts` (lists runs for the entire ORG, across rules)

**Interfaces:**
- Produces: `GET /api/v1/automation-rules/runs?limit=50` → `{data: Array<{id, rule_id, rule_name, status, actions_result, error, created_at}>}` — select RLS-scoped em `automation_rule_runs` com join do nome da regra (`.select("*, automation_rules(name)")`), order desc, gate `requireRole("manager")`.

- [ ] **Step 1:** Implement the route above (route pattern from Part 1 Task 12).

- [ ] **Step 2:** `ActivityTab.tsx` — timeline:

- Each run is a card: relative time, rule name, and actions as lines "✓/✗/⏭ <label pt-br da ação>" starting from `actions_result` (Task 3 label map — extract the labels for `app/app/webhooks/_components/labels.ts` and import in both places).
- Run `failed`/`partial`: show `error` of the action in plain language + when the failed action is `call_webhook`, "Resend" button → `POST /api/v1/automation-rules/runs/[runId]/resend` → toast + refresh.
- Empty-state: "No automation has run yet. As soon as a linked rule fires, the history appears here."
- Manual refresh button (no polling in v1).

- [ ] **Step 3:** Manual check: with the Task 3 run in the bank, the timeline shows the green run; force a failure (rule with `call_webhook` to `https://example.invalid/x`) → run with ✗ and Resend button appears.

- [ ] **Step 4:** `npm run typecheck && npm run lint` e commit:

```bash
git add app/app/webhooks/ app/api/v1/automation-rules/
git commit -m "feat(webhooks): aba Atividade — timeline de runs + reenviar"
```

---

### Task 5: HostGator kit — drain crontab + docs

**Files:**
- Modify: `hostgator-setup-kit/install.sh`
- Modify: `hostgator-setup-kit/update.sh`
- Modify: `hostgator-setup-kit/README.md`

**Interfaces:**
- Consumes: route `/api/v1/cron/event-log-drain` (Part 1 Task 2), env `INTERNAL_CRON_SECRET`/`INTERNAL_SECRET` already used by the kit.

- [ ] **Step 1:** Read `hostgator-setup-kit/install.sh` and `_common.sh` in their entirety to find where the kit configures env/crontab today (if there is already a crontab block for other crons, follow the pattern; if it does NOT exist, create a function `setup_cron` in `_common.sh` called by both scripts). The idempotent objective (not duplicating a line with each update):

```bash
setup_event_log_drain_cron() {
  local cron_line="* * * * * curl -fsS -H \"Authorization: Bearer ${INTERNAL_SECRET}\" ${APP_URL}/api/v1/cron/event-log-drain >/dev/null 2>&1"
  ( crontab -l 2>/dev/null | grep -v "event-log-drain" ; echo "$cron_line" ) | crontab -
}
```

(Adjust the variable names to what the kit actually uses — check `_common.sh`/`install.sh` how APP_URL and secrets are loaded.)

- [ ] **Step 2:** README of the kit: new section "Automations and webhooks" explaining in 3 lines that the cron above is mandatory for the automations to run, and how to test (`curl` manually with secret → wait `{"data":{"scanned":...}}`).

- [ ] **Step 3:** Shell test: `bash -n hostgator-setup-kit/install.sh hostgator-setup-kit/update.sh` (syntax) + run `setup_event_log_drain_cron` in a local shell with `crontab -l` fake if possible; at least run twice and prove that `crontab -l | grep -c event-log-drain` == 1 (idempotence).

- [ ] **Step 4: Commit:**

```bash
git add hostgator-setup-kit/
git commit -m "feat(webhooks): crontab do event-log-drain no kit HostGator"
```

---

### Task 6: E2E Playwright + final check

**Files:**
- Create: `tests/e2e/webhooks.spec.ts`

- [ ] **Step 1:** Read `tests/e2e/utils/` and `tests/e2e/kanban-owner-filter.spec.ts` (login/seed pattern) before writing. The spec:

```ts
// Cenário completo (manager do seed E2E):
// 1. Sidebar mostra "Webhooks"; navegar até /app/webhooks.
// 2. Aba Receber dados: criar fonte "E2E Landing" (pipeline/estágio do seed).
// 3. Na tela da fonte: URL visível contém /api/v1/webhooks/in/;
//    clicar "Enviar lead de teste" → toast de sucesso.
// 4. Aba Automações: criar regra gatilho "contato novo (webhook)" com ação
//    "Adicionar tag" = e2e-tag; ligar o switch (badge vira Ativa).
// 5. Disparar POST direto na URL da fonte via request context do Playwright
//    (nome "Ana E2E", telefone válido) → 200.
// 6. Disparar o drain: request POST /api/v1/cron/event-log-drain com
//    Authorization Bearer INTERNAL_SECRET (ler do env do teste).
// 7. Aba Atividade: run da regra aparece com status de sucesso.
// 8. /app/kanban: card "Ana E2E" existe (e, abrindo, tem a tag e2e-tag).
// 9. Como AGENT (segundo login do seed): sidebar NÃO mostra "Webhooks";
//    goto /app/webhooks redireciona para /app/inbox.
```

- [ ] **Step 2:** Run: `npm run test:e2e -- webhooks.spec.ts` (confira no `package.json` a forma de filtrar spec). Expected: PASS.

- [ ] **Step 3: Definition of Done of the entire feature (CLAUDE.md checklist):**

Run: `npm run typecheck && npm run lint && npm run test:unit` + full invariant suite + E2E above.
Conferir: RLS tested (Part 1 T1), audit on every mutation (T6/T12 Part 1), rate limit on the public route (T6 Part 1), Zod on every input (T6/T12 Part 1), no `console.log` new (`git diff main --stat` + grep), new env — none created (we use the existing ones; if something changed, `.env.example` + `lib/env.ts`), migration + MANIFEST + baseline ok (T1 Part 1), doc: add the "Webhooks & Automations" section in the main `README.md` (3 paragraphs: what it is, where it is, how cron works on self-host).

- [ ] **Step 4: Commit final + push:**

```bash
git add tests/e2e/webhooks.spec.ts README.md
git commit -m "feat(webhooks): E2E do fluxo completo + docs"
git push -u origin feat/webhooks-automation
```

---

## Spec coverage (plan self-check — Part 2)

| Spec § | Task |
|---|---|
| §9 sidebar + permission | 1 |
| §9 Receive data tab (empty-state, snippets, test lead, feed) | 2 |
| §9 Automations tab (builder, starts paused) | 3 |
| §9 Activity tab (timeline, resend) | 4 |
| §6 crontab kit HostGator | 5 |
| §11 E2E + Definition of Done | 6 |
