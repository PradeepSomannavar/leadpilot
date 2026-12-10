# Features — CRM

This file covers pipelines, contacts, companies, tasks, campaigns, products, proposals, and calls.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

### CRM → Campanhas

- **Deal fields in campaigns** — Messages accept deal and contact fields; contacts missing data are removed from the list. _(since 1.74.0)_
- **Campaign pacing** — Contact a selected segment at a pace suited to the number, with preview, testing, pause, and an audience check. _(since 1.43.0)_

### CRM → Chamadas

- **AI SIP telephony** — The module enables voice through a SIP trunk with AI, transcription, and a Chamadas screen. (Trunk credentials under Organização → Trunk SIP). Where: CRM → Chamadas → histórico. _(since 1.41.0)_

### CRM → Comandas

- **Comandas becomes a module** — The screen appears only when the `financeiro` module is enabled. Existing installations keep Comandas enabled; new installations enable it under Administração → Módulos. The register (accounts, transactions, Faturamento) remains available with or without the module, and existing data is unchanged. Where: CRM → Hub "Ver tudo em CRM" → Comandas (prerequisite: Administração → Módulos → financeiro). _(since 1.79.0)_
- **Commission on a comanda** — Closing a comanda records the sale, commission, income, points, and completes the appointment. _(since 1.41.0)_
- **Bill unassigned customer service** — The list shows completed but unbilled work; select, pay, and bill it all at once. Where: CRM → Comandas → sem comanda. _(since 1.41.0)_
- **Loyalty balance** — The balance appears on the comanda; the API returns the balance and statement; errors are corrected with a reversal. Where: CRM → Comandas → pontos. _(since 1.41.0)_
- **Comanda screen** — Open a comanda, add an item, complete it with a payment method, or issue a refund with a reason. _(since 1.41.0)_

### CRM → Contatos

- **Customer ownership (assigned salesperson)** — A customer can have an assigned salesperson. The owner receives a task notification when the customer writes in a conversation owned by another salesperson, and new deals for that customer are assigned to the owner. For now, ownership is set through the API (manager or higher); a card on the contact record will come later. Customers without an owner follow the current rotation. Where: API `PATCH /api/v1/contacts/[id]/carteira`; the effect appears in CRM → Tarefas (owner notification) and CRM → Funis (new deal assigned to the owner). _(since 1.79.0)_
- **Choose a number when starting a conversation** — If there is more than one number, starting a conversation from Contacts asks which number to use. Where: CRM → Contatos → Iniciar conversa. _(since 1.77.0)_
- **Mark a contact as personal** — Mark a contact as personal and exclude it from the inbox, pipeline, AI, and sends. _(since 1.75.0)_
- **Contact birthday** — The contact record gains a field; the agent suggests a date it heard for a person to confirm. Where: CRM → Contatos → ficha. _(since 1.50.0)_
- **Unblock a contact** — An administrator can unblock a contact with confirmation and an audit record. Where: CRM → Contatos → Desbloquear. _(since 1.48.0)_
- **Full source details on the contact record** — The Origem row shows the source and campaign, ad set, ad, and placement levels. (Campaign, ad set, and ad names in 1.42.0). Where: CRM → Contatos → ficha origem. _(since 1.36.0)_
- **Filter contacts by ad source** — Ad sources appear in the filter list in both languages. Where: CRM → Contatos → filtro. _(since 1.29.0)_
- **Merge duplicates** — The Duplicados button compares records side by side and merges them without losing history or recreating records. Where: CRM → Contatos → Duplicados. _(since 1.15.0)_
- **Niche-specific fields on contacts** — Pipeline fields appear in Editar contato and are included in anonymization. Where: CRM → Contatos → Editar. _(since 1.14.0)_
- **Refusal becomes an event** — Refusing messages appears in the timeline instead of being silent. Where: CRM → Contatos → ficha. _(since 1.6.0)_
- **Import contacts from CSV** — A button uploads a CSV with a row-by-row report, up to 500 at a time. Where: CRM → Contatos → Importar. _(since 1.4.0)_
- **Ad source is retained** — The contact record stores the campaign, and the deal is tagged at first touch. Where: CRM → Contatos → origem. _(since 1.4.0)_
- **Open a conversation from a contact** — The list and record gain a button that opens the Inbox directly. Where: CRM → Contatos → conversa. _(since 1.4.0)_
- **Proposed data waits for confirmation** — Phone, email, and name wait for human confirmation without being saved. Where: CRM → Contatos → proposta. _(since 1.2.0)_
- **360-degree record with timeline** — Contact, tags, and history are combined in one record. Where: CRM → Contatos → ficha. _(since 1.0.0)_
- **Consent recorded** — Consent is recorded with evidence of when and how it was given. Where: CRM → Contatos → aceite. _(since 1.0.0)_

### CRM → Empresas

- **CNPJ lookup and company management** — Consultar CNPJ button, and in-screen company editing and deletion with audit logging. _(since 1.72.0)_
- **B2B sales module** — A switch enables Empresas, decision-maker Pessoas, and spreadsheet import in the CRM. _(since 1.61.0)_

### CRM → Etapas do funil

- **Onboarding skip enables three stages** — Users who skip the pipeline step during onboarding get Aguardando pagamento, Pago, and Cancelado enabled for the assistant, as in the "Loja" package. Existing companies that skipped remain unchanged; enable these under Configurações › Funis. _(since 1.79.0)_
- **Winning a deal opens a comanda** — Enable automatic creation of a comanda with the amount and contact when a deal is won, per pipeline. _(since 1.77.0)_
- **Time in current stage** — The stages screen shows how long each deal has been in its current stage. _(since 1.73.0)_
- **Win rate suggests a probability** — The column shows win history and suggests a probability; acceptance is manual. _(since 1.71.0)_
- **Editable cooling window** — Each stage's cooling window becomes editable on the stages screen. _(since 1.70.0)_
- **Stage notification to Central** — Each stage can open an alert in Central when a deal enters it. _(since 1.57.0)_
- **Required fields and win reason** — A stage can require fields; the win reason gets its own field and is included in the webhook. _(since 1.53.0)_
- **Losses by reason and category** — Reasons gain categories; the board can filter them, and Métricas gains a loss report. Where: CRM → Etapas do funil → motivos (+ Perdas in Desempenho). _(since 1.53.0)_
- **Pipeline probability and forecast** — A stage gains a probability from 0 to 100; Métricas gains a weighted forecast by month and currency. Where: CRM → Etapas do funil → chance (+ Previsão in Desempenho). _(since 1.53.0)_
- **AI writes pipeline fields** — The agent records up to 50 fields with author and timeline. Where: CRM → Etapas do funil → campos. _(since 1.18.0)_
- **Pipeline-specific vocabulary** — Each pipeline uses its niche's language without changing the system. _(since 1.0.0)_

### CRM → Funis

- **Deal record lists related people** — The record lists other people linked to the deal and each person's role. Where: CRM → Funis → ficha do negócio. _(since 1.72.0)_
- **Open a conversation from a pipeline** — Cards and dossiers gain a button to open or reopen the conversation and go to the Inbox. _(since 1.71.0)_
- **Duplicate deal warning** — Creating a deal for a contact with another open deal in the pipeline shows a linked warning without blocking. Where: CRM → Funis → novo negócio. _(since 1.71.0)_
- **PARAR closes the deal** — When someone replies PARAR, their open deal is closed with the reason recorded. _(since 1.70.0)_
- **Rename a stage on the board** — A manager can rename a stage from its column header without opening Settings. Where: CRM → Funis → cabeçalho da etapa. _(since 1.54.0)_
- **A lost deal can return as a new deal** — By pipeline, a closed deal that returns can become a new lead linked to the original. Where: CRM → Funis → reabertura. _(since 1.53.0)_
- **Contact details on the pipeline card** — The card shows phone, email, and links; the panel gains a tabbed Contato section. Where: CRM → Funis → card. _(since 1.41.0)_
- **Restore an archived pipeline** — The drawer shows archived pipelines, which can be restored or deleted according to the rules. Where: CRM → Funis → arquivados. _(since 1.39.0)_
- **Filter by conversation tags** — Pipeline filters can find conversation tags as well as deal and contact tags. Where: CRM → Funis → filtro. _(since 1.37.0)_
- **New lead with a contact** — The dialog gains a Contato field with search, creation, and an automatic title. Where: CRM → Funis → Novo Lead. _(since 1.29.0)_
- **Bulk selection in the pipeline** — Select cards and stages with Shift, use the action bar, and change the owner. Where: CRM → Funis → seleção. _(since 1.15.0)_
- **Import leads from a spreadsheet** — A button imports a CSV into the first stage with a row-by-row report. Where: CRM → Funis → Importar planilha. _(since 1.14.0)_
- **Calendar moves the lead automatically** — Scheduling or confirming moves the lead to the stage with the matching slug, without dragging. Where: CRM → Funis → slugs. _(since 1.11.0)_
- **Triage Respondi leads** — Each submission gains a classification, disqualification, and review without blocking intake. Where: CRM → Funis → triagem. _(since 1.6.0)_
- **Pipeline terms in Portuguese** — The menu has Funis and Etapas do funil; onboarding avoids internal codes. _(since 1.4.0)_
- **A conversation becomes a lead** — A message opens a deal without anyone manually transcribing it. Where: CRM → Funis → entrada. _(since 1.2.0)_
- **Custom pipeline ordering** — The board stores fractional positions to prevent items from getting scrambled when dragged. Where: CRM → Funis → quadro. _(since 1.0.0)_

### CRM → Hub "Ver tudo em CRM"

- **Ver tudo em CRM hub** — The overview lists all five; the menu keeps Funis, Contatos, and Tarefas. _(since 1.15.0)_

### CRM → Planos de tarefa

- **Task plans** — A task sequence is created once and applied to each deal by an automation. _(since 1.77.0)_

### CRM → Produtos

- **Edit products in the catalog** — Produtos gains an Editar button; integration items open read-only. _(since 1.73.0)_
- **Product and reply photos** — A product gains up to five photos, including a cover; the AI sends a photo with the text. Where: CRM → Produtos → Fotos. _(since 1.45.0)_
- **Custom catalog with prices** — Produtos lets you register products and import a spreadsheet; AI replies with the exact price. _(since 1.12.0)_

### CRM → Propostas

- **AI-assisted business proposals** — New screen: customer briefing, reviewed draft, templates, and PDF delivery on WhatsApp. _(since 1.60.0)_

### CRM → Prospecção

- **Choose the prospecting queue** — The operator chooses which companies enter the queue before outreach begins. _(since 1.70.0)_
- **Adjust paused prospecting pace** — Change the campaign pace while prospecting is paused. _(since 1.70.0)_
- **Edit the paused queue** — While prospecting is paused, edit the queue and remove unchecked entries. _(since 1.70.0)_
- **Add companies when contacted** — A company can enter the pipeline only when contacted; new campaigns use this behavior by default. _(since 1.70.0)_
- **Create an agent through conversation** — Describe the offer in a conversation, and AI prepares the offer, pipeline, and publication. Where: CRM → Prospecção → criar agente. _(since 1.41.0)_
- **AI prospecting** — Find and enrich companies and prepare campaigns with a spending cap per search. _(since 1.41.0)_

### CRM → Tarefas

- **Tasks with deadlines** — The screen stores commitments with deadlines, a calendar, and links to deals. _(since 1.15.0)_
