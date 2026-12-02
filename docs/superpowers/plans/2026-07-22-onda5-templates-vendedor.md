# Wave 5 — Seller Implementation Plan Script Templates

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The salesperson creates and saves script templates (personal or shared in the org), and uses them in the conversation by typing `/` — the body is inserted at the cursor with the variables (`{{primeiro_nome}}` etc.) already filled in from the contact.

**Architecture:** Table `message_templates` (RLS by org; `owner_user_id` populated = vendor personal, `null` = org shared). CRUD REST `/api/v1/message-templates` (default `webhook-sources`: requireRole, Zod, ok/fail, audit, RLS). In composer, typing `/` opens a search menu; choose inserts the interpolated body at the cursor (Wave 2 `EmojiButton` insertion pattern). Complete CRUD in a settings page.

**Tech Stack:** Next.js Route Handlers, Supabase (Postgres + RLS), React 19 + Tailwind + shadcn, React Query, Vitest + @testing-library.

## Global Constraints

- Master Spec (Wave 5): `docs/superpowers/specs/2026-07-21-inbox-multimodal-design.md`. Handoff `HANDOFF-inbox-multimodal.md` (visible proof protocol — real test on REAL account/conversation, not synthetic; "worked WELL" is the criteria).
- **SCOPE of this wave = templates ONLY.** Internal conversation notes, snooze/lead reminder and AI draft in composer are as following sub-waves (5.1/5.2/5.3) — greenfield, each one its own plan. Do not implement in this wave.
- Personal template = `owner_user_id = user.id`; shared = `owner_user_id = null` (only manager+ creates/edits shared). RLS: every org member can READ (shared + own); WRITE own (agent+) or shared (manager+).
- Migration: versioned file + idempotent appendix in `baseline.sql` (labeled block) + line in MANIFEST + `database.types.ts`. Next #: **0060** (the pre-commit hook can force renumbering — follow what it accepts for ALL artifacts).
- Auth: `requireRole` from `lib/auth/require-role.ts` (`getUser`, never `getSession`); `created_by_user_id: user.id`. Fire-and-forget audit on every mutation. Zod on all external input.
- Supported variables: `{{nome}}`, `{{primeiro_nome}}` (from the conversation contact). Unknown variable → keeps the literal `{{x}}` (does not break).
- Icons only via `@/lib/ui/icons`; insertion at cursor reuses the pattern of `EmojiButton` (selectionStart/End + setText + requestAnimationFrame). Without `console.log`; typecheck/lint/green tests by task (without pipe-tail).
- Proof: create template in the settings UI, use `/` in a REAL conversation, insert with filled variables, send to the real WhatsApp (external_id + ack).

## File Structure

| Archive | Responsibility |
|---|---|
| `supabase/migrations/..._0060_...` + baseline + MANIFEST + types | table `message_templates` + RLS |
| `lib/schemas/templates.ts` (new) | Zod create/update |
| `app/api/v1/message-templates/route.ts` (new) | GET (list) + POST (create) |
| `app/api/v1/message-templates/[id]/route.ts` (new) | PATCH + DELETE |
| `lib/inbox/template-vars.ts` (new) | `interpolateTemplate(body, contact)` pure |
| `hooks/inbox/useMessageTemplates.ts` (new) | React Query list + mutations |
| `components/inbox/composer/TemplateMenu.tsx` (new) | slash-menu search in composer |
| `components/inbox/Composer.tsx` (mod) | detects `/`, inserts body at cursor |
| `app/app/templates/page.tsx` + `_components/*` (new) | Settings CRUD |

---

### Task 1: Migration 0060 — tabela `message_templates`

**Files:**
- Create: `supabase/migrations/20260722140000_0060_message_templates.sql`
- Modify: `supabase/baseline.sql` (appendix), `supabase/migrations/MANIFEST.md`, `lib/database.types.ts`

**Interfaces:**
- Produces: tabela `message_templates` (`id uuid pk`, `organization_id uuid not null`, `owner_user_id uuid null`, `title text not null`, `body text not null`, `shortcut text null`, `created_by_user_id uuid null`, `created_at`, `updated_at`) + RLS.

- [ ] **Step 1: Create the migration**

```sql
-- 0060: templates de script do vendedor (Onda 5). owner_user_id preenchido =
-- pessoal do vendedor; null = compartilhado da org. RLS: todo membro LÊ
-- (compartilhados + próprios); escreve o próprio (agent+) ou compartilhado (manager+).
create table if not exists message_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  body text not null,
  shortcut text,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_message_templates_org on message_templates (organization_id);

alter table message_templates enable row level security;

-- Helpers canônicos do repo (confirmados no baseline): fn_user_org_ids() SETOF uuid,
-- fn_role_at_least(org uuid, min text) boolean, fn_is_platform_admin() boolean.
drop policy if exists "message_templates_select" on message_templates;
create policy "message_templates_select" on message_templates
  for select using (
    (
      organization_id in (select fn_user_org_ids())
      and (owner_user_id is null or owner_user_id = auth.uid())
    )
    or fn_is_platform_admin()
  );

drop policy if exists "message_templates_write" on message_templates;
create policy "message_templates_write" on message_templates
  for all using (
    organization_id in (select fn_user_org_ids())
    and (
      (owner_user_id = auth.uid() and fn_role_at_least(organization_id, 'agent'))
      or (owner_user_id is null and fn_role_at_least(organization_id, 'manager'))
    )
  )
  with check (
    organization_id in (select fn_user_org_ids())
    and (
      (owner_user_id = auth.uid() and fn_role_at_least(organization_id, 'agent'))
      or (owner_user_id is null and fn_role_at_least(organization_id, 'manager'))
    )
  );
```

> **Names confirmed in baseline** (`supabase/baseline.sql`): `fn_user_org_ids()` (line 780), `fn_role_at_least(org, min)` (656), `fn_is_platform_admin()`. DO NOT use subquery of `organization_members` (does not exist as a public table) — use `fn_user_org_ids()` as neighboring policies.

- [ ] **Step 2: Idempotent appendix in `supabase/baseline.sql`** — the SAME SQL as the migration (create table if not exists + enable RLS + drop/create policies), in a labeled block at the end:

```sql
-- ---- templates de script do vendedor (migration 0060) ----
<< repetir exatamente o SQL do Step 1 >>
```

- [ ] **Step 3: Line in MANIFEST**

```markdown
| 0060 | 20260722140000_0060_message_templates | Tabela `message_templates` (templates de script do vendedor, pessoal/compartilhado, RLS) — Onda 5. |
```

- [ ] **Step 4: Aplicar e provar** — via `supabase db query --linked`. Prova:

```sql
select tablename from pg_tables where tablename='message_templates';
select policyname from pg_policies where tablename='message_templates' order by policyname;
```

Expected: 1 table, 2 policies (select + write). Quick isolation test: insert a user's personal template and confirm that another user in the org does not read it (via SQL with `set local role`/`request.jwt.claims` if available, or note as covered by the CI's RLS test).

- [ ] **Step 5: Reflect on `lib/database.types.ts`** — add the table `message_templates` (Row/Insert/Update) following the shape of the columns (nullable where applicable). If `supabase gen types --linked` is available and clean, regenerate; otherwise edit by hand in the alphabetical place.

- [ ] **Step 6: Typecheck + commit**

```bash
npm run typecheck
git add supabase/migrations/20260722140000_0060_message_templates.sql supabase/baseline.sql supabase/migrations/MANIFEST.md lib/database.types.ts
git commit -m "feat(templates): migration 0060 — tabela message_templates (pessoal/compartilhado, RLS)"
```

---

### Task 2: Variable interpolation (`template-vars.ts`)

**Files:**
- Create: `lib/inbox/template-vars.ts`
- Test: `tests/unit/template-vars.test.ts`

**Interfaces:**
- Produces: `interpolateTemplate(body: string, contact: { name?: string | null }): string`. Replaces `{{nome}}` with the full name and `{{primeiro_nome}}` with the first word of the name; unvalued or unknown variable → keeps the literal `{{x}}`. Case-insensitive on known keys; tolerates spaces (`{{ primeiro_nome }}`).

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/template-vars.test.ts
import { describe, expect, it } from "vitest";

import { interpolateTemplate } from "@/lib/inbox/template-vars";

describe("interpolateTemplate", () => {
  it("substitui nome e primeiro_nome", () => {
    expect(interpolateTemplate("Oi {{primeiro_nome}}, tudo bem?", { name: "Rafael Melgaço" })).toBe(
      "Oi Rafael, tudo bem?",
    );
    expect(interpolateTemplate("Falo com {{nome}}?", { name: "Rafael Melgaço" })).toBe(
      "Falo com Rafael Melgaço?",
    );
  });
  it("tolera espaços e case nas chaves", () => {
    expect(interpolateTemplate("Oi {{ Primeiro_Nome }}!", { name: "Ana Paula" })).toBe("Oi Ana!");
  });
  it("sem nome → mantém o literal (não quebra)", () => {
    expect(interpolateTemplate("Oi {{primeiro_nome}}", { name: null })).toBe("Oi {{primeiro_nome}}");
  });
  it("variável desconhecida → mantém o literal", () => {
    expect(interpolateTemplate("Cupom {{codigo}}", { name: "X" })).toBe("Cupom {{codigo}}");
  });
});
```

- [ ] **Step 2: Run and see fail** — `npx vitest run tests/unit/template-vars.test.ts` → FAIL.

- [ ] **Step 3: Implementar**

```ts
// lib/inbox/template-vars.ts
/**
 * Interpola variáveis de template com dados do contato da conversa (Onda 5).
 * Suporta {{nome}} e {{primeiro_nome}}. Variável sem valor ou desconhecida
 * mantém o literal `{{x}}` — nunca gera texto quebrado que iria pro cliente.
 */
export interface TemplateContact {
  name?: string | null;
}

export function interpolateTemplate(body: string, contact: TemplateContact): string {
  const full = (contact.name ?? "").trim();
  const first = full.split(/\s+/)[0] ?? "";
  return body.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (literal, rawKey: string) => {
    const key = rawKey.toLowerCase();
    if (key === "nome") return full !== "" ? full : literal;
    if (key === "primeiro_nome") return first !== "" ? first : literal;
    return literal; // desconhecida: mantém
  });
}
```

- [ ] **Step 4: Run and see pass** — PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/inbox/template-vars.ts tests/unit/template-vars.test.ts
git commit -m "feat(templates): interpolateTemplate — {{nome}}/{{primeiro_nome}} com fallback literal"
```

---

### Task 3: Schema Zod + CRUD API

**Files:**
- Create: `lib/schemas/templates.ts`, `app/api/v1/message-templates/route.ts`, `app/api/v1/message-templates/[id]/route.ts`
- Test: `tests/unit/templates-schema.test.ts`

**Interfaces:**
- Consumes: `requireRole` (`lib/auth/require-role.ts`), `ok`/`fail` (`lib/api/wrappers.ts`), `audit` (`lib/audit`), `createClient` of session.
- Produces:
  - `createTemplateSchema` = `{ title: string(1..80), body: string(1..4096), shortcut?: string(1..40), shared?: boolean }` (shared=true → owner_user_id null; default false = pessoal).
  - `updateTemplateSchema` = `createTemplateSchema.partial()` (without `shared`).
  - GET `/api/v1/message-templates` → `{ data: Template[] }` (RLS already filters visible). POST creates. PATCH/DELETE by id.

- [ ] **Step 1: Schema test (failing)**

```ts
// tests/unit/templates-schema.test.ts
import { describe, expect, it } from "vitest";

import { createTemplateSchema } from "@/lib/schemas/templates";

describe("createTemplateSchema", () => {
  it("aceita template válido pessoal", () => {
    const r = createTemplateSchema.safeParse({ title: "Saudação", body: "Oi {{primeiro_nome}}!" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.shared).toBe(false);
  });
  it("aceita shared + shortcut", () => {
    const r = createTemplateSchema.safeParse({ title: "Fechamento", body: "Fechado!", shortcut: "fech", shared: true });
    expect(r.success).toBe(true);
  });
  it("rejeita title vazio e body vazio", () => {
    expect(createTemplateSchema.safeParse({ title: "", body: "x" }).success).toBe(false);
    expect(createTemplateSchema.safeParse({ title: "x", body: "" }).success).toBe(false);
  });
  it("rejeita body gigante (>4096)", () => {
    expect(createTemplateSchema.safeParse({ title: "x", body: "a".repeat(5000) }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run and watch fail.**

- [ ] **Step 3: Implement the schema**

```ts
// lib/schemas/templates.ts
import { z } from "zod";

export const createTemplateSchema = z.object({
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(4096),
  shortcut: z.string().trim().min(1).max(40).optional(),
  /** true = compartilhado da org (owner null, exige manager+); false = pessoal. */
  shared: z.boolean().default(false),
});
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;

export const updateTemplateSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(4096),
    shortcut: z.string().trim().min(1).max(40).nullable(),
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: "Informe ao menos um campo." });
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;
```

- [ ] **Step 4: Implementar `route.ts` (GET+POST)** — copiar a forma de `app/api/v1/webhook-sources/route.ts`:

```ts
// app/api/v1/message-templates/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createTemplateSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const COLS = "id, organization_id, owner_user_id, title, body, shortcut, created_by_user_id, created_at, updated_at";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const supabase = await createClient();
  // RLS já limita a compartilhados + próprios da org ativa.
  const { data, error } = await supabase
    .from("message_templates")
    .select(COLS)
    .eq("organization_id", authz.org.orgId)
    .order("updated_at", { ascending: false });
  if (error) return fail("internal_error", "Erro ao listar templates.", 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;

  const raw = await req.json().catch(() => null);
  const parsed = createTemplateSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const { title, body, shortcut, shared } = parsed.data;
  // Compartilhado exige manager+; a RLS with_check também barra, mas damos erro claro antes.
  if (shared && !(await isManagerPlus(org.orgId, user.id))) {
    return fail("forbidden", "Só manager+ cria template compartilhado.", 403, { requestId });
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("message_templates")
    .insert({
      organization_id: org.orgId,
      owner_user_id: shared ? null : user.id,
      title,
      body,
      shortcut: shortcut ?? null,
      created_by_user_id: user.id,
    })
    .select(COLS)
    .single();
  if (error || !data) return fail("internal_error", "Erro ao criar template.", 500, { requestId });

  void audit({
    action: "template.created",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "message_template",
    resourceId: data.id,
    requestId,
    metadata: { shared, title },
  });
  return ok(data, { requestId });
}

// helper mínimo de role — reusa a resolução do requireRole se ele expõe o rank;
// senão, uma checagem simples via RPC fn_role_at_least (padrão do repo).
async function isManagerPlus(orgId: string, userId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("fn_role_at_least", { p_org: orgId, p_min: "manager" } as never);
  return data === true;
}
```

> **Note:** check the actual signature of `fn_role_at_least` (parameter names) in the baseline and adjust `.rpc(...)`. If `requireRole("manager", ...)` is simpler than your own helper, make a second call `requireRole` only on branch `shared` — whichever is cleaner in the repo pattern. DO NOT invent the PRC signature.

- [ ] **Step 5: Implement `[id]/route.ts` (PATCH+DELETE)** — in the same way, `requireRole("agent")`, validates `updateTemplateSchema`, `update(...).eq("id", id).eq("organization_id", org.orgId)` (the write RLS bars what is not from the user/manager), audit `template.updated`/`template.deleted`. DELETE: `.delete().eq("id", id).eq("organization_id", org.orgId)`.

- [ ] **Step 6: Run all + commit**

```bash
npm run typecheck
npx vitest run tests/unit/templates-schema.test.ts
git add lib/schemas/templates.ts app/api/v1/message-templates/ tests/unit/templates-schema.test.ts
git commit -m "feat(templates): CRUD /api/v1/message-templates (Zod, RLS, audit, owner/shared)"
```

---

### Task 4: Slash-menu no composer

**Files:**
- Create: `components/inbox/composer/TemplateMenu.tsx`, `hooks/inbox/useMessageTemplates.ts`
- Modify: `components/inbox/Composer.tsx`
- Test: `tests/unit/composer-template-menu.test.tsx`

**Interfaces:**
- Consumes: `interpolateTemplate` (Task 2), GET da Task 3.
- Produces: `useMessageTemplates()` (React Query list); `<TemplateMenu open query onPick(template) onClose />` (list filtered by title/shortcut); in `Composer`, typing `/` at the BEGINNING of the text opens the menu, filters by what comes after `/`, and choosing inserts `interpolateTemplate(body, contact)` in place of `/query` (default insertion of EmojiButton).

- [ ] **Step 1: Test (failing)** — covers `/` + insertion detection logic. Extract a pure helper `resolveSlash(text): { open: boolean; query: string }` (the text starts with `/` and has no space → open, query = rest) to test without the complete DOM, and test the TemplateMenu render/filter with mocked data.

```tsx
// tests/unit/composer-template-menu.test.tsx
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { resolveSlash } from "@/components/inbox/composer/TemplateMenu";
import { TemplateMenu } from "@/components/inbox/composer/TemplateMenu";

describe("resolveSlash", () => {
  it("abre com / no início e captura o query", () => {
    expect(resolveSlash("/fech")).toEqual({ open: true, query: "fech" });
    expect(resolveSlash("/")).toEqual({ open: true, query: "" });
  });
  it("não abre se tem espaço ou não começa com /", () => {
    expect(resolveSlash("/fech agora").open).toBe(false);
    expect(resolveSlash("oi")).toEqual({ open: false, query: "" });
  });
});

describe("TemplateMenu", () => {
  const templates = [
    { id: "1", title: "Saudação", body: "Oi {{primeiro_nome}}", shortcut: "oi" },
    { id: "2", title: "Fechamento", body: "Fechado!", shortcut: "fech" },
  ];
  it("filtra por título/shortcut e devolve o escolhido", () => {
    const onPick = vi.fn();
    render(<TemplateMenu open query="fech" templates={templates as never} onPick={onPick} onClose={() => {}} />);
    fireEvent.click(screen.getByText("Fechamento"));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "2" }));
  });
});
```

- [ ] **Step 2: Run and watch fail.**

- [ ] **Step 3: Implementar `useMessageTemplates`**

```ts
// hooks/inbox/useMessageTemplates.ts
"use client";
import { useQuery } from "@tanstack/react-query";

export interface MessageTemplate {
  id: string;
  title: string;
  body: string;
  shortcut: string | null;
  owner_user_id: string | null;
}

export function useMessageTemplates() {
  return useQuery({
    queryKey: ["message-templates"],
    queryFn: async (): Promise<MessageTemplate[]> => {
      const res = await fetch("/api/v1/message-templates");
      const j = (await res.json()) as { data?: MessageTemplate[] };
      return j.data ?? [];
    },
    staleTime: 60_000,
  });
}
```

- [ ] **Step 4: Implementar `TemplateMenu` (+ `resolveSlash`)**

```tsx
// components/inbox/composer/TemplateMenu.tsx
"use client";
import type { MessageTemplate } from "@/hooks/inbox/useMessageTemplates";

/** Estado do slash-menu a partir do texto do composer. Puro (testável). */
export function resolveSlash(text: string): { open: boolean; query: string } {
  if (!text.startsWith("/")) return { open: false, query: "" };
  const rest = text.slice(1);
  if (/\s/.test(rest)) return { open: false, query: "" };
  return { open: true, query: rest };
}

interface Props {
  open: boolean;
  query: string;
  templates: MessageTemplate[];
  onPick: (t: MessageTemplate) => void;
  onClose: () => void;
}

export function TemplateMenu({ open, query, templates, onPick, onClose }: Props) {
  if (!open) return null;
  const q = query.toLowerCase();
  const filtered = templates.filter(
    (t) => t.title.toLowerCase().includes(q) || (t.shortcut ?? "").toLowerCase().includes(q),
  );
  return (
    <div
      className="absolute bottom-14 left-3 z-20 max-h-64 w-80 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
      role="listbox"
      aria-label="Templates de script"
    >
      {filtered.length === 0 ? (
        <div className="px-3 py-2 text-xs text-muted-foreground">Nenhum template. Crie em Configurações.</div>
      ) : (
        filtered.map((t) => (
          <button
            key={t.id}
            type="button"
            className="flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-muted"
            onClick={() => onPick(t)}
          >
            <span className="text-sm font-medium">{t.title}</span>
            <span className="line-clamp-1 text-xs text-muted-foreground">{t.body}</span>
          </button>
        ))
      )}
    </div>
  );
}
```

- [ ] **Step 5: Integrate into `Composer.tsx`** — the composer already receives `conversationId`; You also need the contact (name) to interpolate. Pass the contact name via new prop `contactName?: string | null` (the `InboxLayout`/`ConversationHeader` already has the contact — chain the prop). Logic:
  - `const templates = useMessageTemplates();`
  - `const slash = resolveSlash(text);`
  - Render `<TemplateMenu open={slash.open} query={slash.query} templates={templates.data ?? []} onPick={applyTemplate} onClose={...} />` dentro do container `relative` do composer.
  - `applyTemplate(t)`: `const filled = interpolateTemplate(t.body, { name: contactName ?? null }); setText(filled);` (replaces the entire `/query` with the interpolated body; focuses the textarea and moves the cursor to the end via requestAnimationFrame — EmojiButton default).
  - Enter closes the menu if opened without selecting? Keep it simple: Escape closes (`setText("")` or just hides via a state `menuDismissed`). Minimum: clicking on an item applies; clicking outside/typing space closes it (`resolveSlash` already closes with space).

- [ ] **Step 6: Run all + commit**

```bash
npm run typecheck
npx vitest run tests/unit/composer-template-menu.test.tsx
npx vitest run
git add components/inbox/composer/TemplateMenu.tsx hooks/inbox/useMessageTemplates.ts components/inbox/Composer.tsx tests/unit/composer-template-menu.test.tsx
git commit -m "feat(templates): slash-menu no composer — / abre busca e insere corpo interpolado"
```

---

### Task 5: Settings page (CRUD)

**Files:**
- Create: `app/app/templates/page.tsx`, `app/app/templates/_components/TemplatesClient.tsx`, `.../TemplateFormDialog.tsx`
- Modify: navigation sidebar (add "Templates" link) — find the nav component (`components/**/Sidebar*` or the nav of `InboxLayout`/dashboard) and follow the pattern of existing links.
- Test: `tests/unit/templates-client.test.tsx` (render da lista + abrir form; mutations mockadas)

**Interfaces:**
- Consumes: `useMessageTemplates` (Task 4) + mutations novas (create/update/delete via fetch).
- Produces: authenticated page listing templates (personal + shared, with badge), "New template" button, create/edit dialog (title, body with variable hint, shortcut, toggle shared only for manager+), delete with confirmation.

- [ ] **Step 1: Client test (failing)** — rendering of the list with mocked templates; clicking "New template" opens the dialog; save calls the mutation. (Mock the hook + the mutations.)

```tsx
// tests/unit/templates-client.test.tsx
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useMessageTemplates: () => ({
    data: [{ id: "1", title: "Saudação", body: "Oi {{primeiro_nome}}", shortcut: "oi", owner_user_id: "u1" }],
    isLoading: false,
  }),
}));

import { TemplatesClient } from "@/app/app/templates/_components/TemplatesClient";

function wrap(ui: React.ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;
}

describe("TemplatesClient", () => {
  it("lista templates e abre o form de novo", () => {
    render(wrap(<TemplatesClient canShare={true} />));
    expect(screen.getByText("Saudação")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /novo template/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run and watch fail.**

- [ ] **Step 3: Implement `TemplatesClient` + `TemplateFormDialog`** — client component: list (title, body preview, "Personal"/"Shared" badge, edit/delete actions), `<TemplateFormDialog>` (form with title, body — textarea with hint "Use {{primeiro_nome}} and {{nome}}" —, shortcut, "Share with team" checkbox only if `canShare`). Mutations via `fetch` + `queryClient.invalidateQueries(["message-templates"])`. Errors via `showApiError`.

- [ ] **Step 4: Implement `page.tsx`** — Server Component: resolves auth/org (default from other pages in `app/app/*/page.tsx`), calculates `canShare` (manager+), renders `<TemplatesClient canShare={canShare} />`. Add the "Templates" link in the side navigation following the pattern of existing items (icon via wrapper).

- [ ] **Step 5: Run everything + commit**

```bash
npm run typecheck
npx vitest run tests/unit/templates-client.test.tsx
npm run lint
git add app/app/templates/ components/ tests/unit/templates-client.test.tsx
git commit -m "feat(templates): página de settings — CRUD de templates (pessoal/compartilhado)"
```

---

### Task 6: Real E2E Proof + HANDOFF

**Files:**
- Modify: `HANDOFF-inbox-multimodal.md`
- Evidence: `.superpowers/evidence/inbox-multimodal-onda5-*.png`

- [ ] **Step 1: Environment** — dev server + WAHA + WORKING session; E2E admin login.

- [ ] **Step 2: Create template in the UI** — in `/app/templates`, create a personal template (e.g. title "Greeting", body "Hi {{primeiro_nome}}! This is from Deskcomm 👋", shortcut "hi") and a shared one. Screenshot of the list.

- [ ] **Step 3: Use `/` in the REAL conversation** — open the REAL conversation (contact with name, e.g.: "Rafael Melgaço", in the connected session), type `/` in the composer → menu opens → choose "Greeting" → confirm that the body enters the textarea with `{{primeiro_nome}}` already replaced by "Rafael". Screenshot of the opened menu + the inserted text.

- [ ] **Step 4: Send and prove in real WhatsApp** — send the entered message; confirm by SQL that the outbound has `external_id` of WAHA and `ack>=2` (delivered), and the body is the interpolated one (without residual `{{}}`). Screenshot of the sent blob.

- [ ] **Step 5: Isolation** — confirm (SQL or 2nd user) that a PERSONAL template from one seller does not appear to another; the shared appears to everyone.

- [ ] **Step 6: Suite + HANDOFF + commit** — `npm run typecheck` + `npm run lint` + `npx vitest run` greens. Update `HANDOFF-inbox-multimodal.md` (Wave 5 → status + exams; notes/snooze/AI draft as pending subwaves) and commit.

---

## Self-review (feito na escrita)

- **Spec coverage (Wave 5 — templates):** table per personal/shared seller with RLS (T1), variables (T2), CRUD with owner/role (T3), access via `/` in the conversation with insertion at the cursor (T4), CRUD of settings (T5), real test with sending to WhatsApp + isolation (T6). Internal notes/snooze/AI draft explicitly OUT of this wave (sub-waves 5.1-5.3) — scope decision recorded in Global Constraints.
- **No placeholders:** concrete code/commands/expected. The two notes (real name of the member table/role helper; signature of `fn_role_at_least`) tell us to CHECK the neighboring pattern of `webhook-sources`, leaving no logic open.
- **Type consistency:** `MessageTemplate` (T4) mirrors the columns (T1); `interpolateTemplate` (T2) consumed in T4; `createTemplateSchema` (T3) used in POST; `resolveSlash`/`TemplateMenu` (T4) consumed in Composer.
