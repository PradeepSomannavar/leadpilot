# Interface map

This list was extracted from the navigation catalog (`lib/navigation/catalogo.ts`) on 2026-10-10.
The catalog takes precedence over this file: if the screen says something different, the screen is
right.
For a live lookup, see the 'Como consultar na hora' section in SKILL.md.

## Atendimento

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Inbox | Atendimento → Inbox `/app/inbox` | WhatsApp conversations, with you and the AI assisting side by side. | everyone | Shows how many conversations are waiting for a person (Fila tab). |
| Radar | Atendimento → Radar `/app/radar` | Conversations that have gone cold but are still open—at risk of dying without a reply. | everyone |  |
| Agenda | Atendimento → Agenda `/app/agenda` | Your and your team's scheduled appointments, who they are with, and who is handling them. | everyone |  |
| Respostas rápidas | Atendimento → Respostas rápidas `/app/templates` | Saved scripts for faster replies, yours or your team's. | everyone |  |

## CRM

Hub: "Ver tudo em CRM" → `/app/crm`

### Day-to-day sales

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Prospecção | CRM → Hub "Ver tudo em CRM" → Prospecção `/app/prospecting` | Find companies and conduct gradual outreach with AI. | administrator |  |
| Funis | CRM → Funis `/app/kanban` | Your sales pipelines—select one to open the customer board. | everyone |  |
| Campanhas | CRM → Hub "Ver tudo em CRM" → Campanhas `/app/campaigns` | Message a list of contacts you choose, at a pace that suits the number. | everyone |  |
| Contatos | CRM → Contatos `/app/contacts` | The people on the other side of the conversation and their history. | everyone |  |
| Empresas | CRM → Hub "Ver tudo em CRM" → Empresas `/app/companies` | B2B records—legal name, CNPJ, and decision-makers. | everyone | Appears only when the `crm_b2b` module is enabled. |
| Pessoas | CRM → Hub "Ver tudo em CRM" → Pessoas `/app/people` | Decision-makers and contacts linked to companies, with multiple phone numbers. | everyone | Appears only when the `crm_b2b` module is enabled. |
| Tarefas | CRM → Tarefas `/app/tasks` | Agreed tasks with deadlines—and overdue tasks no one has completed. | everyone |  |
| Planos de tarefa | CRM → Hub "Ver tudo em CRM" → Planos de tarefa `/app/tasks/planos` | Reusable task sequences—create once and apply to each deal. | everyone |  |
| Chamadas | CRM → Hub "Ver tudo em CRM" → Chamadas `/app/calls` | Call history (AI voice) with transcripts. | manager or higher |  |
| Comandas | CRM → Hub "Ver tudo em CRM" → Comandas `/app/comandas` | What was done, by whom, and how much the customer pays. | everyone | Appears only when the `financeiro` module is enabled. |

### Prepare the sale

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Produtos | CRM → Hub "Ver tudo em CRM" → Produtos `/app/products` | The store catalog, including the prices the AI agent uses when replying. | everyone |  |
| Importações | CRM → Hub "Ver tudo em CRM" → Importações `/app/imports` | CSV/XLSX batches of companies, people, and phone numbers. | manager or higher | Appears only when the `crm_b2b` module is enabled. |
| Etapas do funil | CRM → Hub "Ver tudo em CRM" → Etapas do funil `/app/settings/tenant/pipelines` | Pipeline columns, business vocabulary, and loss reasons. At the top, Exportar funis and Importar funis transfer pipelines and their stages to another organization (reapplying the same file does not create duplicates). | manager or higher |  |

### Close the sale

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Propostas | CRM → Hub "Ver tudo em CRM" → Propostas `/app/proposals` | Draft, review, and send business proposals—from quote to acceptance. | everyone | Appears only when the `propostas` feature is enabled. |

## Agente de IA

Hub: "Ver tudo em IA" → `/app/ai`

### Set up the agent

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Agentes | Agente de IA → Agentes `/app/ai/agents` | The agents serving customers for you: instructions, model, tools, and publishing. | manager or higher |  |
| Follow-ups | Agente de IA → Follow-ups `/app/ai/followups` | How the agent resumes a conversation that has gone cold so none are left unanswered. | manager or higher |  |
| Fluxos de atendimento | Agente de IA → Hub "Ver tudo em IA" → Fluxos de atendimento `/app/ai/atendimento` | Questions the AI asks during a conversation, with answers saved to the customer's record. | manager or higher | Appears only when the `fluxos_atendimento` module is enabled. |
| Roteadores | Agente de IA → Hub "Ver tudo em IA" → Roteadores `/app/ai/routers` | Which agent handles each conversation and when a human takes over. | manager or higher |  |
| Credenciais | Agente de IA → Hub "Ver tudo em IA" → Credenciais `/app/ai/credentials` | The AI provider key agents use to think. | manager or higher |  |
| Provedores | Agente de IA → Hub "Ver tudo em IA" → Provedores `/app/ai/providers` | Enable Jev for quick decisions and choose which intelligence handles each part of the system. | manager or higher |  |

### Train the agent

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Conhecimento | Agente de IA → Hub "Ver tudo em IA" → Conhecimento `/app/ai/knowledge/sources` | Materials the agent consults before answering questions about your business. | manager or higher |  |
| Memória | Agente de IA → Hub "Ver tudo em IA" → Memória `/app/ai/memory` | What the agent has learned about your operation and reuses. | manager or higher |  |
| Skills | Agente de IA → Hub "Ver tudo em IA" → Skills `/app/ai/skills` | Actions the agent can perform on its own during customer service. | manager or higher |  |

### Monitor the agent

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Casos | Agente de IA → Casos `/app/ai/cases` | Customer-service cases handled by the agent, from start to resolution. | agent (human) or higher | Shows how many cases are waiting for a person. |
| Alertas | Agente de IA → Hub "Ver tudo em IA" → Alertas `/app/ai/inbox` | What the AI found and needs you to decide. | everyone |  |
| Aviso no WhatsApp | Agente de IA → Hub "Ver tudo em IA" → Aviso no WhatsApp `/app/ai/cases/avisos` | Receive a WhatsApp notification when the assistant opens a case. | administrator |  |
| Propostas | Agente de IA → Hub "Ver tudo em IA" → Propostas `/app/ai/proposals` | Improvements the AI suggests for itself, awaiting your decision. | everyone |  |
| Execuções | Agente de IA → Hub "Ver tudo em IA" → Execuções `/app/ai/runs` | What the AI did—and what happened and what to do when it failed. | manager or higher |  |
| Uso e orçamento | Agente de IA → Hub "Ver tudo em IA" → Uso e orçamento `/app/ai/usage` | How much the AI consumed and the monthly spending limit. | manager or higher |  |

## Channels

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Conexões | Canais → Conexões `/app/connections` | Your WhatsApp numbers: via QR or Meta's official channel, with health, reconnection, and templates. | administrator | Shows a connection health indicator. The Agendar pausa button is for maintenance windows. |
| Nuvemshop | Canais → só pela busca → Nuvemshop `/app/integrations/nuvemshop` | Connect the store to bring orders and customers into the CRM. | administrator | Not in the menu; accessible only through search. |
| Webhooks | Canais → Webhooks `/app/webhooks` | Notify other systems when something happens here. | manager or higher |  |

## Analytics

Hub: "Ver tudo em Análise" → `/app/analise`

### Money

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Faturamento | Análise → Hub "Ver tudo em Análise" → Faturamento `/app/faturamento` | How much came in, by which method, and how much each person is due. | everyone |  |
| Honorários | Análise → Hub "Ver tudo em Análise" → Honorários `/app/honorarios` | The billing model for each case and the installment schedule. | everyone | Appears only when the `honorarios` module is enabled. |

### Period metrics

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Desempenho | Análise → Desempenho `/app/metrics` | Pipeline and agent performance over the last 30 days. | everyone |  |
| Meta Ads | Análise → Meta Ads `/app/ads/meta` | Cost per result for campaigns that bring people here. | manager or higher |  |
| Atividades | Análise → Atividades `/app/activities` | A report of what the team and agents did during the period: how much, who, and what type. | everyone |  |
| Painel de atendimento | Análise → Hub "Ver tudo em Análise" → Painel de atendimento `/app/painel` | Who is waiting for a reply, being served, or was served today, by number. | everyone | Appears only when the `painel_atendimento` module is enabled. |

### History to review

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Evolução da IA | Análise → Hub "Ver tudo em Análise" → Evolução da IA `/app/ai/evolution` | Whether the agent is improving, where it goes wrong, and what it still needs to learn. | manager or higher |  |
| Audit Log | Análise → Hub "Ver tudo em Análise" → Audit Log `/app/audit` | Who did what and when—the history that cannot be erased. | manager or higher |  |

## Organization

Hub: "Configurações" → `/app/settings`

### Your account

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Perfil | Organização → Hub "Configurações" → Perfil `/app/settings/profile` | Your name, language, time zone, and avatar. | everyone |  |
| Segurança | Organização → Hub "Configurações" → Segurança `/app/settings/security` | Two-step verification, recovery codes, and sessions. | everyone |  |
| Notificações | Organização → Hub "Configurações" → Notificações `/app/settings/notifications` | Where and about what you want to be notified. | everyone |  |

### Your company

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| Equipe | Organização → Hub "Configurações" → Equipe `/app/team` | Who works here, their role, and how many conversations each person can handle. | everyone |  |
| Distribuição de atendimento | Organização → Hub "Configurações" → Distribuição de atendimento `/app/settings/atendimento` | Who receives each new customer and what each agent can see. | manager or higher |  |
| Automações | Organização → Hub "Configurações" → Automações `/app/settings/automacoes` | The organization-wide switch for disabling AI decision steps in automations. | manager or higher |  |
| Tags | Organização → Hub "Configurações" → Tags `/app/settings/tags` | The company's tag vocabulary: where each tag is used and how to rename, merge, or delete it. | manager or higher |  |
| Recursos opcionais | Organização → Hub "Configurações" → Recursos opcionais `/app/settings/recursos` | Everything that can be enabled or disabled, its current state, and where to adjust it. | manager or higher |  |
| Organização | Organização → Hub "Configurações" → Organização `/app/settings/tenant` | Company data, data retention, and the LGPD data protection contact. | administrator |  |
| Conversões | Organização → Hub "Configurações" → Conversões `/app/settings/conversoes` | Send attributed sales back to the ad platform and track the source of website visitors. | administrator |  |
| Meta Ads | Organização → Hub "Configurações" → Meta Ads `/app/settings/meta-ads` | Connect the ad account to view campaign performance. | administrator |  |
| Marca | Organização → Hub "Configurações" → Marca `/app/settings/marca` | The name and color your company displays in the system. | administrator | Optional color for the dark theme. |
| Plano e cobrança | Organização → Hub "Configurações" → Plano e cobrança `/app/settings/billing` | Your company's payments, plan changes, and invoices. | administrator |  |
| Tipos de agendamento | Organização → Hub "Configurações" → Tipos de agendamento `/app/settings/tenant/agenda` | What can be scheduled, how long it lasts, where it takes place, and who handles it. | everyone |  |
| Propostas | Organização → Hub "Configurações" → Propostas `/app/settings/tenant/proposals` | Configure default validity and terms for business proposals. | manager or higher | Appears only when the `propostas` module is enabled. |
| Modelos de proposta | Organização → Hub "Configurações" → Modelos de proposta `/app/settings/tenant/proposals/modelos` | Customize platform templates or create company templates, including from a proposal you already use. | manager or higher | Appears only when the `propostas` feature is enabled. |
| Financeiro | Organização → Hub "Configurações" → Financeiro `/app/settings/tenant/financeiro` | Accounts, payment methods, and how each transaction is categorized. | everyone | Edit accounts, payment methods, chart of accounts, commissions, and recurring items. |
| Extensões | Organização → Hub "Configurações" → Extensões `/app/extensions` | Installed guides for CRM workflows, with visible permissions and status. | everyone |  |

### Data and access

| Screen | Path | Purpose | Who can see it | Notes |
|---|---|---|---|---|
| LGPD | Organização → Hub "Configurações" → LGPD `/app/lgpd/requests` | Customer requests to export or delete their data. | administrator |  |
| API Tokens | Organização → Hub "Configurações" → API Tokens `/app/settings/api-tokens` | Keys that let another system communicate with your CRM. | administrator |  |
| Trunk SIP | Organização → Hub "Configurações" → Trunk SIP `/app/settings/voip-trunk` | SIP provider credentials for AI voice calls. | administrator |  |
| Dados externos | Organização → Hub "Configurações" → Dados externos `/app/integracao-dados` | Connect another system's database for the agent to query in real time. | everyone | Appears only when the `banco_externo` module is enabled. |
| Ajuda | Organização → rodapé do menu → Ajuda `/app/ajuda` | A path for each task and a note on when to look for each screen. | everyone | Last item in the footer, outside the scroll area. The "Para quem instala e mantém" section appears only to the server installer (`is_platform_admin`). |

## Outside the menu: installation administration

These pages are in `app/admin/` and are for the person who administers the installation (the
server), not the organization (the company). Titles were checked in each page's source file.

| Route | Verified title |
|---|---|
| `/admin/dashboard` | Dashboard |
| `/admin/tenants` | Tenants |
| `/admin/tenants/new` | Novo Tenant |
| `/admin/tenants/[id]` | no title found in the file (shows the tenant dashboard) |
| `/admin/tenants/[id]/agent` | Agente (do tenant) |
| `/admin/tenants/[id]/health` | Status de Saúde (do tenant) |
| `/admin/users` | Usuários |
| `/admin/users/[id]` | Detalhe do usuário |
| `/admin/usage` | Uso & Custo |
| `/admin/audit` | Audit Log |
| `/admin/audit/[entryId]` | Detalhe da entrada de auditoria |
| `/admin/incidents` | Incidentes |
| `/admin/incidents/[id]` | Detalhe do incidente |
| `/admin/inbox` | Supervisão de conversas (somente leitura; mostra "Selecione uma conversa para visualizar") |
| `/admin/inbox/[conversationId]` | Conversa do tenant (somente leitura) |
| `/admin/lgpd` | LGPD — visão entre empresas |
| `/admin/lgpd/requests/[id]` | Detalhe da solicitação LGPD |
| `/admin/cadastro` | Cadastro |
| `/admin/cobranca` | Cobrança dos seus clientes |
| `/admin/configuracao` | Configuração da instalação |
| `/admin/destinos-internos` | Destinos internos |
| `/admin/email` | Servidor de e-mail da instalação (título da aba; não conferi o cabeçalho visível) |
| `/admin/extensoes` | Extensões da instalação |
| `/admin/google` | Google Agenda da instalação (título da aba; não conferi o cabeçalho visível) |
| `/admin/marca` | Marca |
| `/admin/meta` | API Oficial da Meta da instalação (título da aba; não conferi o cabeçalho visível) |
| `/admin/modulos` | Módulos da instalação |
| `/admin/sistema` | Recursos opcionais |
| `/admin/platform-admins` | Platform Admins |
| `/admin/forbidden` | Acesso negado |

The `app/admin/(protected)/page.tsx` page is not a screen; it redirects to `/admin/dashboard`.

## How to verify

When the question depends on a specific screen:

1. look for the name under `app/app/` or `app/admin/`;
2. check `docs/current-state.md`;
3. do not treat this file as authoritative if the current screen says otherwise.
