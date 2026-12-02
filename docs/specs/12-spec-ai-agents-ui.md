---
title: Technical Spec 12 — AI Agents UI (Screens, Flows, Wireframes)
parent: docs/research/pre-development/ai-agent-framework-deskcomm-whatsapp/09-handoff.md
depends_on: 09-spec-frontend-backend-integration.md, 10-spec-ai-agents-runtime.md, 11-spec-mcp-server-internal.md
related: 10-spec-ai-agents-runtime.md, 11-spec-mcp-server-internal.md
version: 0.1
status: draft (pre-implementation)
date: 2026-05-05
owner: Rafael Melgaço
---

# Spec 12 — AI Agents UI (Screens, Flows, Wireframes)

> Complete screen map, navigation flows, ASCII wireframes, shadcn components, form validation, error states and interaction with endpoints (Spec 10) and MCP catalog (Spec 11). Maintains the project's locked design system (Sage + Atkinson Hyperlegible + Aerada + Phosphor — see memory `project_design_system_locked`).

---

## 1. Overview

### 1.1 Screen map

```
/ai/agents                          → Lista (entry point, no menu lateral)
   │
   ├─ /ai/agents/new                → Wizard de criação (mesma UI do edit, mas vazia)
   │
   ├─ /ai/agents/:id                → Detail (inclui aba Runs, aba Test, botões de ação)
   │     ├─ tab: configuration      → form de edição (cria nova versão draft no save)
   │     ├─ tab: test               → painel de dry-run com trace
   │     ├─ tab: runs               → log de execuções
   │     └─ tab: history            → versões anteriores
   │
   └─ /ai/credentials               → Gestão de provider keys (org-level)
```

### 1.2 Menu accessibility

Adds "AI Agents" item to the main sidebar, between "Pipelines" and "Settings", visible to `manager+`. Phosphor icon `Robot` or `Brain`.

### 1.3 Stack UI

- Next.js 15 App Router, Server Components por default
- Forms: `react-hook-form` + Zod (mesmas schemas Spec 10)
- shadcn/ui new-york + custom Sage palette
- Server Actions for save/publish (does not call fetch directly from the client)
- Realtime: Supabase channel `ai_agent_runs:org_id=eq.X` to update the run log live

---

## 2. Screen: `/ai/agents` (List)

### 2.1 Wireframe

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  Agentes IA                                            [+ Novo agente]      │
│                                                                             │
│  Gerencie agentes que respondem mensagens WhatsApp automaticamente.         │
│                                                                             │
│  [🔍 Buscar nome...]   Status: [Todos ▾]   Sessão: [Todas ▾]                │
│                                                                             │
│  ┌─ Suporte Pré-venda ──────────────────────────────────── [⋯] Editar ──┐  │
│  │  🟢 Publicado v3 · Prioridade 10 · Sessão "Loja-1" · gpt-5-mini       │  │
│  │  Última execução: há 2 min · 142 runs hoje · $0.43                    │  │
│  │  Trigger: message · ignora grupos · keyword "preço|valor"             │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
│  ┌─ Cobrança Pós-venda ─────────────────────────────────── [⋯] Editar ──┐  │
│  │  ⚪ Pausado · Última versão v2 · Sessão "Loja-1" · claude-haiku-4-5    │  │
│  │  Última execução: há 1 dia · 0 runs hoje · $0.00                      │  │
│  │  Trigger: message · horário 09:00-18:00                               │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
│  ┌─ Captação Lead Quente ───────────────────────────────── [⋯] Editar ──┐  │
│  │  🟡 Rascunho v1 (nunca publicado) · Sessão não definida               │  │
│  │  ⚠ Configuração incompleta — finalize antes de publicar                │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Componentes

- `<AgentsList />` (Server Component) — fetch via `GET /api/v1/ai/agents` (organization_id do JWT)
- `<AgentCard />` per line — Server Component
- `<AgentRowMenu />` (Client) — dropdown with Edit / Duplicate / Pause/Unpause / Rename / Archive
- `<AgentsListFilters />` (Client, useQueryState para URL persistence)

### 2.3 Estados

- **Empty**: empty state with Sage illustration + CTA "Create your first agent"
- **Insufficient permission** (`viewer`): shows read-only list without "+New" button
- **Error 5xx**: card with retry button + Sentry-correlated request id

### 2.4 Menu actions (⋯)

| Action | Endpoint | Confirmation | Audit |
|---|---|---|---|
| Edit | navigate `/ai/agents/:id` | — | — |
| Duplicar | `POST /agents/:id:duplicate` | — | `ai_agent.duplicated` |
| Renomear | `PATCH /agents/:id` (modal inline) | — | `ai_agent.renamed` |
| Pause | `POST /agents/:id:pause` | "Are you sure? Agent stops responding" | `ai_agent.paused` |
| Unpause | `unpauseAgentAction` (clear `paused_at`; the version was never published) | — | `ai_agent.updated` (`metadata.unpaused`) |
| Archive | `DELETE /agents/:id` | "This action is reversible for 30 days" | `ai_agent.archived` |

---

## 3. Screen: `/ai/agents/:id` (Detail / Edit)

### 3.1 Header

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ← Agentes IA                                                                │
│                                                                             │
│  Suporte Pré-venda                       🟢 Publicado v3                    │
│  Última edição: há 5 min por Rafael      [Salvar rascunho]  [Publicar v4]   │
│                                                                             │
│ ┌──────────────────────────────────────────────────────────────────────────┐│
│ │ [Configuração] [Testar] [Execuções] [Histórico]                          ││
│ └──────────────────────────────────────────────────────────────────────────┘│
```

- "Save draft" creates new version `status='draft'` (without affecting production).
- "Publish v4" is only enabled if there is a draft with differences vs the published version and validations pass.
- Status indicator in header is a Badge:
  - 🟢 `published_version_id != null && paused_at == null && draft inexistente` — just published
  - 🟡 `published_version_id != null && paused_at == null && draft existente` — publicado + draft pendente ("v3 publicada, v4 em rascunho")
  - ⚪ `paused_at != null` (paused: only record `paused_at`, the version remains published and `published_version_id` remains) or `published_version_id == null` (never published). The living rule is `estadoDoAgente` in `lib/ai/agents/no-ar.ts`
  - 🔴 version is invalid (credential deleted, session offline) — blocks publish

### 3.2 Tab: Configuration (main form)

Layout 2 columns on desktop, stack on mobile.

```
┌─ Coluna esquerda ─────────────────────┬─ Coluna direita ─────────────────────┐
│                                       │                                      │
│ ## Identificação                      │ ## Provider & Modelo                 │
│                                       │                                      │
│ Nome do agente *                      │ Provider *                           │
│ [Suporte Pré-venda          ]         │ [Anthropic ▾]                        │
│                                       │                                      │
│ Descrição                             │ Modelo *                             │
│ [Tira dúvidas de catálogo  ]          │ [Claude Sonnet 4.6 ▾]                │
│                                       │ Janela 200k · $3/$15 por 1M tokens   │
│ Prioridade                            │                                      │
│ [10] (maior = roda primeiro)          │ Credencial (API key) *               │
│                                       │ [Produção (•••• abcd) ▾]             │
│ ## Prompt do sistema                  │  ↳ Validada · 8 modelos disponíveis  │
│                                       │ [+ Nova credencial]                  │
│ Você é um assistente da Loja X...     │                                      │
│ [textarea grande, monospace,          │ ## Limites                           │
│  contador de tokens em tempo real]    │                                      │
│                                       │ Passos máximos       [10] (1-25)     │
│ 📊 412 tokens estimados               │ Orçamento de tokens  [50000]         │
│                                       │ Orçamento de custo   [50] cents      │
│ ## Tools (MCP)                        │                                      │
│                                       │ ## WhatsApp                          │
│ Selecione as ferramentas que          │                                      │
│ este agente pode usar:                │ Sessão *                             │
│                                       │ [Loja-1 (5511...) ▾]                 │
│ 🔍 Leitura                            │  ↳ 🟢 working                        │
│ ☑ Buscar contatos                     │                                      │
│ ☑ Histórico de conversa               │ ## Gatilhos                          │
│ ☑ Listar pedidos do contato           │                                      │
│ ☐ Listar pipelines                    │ Eventos                              │
│                                       │ ☑ Mensagem recebida                  │
│ ✏️  Escrita                           │ ☐ Reação a mensagem                  │
│ ☐ Criar pedido                        │                                      │
│ ☐ Mover pedido de etapa               │ Filtros                              │
│ ☐ Atualizar pedido                    │ ☑ Ignorar grupos                     │
│                                       │ ☑ Ignorar mensagens minhas           │
│ 📞 Especiais                          │                                      │
│ ☑ Pedir atendente humano              │ Palavra-chave (regex)                │
│   (recomendado)                       │ [^!preço|valor          ]            │
│                                       │ ↳ Apenas mensagens que casam         │
│                                       │                                      │
│                                       │ Horário comercial                    │
│                                       │ ☑ Ativar                             │
│                                       │ Fuso [America/Sao_Paulo ▾]           │
│                                       │ De [09:00] Até [18:00]               │
│                                       │                                      │
│                                       │ ## Handoff                           │
│                                       │                                      │
│                                       │ ☑ Permitir agente pedir atendente    │
│                                       │   (via tool MCP)                     │
│                                       │                                      │
│                                       │ Palavras-chave de handoff direto     │
│                                       │ (bypassa LLM, vai direto para fila)  │
│                                       │ [chip] falar com humano [×]          │
│                                       │ [chip] atendente       [×]           │
│                                       │ [chip] pessoa real     [×]           │
│                                       │ [+ Adicionar]                        │
└───────────────────────────────────────┴──────────────────────────────────────┘
```

### 3.2.1 Agent follow-up and feedback

In version editing, the **Follow-up** section exposes independent controls:

- `callback_enabled`: allows the agent to schedule new promised follow-ups. The
missing field in old versions is shown as enabled. Turning it off hides
the specific creation by the Conversator and Operator, without removing consultation or
cancellation of existing returns.
- `enabled` and `flow_pointer_ids`: continue to control only the flows
automatic published. The callback control does not deselect these fields or
clears the stream selection.

O PATCH envia somente a propriedade alterada dentro de `followup`; o servidor
preserves the other properties of the version.

### 3.3 Form validations (Zod, synchronized with Spec 10)

| Field | Rule | Message |
|---|---|---|
| name | min 1, max 100, unique in org | "Name required / Already exists" |
| priority | int 0-100 | "Priority between 0 and 100" |
| system_prompt | min 10, max 50000 | "Prompt muito curto/longo" |
| provider | enum 3 valores | — |
| model | exists in `ai_models` for the provider | "Model unavailable" |
| credential_id | exists, is_active, validated, same provider | "Credential not validated / other provider" |
| tool_ids | catalog subset MCP | "Unknown Tool: X" |
| channel_session_id | exists, status='working' | "Session WhatsApp is not connected" |
| max_steps | 1-25 | — |
| token_budget | 1000-500000 | — |
| cost_budget_cents | 1-10000 | — |
| keyword_regex | valid regex | "Invalid regex" (try/catch new RegExp) |
| business_hours | from < to | "End time must be greater than start" |
| handoff_keywords | array, each item min 2 chars | — |

### 3.4 Save/publish states

```
┌─ Estado: clean (versão atual igual à publicada) ─┐
│ [Salvar rascunho — desativado]                   │
│ [Publicar — desativado]                          │
│ "Sem alterações pendentes"                       │
└───────────────────────────────────────────────────┘

┌─ Estado: dirty (alteração não salva) ────────────┐
│ [Salvar rascunho]                                │
│ [Publicar — desativado, salve primeiro]          │
└───────────────────────────────────────────────────┘

┌─ Estado: draft saved (rascunho v4 salvo) ────────┐
│ [Salvar rascunho — desativado, sem mudanças]     │
│ [Publicar v4]                                    │
│ "Rascunho v4 salvo. Publique para ativar."       │
└───────────────────────────────────────────────────┘

┌─ Estado: invalid (validação falhou) ─────────────┐
│ [Publicar — desativado com tooltip do erro]      │
│ ⚠ Credencial Anthropic não validada              │
│ ⚠ Sessão WhatsApp offline                        │
└───────────────────────────────────────────────────┘
```

### 3.5 Modal "Publicar v4"

```
┌────────────────────────────────────────────────────────┐
│ Publicar v4 do agente "Suporte Pré-venda"?            │
│                                                        │
│ Mudanças vs v3 publicada:                              │
│  + Modelo: gpt-5-mini → claude-sonnet-4-6              │
│  + Tool adicionada: crm_create_lead                    │
│  + Prompt: 412 tokens (era 380)                        │
│                                                        │
│ Após publicar, v4 entra em produção imediatamente.     │
│ V3 vai pra histórico (recuperável).                    │
│                                                        │
│           [Cancelar]      [Confirmar publicação]       │
└────────────────────────────────────────────────────────┘
```

---

## 4. Tab: Testar

### 4.1 Wireframe

```
┌─ Testar agente (rascunho v4) ───────────────────────────────────────────────┐
│                                                                             │
│ Envie uma mensagem de exemplo. O agente roda em modo dry-run                │
│ — não envia ao WhatsApp do cliente.                                         │
│                                                                             │
│ Mensagem:                                                                   │
│ ┌─────────────────────────────────────────────────────────────────────────┐ │
│ │ Oi, qual o preço do tênis Nike Air Max 90?                              │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
│ Contato simulado (opcional):                                                │
│ Nome: [Cliente Teste     ]   Telefone: [+5511999999999]                    │
│                                                                             │
│                                              [Limpar]  [▶ Executar teste]   │
│                                                                             │
│ ─────────────────────────────────────────────────────────────────────────── │
│                                                                             │
│ ## Resultado (run #abc123 · concluído em 3.2s)                              │
│                                                                             │
│ 📊 Métricas: 1240 tokens in / 312 tokens out · $0.0042 · 3 passos           │
│                                                                             │
│ ▼ Trace de execução                                                         │
│                                                                             │
│ ① 12:34:01.412  → LLM (claude-sonnet-4-6)                                   │
│    ⤷ tool_call: crm_search_contacts({ query: "+5511999999999" })           │
│       ✓ 1 contato (Cliente Teste, criado agora)                            │
│                                                                             │
│ ② 12:34:01.834  → LLM                                                       │
│    ⤷ tool_call: crm_get_conversation_history({ conversation_id: "..." })   │
│       ✓ 0 mensagens anteriores                                              │
│                                                                             │
│ ③ 12:34:02.456  → LLM                                                       │
│    ⤷ resposta final (sem tool):                                             │
│       "Olá! O Nike Air Max 90 está R$ 549,90 com 10% off no Pix..."        │
│                                                                             │
│ 📨 Mensagem que SERIA enviada:                                              │
│    Para: +5511999999999 (sessão Loja-1)                                     │
│    "Olá! O Nike Air Max 90 está R$ 549,90 com 10% off no Pix..."           │
│                                                                             │
│    [📋 Copiar resposta]                                                     │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 4.2 Comportamento

- **"Run Test"** button calls `POST /api/v1/ai/agents/:id/versions/:vid:test` with the latest **draft version** (not the published one — that's the point: test BEFORE you publish).
- Response comes as a `ai_agent_runs` row with `is_dry_run=true`.
- Trace rendered with `<RunTrace />` component — collapse by step, syntax highlighting in JSON args/results.
- Dry-run cost **counts in the tenant's monthly budget** (visible warning: "This test consumes real credits from the provider").
- Limit: 5 tests per minute per agent (rate limit anti-UX loop).

---

## 5. Tab: Executions

### 5.1 Wireframe

```
┌─ Execuções do agente ───────────────────────────────────────────────────────┐
│                                                                             │
│ [Hoje ▾]   Status: [Todos ▾]   [⟳ Atualizar]                                │
│                                                                             │
│ Métricas hoje: 142 runs · 138 sucesso · 2 handoff · 2 falha · $0.43         │
│                                                                             │
│ Tempo            Conversa         Status      Steps   Tokens     Custo      │
│ ─────────────────────────────────────────────────────────────────────────── │
│ 12:34:02 (3s)    +5511...9876     ✓ ok        3       1552       $0.0042   │
│ 12:33:48 (2s)    +5511...8432     ⤴ handoff   1       0          $0.0001   │
│ 12:31:15 (5s)    +5511...1122     ✓ ok        4       2034       $0.0058   │
│ 12:28:02 (timeout) +5511...3344   ✗ aborted   10      48000      $0.1340   │
│   ⚠ token_budget_exceeded                                                   │
│ ...                                                                         │
│                                                          [Carregar mais]    │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 5.2 Detail (drawer when clicking on the line)

Side drawer with the same UI trace as the Test Tab, plus:
- Link "View conversation" → navigates to `/conversations/:id` with highlighted message
- Link "View original inbound" → message drawer
- "Report problem" button → opens feedback modal linked to `run_id`

### 5.3 Realtime

- Supabase channel `ai_agent_runs:agent_id=eq.X` → toast when new run completes: "New run: ✓ 3.2s"
- Table updates top-to-bottom without scroll loss

---

## 6. Tab: Version history

### 6.1 Wireframe

```
┌─ Versões deste agente ──────────────────────────────────────────────────────┐
│                                                                             │
│ ● v4   Rascunho atual          editado há 5 min                  [Editar]   │
│ ●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●│
│ ✓ v3   Publicada               desde 2026-04-30          [Diff vs v4][Reverter]│
│ ──     v2   Substituída              em 2026-04-22                    [Diff]│
│ ──     v1   Substituída              em 2026-04-15                    [Diff]│
└─────────────────────────────────────────────────────────────────────────────┘
```

- Diff shows system_prompt in side-by-side (react-diff-viewer), tools like add/remove chips, provider/model/limits changes in table.
- "Revert" creates a new v5 version identical to v3 and publishes it (does not republish directly — preserves version order).

---

## 7. Screen: `/ai/credentials`

### 7.1 Wireframe

```
┌─ Credenciais de IA (org-level) ─────────────────────────────────────────────┐
│                                                                             │
│ Adicione suas chaves de API dos provedores. Elas são cifradas               │
│ e usadas apenas para chamadas de agentes desta organização.                 │
│                                                                             │
│                                                  [+ Adicionar credencial]   │
│                                                                             │
│ ┌─ Anthropic ─────────────────────────────────────────────────────────────┐ │
│ │ Produção         •••• abcd       ✓ Validada (há 2h)         [Excluir]   │ │
│ │   ↳ usada em: Suporte Pré-venda, Cobrança Pós-venda                     │ │
│ │                                                                         │ │
│ │ Sandbox          •••• xyz9       ✓ Validada (há 5d)         [Excluir]   │ │
│ │   ↳ não usada por nenhum agente                                         │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
│ ┌─ OpenAI ────────────────────────────────────────────────────────────────┐ │
│ │ Sem credenciais cadastradas. [+ Adicionar OpenAI]                       │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
│ ┌─ Google ────────────────────────────────────────────────────────────────┐ │
│ │ Sem credenciais cadastradas. [+ Adicionar Google]                       │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 7.2 Modal "Adicionar credencial"

```
┌─────────────────────────────────────────────────────────┐
│ Nova credencial                                         │
│                                                         │
│ Provider                                                │
│ ( ) Anthropic    (•) OpenAI    ( ) Google              │
│                                                         │
│ Rótulo                                                  │
│ [Produção                                ]              │
│   ↳ usado para identificar nas configurações            │
│                                                         │
│ API key                                                 │
│ [sk-proj-•••••••••••••••••••••••••••••••••]            │
│   ↳ obtida em platform.openai.com/api-keys              │
│   ↳ permissão mínima: model:read, model:invoke          │
│                                                         │
│ ⚠ Será armazenada cifrada. Não conseguiremos mostrar    │
│ a key novamente após salvar.                            │
│                                                         │
│              [Cancelar]    [Salvar e validar]           │
└─────────────────────────────────────────────────────────┘
```

- "Salvar e validar" → POST `/api/v1/ai/credentials`. Toast: "Credencial salva. Validando..."
- After async validation (1-3s): green toast "Validated — 8 models available" OR red "Error: Invalid API key"
- If failed, credential is `is_active=true` but `validated_at=null`. UI blocks use until revalidated.

### 7.3 Excluir credencial

- Block: if `credential_id` is in use by any published `ai_agent_versions` → error 409 "In use by X agents. Replace before deleting."
- Confirmation modal highlighting consequence.

---

## 8. Componentes compartilhados

| Componente | Path | Responsabilidade |
|---|---|---|
| `<AgentStatusBadge />` | `app/(app)/ai/agents/_components/` | Render do estado (published/draft/paused/invalid) |
| `<AgentCard />` | ditto | List row |
| `<AgentForm />` | ditto | Main form (configuration) |
| `<ToolPicker />` | ditto | Checklist of MCP tools, grouped by category |
| `<ModelPicker />` | ditto | Dropdown provider + template, with price |
| `<CredentialPicker />` | ditto | Credentials dropdown filtered by provider |
| `<TriggerEditor />` | ditto | Filters UI (events, regex, time) |
| `<RunTrace />` | same | Render step-by-step trace JSON |
| `<RunsTable />` | ditto | Realtime runs table |
| `<VersionDiff />` | ditto | Side-by-side version diff |
| `<HandoffKeywordsInput />` | idem | Chips input para keywords |
| `<TokenCounter />` | `lib/ui/` | Contador de tokens reativo (gpt-tokenizer no client) |

---

## 9. Server Actions

```ts
// app/(app)/ai/agents/_actions.ts

'use server'

export async function saveAgentDraftAction(agentId: string, formData: FormData) {
  // 1. Parse via Zod (mesmo schema do POST /versions)
  // 2. POST /api/v1/ai/agents/:id/versions internamente
  // 3. revalidatePath('/ai/agents/[id]')
  // 4. return { ok, version_id, errors? }
}

export async function publishAgentAction(agentId: string, versionId: string) {
  // 1. POST /api/v1/ai/agents/:id:publish
  // 2. revalidatePath('/ai/agents')
  // 3. revalidatePath('/ai/agents/[id]')
  // 4. return { ok, errors? }
}

export async function testAgentAction(agentId: string, versionId: string, message: string) {
  // 1. POST /api/v1/ai/agents/:id/versions/:vid:test
  // 2. return run object (com trace completa)
}

// ... duplicate, pause, archive, rename, addCredential, deleteCredential
```

---

## 10. Critical flows (sequence)

### 10.1 Create first agent (new user)

```
User                  UI                    API                     DB
 │                     │                     │                      │
 │ /ai/agents          │                     │                      │
 │────────────────────>│                     │                      │
 │                     │ GET /agents         │                      │
 │                     │────────────────────>│                      │
 │                     │                     │ select published+draft│
 │                     │                     │─────────────────────>│
 │                     │ empty list          │                      │
 │                     │<────────────────────│                      │
 │ "+ Novo agente"     │                     │                      │
 │────────────────────>│                     │                      │
 │                     │ /ai/agents/new      │                      │
 │                     │ load picker data:   │                      │
 │                     │  - GET /providers   │                      │
 │                     │  - GET /credentials │                      │
 │                     │  - GET /channel-sess│                      │
 │                     │  - GET /mcp/tools   │                      │
 │ preenche form       │                     │                      │
 │ (precisa de creds)  │                     │                      │
 │ "+ Nova credencial" │                     │                      │
 │────────────────────>│ modal               │                      │
 │ cola key            │                     │                      │
 │ "Salvar e validar"  │                     │                      │
 │────────────────────>│ POST /credentials   │                      │
 │                     │────────────────────>│ encrypt+insert       │
 │                     │                     │─────────────────────>│
 │                     │ 201 + valid async   │                      │
 │                     │<────────────────────│ ping provider        │
 │                     │                     │ /v1/models           │
 │                     │                     │ update validated_at  │
 │                     │                     │─────────────────────>│
 │ continua form       │                     │                      │
 │ "Salvar rascunho"   │                     │                      │
 │────────────────────>│ saveAgentDraftAction│                      │
 │                     │ POST /agents (cria) │                      │
 │                     │────────────────────>│ insert agent+version │
 │                     │                     │─────────────────────>│
 │                     │ 201                 │                      │
 │                     │<────────────────────│                      │
 │ redirect /:id       │                     │                      │
 │ → tab Testar        │                     │                      │
 │ envia sample msg    │                     │                      │
 │────────────────────>│ testAgentAction     │                      │
 │                     │ POST /test          │                      │
 │                     │────────────────────>│ run agent loop       │
 │                     │                     │ (Spec 10 §6)         │
 │                     │ trace + final text  │                      │
 │                     │<────────────────────│                      │
 │ vê resultado, OK    │                     │                      │
 │ "Publicar v1"       │                     │                      │
 │────────────────────>│ publishAgentAction  │                      │
 │                     │ POST /:publish      │                      │
 │                     │────────────────────>│ atomic version flip  │
 │                     │                     │ event_log emit       │
 │                     │                     │─────────────────────>│
 │ Badge: 🟢 Publicado │                     │                      │
 │<────────────────────│                     │                      │
```

### 10.2 Message WhatsApp received → agent responds

```
Cliente WhatsApp     WAHA           Webhook handler   event_log    Dispatcher cron   /agents/run    AI Gateway   MCP Server   Supabase     WAHA
   │                  │                  │                │              │                │              │             │             │           │
   │ "Quanto é X?"    │                  │                │              │                │              │             │             │           │
   │─────────────────>│                  │                │              │                │              │             │             │           │
   │                  │ POST /webhooks   │                │              │                │              │             │             │           │
   │                  │─────────────────>│                │              │                │              │             │             │           │
   │                  │                  │ HMAC verify    │              │                │              │             │             │           │
   │                  │                  │ insert message │              │                │              │             │             │           │
   │                  │                  │───────────────────────────────────────────────────────────────────────────────────────────>│           │
   │                  │                  │ insert event_log dispatch     │                │              │             │             │           │
   │                  │                  │───────────────────────────────────────────────>│              │             │             │           │
   │                  │ 200 OK           │                │              │                │              │             │             │           │
   │                  │<─────────────────│                │              │                │              │             │             │           │
   │                  │                  │                │              │ pull events    │              │             │             │           │
   │                  │                  │                │              │ match agent    │              │             │             │           │
   │                  │                  │                │              │ check budget   │              │             │             │           │
   │                  │                  │                │              │ insert run     │              │             │             │           │
   │                  │                  │                │              │ POST run       │              │             │             │           │
   │                  │                  │                │              │───────────────>│              │             │             │           │
   │                  │                  │                │              │                │ load version │             │             │           │
   │                  │                  │                │              │                │ decrypt key  │             │             │           │
   │                  │                  │                │              │                │ history+inbound mcp tools │             │             │           │
   │                  │                  │                │              │                │ generate     │             │             │           │
   │                  │                  │                │              │                │─────────────>│             │             │           │
   │                  │                  │                │              │                │              │ tool_call   │             │           │
   │                  │                  │                │              │                │<─────────────│             │             │           │
   │                  │                  │                │              │                │ exec tool    │             │             │           │
   │                  │                  │                │              │                │─────────────────────────────>│           │             │           │
   │                  │                  │                │              │                │              │             │ supabase q  │           │
   │                  │                  │                │              │                │              │             │────────────>│           │
   │                  │                  │                │              │                │              │ result      │             │           │
   │                  │                  │                │              │                │<─────────────────────────────│           │             │           │
   │                  │                  │                │              │                │ generate (final)            │             │           │
   │                  │                  │                │              │                │─────────────>│             │             │           │
   │                  │                  │                │              │                │ "R$ 549,90"  │             │             │           │
   │                  │                  │                │              │                │<─────────────│             │             │           │
   │                  │                  │                │              │                │ sendText                                            ││
   │                  │                  │                │              │                │──────────────────────────────────────────────────────>│
   │                  │ relay to client  │                │              │                │                                                      │
   │ "R$ 549,90"      │<─────────────────│                │              │                │ update run completed                                 │
   │<─────────────────│                  │                │              │                │ insert outbound message                              │
   │                  │                  │                │              │                │ event run_completed                                  │
```

### 10.3 Handoff por keyword (bypassa LLM)

```
... mesma sequência até entrar no /agents/run ...
                                               │ load version
                                               │ check inbound vs handoff_keywords
                                               │ MATCH "falar com humano"
                                               │ skip LLM, call finalizeHandoff
                                               │ → assign conversation to user
                                               │ → run.status = 'handoff'
                                               │ → event handoff_triggered
                                               │ → no WAHA send (or canned message
                                               │    "Conectando com atendente...")
```

---

## 11. Acessibilidade & i18n

- All labels in PT-BR (project rule)
- Atkinson Hyperlegible is already dyslexia-friendly
- ARIA labels on status badges
- Expandable Trace navigable by keyboard (Tab/Shift+Tab + Enter)
- Toasts com ARIA live region
- Long forms: skip-link "Jump to action buttons"

---

## 12. UI Telemetry

- `ai_agent.create_started` (clicked "+ Novo")
- `ai_agent.draft_saved` (Server Action)
- `ai_agent.published` (Server Action)
- `ai_agent.tested` (Server Action)
- `ai_agent.config_validation_failed` (Zod errors)
- `ai_credential.added` (modal salvou)

All via `/api/v1/audit` or already captured by Server Actions issuing audit log.

---

## 13. Performance

- Paginated list (default 25/page) with base64+HMAC cursor (Spec 09)
- Realtime only in the Runs tab (subscribe when open, unsubscribe when switching)
- Token counter no client (gpt-tokenizer ~30kb gzip) — debounce 200ms
- Save / Publish: skeleton during Server Action; optimistic for quick fields (rename), pessimistic for changes with side effects (publish)

---

## 14. Definition of Done (UI)

1. 3 screens implemented: list, detail (4 tabs), credentials
2. All Zod validations synchronized with Spec 10
3. Server Actions for all buttons with side effect
4. Realtime in the Runs tab
5. Functional version diff
6. Test mode renders clickable trace step-by-step
7. Empty states + erros 4xx/5xx tratados
8. RBAC respected (viewer sees read-only, manager full-read, admin write)
9. Token counter live no system prompt
10. Credential deletion modal blocks if in use
11. Skeleton/loading states on all screens
12. Mobile: forms colapsam para single column < 768px
13. Audit log entries aparecem ao publicar / arquivar

---

## 15. Cross-references

- Spec 10 — endpoints + schema that this UI consumes
- Spec 11 — catalog MCP that populates ToolPicker
- Spec 09 — frontend-backend integration (cursor, request id, error handling)
- Memory `project_design_system_locked` — Sage + Atkinson + Aerada
