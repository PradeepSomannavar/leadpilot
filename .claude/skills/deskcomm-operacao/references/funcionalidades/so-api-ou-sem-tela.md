# Features — API-only or no UI

This file covers features that exist only through a route, token, variable, or routine.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

| Feature | Since | What is known | Evidence |
|---|---|---|---|
| Platform orders without a connector use a generic source | 1.79.0 | Orders from Tray, Loja Integrada, or WooCommerce use source `external`, ID `<plataforma>:<id>`, and the platform in `payload`. Native connectors are unchanged. For anyone who manually broadened the constraint: existing orders are converted automatically, but update the bridge to write `external` BEFORE upgrading—afterward, writing the platform name is rejected and the new order is lost. | supabase/migrations/20261009175100_0623_pedido_sem_conector_nativo_vira_origem_generica.sql:tabela orders |
| Maximum retention period of 36,500 days | 1.79.0 | Excessive values for the two webhook-file retention periods in `.env` no longer break cleanup; they are capped, with a log warning. | lib/retention/politica.ts:RETENCAO_TETO_DIAS |
| AI data retention period | 1.77.0 | Seven AI tables are included in daily cleanup, with a configurable period set by an `.env` variable. | lib/env.ts:AI_TELEMETRY_RETENTION_DAYS |
| External MCP server support | 1.77.0 | The agent can call tools from a registered external MCP server; there is no UI yet. | app/actions/settings/definirServidorMcpExterno.ts |
| AI decision step via API | 1.74.0 | A step that lets the AI choose among rule options; there is no UI yet. | lib/automation/ai-decide-da-org.ts |
| Configure an agent with a token | 1.74.0 | A new token permission allows editing, testing, publishing, and pausing the agent without opening the screen. (Organização → API Tokens) | /app/settings/api-tokens |
| Pipeline analytics via API | 1.71.0 | The route returns conversion by stage, days to close, and wins versus losses by source. | app/api/v1/metrics/funil/route.ts |
| Supabase CA in `.env` | 1.71.0 | You can specify the database CA in `.env`; diagnostics test TLS. | hostgator-setup-kit/healthcheck.sh:SUPABASE_SSL_ROOT_CERT |
| Manage workflows with a token | 1.70.0 | An admin-role token manages follow-ups, agents, prospecting, and appointment types. (Organização → API Tokens) | /app/settings/api-tokens |
| Connect to Supabase via an internal URL | 1.59.0 | You can specify a server-only address to reach the database over a shorter path. | lib/env.ts:SUPABASE_SERVER_URL |
| Official channel on a test server | 1.55.0 | A variable points the official channel to a self-hosted server for UI testing. | lib/env.ts:META_GRAPH_BASE_URL |
| Date-range appointment tool | 1.54.0 | The calendar tool reads up to 62 days with pagination in the organization's time zone. (Tool crm_list_appointments) | app/api/v1/agenda/agendamentos/route.ts |
| Suggested text from an integration | 1.52.0 | An integration creates a draft in the reply field for review and sending. (with Idempotency-Key). (API → rascunho sugerido (aparece no Inbox)) | /app/inbox |
| Idempotent sending with sender name | 1.51.0 | API messages accept an idempotency key and can be sent in the agent's name via a token. (POST /api/v1/messages + token) | app/api/v1/messages/route.ts |
| Saved replies in integrations | 1.51.0 | The API lists shared replies with variables; a link opens the template directly in the screen. (Respostas prontas: variáveis + link /app/templates?modelo=) | /app/templates |
| Closed window returns 422 | 1.51.0 | Text outside the window is rejected immediately; delivery failures emit message.failed. (POST /api/v1/messages (official channel) + trigger) | app/api/v1/messages/route.ts:janela_fechada |
| Leads and calendar via token | 1.48.0 | Lead PATCH and appointment creation accept Bearer authentication with scope and manager role. (Lead and calendar routes + token) | app/api/v1/leads/route.ts |
| OpenAI reasoning effort | 1.48.0 | A variable controls reasoning for OpenAI models to make replies faster. | lib/env.ts:OPENAI_REASONING_EFFORT |
| Custom Meta webhook URL | 1.46.0 | A variable separates the public Meta callback URL from the app URL. | lib/env.ts:META_WEBHOOK_BASE_URL |
| Comanda routes | 1.41.0 | The API opens and lists a comanda, adds and discounts items, cancels, completes, and refunds it. (Routes /api/v1/financeiro/comandas) | app/api/v1/financeiro/comandas/route.ts |
| DeepSeek without thinking | 1.39.0 | A variable disables internal reasoning to reduce cost and respond sooner. | lib/agent-engine/env.ts:DEEPSEEK_THINKING |
| Create a company through the system | 1.39.0 | A route creates a company, its owner, and a key using the installation secret; repeating the request does not create duplicates. (POST /api/v1/tenants/provision) | app/api/v1/tenants/provision/route.ts |
| Contact stores ad_id | 1.37.0 | The source stores the ad ID, and the resulting deal retains it. (Contacts API → source (ad_id)) | app/api/v1/contacts/[id]/hierarquia-do-anuncio/route.ts:ad_id |
| Google landing route without a screen | 1.35.0 | A route receives a click, generates a code, and sends the user to WhatsApp with the source attached. (Route /api/v1/anuncios/google/[org]) | app/api/v1/anuncios/google/[org]/route.ts |
| Clone a pipeline via API | 1.31.0 | A route clones data to the destination and records the transfer on both sides. (Button on the board since 1.48.0). (POST /api/v1/leads/[id]/clone (button currently on Kanban)) | app/api/v1/leads/[id]/clone/route.test.ts |
| Transcription-only key | 1.29.0 | Variables enable transcription through another service without changing the conversation. | lib/env.ts:TRANSCRIPTION_API_KEY |
| Open a conversation through an integration | 1.25.0 | A capability registers, opens a conversation for the chosen number, and sends the first message. (API → iniciar conversa (token)) | lib/mcp/tools/start-conversation.test.ts |
| Send messages with a token | 1.23.0 | Sending a message and opening a conversation accept a token; the company is resolved from the token. (POST /api/v1/messages (token)) | app/api/v1/messages/route.ts:dsk |
| Idempotent saved reply | 1.22.0 | Repeating creation with the same key returns the original instead of creating a duplicate. (POST /api/v1/message-templates) | app/api/v1/message-templates/route.ts:Idempotency-Key |
| Custom OpenRouter metadata | 1.4.0 | Optional variables annotate usage; if empty, nothing is sent. | lib/env.ts:OPENROUTER_APP_URL |
| RLS on every table | 1.0.0 | Each company can see only its own rows in every system table. | supabase/baseline.sql:fn_user_org_ids |
| In-house MCP server | 1.0.0 | Internal tools communicate with the system using their own token. (MCP server /api/mcp) | app/api/mcp/route.ts |
