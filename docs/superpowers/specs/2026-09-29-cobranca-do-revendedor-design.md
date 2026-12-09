# Dealer charge — specification

- **Status:** approved by the product owner on 09/29/2026; D-3 revised and D-16 added by the owner's decision in doc 146 (option B, 10/15/2026), detailed in addendum `2026-10-13-cobranca-entrada-paga-upgrade-proporcional-adendo.md`.
- **Base reading:** every reference `arquivo:linha` was measured at `main` in `76355d4b9`. When implementing each PR, recheck the line in the SHA of the day: the cited content is the authority, the line number ages.
- **Scope:** the ability for the owner of an installation to transform it into its own SaaS and charge the companies it serves (Stripe and Asaas on the 1st delivery), plus the suspension of the organization that actually suspends it, which is a prerequisite for it and fixes a current defect.
- **Delivery:** 7 PRs in order (§14). Each PR receives its own implementation plan.
- **Material for students (PRs 4 and 5):** Coolify guide, `docs/saas/`, skill `deskcomm-saas` and class scripts — written **after** the code, describing what exists.

## Owner's decisions (09/29/2026)

| # | Question | Decision | Why |
|---|---|---|---|
| D-1 | Is billing a CORE capability, with both tables (plans and subscriptions) present but empty in every installation's database, including installations that never enable billing? This revises condition 2 of ADR-0002 ('those who do not use the module do not load its tables') for this case only. | **Yes, core, registered in ADR-0004 as an explicit exception to condition 2.** | Limits on people and numbers, and the automatic free trial, need to live in the central tables (members, channels, companies). ADR-0002 prohibits the installable module from modifying these tables. The cost is two empty tables; the alternative puts dynamic code in the path of every invitation and every number connection. |
| D-2 | Should the old plan label (standard/pro/enterprise), which currently appears on each company's dashboard, be deleted from all installations? | **Do not delete. With the charge turned off, nothing changes; with it turned on, the label becomes read-only, like 'Old label'.** | Erasing disappears with a piece of data that the operator saw, and according to the version rule, this requires a 'major' version with an action warning. Maintaining it costs nothing and fulfills the promise that those who don't use the charge won't see a difference. |
| D-3 (revised by doc 146, 10/15/2026) | When the customer changes plans, is the new plan valid immediately or only on the next charge paid? | **Upgrade requested by the company after the test: the difference will be charged proportional to the remaining period; the plan and limits change only after confirmation, maintaining the renewal date. Downgrade, difference below R$5.00 and all exchanges made by the owner remain scheduled for the next paid renewal, without proportional credit.** | It avoids releasing the most expensive plan without payment and does not charge again for the entire period. The charge is valid until the end of the calculation period, and requesting another plan cancels it with the provider beforehand (§7e). The decision of 29/09 was replaced by that of the owner in doc 146 (15/10). |
| D-4 | Switching to a smaller plan than current use (e.g. you have 5 people and the new plan allows 3): block it or leave it and just stop it from growing? | **Block on our screen, with a list of what to remove. If usage grows between the order and the turn of the cycle, the new plan comes in and only stops it from growing.** | Allowing creates the state 'I have 5 of 3 and I can't invite' without the customer understanding. Blocking is a clear message. |
| D-5 | How long between expiration and suspension? | **7 days by default, adjustable from 5 to 30 in /admin/billing. No one is suspended without a final notice of current debt sent at least 48 hours in advance.** | Boleto and Pix take up to 1 business day to clear, and a weekend comes in between. Below 5 days, anyone who paid on time would be suspended. |
| D-6 | Can the owner manually reactivate a company suspended due to non-payment, with the debt still open? | **Only by 'Give deadline by DD/MM' (maximum 60 days, reactivate immediately) or 'Make exempt'. The generic 'Reactivate' button is only for administrative suspension.** | Without a deadline, the ruler would suspend again the next hour and the owner would think that the button didn't work. Prohibiting it would take away from him the negotiation with the client. |
| D-7 | When publishing (changing the test key for the production key), what happens to companies that signed in test mode? | **They return for a free trial with the days of the plan, with a warning on the screen before confirming.** | Test subscriptions do not exist in the production account. Suspending would punish those who tested; keeping it as paid would give free access to those who paid with a test card. |
| D-8 | Can the facility accept Stripe and Asaas at the same time for new subscriptions? | **No. A chosen provider for new subscriptions; the old ones remain on the provider where they were born, and the key of a provider with live subscriptions cannot be deleted.** | It's one less choice for the layman reseller and the end customer. Changing providers does not break anyone who has already subscribed. |
| D-9 | Does the plan's AI cap count the entire month's spending (including that of companies that use their own AI key) and does the AI budget emergency switch also turn it off? | **Counts for the entire month, but only blocks calls made with the installation's AI key. The emergency switch also turns off the ceiling.** | Separating spend by key requires changing the single measurement of AI spend. The shortcut error only appears in companies that use both keys, and is in favor of the reseller. The roof protects the owner's pocket, so his single switch should be valid for both of them. |
| D-10 | Do invitations not yet accepted count as a person within the plan limit? | **No. Only active members count. When inviting with the limit already full, the screen warns you before sending the email; the real lock is on acceptance.** | The pending invitation is stored with a deadline (`team_invites.expires_at`, `baseline.sql:23688-23700`, migration 0238), but counting it would hold vacancies for forgotten invitations until they expire or are revoked. |
| D-11 | Do public ad pages and tracking links continue to work when the company is suspended? | **Yes.** | They are input, at no cost to the reseller: the message arrives and is recorded, but nothing responds. Cutting them wastes the end customer's advertising budget during bill clearing. |
| D-12 | Can members of a suspended company continue recording business data (contacts, notes) through direct technical access to the bank, off-screen? | **Yes, in this delivery. Screens, API, token and MCP are blocked, and nothing that costs money or goes abroad works. The company's status and limits are already locked in the bank.** | Closing this access requires changing the rule that protects all tables, and it also supports LGPD and message entry. It is the biggest change point in the design, to a path that the lay customer does not use and that does not cost the reseller anything. |
| D-13 | During the free trial, can the customer choose any plan (and already use the AI limit of the higher plan) or will they stay on the standard plan until they pay? | **You can choose any plan, with the change being valid instantly during the test. The owner controls the risk for the duration of the test and approved registration.** | Testing the plan you are going to buy is what the customer expects. Locking in the pattern requires one more rule and one more on-screen explanation. The maximum cost is the AI of a test, which the owner limits by days. |
| D-14 | Whoever cancels keeps access until the end of the period already paid, without a proportional refund? | **Yes. Access until the end of the paid period and no automatic refunds. Chargeback, if any, is done by the owner on the provider panel.** | It's the market standard and what both providers do without configuration. Proportional reimbursement would require calculation and chargeback by provider. |
| D-15 (10/14/2026) | When the owner generates the payment link on the tenant's Billing card, which email goes to the customer at the provider? And where does the person who pays for the link go? | **The email address of the company's oldest active admin, never that of the owner (the temporary link that the owner gains when creating the company for someone else does not count). Without an admin with an email and without a client at the provider, the route refuses with 409 `empresa_sem_email`. Whoever pays for Stripe returns to `/cobranca/volta?para=painel` and gets logged in: I accept, and the guide notifies me.** | The email is saved on the provider's client forever (`garantirCliente` on Stripe and Asaas), and with the owner's the company's charges would reach him. The return of Stripe does not break the payment: the confirmation comes from the provider's notice, not from the return page. A public "payment received" page would be new screen without order. |
| D-16 (doc 146, option B, 10/15/2026) | With charging on, is every new company born with a plan? What about the reseller who hasn't created a plan yet? | **Yes: with billing turned on, the new company starts with the plan chosen during registration or, without a choice, with the standard; 0-day trial plan leaves it suspended until the 1st confirmed payment (paid entry). Without a standard and with a plan offered, registration without a choice is refused (`plano_obrigatorio`) and "Enter with Google" disappears from the registration, because it does not include a choice. Exception: the reseller who does not have ANY plan (neither standard nor offered) continues as before — the company is exempt and the Google appears.** | Without the exception, turning on billing before creating the first plan would close the entire registration. The exception does not apply to those who offer plans without standard: there Google and registration without choice would skip the paid entry. The criteria is the same in the trigger `fn_trial_na_criacao_da_org` (migration 0679) and in `lib/cobranca/cadastro.ts`. The chosen plan that is no longer offered counts as no choice. It replaces the "there is a registration plan" in §2.6, which left any company created without a standard exempt. |

Previous decision, from the same session: path **B** — the capacity goes into the core, turned off by default, so that whoever installs receives updates via `update.sh` (fork or prompts that edit the code would lose the charge on the first update, because the VPS downloads the ready image). Providers of the 1st delivery: **Stripe and Asaas** (Stripe BR does not make recurring Pix nor issues a note; Asaas does both).

---

## 1. Vision and borders

### 1.1 What is it
It is the **third axis** of product money:

- **Axis 1:** the maintainer does not sell subscriptions (`VISION.md:61-62`).
- **Axis 2:** the agent operator charges retainer per operated client (`docs/doctrine/operacao-de-agentes.md:24-33`).
- **Axis 3 (new):** the **owner of an installation** (platform admin) charges the **companies of the installation itself**, which `docs/white-label.md:5-7` already authorizes. He creates plans; each new company starts on a plan (with a free trial, or with a paid entry if the plan has 0 days — D-16), pays via hosted checkout (Stripe or Asaas), is notified when it is late, is suspended after a grace period and returns alone when paid.

### 1.2 Hard borders

**CORE capacity with installation key, off by default.** Not "table module" of ADR-0002 (see §14, PR 0, and decision D-1).
- Mechanism: the flag `MODULO_COBRANCA` in `platform_config`, read by `lib/instalacao/modulos.ts` (only `ligado` turns on; fault closed: `modulos.ts:1-27, 101, 164`), on the same track as `MODULOS_OPCIONAIS_POR_FLAG` (`modulos.ts:70`). The switch is at `/admin/sistema`.
- The two tables (`cobranca_planos`, `cobranca_assinaturas`) go to the baseline of the entire installation, empty. Reason: limit and trial triggers live in core tables (`user_organizations`, `channel_sessions`, `organizations`) and consult the charge tables; D4 of ADR-0002 (`docs/adr/0002-tabelas-de-modulo-num-banco-so.md:93-120`) fails the provisioner whose body touches the table from outside the module, and the precedent for "core by the usual triple" is the box (`0002…:179`).
- Not a package extension: the closed list of capabilities excludes charging (`docs/doctrine/extensoes.md:56-62`; the core × extension ruler is at `:21-38`).
- With the key off:
  - billing routes and webhook respond 404;
  - `/admin/cobranca` disappears from the admin menu;
  - limit triggers return "no limit"; cron exits without auditing;
  - **nothing that already exists changes**: the new tenant's "Plan" field, the `settings.plan` badge, the `/app/settings/billing` screen and the menu remain identical; the capability **doesn't** appear on the company's "Optional Features" screen (§9).
- The single company self-hoster only sees one more switch at `/admin/sistema`.

**Companies without a line at `cobranca_assinaturas` are exempt** from charges, limits and rules. It covers at once: the owner's org (the `install.sh` creates it with the key turned off, `hostgator-setup-kit/install.sh:2099`), every org that existed before turning it on, and whoever the owner exempts. There is no state `isenta` nor `fn_org_do_dono`.

**PR 1 (suspension that suspends) does not depend on the key.** Fixes the administrative suspension that already exists and today only removes the person from the screen.

**The provider is an input, not a source of rules.** Trials, rules and limits live in our bank. The provider responds: "is there a live and paid subscription?", "do you owe it?", "has it been cancelled?".

**No SDK.** `fetch` + `node:crypto`. The worker image copies the entire repository (`Dockerfile.worker:16-20`).

**Out of scope:** invoice; coupon; proportional credit in downgrade; Pix Automatic; two active providers at the same time for new checkout; limit of agents, funnels, contacts, messages, storage and campaigns (ready point when asked: `fn_publish_ai_agent_version`, `lib/ai/agents/publish.ts:51`); currency other than BRL; Mercado Pago (own PR, same contract).

### 1.3 "Suspended" semantics (single, for both reasons)

| What | With the org suspended |
|---|---|
| Message that ARRIVES (WAHA, Meta, channel, capture, Nuvemshop) | It remains recorded. No incoming webhooks change. |
| AI (text, voice, sentiment, conversation RAG), automations, follow-up, campaign, prospecting, outbound webhook, ad conversion, reminder | **Nothing runs and nothing comes out.** Event consumed as `skipped`, job becomes `failed`, message `queued` becomes `failed`. |
| Session (screen, server action, session API) | Redirects to `/account-suspended` or 403 `org_suspended`. Exceptions: LGPD and billing routes. |
| Bearer `dsk_` | 403. |
| MCP | Only the request query from LGPD (`crm_list_privacy_requests`) responds; the other tools return `org_suspended` (owner's decision, 09/30/2026: LGPD is never blocked). |
| LGPD | Never blocked. |
| Reactivation | Zero burst; an item in Central lists conversations that have received messages, for human review. |
| Landings `/api/v1/anuncios/*/[org]` and `/api/v1/rastreio/[id]` | Continue (decision D-11). |

---

## 2. Data model

### 2.1 `public.organizations` (existente, `supabase/baseline.sql:1747-1772`)

**New column `suspended_kind`** (PR 1):
- `add column if not exists suspended_kind text` com `check (suspended_kind in ('administrativa','cobranca'))`.
- Backfill before the CHECK: `update organizations set suspended_kind='administrativa' where status='suspended' and suspended_kind is null`.
- **No coherence CHECK** with `status`: `workers/lgpd-redact-worker.ts:376-379` switches to `redacted` without clearing the motif. Reading rule in `lib/organizacao/operante.ts` header: `suspended_kind` only means something with `status='suspended'`.

**New trigger `trg_organizacao_estado_so_pelo_servidor` (PR 1)** — `BEFORE INSERT OR UPDATE ON public.organizations`, function `fn_organizacao_estado_so_pelo_servidor()` (`security invoker`, `set search_path=''`):
- se `current_user in ('authenticated','anon')`:
  - `TG_OP='INSERT'` → `raise ... using errcode='42501'`;
  - `UPDATE` que muda `status`, `suspended_kind`, `suspended_at`, `suspended_reason`, `suspended_by` ou `created_by` (`is distinct from`) → 42501.
- Why: `orgs_write_platform_admin` (`baseline.sql:4195`) accepts any `fn_is_platform_admin()`, which ignores the scope (`baseline.sql:325-333`), and `authenticated` has `GRANT ALL` (`baseline.sql:4686-4687`). Without the trigger, a `support_readonly` would do for PostgREST: `PATCH status='active'` in a charging hold; changing `suspended_kind` from `administrativa` to `cobranca` (and the next payment would undo a fraud suspension); `INSERT` trial-exempt org.
- Does not break any legitimate writer: every org INSERT uses the admin client (`lib/auth/provision.ts:107-109, 287-289`) or define (`fn_create_tenant_with_owner`); `updateTenant` uses the admin client (`app/actions/settings/updateTenant.ts:52`) and does not touch any of the saved columns (`:68-81`); suspend/reactivate become define functions (§3.1); `lgpd-redact-worker` uses service_role.

**`settings.plan` is NOT deleted.** With the key off, everything remains the same: the form records `settings.plan` and the badge (`components/admin/tenants/TenantOverview.tsx:98-99,118-119`) shows it. With the key turned on, the form starts offering billing plans and stops recording `settings.plan`; the charge card appears and the old value, if any, becomes the line "Old label: X" (read only). Erasing would require major (`docs/doctrine/versionamento.md:36-39`, "something that existed disappeared") — decision D-2.

**Dead columns (PR 2):** `drop column if exists ai_budget_cents, drop column if exists rate_limit_rps`. Zero readers in app, lib, workers, components, hooks and scripts (only `lib/database.types.ts`); nothing visible to the operator; image rollback by `agent.sh` does not break (the previous image does not read them). Update `docs/specs/01-spec-platform-base.md:101-102` (DoD 16).

The RLS of `organizations` does not change.

### 2.2 `public.cobranca_planos` (from installation, without `organization_id`)

```sql
create table if not exists public.cobranca_planos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(nome) between 1 and 60),
  preco_cents bigint not null check (preco_cents >= 500),          -- R$5: mínimo de boleto nos dois provedores
  moeda text not null default 'BRL' check (moeda = 'BRL'),         -- Asaas não tem moeda; boleto Stripe só BRL
                                                                   -- (a 9332 alargou para BRL, USD e EUR: a Stripe cobra na moeda do plano; o Asaas recusa fora de BRL)
  intervalo text not null check (intervalo in ('mes','ano')),
  trial_dias integer not null default 14 check (trial_dias between 0 and 90),
  max_assentos integer check (max_assentos >= 1),                   -- null = sem limite
  max_canais integer check (max_canais >= 1),
  teto_ia_usd_cents integer check (teto_ia_usd_cents >= 100),       -- moeda de fn_gasto_de_ia_do_mes (baseline.sql:13111)
  padrao_no_cadastro boolean not null default false,
  arquivado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create unique index if not exists cobranca_planos_um_padrao
  on public.cobranca_planos ((true)) where padrao_no_cadastro and arquivado_em is null;
alter table public.cobranca_planos enable row level security;   -- zero policies: molde de platform_config (baseline.sql:43458-43470)
revoke all on public.cobranca_planos from anon, authenticated;
grant select, insert, update, delete on public.cobranca_planos to service_role;
```

- Limits on columns, not jsonb (anti-pattern 6). Distinguished name of `account_plans` (`baseline.sql:33414`).
- Price and range immutable as long as there is a subscription pointing to the plan (not even like `plano_agendado_id`): 409 "archive and create another".
- Enlarging the coin afterwards is pure CHECK enlargement.

### 2.3 `public.cobranca_assinaturas` (tenant-aware, one line per org)

```sql
create table if not exists public.cobranca_assinaturas (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  plano_id uuid not null references public.cobranca_planos(id) on delete restrict,
  plano_agendado_id uuid references public.cobranca_planos(id) on delete restrict,  -- vale na virada do ciclo (§7e)
  estado text not null default 'trial' check (estado in ('trial','ativa','em_atraso','cancelada')),
  trial_ate timestamptz,
  provedor text check (provedor in ('stripe','asaas')),
  modo text check (modo in ('teste','producao')),
  provedor_cliente_id text,
  provedor_assinatura_id text,
  vencida_desde timestamptz,        -- MONOTÔNICO: só recua (least) ou zera quando volta a ativa/trial
  proximo_vencimento timestamptz,   -- fim do período pago; só sobrescrito por valor lido não nulo
  cancela_no_fim boolean not null default false,
  prazo_extra_ate timestamptz,
  ultimo_aviso text check (ultimo_aviso in ('trial_acabando','venceu','suspende_em_breve','suspensa')),
  ultimo_aviso_em timestamptz,
  checkout_url text, checkout_expira_em timestamptz,  -- reuso e reserva anti-clique-duplo (§7b)
  relida_em timestamptz,            -- instante da última leitura APLICADA do provedor
  assinaturas_vivas integer not null default 0,       -- >1 = cobrança dupla, mostrado ao dono (§9)
  ultimo_erro text check (ultimo_erro in ('credencial_invalida','provedor_fora','pagamento_de_assinatura_cancelada','leitura_invalida')),
  ultimo_erro_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((provedor is null) = (provedor_cliente_id is null))
);
create unique index if not exists cobranca_assinaturas_cliente
  on public.cobranca_assinaturas (provedor, provedor_cliente_id) where provedor is not null;
alter table public.cobranca_assinaturas enable row level security;
create policy tenant_isolation_cobranca_assinaturas_select on public.cobranca_assinaturas
  for select to authenticated using (public.fn_role_at_least(organization_id, 'admin'));  -- spec 13 §4
revoke all on public.cobranca_assinaturas from anon, authenticated;
grant select on public.cobranca_assinaturas to authenticated;
grant select, insert, update, delete on public.cobranca_assinaturas to service_role;
```

- No partial index per state: table has one row per org (tens to hundreds); the reconciliation scan is cheap and the predicate of it changes (§8). Index only after measuring.
- Explicit Grants: the baseline default ACL would give ALL to `authenticated`; with revoke, only `service_role` writes.
- Coexistence with sweeps: RLS is born on, so `fn_proteger_tabelas_de_organizacao` (`baseline.sql:6946`) does not plant the broad policy; without `authenticated` writing, `fn_aplicar_travas_de_suporte` (`baseline.sql:28192`) does not plant `support_write_*`.
- LGPD: CPF/CNPJ goes directly to the provider and is **not** stored here. The line only stores pointers.

### 2.4 `public.webhook_events_log` (existente, `baseline.sql:1890-1912`)

- The **single block** of provider CHECK (`baseline.sql:14432-14437`) gets `'stripe','asaas'` (pure extension, issue rule #159).
- `create unique index if not exists uniq_webhook_events_log_cobranca on public.webhook_events_log (provider, external_id) where provider in ('stripe','asaas')`. Today there is no line from these providers.
- **Form of the billing line** (reading policy applies to any member, without paper: `baseline.sql:4346`, hole comment at `:15092-15095`; `GRANT SELECT` at `:4722`):
  - `organization_id = NULL` always (the org only travels on `emit_event`); line with null org is invisible to the tenant by the policy itself.
  - `raw_body = {"id": <evento>, "type": <tipo>}` — never the provider's body. `raw_body` was born `NOT NULL` (`baseline.sql:1898`), but the appendix loosened it (`baseline.sql:14816-14817`; NULL = body discarded by retention), so the minimum pointer is our choice, not a requirement of the schema; the body is just a pointer: every decision comes from re-reading.
  - `headers = NULL`; `signature_header` = `Stripe-Signature` (it's a signature, not a credential); never the `asaas-access-token`. Belt: `'asaas-access-token'` goes into `PROIBIDOS` from `lib/channels/arquivo-de-webhook.ts:37`.
  - `status`: `received` → `processed` (with `processed_at`) after `emit_event`; `error` with `error_message='cliente_desconhecido'` when there is no org.
- `webhook-replay` filters `provider='waha'` (`lib/channels/reprocessar-arquivo-de-webhook.ts:123`): does not touch these lines.
- Retention (`lib/channels/retencao-do-arquivo.ts:157,175-184`): empties the body at D+7 and **erases the line at D+90** (`baseline.sql:15132`). None of the billing depends on the line after processing (§9 explains the checklist).

### 2.5 `public.agent_inbox_items` (existente)

The **single block** of kind CHECK (`baseline.sql:~9996-10000`) wins:
- **PR 1:** `'org_reativada'` — post-reactivation review, any reason (including administrative).
- **PR 3a:** `'cobranca'` — ruler warnings to the client and warning of 80% of the AI ceiling.

The last migration that rebuilds the constraint also changes (`tests/unit/kind-check-migration-x-baseline.test.ts`); pair `InboxKind` into `tests/invariants/vocabulario-banco-x-typescript.test.ts:124`. AI ceiling blocking reuses `budget_exceeded` with `ref_kind='plano'`.

The Center belongs to **org**, never a channel for the owner of the installation. What belongs to the owner (double billing, invalid credential, canceled subscription payment) is **state** in `cobranca_assinaturas` shown in `/admin/cobranca` (§9).

### 2.6 New SQL functions

All with `revoke execute ... from public, anon;` + `grant` only for those who need it (doctrine 9, `tests/invariants/hardening-definer-varredura.test.ts`), in the appendix **before** SCAN anon (`baseline.sql:42990`, `tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts`). Triggers with `set search_path = ''` and qualified names, template `fn_teto_de_tokens_ativos` (`baseline.sql:38711-38747`).

| Function | PR | Type | What does it do | Grant |
|---|---|---|---|---|
| `fn_org_operante(p_org uuid) → boolean` | 1 | sql stable invoker | `coalesce((select status='active' from public.organizations where id=p_org), false)` | service_role |
| `fn_organizacao_estado_so_pelo_servidor()` | 1 | trigger invoker | §2.1 | revoke everyone |
| `fn_suspender_organizacao(p_org, p_kind, p_motivo, p_ator) → jsonb` | 1 | plpgsql definer | §3.1 | service_role |
| `fn_reativar_organizacao(p_org, p_kind_exigido, p_ator) → jsonb` | 1 | plpgsql definer | §3.1 | service_role |
| `fn_cobranca_ligada() → boolean` | 2 | sql stable definer | `exists(select 1 from public.platform_config where chave='MODULO_COBRANCA' and valor='ligado')` | service_role |
| `fn_limite_do_plano(p_org uuid, p_recurso text) → integer` | 2 | plpgsql stable define | null if key off, no line or no ceiling plan; else `'assentos'` → `max_assentos`, `'canais'` → `max_canais`, `'ia_usd_cents'` → `teto_ia_usd_cents`; other value → `raise ... using errcode='22023'`. The three literals become constant `RECURSOS_DO_PLANO` in `lib/cobranca/vocabulario.ts` | service_role |
| `fn_cobranca_liberar_suspensoes(p_ator) → integer` | 2 | plpgsql definer | reativa toda org `suspended{cobranca}` via `fn_reativar_organizacao` | service_role |
| `fn_trava_assentos_do_plano()` | 2 | trigger define | §5 | revoke everyone |
| `fn_trava_canais_do_plano()` | 2 | trigger define | §5 | revoke everyone |
| `fn_trial_na_criacao_da_org()` | 2 | trigger define AFTER INSERT ON organizations | see below | revoke everyone |

**`fn_trial_na_criacao_da_org`:** with `fn_cobranca_ligada()`, `new.created_by is not null` and `new.created_by` who is not an active platform admin, enter `(org, plano, 'trial', now()+trial_dias)` with the plan chosen in the registration (`settings.cobranca_signup_plan_id`, which disappears from `settings` in the same transaction; choice that is not a plan offered and not archived counts as no choice) or, without choice, the `padrao_no_cadastro` not archived. 0-day plan starts with `pagamento_inicial_pendente` and the org is suspended due to charges until the 1st payment. No standard and plan offered, decline with `plano_obrigatorio`; without any plan (neither standard nor offered), the org is born exempt (D-16, doc 146). As org INSERT per session is now refused (§2.1), `created_by` only comes from the server path: `ensureTenantForUser` (`lib/auth/provision.ts:86-160`), the 4 registration ports and `provisionExternalTenant` (`provision.ts:288-317`). The tenant created by the admin receives the form's explicit plan.

**Reset:** `fn_create_tenant_with_owner` (`baseline.sql:19215-19262`) — continues recording `settings.plan` when `p_request->>'plan'` comes (switch off, current behavior); accepts `p_request->>'plano_id'` and, with the key turned on, creates the signature `trial` in the same transaction; with the key off, it refuses `plano_id`.

**Not redefined, on purpose:**
- `fn_support_write_allowed` (`baseline.sql:18642-18647`): is called by `emit_event` for every caller (`:28451`); putting the status on it would take down LGPD, the incoming messages and `cobranca.sinal` itself.
- `emit_event`: ver §16, achado 1.5.

### 2.7 Vocabulary
Constants in `lib/cobranca/vocabulario.ts` (`ESTADOS_DA_ASSINATURA`, `PROVEDORES_DE_COBRANCA`, `MODOS`, `INTERVALOS`, `AVISOS_DA_REGUA`, `ERROS_DE_LEITURA`) and `TIPOS_DE_SUSPENSAO` in `lib/organizacao/operante.ts`. Every new column with CHECK goes into `tests/invariants/vocabulario-banco-x-typescript.test.ts`.

### 2.8 Contagens
- Seats: `count` in `user_organizations` per org (dozens of lines). No index before measuring.
- Channels: `channel_sessions` not archived from the org.

---

## 3. State Machines

### 3.1 Organization: the truth of "can operate"

```
active ──fn_suspender_organizacao(kind)──▶ suspended{administrativa|cobranca}
suspended ──fn_reativar_organizacao(kind_exigido)──▶ active
redacted / archived: inalterados, não operantes
```

| Transition | Who shoots | Guard |
|---|---|---|
| active → suspended{administrative} | platform admin by `requirePlatformAdminEscrita()` on `POST /api/v1/admin/tenants/[id]/suspend` | motif from 10 to 500 characters |
| suspended{cobranca} → suspended{administrativa} | idem | a administrativa prevalece (troca o kind) |
| active → suspended{charge} | ruler (§3.2) | only org with signature; no line → `{changed:false, motivo:'org_isenta'}` |
| suspended{administrative} + collection request | ruler | no-op |
| suspended{charge} → active | sync/rule reading payment; owner in "Give deadline" or "Make exempt"; `fn_cobranca_liberar_suspensoes` | `p_kind_exigido='cobranca'` administrative kind refusal |
| suspended{administrative} → active | platform admin at `/reactivate` | `/reactivate` about kind `cobranca` → 409 `suspensao_de_cobranca` ("use Give deadline or Make exempt") |

Writing **only** happens through these two define functions; the trigger from §2.1 guarantees this against PostgREST.

**`fn_suspender_organizacao`** (one transaction, `select ... for update` in org; fixes non-atomicity of `suspend/route.ts:55-115` (read in 55-59, UPDATE in 71-80, `event_log` loose and no await in 105-115)):
1. Already suspended: same kind → `{changed:false}`; billing → administrative changes the kind; administrative → billing is no-op.
2. `update organizations set status='suspended', suspended_kind, suspended_reason, suspended_at=now(), suspended_by`.
3. Anti-backlog: `update job_queue set status='failed', last_error='org_nao_operante' where organization_id=p_org and status='pending'` (`'failed'` is the veto terminal, `lib/agent-engine/queue/queue.ts:28, 338-353`; not `'dead'`, which alerts `job_dead`).
4. Close the redrive path: `update messages set status='failed', error_code='org_suspensa' where organization_id=p_org and status='queued'`.
5. `insert into event_log` of `tenant.suspended` in the same transaction (continues at `fn_event_log_e_registro`, `baseline.sql:24523-24524`: `done` is born, without consumer).

**`fn_reativar_organizacao`:**
1. Kind guard. 2. Reads `suspended_at` before zeroing. 3. `status='active'`, `suspended_*=null`. 4. Belt: `pending` old jobs from the org → `failed`. 5. If N conversations have `last_inbound_at >= suspended_at`, **one** item in Central with `kind='org_reativada'`, `severity='warn'`: "N conversations received a message while the account was suspended. The AI did not respond and will not respond to them on its own. Review in the Queue." No `force_human`. 6. `event_log tenant.reactivated`. 7. In the signature (if any): `ultimo_aviso=null, ultimo_aviso_em=null`.

### 3.2 Signature: the provider's truth, translated

```
(sem linha) = isenta
(nasce) ──gatilho/atribuição──▶ trial
trial ──1º pagamento confirmado──▶ ativa
trial ──trial_ate passou sem pagamento confirmado──▶ em_atraso (vencida_desde = trial_ate)
ativa ──provedor diz que deve──▶ em_atraso
em_atraso ──provedor diz que está em dia──▶ ativa
ativa|em_atraso ──cancelada / sem assinatura viva paga──▶ cancelada   (cancela_no_fim mantém 'ativa' até proximo_vencimento)
cancelada ──nova assinatura com 1º pagamento confirmado──▶ ativa
```

`suspensa` is **not** subscription status (single source: `organizations.status/suspended_kind`).

**Who records `estado`:** only `sincronizar(org)` (from the object reread in the API) and the ruler in time transitions. Never the webhook body; never the plane routes (§7e, §7g).

**Pure translation** (`lib/cobranca/estado.ts`), from `Situacao` (§6):

| Status read (in order) | Status |
|---|---|
| `cancelada && !cancelaNoFim` | `cancelada` |
| `existe && emAtraso` | `em_atraso` |
| `existe` | `ativa` |
| `!existe && jaPagou` (cancelled, or resubscribed and the 1st payment of the new one has not yet been confirmed) | `cancelada` |
| `!existe && emTesteNoProvedorAte > agora` (checkout completed during the test; the 1st charge is from the provider) | `trial`, even with `trial_ate` location expired |
| `!existe && !jaPagou`, within the trial | `trial` |
| `!existe && !jaPagou`, trial expired | `em_atraso`, `vencida_desde = trial_ate` |

**Recording rules** (in `sincronizar`, in the short phase of §7c):
- `vencida_desde`: if the state is `em_atraso`, `least(coalesce(vencida_desde_local, x), x)` with `x = situacao.vencidaDesde ?? now()` (trial: `trial_ate`). It only becomes `null` when the status changes to `ativa` or `trial`. Result: Canceling and re-signing **doesn't** reset the debt clock.
- `proximo_vencimento`: only overwritten for value read **not null** (cancellation at Asaas does not erase the paid period).
- Every transition **to** `ativa` or `trial` resets `ultimo_aviso` and `ultimo_aviso_em`.
- `plano_agendado_id`: applied (becomes `plano_id`) when `proximo_vencimento` advances and the status is `ativa` (the new period has been paid). During the free trial (`trial_ate > now()`, with or without a provider), the switch is immediate (decision D-13, §7e).
- `assinaturas_vivas`, `relida_em = lido_em`, `ultimo_erro = null` (or `pagamento_de_assinatura_cancelada` if `situacao.pagamentoSemAssinaturaViva`).

**Pure ruler** (`lib/cobranca/regua.ts`, no bench). Inputs: subscription, org, plan, `agora` injectable, `toleranciaDias = max(5, configurada)` (floor in the code: bill Stripe ~1 business day, `CONFIRMED→RECEIVED` and compensation Asaas, plus a weekend — ratio of D-5, which only exists for **those who have payment in the game**). Trial expired with no charge in play (subscription without any provider, or `vencida_desde` equal to `trial_ate` **and** no subscription alive at the provider) is **out of tolerance**: the final warning comes at the end of the test and the suspension 48 hours later (#2753), with the phrase saying that it is the test that is over.

**Filter by org** (first of all):
- org `active` or `suspended{cobranca}` → evaluate.
- org `suspended{administrativa}` → no action, no warning.
- org `redacted`/`archived` with provider and state ≠ `cancelada` → `cancelarNoFim` once + audit `cobranca.assinatura_cancelada` with `motivo:'org_redigida'`; no warning.

**Current debt:** `debito_desde = vencida_desde` (`em_atraso`) or `proximo_vencimento` already past (`cancelada`; if `proximo_vencimento` is null, the first evaluation records `vencida_desde = agora` and from then on `debito_desde = vencida_desde` — with no value persisted, `agora` changes with each round and no warning ever "belongs" to the debt). A notice "belongs to the debt" only if `ultimo_aviso_em >= debito_desde`.

`limite = max(debito_desde + (em_atraso e dívida ≠ teste ? tolerância : 0), prazo_extra_ate)` — tolerance is zero for debt arising at the end of the test with no charge in play (#2753); with a live subscription at the provider (at Asaas, the 1st bill expires at the end of the test) it is valid, because there is payment in compensation; `prazo_extra_ate` goes for both.

| Situation | Action |
|---|---|
| status `ativa` or `trial` current, org suspended{charge} | **reactivate** |
| in debt, active org, `agora ≥ limite`, `ultimo_aviso='suspende_em_breve'` of current debt, written ≥ 48h ago, and (with provider) `relida_em ≥ agora − 1h` | **suspend{charge}** |
| in debt and `agora ≥ limite − 2 dias`, final notice of current debt not given | warning `suspende_em_breve` (critical) |
| `em_atraso`, no current debt warning | warning `venceu` (warn) |
| `trial` and `trial_ate − 3 dias ≤ agora`, warning not given | warning `trial_acabando` |

**Guarantees** (each has a case in `regua.test.ts`):
- No one is suspended without a final notice **of this debt** recorded ≥ 48 hours ago along with the item `kind='cobranca'` at Central, in the same transaction as `ultimo_aviso` (this is what D-5 calls "sent"; the email is a best effort, §7d) — including those who paid after the notice the previous month and the ruler woke up late (VPS down, webhook lost).
- It is never suspended if it is old (rereading for < 1h with provider). Failed reading never suspends.
- Trial without checkout is suspended by the ruler; does not become eternal access. And **don't wait for the 5–30 day tolerance** (#2753): the final notice comes out at the end of the test and the suspension happens 48 hours later, with the message saying that the test is over (the tolerance is for late payment, which yes has a bill/Pix to compensate).
- Clicking on "Subscribe" and not paying is non-reactive (Asaas and Stripe: without 1st confirmed payment, `existe=false`).
- Boleto issued and still valid never counts as late (Stripe: only `past_due`/`unpaid`; Asaas: only `OVERDUE`).

---

## 4. "Operant org" predicate: single definition and choke points

**Definition:** `operante ⇔ organizations.status = 'active'` — same ruler as existing SQL gatekeepers (`baseline.sql:19164, 22134, 34925`). `redacted`, `archived` and future status become non-operative (fault closed).

- SQL: `public.fn_org_operante(uuid)`.
- TS: `lib/organizacao/operante.ts` exports `STATUS_OPERANTE`, `ehOperante(status)`, `idsDeOrgsParadas(admin)` (`select id from organizations where status <> 'active'`), `assertOrgOperante(db, orgId)`, `class OrgNaoOperanteError` (`org_suspended`, terminal).
- **Fence `tests/unit/org-operante-uma-regua.test.ts`** — by AST, along the lines of `cron-audita-so-quando-ha-efeito`: only target **decisions** (argument of `redirect`, `fail`, `return` of gate, selection filter in `app/api/v1/cron/**`, `lib/**/worker*`, `workers/**`) that compare `status` of org with literal outside of `operante.ts`. View (`app/admin/(protected)/tenants/[id]/_client.tsx:43`, TenantActions) uses `ehOperante`/`suspended_kind` and is not decision. SQL in string (e.g. `lib/agent-engine/agent/org-memory.ts:33`, another table) is excluded. Allowlist that only shrinks: `app/actions/shell/setActiveOrg.ts:21` ("org change only for active; template prior to predicate"). Positive and negative controls in the test itself.

| # | Where (file:line) | Covered path | Behavior with non-operational org |
|---|---|---|---|
| 1 | `lib/auth/server.ts:190`, embed from `loadAuthUser` | every session | Embed brings `status, suspended_kind`. `UserOrgMembership` wins `org_status`, `suspended_kind`. **And** the select from `platform_admins` (`server.ts:174-176`) becomes `user_id, scope, revoked_at`; `AuthUser` wins `platform_admin_scope` |
| 2 | `lib/auth/server.ts:74`, `escolherMembroAtivo` | org activates without cookie | No cookie, prefer operative membership; with cookie in the suspended state, keep it (to be able to pay) |
| 3 | `lib/auth/server.ts:284-303`, `resolveActiveOrg` | 110 pages, layouts and actions files (83 `page.tsx`, 3 `layout.tsx`, 24 actions; `grep -rl resolveActiveOrg app | grep -v '\.test\.'`); `app/onboarding/layout.tsx:15-16`; 22 routes | Current body becomes `orgAtivaSemPortao(user)`; `resolveActiveOrg` = this body + `redirect("/account-suspended")` if not operative (precedent: `redirect("/support-ended")`). Closes actions (e.g. `unpauseAgentAction`, `app/app/ai/agents/_actions.ts:31-40,108-112`), escapes to `/onboarding` and pages |
| 4 | `lib/auth/require-role.ts:62-79` and `:88` | `/api/v1` session routes | (a) Non-operative: `fail("org_suspended", ..., 403)`, except `opts.permiteOrgSuspensa === true`. (b) **Platform admin bypass (`:88`) is no longer unconditional:** `allowPlatformAdmin?: boolean \| "leitura"`. `true` only releases `scope==='full'` **and** `!mfaEmDivida()`; `"leitura"` releases any scope. The `GET` handlers today with `true` (e.g.: `app/api/v1/audit/route.ts`, `lgpd/requests/route.ts`) go to `"leitura"` so as not to take a reading from `support_readonly`. Closes: `support_readonly` anonymizing contact (`app/api/v1/lgpd/anonymize/route.ts:93-98`), approving LGPD, creating channel or pairing voice outside of monitoring session |
| 5 | `app/app/layout.tsx:92-116` | render of `/app/*` | Suspension BEFORE onboarding; error reading `organizations` starts **throwing** (today open failure with `orgRow` null) |
| 6 | `lib/mcp/auth.ts:131-135`, `resolveApiToken` | Bearer `dsk_` (`lib/api/auth-dual.ts:96-138`), `/api/mcp` | Select wins `organizations!inner(status)`; non-operative → `ApiTokenError("org_suspended")` → 403; does not debit the failure bucket |
| 7 | `lib/ai/elegibilidade/gate.ts:112`, `decidirElegibilidade` | all AI that queries the gate (`edge/crm/drain.ts`, `agent/inbound-turn.ts`, `workers/ai-response-worker.ts`, `ai-sentiment-worker.ts`, `lib/ai/handoff/orchestrator.ts`, `lib/ai/runtime/agent.ts:416`, `lib/followup/enviar-texto-fixo.ts`, `lib/followup/silence-sweep.ts`, `lib/calendar/meet-delivery.ts`). They do not consult the gate: `send-ai-message.ts` (exit via line 12) and `prospecting/worker.ts` (line 13) only authorize contact and read the pre-go-live; `wacalls/events-bridge.ts` only records `bot_silenced_until`; `resolve-turn-agent.ts` only mentions it in comments | First veto `org_nao_operante`. `orgStatus` field **required** from `EstadoDeElegibilidade` (`gate.ts:57`); typecheck requires 4 assemblers: `consulta-pg.ts:35-54`, `consulta-supabase.ts:53-67`, `silence-sweep.ts:378`, `meet-delivery.ts:36` |
| 8 | `lib/event-log/dispatcher.ts:51-56` and `:81`; `lib/event-log/drain.ts:257-284` | bus in the 3 drivers (worker loop `workers/agent-worker/main.ts:368`, cron `event-log-drain`, `lib/relogio/executar.ts:102`) | `EventHandler` wins `naOrgParada: "roda" \| "pula"` mandatory. The drain reads the status of the batch orgs in a query `in (...)`. `pula` in org stop → `{status:"skipped", detail:"org_nao_operante"}` (`dispatcher.ts:45`), goes to `consumed_by`: event `done`, **does not return** on reactivation. Rating below |
| 9 | `lib/agent-engine/edge/crm/drain.ts:219-226` | message → job | Query also brings `status`; non-operative → `'processado'` no job |
| 10 | `lib/agent-engine/cron/scheduler.ts:207-212`, `fireOneDue` | follow-up per lead | Select brings up `public.fn_org_operante(organization_id) as operante`; non-operative: advances `next_run_at` without queuing; one-shot becomes `enabled=false` |
| 11 | `lib/agent-engine/edge/crm/session-reconciler.ts:373-379` | redrive directly to WAHA (`:390`) | Select wins `fn_org_operante`; false → `messages` `failed`/`org_suspensa`, template `pre_go_live` (`:381-388`) |
| 12 | `app/api/v1/messages/_handler.ts:367-373` | outgoing ~20 callers | `assertOrgOperante` at top → 403 `org_suspended`; terminal in `lib/followup/enviar-texto-fixo.ts:~152-156` settle; one test per caller with own settle |
| 13 | `lib/prospecting/worker.ts:338-341` | paid search + LLM | Deletes `idsDeOrgsParadas` |
| 14 | `lib/campaigns/rodada.ts:99-116, 163-172` | campaigns | Goes to `idsDeOrgsParadas`; **corrects fake comment** from `:99-101` |
| 15 | `workers/voice-agent/index.ts:243` | real-time voice | `select status from organizations`; non-operative → `socket.end()`, log `voz_org_suspensa` |
| 16 | `app/api/v1/cron/kb-conversations-batch/route.ts` | conversation embedding | Deletes `idsDeOrgsParadas` |
| 17 | about `tests/unit/cron-respeita-org-operante.test.ts` about the 38 routes of `app/api/v1/cron/` | crons | The predicate **or** appears in the allowlist with justification ≥ 20 characters that only shrinks (e.g.: `webhook-replay`, `data-retention`, `lgpd-sla-watcher`, `storage-redaction`, `event-log-drain`, `followup-flow-worker`, `agenda-reminder`, `lead-time-triggers`, `lead-date-field-due`). The route `cobranca` (PR 3a) imports `lib/organizacao/operante.ts` for the filter in §3.2 and therefore does not enter the allowlist |
| 18 | `fn_suspender_organizacao` | jobs `pending` and messages `queued` | §3.1; no filter on `CLAIM_SQL` (`queue.ts:126-148`) |
| 19 | `app/api/v1/admin/tenants/[id]/suspend/route.ts:30-115` and `reactivate/route.ts:65-120` | status handwriting | `requirePlatformAdminEscrita()`; body follows `{reason}` (10–500), **no** `tipo`: `suspend` calls `fn_suspender_organizacao(id,'administrativa',reason,ator)`; `reactivate` calls `fn_reativar_organizacao(id,'administrativa',ator)`, with `reason` only in audit, and kind `cobranca` → 409 `suspensao_de_cobranca`; both return `ok(<jsonb da função>)`, that is, `{changed, motivo?}` |
| 20 | `app/account-suspended/page.tsx:22-59` (outside `app/app/`; `lib/auth/public-paths.ts:138`) | suspension screen | Turn the hub (§9). **Does not depend on `x-pathname`** (written after `NextResponse.next`, `proxy.ts:16` vs `:38-39`; `app/onboarding/_components/Stepper.tsx:29-31`) |
| 21 | `app/api/v1/lgpd/**` and `app/api/v1/cobranca/**` | what the suspended person still does | `requireRole(..., { permiteOrgSuspensa: true })`; fence AST `tests/unit/org-suspensa-so-nas-rotas-permitidas.test.ts` |
| 22 | `trg_organizacao_estado_so_pelo_servidor` (§2.1) | PostgREST with JWT | written refusal of status/suspension/`created_by` and INSERT of org |

**Classification of handlers** (literal list in a test):
- **`roda`:** `followupReactivityHandler`, `campanhaRespostaHandler`, `avisoDeEtapaHandler`, `casoNaCentralHandler`, `mediaPersistHandler`, `lgpdExportHandler`, `lgpdRedactHandler`, `cobrancaSinalHandler`.
- **`pula`:** `aiResponseHandler`, `aiSentimentHandler`, `aiHandoffFromSentimentHandler`, `ragIndexerHandler`, `mediaDeriveHandler`, `automationRulesHandler`, `followupGatilho{Retorno,Etapa,Lead,Caso,Presenca}Handler`, `webPushInboundHandler`, `avisoDeCasoAoSuporteHandler`, `avisoDePropostaNoWhatsAppHandler`, `conversaoDeVendaHandler`, `conversaoDeQualificacaoHandler`.

**Already respect:** `setActiveOrg.ts:17-22`; `fn_accept_team_invite` (`baseline.sql:19164`); `fn_start_support`/`fn_support_context` (`:18627`, `:18677`); `fn_reply_delivery_policy` (`:22134`); `fn_meet_delivery_current` (`:34925`).

**Deliberately NOT triggered** (list in `operante.ts` header): inbound webhooks (`waha`, `waha/[token]`, `meta/[token]`, `channel/[token]`, `in/[token]`, `channels/official/webhook`, `nuvemshop/[event]`, `lib/channels/inbound.ts`); landings `anuncios/{google,meta}/[org]` and `rastreio/[id]`; `recover-stuck-messages`; sync/push from Google Agenda and `contact-avatars`; reading via RLS, Realtime and Storage; writing business data via PostgREST by member of suspended org (decision D-12).

**Scope `support_readonly` (PR 1 criterion).** `requirePlatformAdmin` (`lib/auth/requirePlatformAdmin.ts:34-67`) returns the scope but does not impose it; check `full` only `app/api/v1/admin/tenants/route.ts:166-171` and the extensions' own helper, `requireExtensionPlatformFor` (`lib/extensions/http.ts:70`, used by routes `app/api/v1/extensions/**`).
- **Helper** `requirePlatformAdminEscrita()` in the same file: `requirePlatformAdmin()` + `scope==='full'` (403 `forbidden_scope`) + `mfaEmDivida()` (`lib/auth/server.ts:414`, 403 `mfa_required`).
- `app/api/v1/system/update/route.ts:30` (today only `user.is_platform_admin`) starts using the helper.
- **About `tests/unit/admin-escrita-exige-scope-full.test.ts`, by the mechanism, in `app/**` integer:**
  - every exported handler `POST|PATCH|PUT|DELETE` that calls `requirePlatformAdmin(` or reads `.is_platform_admin` must call `requirePlatformAdminEscrita(`;
  - every file `"use server"` that imports `requirePlatformAdmin` must use the write version;
  - `allowPlatformAdmin: "leitura"` only appears in handler `GET`;
  - allowlist that only shrinks, with justification.

---

## 5. Plan limits

They are only valid when `fn_limite_do_plano(org, recurso)` is not null.

**Downgrade only at the turn of the cycle; upgrade after proportional payment** (§7e), except during the free trial, where it is valid immediately (decision D-13). Downgrade below usage is declined on our screen, with the list of what to remove; If usage grows between the scheduling and the new plan, the new plan comes in anyway and only blocks growth. The Stripe portal is configured **without** changing plans.

| Limit | Where is tax | Message |
|---|---|---|
| **Seats** | **Count:** `revoked_at is null and not provisional_until_handover and user_id <> new.user_id`.<br><br>**Trigger** `trg_trava_assentos_do_plano BEFORE INSERT OR UPDATE OF revoked_at, provisional_until_handover, organization_id ON public.user_organizations`:<br>1. **Provisional line only by server:** if `new.provisional_until_handover` and `current_user in ('authenticated','anon')` → 42501. The only legitimate writer is `fn_create_tenant_with_owner` (`baseline.sql:19253`); Without this, a tenant admin would insert provisional members via PostgREST (`user_orgs_insert` `:4308`, `GRANT ALL` `:4709-4711`, column without revoke `:43073`), each one invisible to the count and with full access (`fn_user_org_ids` just look at `revoked_at`, `:18651-18654`).<br>2. **Counts when:** INSERT active; `revoked_at` returns to null; `provisional_until_handover` becomes `false` in an asset; `organization_id` changes into an asset.<br>3. `pg_advisory_xact_lock(hashtextextended(new.organization_id::text, 2282))`; above ceiling `raise ... using errcode='PT402'` (precedent `PT409`, `baseline.sql:38711-38747`).<br><br>Paths reached: `fn_accept_team_invite` (`:19174-19182`), `app/api/v1/team/[user_id]/reactivate/route.ts:79-84`, `lib/auth/provision.ts:126,308,405`, `fn_create_tenant_with_owner`, PostgREST | **Invitation acceptance** (`lib/auth/aplicar-convite.ts:78-86`: `PT402` → reason `limite_do_plano`): "The company that invited you has reached the limit of people on the plan. Let us know who invited you."<br>**Reactivate member:** 409 `plan_limit_reached`, "Your plan allows N people and all spaces are occupied. Remove someone in Team or change plan in Settings › Plan and billing."<br>**Issue invitation** (`app/api/v1/team/invite/route.ts:91-133`): same message before email (warning, not authority) |
| **Message channels** | **Count:** `archived_at is null and provider <> 'wacalls'` (a test compares with `PROVIDERS_DE_MENSAGEM`, `lib/channels/capabilities.ts:155-161`).<br><br>**Trigger** `trg_trava_canais_do_plano BEFORE INSERT OR UPDATE OF archived_at, provider, organization_id ON public.channel_sessions`, with the same lock key as `fn_reserve_channel_connection` (`hashtextextended(p_org::text,2281)`, `baseline.sql:23627`). Blown → `PT402`.<br><br>Paths: `lib/channels/connect-waha.ts:38`, `app/api/v1/channels/official/route.ts:308`, `lib/channels/connect.ts:230`, `lib/channels/social/store.ts:147`, `lib/channels/graph-parceiro/session.ts:132`, resurrections (`connect.ts:224-231`, `lib/channels/reactivate.ts:82`) | `lib/cobranca/limites.ts: traduzirLimiteDoPlano(err)` on routes `channel-sessions`, `onboarding/whatsapp/session`, `channels/{official,partner,social,graph-partner}`: 409 `plan_limit_reached`, "Your plan allows N connected numbers. File a number in Connections or switch plans." |
| **Plan AI ceiling** ($ cents/month) | Separate from `ai_budgets` (budget that the org chooses, `app/api/v1/ai/budget/route.ts:104, 195-227`). **Only links with `origemDaChave === 'chave_da_instalacao'`** (`lib/agent-engine/edge/llm/credentials.ts:370-387`).<br><br>**`SQL_CONFIG_COM_ORCAMENTO` (`credentials.ts:231-240`) DOES NOT change.** His catch (`:311-313`) switches to the legacy query in case of any error and turns off the budget for the entire org (`:325-327`); hanging the new function there would tie the existing budget to it.<br><br>**Own query** `lerTetoDoPlano(db, org)` in `lib/agent-engine/edge/llm/orcamento.ts`: `select public.fn_limite_do_plano($1,'ia_usd_cents') as teto, public.fn_gasto_de_ia_do_mes($1) as gasto`, made **only** when the source is the installation key, with its own try/catch: error → ceiling unavailable (log with SQLSTATE), call continues, org budget intact.<br><br>**Pure decision** `decidirTetoDoPlano({tetoUsdCents, gastoUsdCents, origemDaChave, purpose})`: `PURPOSES_ISENTOS` exempt; `gasto ≥ teto` → block.<br><br>**Engine:** at `aplicarOrcamento` (`run-model-call.ts:~307-318`), the order turns: `chave==='off'` (emergency lever `AI_BUDGET_ENFORCEMENT`) → returns; plane ceiling; `orcamentoIndisponivelPorque` → returns; `modo==='off'` → return; organization budget. Installation without the billing key: `fn_limite_do_plano` returns null and there is no expense query.<br><br>**Legacy Worker:** `workers/ai-response-worker.ts`, within `vetoPorTetoDeGasto` (`:403-454`), before `enforcement_mode === "off"` (`:426`). The origin is `resolverModeloDoPonto(...).origem === "padrao"` (`lib/ai/gateway-binding.ts:42, 105, 121, 132`), which today is only resolved in `:228`, after the veto (`:198`). The plan's ceiling needs to rotate after this resolution, or the resolution moves up to before the veto. (`lib/ai/runtime/agent.ts:339-358` is the `runAgent` runtime, another way, triggered by the dispatcher which is currently no-op.) | `LlmBudgetExceededError` existing (`run-model-call.ts:59`) → human handoff (`HANDOFF_REASON_ORCAMENTO`, `orcamento.ts:87`). Item `budget_exceeded` `ref_kind='plano'`, `ref_id=<org>`. It requires three adjustments: (1) `"plano"` goes into `InboxRefKind` and `refs` from `budget_exceeded` into `lib/ai/inbox-destino.ts:37,60`, because today ref outside the list becomes "This context is not available to you" (`:211-212`); (2) the dedup of `run-model-call.ts:381-384` (and that of the legacy worker) starts to filter `ref_kind`, otherwise the plan item will be ignored by the org's budget item and vice versa; (3) `retratarAvisos` (`app/api/v1/ai/budget/route.ts:324-330`) starts filtering `ref_kind='ai_budget'`, otherwise relaxing the org's budget closes the plan notice. Text: "The use of AI included in the plan ended this month. The conversations were for the team. Change plan, register your own AI key or wait for the next month."<br>**80%:** billing cron (§8), item `kind='cobranca'` `ref_kind='teto_ia'`, one per month |

Single spending rule: `fn_gasto_de_ia_do_mes` (monitored by `tests/unit/orcamento-uma-regua-de-gasto.test.ts`); sums up the entire month, including BYOK (decision D-9).

---

## 6. Provider Agreement and Adapters

`lib/cobranca/provedores/contrato.ts`:

```ts
export const PROVEDORES_DE_COBRANCA = ["stripe", "asaas"] as const;
export type ProvedorDeCobranca = (typeof PROVEDORES_DE_COBRANCA)[number];
export type Modo = "teste" | "producao";

export interface PlanoParaProvedor {
  id: string; nome: string; precoCents: number; moeda: Moeda; intervalo: "mes" | "ano";   // moeda do plano desde a 9332 (era sempre BRL)
}

/** O que o webhook AUTORIZA: acordar a leitura. Nunca é fonte de estado. */
export interface SinalDoWebhook { eventoId: string; tipo: string; clienteRef: string | null }

/** A única verdade que o provedor nos dá — relida na API. */
export interface Situacao {
  assinaturaRef: string | null;       // principal: a mais recente NÃO terminal; senão a mais recente
  existe: boolean;                    // principal não terminal E com o 1º pagamento confirmado
  assinaturasVivas: number;           // não terminais, inclusive as à espera do 1º pagamento
  cancelada: boolean;                 // nenhuma não terminal e a mais recente é terminal
  cancelaNoFim: boolean;
  emAtraso: boolean;                  // o provedor diz que a principal está devendo
  vencidaDesde: Date | null;          // só quando o provedor sabe a data (Asaas); Stripe: null
  proximoVencimento: Date | null;
  jaPagou: boolean;                   // houve pagamento confirmado (> 0) em qualquer assinatura do cliente
  emTesteNoProvedorAte: Date | null;  // principal em teste no provedor (Stripe `trialing`): fim do teste lá; Asaas: sempre null
  pagamentoSemAssinaturaViva: boolean;// pagou fatura de assinatura já terminal
  linkDePagamento: string | null;     // só de cobrança da principal NÃO terminal
  statusBruto: string;                // diagnóstico, vai para o audit
}

/** Só status HTTP e código do provedor. Nunca URL, header ou corpo (vão para log/Sentry). */
export class ErroDoProvedor extends Error {
  constructor(readonly status: number | null, readonly codigo: string,
              readonly transitorio: boolean, readonly credencialInvalida = false) {
    super(`provedor ${status ?? "sem_resposta"} ${codigo}`);
  }
}

export interface AdaptadorDeCobranca {
  readonly id: ProvedorDeCobranca;
  testarChave(): Promise<{ ok: true; modo: Modo } | { ok: false; motivo: "chave_invalida" | "sem_permissao" | "provedor_fora" }>;
  prepararWebhook(url: string, emailDoDono: string): Promise<{ segredo: string } | { manual: { url: string; segredo: string; eventos: string[] } }>;
  /** null = inválido. Corpo CRU. Tempo constante. Nunca lança. */
  verificarWebhook(corpoCru: string, headers: Headers, segredo: string, agora: Date): SinalDoWebhook | null;
  garantirCliente(org: { id: string; nome: string; email: string; documento: string | null }): Promise<string>;
  iniciarAssinatura(p: { clienteRef: string; orgId: string; plano: PlanoParaProvedor; trialAte: Date | null;
    urlDeVolta: string; chaveIdempotencia: string }): Promise<{ url: string; expiraEm: Date | null; assinaturaRef: string | null }>;
  lerSituacao(p: { clienteRef: string }): Promise<Situacao>;
  /** "Vale a partir da próxima cobrança gerada." Pode recusar com ErroDoProvedor não transitório. */
  trocarPlano(p: { assinaturaRef: string; plano: PlanoParaProvedor }): Promise<void>;
  cancelarNoFim(assinaturaRef: string): Promise<void>;
  urlDeGerenciar(p: { clienteRef: string; urlDeVolta: string }): Promise<string | null>;
}
```

- `fetch` injected; key read by `valorDaInstalacao()` (`lib/instalacao/config.ts:152`) with each use; every answer by Zod reading only the fields used.
- URL base with override `COBRANCA_API_BASE_URL_TESTE` (§10), valid only for loopback.
- Reading **by client** (map `(provedor, provedor_cliente_id) → org` is ours). The org never leaves the body.
- **Sentry:** `scrubMessage` (`lib/sentry/scrub.ts:76-88`) ganha `/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}/`, `/whsec_[A-Za-z0-9]{8,}/`, `/\$aact_[A-Za-z0-9_]{8,}/` → `[CHAVE]`, com um vetor por formato.

### 6.1 Stripe (`lib/cobranca/provedores/stripe.ts`)

**Base and headers.** `https://api.stripe.com/v1`, form-encoded, `Authorization: Bearer sk_|rk_…`, `Stripe-Version` fixed to a constant; every POST with `Idempotency-Key`.

**`testarChave`.** `GET /v1/balance`; `livemode` define o modo.

**`prepararWebhook`.**
1. `GET /v1/webhook_endpoints`, removes those from the same URL.
2. `POST /v1/webhook_endpoints` with `checkout.session.completed`, `customer.subscription.created|updated|deleted|paused|resumed`, `invoice.paid`, `invoice.payment_failed`. **Never** `invoice.created` (non-2xx delays completion by up to 72 hours).
3. `POST /v1/billing_portal/configurations` with `payment_method_update`, `invoice_history`, `subscription_cancel{mode:at_period_end}`, **without** `subscription_update`; id at `STRIPE_PORTAL_CONFIG_ID` (diagnosis, §10).

**`verificarWebhook`.** `Stripe-Signature: t=..,v1=..[,v1=..]`; HMAC-SHA256(`whsec`, `${t}.${corpoCru}`) against **each** `v1` with `timingSafeEqual` (24h rotation); ignore `v0`; tolerance 300 s. `eventoId = evt.id`, `clienteRef = data.object.customer`.

**`garantirCliente`.** `POST /v1/customers` com `email`, `name`, `metadata[organization_id]`.

**`iniciarAssinatura`.** Product `POST /v1/products` `id=dc_plano_<uuid>` (`resource_already_exists` = ok); `POST /v1/checkout/sessions` with `mode=subscription`, `customer`, `client_reference_id=<org>`, `line_items[0][price_data]{currency=brl, unit_amount, recurring[interval], product}`, `quantity=1`, `subscription_data[metadata][organization_id|plano_id]`, `subscription_data[trial_end]` only with ≥ 48h of local trial, `success_url`/`cancel_url`. Payment methods: account (BR: card and bank slip; without recurring Pix).

**`lerSituacao`** — status comes from **subscription status**:
1. `GET /v1/subscriptions?customer=&status=all&limit=10`. Terminal: `canceled`, `incomplete_expired`. Main = latest non-terminal.
2. `existe` = main ∈ {`active`, `past_due`, `unpaid`, `paused`}. `trialing` (checkout completed with `subscription_data[trial_end]`, no charges yet) and `incomplete` (1st payment pending, 11pm) → `existe=false`, but count towards `assinaturasVivas`. With `trialing`, the translation maintains `trial` until the 1st invoice paid, as required by the `existe` contract. `emTesteNoProvedorAte` = `trial_end` of the main one when it is `trialing`; otherwise `null`.
3. `emAtraso` = main ∈ {`past_due`, `unpaid`, `paused`}. Covers the three destinations that the panel offers after attempts (cancel → terminal; `unpaid`; keep `past_due`). `vencidaDesde = null`: `due_date` is always null in `charge_automatically` and `created` is the day of issue, not expiration; `sincronizar` uses the moment when the delay was first seen (≤ 6h error due to reconciliation, in favor of the customer).
4. `cancelaNoFim` = `cancel_at_period_end`; `proximoVencimento` = `current_period_end` of the main **item** (PR 3a checks against the version set at `Stripe-Version`, reading a signature created in the test account, and the case enters at `stripe.test.ts`).
5. `jaPagou`: `GET /v1/invoices?customer=&status=paid&limit=10`, some with `amount_paid > 0` (the trial invoice of R$0 does not count).
6. `linkDePagamento`: `GET /v1/invoices?subscription=<principal>&status=open` → `hosted_invoice_url` of the oldest; main terminal or missing → `null` (the screen offers "Subscribe again").
7. `pagamentoSemAssinaturaViva`: The most recent paid invoice (`amount_paid > 0`) is a terminal subscription and was paid after `ended_at` it.

**`trocarPlano`.** Called in **scheduling**: `POST /v1/subscriptions/{id}` with `items[0][id]`, `items[0][price_data]{…product=dc_plano_<novo>}`, `proration_behavior=none`. The next renewal comes with the new price, and the local plan changes at the same time (§3.2).

**`cancelarNoFim`.** `cancel_at_period_end=true`. **`urlDeGerenciar`.** `POST /v1/billing_portal/sessions` com `customer`, `return_url`, `configuration`.

### 6.2 Asaas (`lib/cobranca/provedores/asaas.ts`)

**Base and headers.** `https://api.asaas.com/v3` / `https://api-sandbox.asaas.com/v3` (PR 3b checks both bases with `testarChave` in the sandbox before merging), header `access_token`, `User-Agent` required.

**Dates.** `dueDate`/`nextDueDate` are civil dates: converted to **23:59:59 America/Sao_Paulo** (`'2026-10-05'` → `2026-10-06T02:59:59Z`), because the customer pays until the end of the day.

**`testarChave`.** `GET /customers?limit=1` in both bases; mode = base that authenticated.

**`prepararWebhook`.** `authToken` 32 byte random (`ASAAS_WEBHOOK_TOKEN`); `POST /webhooks` with `{name, url, email, enabled:true, interrupted:false, sendType:"SEQUENTIALLY", authToken}` and events `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `PAYMENT_DELETED`, `PAYMENT_RESTORED`, `PAYMENT_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED`, `SUBSCRIPTION_CREATED`, `SUBSCRIPTION_UPDATED`, `SUBSCRIPTION_INACTIVATED`, `SUBSCRIPTION_DELETED`. API creation confirmed in the sandbox before PR 3b; if it fails, it returns `manual`.

**`verificarWebhook`.** `asaas-access-token` in constant time; without HMAC or timestamp: body is only valid as a pointer. `eventoId = body.id`; `clienteRef = body.payment?.customer ?? body.subscription?.customer`.

**`garantirCliente`.** Requires CPF/CNPJ validated by check digit, pre-populated from `organizations.cnpj`, **not recorded**; `GET /customers?externalReference=<org>` or `POST /customers`.

**`iniciarAssinatura`.** Before, `GET /subscriptions?customer=&status=ACTIVE`: if there is one, reuse it. `POST /subscriptions` with `{customer, billingType:"UNDEFINED", value, cycle, nextDueDate:max(hoje, trialAte), description, externalReference:<org>}`; `GET /subscriptions/{id}/payments` → `invoiceUrl` of the first.

**`lerSituacao`:**
1. `GET /subscriptions?customer=&includeDeleted=true` (without the parameter, the removed item disappears from the list and the cancellation would become "trial expired"). Terminal: `deleted:true`, `INACTIVE`, `EXPIRED`. Main = latest non-terminal.
2. `GET /payments?subscription=<principal>`: `existe` = non-terminal main **and** some charge `CONFIRMED`/`RECEIVED`/`RECEIVED_IN_CASH`. The subscription is created `ACTIVE` before any payment; signature only with `PENDING` is the "incomplete" of Asaas (`existe=false`, account in `assinaturasVivas`). Closes the "clicking Pay now reactivates without paying".
3. `emAtraso` = some `OVERDUE` of the main bill, or `REFUNDED`/`CHARGEBACK_REQUESTED` of the current period's charge. `vencidaDesde` = lowest `dueDate` of these (end of day SP).
4. `CONFIRMED` (card paid, balance not available) already counts as paid.
5. `proximoVencimento` = highest `dueDate` among the confirmed charges (`CONFIRMED`/`RECEIVED`/`RECEIVED_IN_CASH`) of any customer subscription, plus a `cycle`: this is the end of the paid period. **Do not** use `nextDueDate`: in the response it is the due date of the next charge not yet generated, and Asaas generates each charge 40 days before the due date (default; 14 or 7 configurable). It stays one cycle beyond the paid period and advances when the charge is generated, not when it is paid. This would anticipate the turn of `plano_agendado_id` (§3.2) and provide access beyond what was paid for upon cancellation (§7f). `sincronizar` only overwrites with non-null.
6. `jaPagou`: `GET /payments?customer=&status=<s>&limit=1` for each `s` in `RECEIVED`, `CONFIRMED` and `RECEIVED_IN_CASH` (the same payment set as in step 2).
7. `linkDePagamento` = `invoiceUrl` of the oldest `OVERDUE` or `PENDING`, only the main non-terminal.
8. `pagamentoSemAssinaturaViva`: Confirmed subscription charge removed after removal.

**`trocarPlano`.** Called on schedule. **Guard:** if the main one has a charge `OVERDUE`, or `PENDING` with `dueDate` ≤ today (the period in use not yet paid), decline with `ErroDoProvedor(null,'pagamento_do_periodo_pendente',false)` → screen: "Wait for confirmation of the current payment to change plans." Guard passed, `PUT /subscriptions/{id}` with `{value, description, updatePendingPayments:true}`. The outstanding amounts are all from future periods (with generation 40 days in advance, a monthly plan can have two at the same time), and they must all carry the new value. Do not use `dueDate < nextDueDate` as a guard: `nextDueDate` is the due date of the next charge not yet generated, so all existing charges pass the condition and the exchange would be refused whenever there is any pending.

**`cancelarNoFim`.** `DELETE /subscriptions/{id}`; the recorded `proximo_vencimento` secures access. **`urlDeGerenciar`.** `linkDePagamento`.

### 6.3 Mercado Pago (later, same plug-in)
`x-signature` is the HMAC of the manifest (`id:;request-id:;ts:`), not the body — rereading is the drawing. `preapproval.status`: `cancelled` → terminal; self-cancellation after 3 refusals falls into `cancelada`. `existe` requires authorized payment.

### 6.4 Registration
`lib/cobranca/provedores/index.ts: adaptador(id)` — a map.

---

## 7. End-to-end flows

**Common rule: no HTTP calls to the provider within a transaction or with an open bank lock** (anti-pattern 9, extended). External reading/writing first; then short transaction with compare-and-set; emails after commit.

### (a) Reseller calls, connects, tests and publishes
1. **Call** at `/admin/sistema › Cobrança dos seus clientes` → `gravarModulo` (`lib/instalacao/modulos.ts:210`). Warning: "Companies that already exist are exempt; you choose who starts paying."
2. **Connect** at `/admin/cobranca › Conexão` (route `POST /api/v1/admin/cobranca/conexao`, `requirePlatformAdminEscrita()`):
   - `urlPublicaUsavel(env.NEXT_PUBLIC_APP_URL)` **and** protocol `https:`. `urlPublicaUsavel` (`lib/escalacao/url-publica.ts:53`) accepts `http:` (`ESQUEMAS`, `:30, 61`), and Stripe only registers HTTPS endpoint in production. The value is read from `lib/env` at runtime, never `process.env.NEXT_PUBLIC_*`, whose built-in value is `https://placeholder.invalid`, `Dockerfile:27`). Refusal: "Your system must be on a public https address to receive payment notices." **Single exception:** with valid `COBRANCA_API_BASE_URL_TESTE` (loopback, provider is the stub), accepts loopback URL — test both ways.
   - `testarChave` + `prepararWebhook`; writes encrypted by `gravarPelaTela` (`lib/instalacao/config.ts:193`), which fails closed without encryption key.
   - **Server guard:** does not change providers or delete the key of a provider that has a line in `cobranca_assinaturas` with `provedor` = it and `modo='producao'` → 409 `provedor_com_assinaturas`. Changing the key of the **same** provider from `teste` to `producao` is Publication (step 5), done via this same route: with lines `modo='teste'` and without `confirmar_publicacao:true` in the body → 409 `publicacao_requer_confirmacao` with `details.assinaturas_de_teste` (count) for the screen to list; with confirmation, save the new key and apply step 5 to the lines `modo='teste'` after `testarChave`/`prepararWebhook`. Body: `{ provedor: 'stripe'|'asaas', chave: string, confirmar_publicacao?: boolean }`; reply `ok({ modo, webhook: 'automatico' | { manual: { url, segredo, eventos } } })`.
   - Shows the **TEST MODE** or **PRODUCTION** badge based on what the provider responded to.
   - Audites `cobranca.provedor_conectado` (last4 old and new) and sends an email to the entire platform admin `scope='full'`: "The installation billing key has been changed (…1234 → …5678)."
   - This route is the **sole** writer of the credential and billing provider keys (`STRIPE_*`, `ASAAS_*`, `COBRANCA_PROVEDOR`); `COBRANCA_TOLERANCIA_DIAS` is written only by the `/admin/cobranca` Ruler tab, with `requirePlatformAdminEscrita()`. Out of them, `salvarConfiguracaoDaInstalacao`/`voltarConfiguracaoAoPadrao` (`app/actions/admin/salvarConfiguracaoDaInstalacao.ts:59-76, 116-122`) refuse key with `telaDona === "cobranca"`.
3. **Plans:** create one and select "registration plan (free trial of N days)".
4. **Checklist** at `/admin/cobranca`:
   - [x] key connected;
   - [x] payment notice received — `max(received_at)` on `webhook_events_log` from provider **or** there is subscription `ativa` with provider (proves the path worked; survives D+90 pruning);
   - [ ] test purchase completed ("create a test company and pay with card 4242…" / "pay the invoice in the sandbox");
   - [ ] configured email (points to `/admin/email`).
5. **Publish** (exchange the test key for the production key): the screen lists the subscriptions `modo='teste'` and warns that they return to `trial`; when confirming, clears `provedor`, `modo`, `provedor_cliente_id`, `provedor_assinatura_id`, `checkout_url`, `checkout_expira_em`, `vencida_desde`, `ultimo_aviso` and `ultimo_aviso_em` (the CHECK of §2.3 requires clearing provider and client together), `estado='trial'`, `trial_ate=now()+trial_dias`, audits `cobranca.modo_publicado`.

### (b) Registration → trial → checkout → activate
1. Registration in `aberto` mode (`lib/auth/politica-de-cadastro.ts:176`) → `ensureTenantForUser` → `fn_trial_na_criacao_da_org` creates `trial`.
2. `/app` shows admins the banner "Free trial: N days left · Subscribe" (only with `cobranca` in `modulosLigados`).
3. "Subscribe" → `POST /api/v1/cobranca/assinatura/checkout` (`requireRole('admin', {permiteOrgSuspensa:true})`, session org; idempotence is the **state** of the line — the retry falls in phase 1 and receives the same link —, and `Idempotency-Key`, if it comes, goes to the provider as its key; the core of the three phases lives in `lib/cobranca/checkout.ts`, the same as the owner's "Generate payment link", §7g), body `{ documento?: string }` (digits only, 11 or 14, DV validated → otherwise 422 `documento_invalido`; mandatory when `COBRANCA_PROVEDOR='asaas'` → 422 `documento_obrigatorio`; screen pre-populates with `organizations.cnpj`; never recorded). `garantirCliente` receives `nome = organizations.legal_name` and `email` = email of the session user in the company path; in the owner's path, that of the company's oldest active admin (D-15). The org does not have an email column:
   - **Phase 1 (short transaction, `for update`):** `checkout_url` valid → returns the same; `checkout_expira_em > now()` with `checkout_url` null → 409 `checkout_em_preparo` ("we are already generating your link"); otherwise record `checkout_url=null, checkout_expira_em=now()+2min` (reserve) and commit.
   - **Phase 2 (outside transaction):** `lerSituacao`; if `assinaturasVivas > 0` (includes `incomplete` and Asaas with `PENDING`) → clears the reservation and 409 `pagamento_em_andamento` ("you already have a payment in progress") with `details.link_de_pagamento`; else `garantirCliente`, `iniciarAssinatura`. Provider failure → 503 `provedor_indisponivel` (transient) or 502 `provedor_recusou`. New codes are entered at `lib/api/errors.ts`.
   - **Phase 3 (conditional update):** writes `provedor`, `modo`, `provedor_cliente_id`, `checkout_url`, `checkout_expira_em`; audit `cobranca.checkout_iniciado`; returns `{url}`. Failing phase 2 clears the reserve.
4. Back (`?voltou=1`) → `POST /api/v1/cobranca/assinatura/sincronizar` (1 for 30 s per org, `checkRateLimit`): "Confirming your payment…". Card → `ativa`; boleto/Pix pending → "Awaiting payment. The boleto takes up to 1 business day." `checkout_url` is cleared when the session appears completed.

### (c) Webhook → signal → status
`POST /api/v1/webhooks/cobranca/[provedor]` (public prefix, `lib/auth/public-paths.ts:35`; Caddy/Traefik only block `/api/v1/webhooks/waha`, `docker-compose.traefik.yml:99-105`):
1. 404 if provider not in the list, key off or without secret (template `app/api/v1/tenants/provision/route.ts:43-110`).
2. `checkRateLimit` per IP, 120/min.
3. `await req.text()` (≤ 1 MB) → `verificarWebhook`; invalid → 401 + `logger.warn` + counter.
4. `insert webhook_events_log` in the form of §2.4 (null org, no headers, body `{id,type}`). `23505`: if the existing line is `processed` → 200 (duplicate); if it is `received` → go to step 5 (the previous emit failed; re-emitting is harmless because the consumer re-reads).
5. Org by `cobranca_assinaturas(provedor, provedor_cliente_id)`. No org → `status='error'`, `cliente_desconhecido`, 200 (reconciliation heals). With org → `emit_event('cobranca.sinal', org, {provedor, evento_id})` → `update ... status='processed', processed_at=now()` → 200. Emit failed → 503 (provider redelivers and falls on branch `received`).

**Consumer `cobrancaSinalHandler`** (`naOrgParada:"roda"`):
- **Coalescer:** `relida_em > now() − 30s` → `{status:"retry", retry_at: relida_em + 30s}` (`dispatcher.ts:45-48`; the drain reschedules without counting attempts). A member-forged `cobranca.sinal` via `emit_event` costs at most the same as the "I've already paid" button.
- Call `sincronizar(org)` (`lib/cobranca/sincronizar.ts`):
  1. **Outside transaction:** `lido_em = now()`; `lerSituacao`. Failure → `ultimo_erro`/`ultimo_erro_em` (`credencial_invalida` / `provedor_fora` / `leitura_invalida`) in a short write, intact state, `retry` of the drain.
  2. **Short transaction** with `pg_advisory_xact_lock(hashtextextended(org::text, 2283))` and `select ... for update`: if `relida_em >= lido_em`, discard (a newer reading has already been applied). Otherwise: translation + recording rules (§3.2), audit `cobranca.estado_mudou` with `statusBruto` **only changed**, ruler and action by idempotent SQL functions; warnings are recorded by `update ... set ultimo_aviso=$1, ultimo_aviso_em=now() where ... returning`.
  3. **After commit:** emails of earned warning lines.
- Event that dies → `event_dead` in the Central via the existing drain.

### (d) Failure → tolerance → warning → suspension → payment → reactivation
1. `invoice.payment_failed`/`customer.subscription.updated` (`past_due`) or `PAYMENT_OVERDUE` → (c) → `em_atraso`.
2. **Warnings** (org `active` or `suspended{cobranca}` only):
   - `venceu`: "We did not identify the DD/MM payment. If you paid a bill, wait for compensation."
   - Channels: email to the org admins by `sendEmail` (`lib/email/roteador.ts:110`) with `marcaDaSaida(org)` (`lib/branding/saida.ts:184`), in the language of `organizations.locale` and dates in `organizations.timezone`; item `kind='cobranca'` in Central; red band at `/app`. Email that fails is not resent (Central and banner follow).
3. `suspende_em_breve` (critical): "Your account will be suspended on DD/MM if payment is not confirmed." Originating `teste` (trial expired without payment, without tolerance, #2753), the body changes to "Your free trial has ended and we have not identified payment. Subscribe to Plan and billing until the date of suspension…".
4. At the limit (§3.2), in cron: reread → `fn_suspender_organizacao(org,'cobranca',…)` → email "Account suspended due to non-payment" (trial expired: "Account suspended: free trial has ended", ordering signature, do not wait for confirmation) → audit `cobranca.org_suspensa`.
5. `/account-suspended`: admin sees "Pay now" (`linkDePagamento` or portal) and "Already paid" (`sincronizar`); no link (main terminal) sees "Subscribe again"; non-admin reads "Notify your company administrator".
6. `invoice.paid`/`PAYMENT_CONFIRMED` → (c) → `ativa` → reactive → item `org_reativada` + email "account released" + audit `cobranca.org_reativada`. Nothing comes out in a rush.

### (e) Changing plans (upgrade and downgrade)
`POST /api/v1/cobranca/assinatura/plano {plano_id}`, admin only:
- only non-archived plans from the same range (otherwise 422 `plano_invalido`); refusal with status `em_atraso`/`cancelada` → 409 `pagamento_pendente` ("regularize payment before"); refusal of Asaas `pagamento_do_periodo_pendente` → 409 with that same code;
- downgrade: current usage must fit, otherwise 409 `plan_limit_reached` with `details: { excedente: { assentos?: number, canais?: number } }` (only those > 0), which the screen turns into "remove 2 people and 1 number"; the same check applies to `PATCH` admin of §7g;
- **during free trial (`trial_ate > now()`, with or without provider — decision D-13):** immediate exchange of `plano_id`; with a provider, also call `trocarPlano` so that the first charge comes out with the new price (in Asaas, the guard `pagamento_do_periodo_pendente` does not apply here: the pending charge is the first, due in `trial_ate`, and it is the one that must carry the new value);
- **after testing, with provider, upgrade requested by COMPANY:** calculates the difference proportional to the remaining paid period (`round((preço_novo - preço_atual) × fração_restante)`, `lib/cobranca/prorata.ts`), initiates an idempotent one-time charge and maintains recurring price and current limits until confirmation. After confirmation, update the existing subscription and apply the new plan, preserving the anchor for the next renewal. Without reliable dates, refusal. Difference below `AJUSTE_MINIMO_CENTS` (R$ 5.00, the minimum of Asaas) becomes 0 and falls into the schedule;
- the charge is valid until the end of the calculation period (`troca_reserva_ate`). When rereading (`sincronizar`): pay on time, apply; paid after the deadline, AGENDA (it was calculated for a period that has already ended); unpaid and expired, or closed, expires at the provider and goes offline. Bill from Stripe awaiting compensation (session `complete`, PaymentIntent `requires_action`/`processing`) and card from Asaas at `AWAITING_RISK_ANALYSIS` count as pending. You pay and the provider completely refuses to change the price: the plan is valid (the difference was paid) and the refusal goes to the audit; the price that was left behind appears in `cobranca.preco_divergente`;
- **after the test, with provider, downgrade — and every change requested by the OWNER:** writes `plano_agendado_id`, calls `trocarPlano` (outside the transaction; Asaas can refuse with `pagamento_do_periodo_pendente`), and applies plan and limits at the **turn of the paid cycle** (§3.2), without proportional credit;
- with a pending proportional charge, asking for ANOTHER plan (or the owner asking for any one) gives up on it: the charge expires at the provider before the line forgets it; already paid, or the provider does not confirm the expiration, refuses with 409 `troca_pendente`. The link and destination are registered before returning the URL, and failure to register invalidates the charge to the best effort provider;
- audit `cobranca.plano_trocado` (scheduled and applied).

### (f) Cancellation
`POST /api/v1/cobranca/assinatura/cancelar`: "You maintain access until DD/MM." → `cancelarNoFim`. Stripe: `cancela_no_fim=true`, status follows `ativa`; Asaas: `cancelada` (handles `includeDeleted`), `proximo_vencimento` maintained. At `proximo_vencimento`, the ruler warns and suspends 48 hours later ("You canceled. Sign again to return"). Resubscribe via the same screen, including the hub.

### (g) Platform admin, via the billing card in the tenant
Everything with `requirePlatformAdminEscrita()` and audit:
- **Owner's routes** (all `requirePlatformAdminEscrita()`, 404 with key off, audit):
  - PR 2: `POST /api/v1/admin/cobranca/planos` `{nome, preco_cents, intervalo, trial_dias, max_assentos?, max_canais?, teto_ia_usd_cents?, padrao_no_cadastro?}` → `plano_salvo`; `PATCH /api/v1/admin/cobranca/planos/[id]` (same fields + `arquivado: boolean`) → `plano_salvo`/`plano_arquivado`; change `preco_cents` or `intervalo` with signature at `plano_id` or `plano_agendado_id` → 409 `plano_com_assinantes` ("archive and create another"); two patterns → 409 `state_conflict` (index `cobranca_planos_um_padrao`).
  - PR 2: `POST /api/v1/admin/tenants/[id]/assinatura` `{plano_id}` (no line) creates `trial` with the plan days; existing line → 409 `state_conflict`. `PATCH` on the same route `{plano_id}` = change plan (§7e rules). `POST .../assinatura/prazo` `{ate}` (≤ 60 days; otherwise 422) → `prazo_concedido`. `DELETE .../assinatura` = make exempt → `isencao_definida`.
  - PR 3a: `PATCH /api/v1/admin/cobranca/regua` `{tolerancia_dias}` (5–30; out → 422), sole writer of `COBRANCA_TOLERANCIA_DIAS`; the Ruler tab enters PR 3a.
  - Link by owner (D-15): `POST .../assinatura/checkout` `{documento?}` (`z.strictObject`: `organization_id` on body → 400). **path** org; `requireSupportWrite` + `requirePlatformAdminEscrita`; 404 with the key off, `id` which is not uuid or exempt company. Calls the same "Subscribe" nucleus (`lib/cobranca/checkout.ts`, §7b) with the email address `emailDoAdminDaEmpresa` (`lib/cobranca/emails.ts`, without the link `provisional_until_handover` and without someone who has an active line at `platform_admins`, because the link of the company creator prior to 0237 is not provisional); client not yet created and no admin with email → 409 `empresa_sem_email`. The 409 `pagamento_em_andamento` with link becomes **200 with the invoice link** (the owner wants the link, and it's him). `not_found`, `provedor_nao_conectado`, `sem_link_de_pagamento` and `provedor_recusou` come out with a phrase addressed to the owner. Audit `cobranca.checkout_iniciado` with `acting_as_platform_admin` and `bypassed_rls`, only on a new link; no document or email in metadata.
- **Assign plan** (no line): creates `trial` with the plan days.
- **Switch plan** (with line): the **same path as (e)** — `trocarPlano` with provider, scheduled for the changeover; **never** touch `estado`, `trial_ate` or `vencida_desde`.
- **Give deadline up to DD/MM** (≤ 60 days): write `prazo_extra_ate`; if the suspension is for charging, `fn_reativar_organizacao(org,'cobranca')`.
- **Make exempt:** line with `provedor is null` (the only possible case in PR 2) → delete directly; with provider (PR 3a onwards) → deletes only if `lerSituacao` shows `assinaturasVivas = 0`, otherwise 409 `assinatura_viva_no_provedor` ("cancel at provider first"); reading failed → 503, nothing erased. Reactive if the suspension was for collection.
- **Administrative suspension/reactivation:** §4, item 19.

### (h) Turn off the key
`/admin/sistema` shows "N companies suspended for non-payment will be released" (N = `count` of `organizations` with `status='suspended' and suspended_kind='cobranca'`, read by the page) and, in PR 2, `app/actions/settings/updateModuloDaInstalacao.ts` wins the branch `modulo==='cobranca' && !ligado`: after `gravarModulo`, `rpc('fn_cobranca_liberar_suspensoes', {p_ator})` and audit `cobranca.modulo_desligado` with `{liberadas}`. The action becomes `requirePlatformAdminEscrita()`. Limits and rulers are no longer valid; nothing is canceled with the provider (the screen warns you).

---

## 8. Crons and workers

| Ask | Route / place | Frequency | Idempotence | Audit |
|---|---|---|---|---|
| **Charge cron** | `app/api/v1/cron/cobranca/route.ts` + `43 * * * *\|120\|api/v1/cron/cobranca` in `CRONS` (`docker/scheduler/entrypoint.sh:59-130`; comment outside the string, without a backtick or `$`, `:56-58`) | hourly | `autorizaCron` (`lib/auth/cron-auth.ts:25-44`); key off → `ok({pulado:'modulo_desligado'})` | Only in effect: a line `cobranca.rodada` with counts (`cron-audita-so-quando-ha-efeito`, `cron-routes-scheduled`) |
| Consumer `cobranca.sinal` | `lib/cobranca/sinal.handler.ts` in `lib/event-log/register-handlers.ts`, `naOrgParada:"roda"` | seconds (worker loop; `event-log-drain` as network) | coalesce by `relida_em`; compare-and-set; short lock | `cobranca.estado_mudou`, `org_suspensa`, `org_reativada`, only when it changes |
| On-demand sync | `POST /api/v1/cobranca/assinatura/sincronizar` | 1/30 s by org | the same `sincronizar()` | equal |

**cron steps:**
1. **Reconciliation** — up to 50 lines with `provedor is not null`, ordered by `relida_em nulls first`, that satisfy `(relida_em is null or relida_em < now() - interval '6 hours')` **and** one of:
   - `estado <> 'cancelada'`;
   - `estado = 'cancelada'` and the org is `suspended{cobranca}` (may have resubscribed and paid by invoice with the lost webhook);
   - `estado = 'cancelada'` and `checkout_expira_em > now() - interval '30 days'` (recent checkout may have turned into payment).
The candidates for suspension without re-reading for < 1h are added. Covers the Asaas queue interrupted after 15 failures, the Stripe giving up in 3 days and the VPS being offline. Each read is `sincronizar()` (HTTP outside of transaction).
2. **Time and ruler transitions** for the other lines, only with the bank. The exception is `redacted`/`archived` → `cancelarNoFim`, which is an HTTP call to the provider and follows the common rule from §7 (outside transaction, before short write).
3. **80% AI warning** for capped plans.

No "pulse" recorded: Cron's health appears derived (§9).

**Cadence:** one hour is enough (reactivation is per event; suspension is a rule in days). The new cron arrives on the VPS in the next release (`update.sh:616-656` writes `SCHEDULER_IMAGE`).

---

## 9. Screens (with door)

### Platform admin

**`/admin/sistema`** — new line "Billing your customers":
- `MODULOS_OPCIONAIS`, `MODULOS_OPCIONAIS_POR_FLAG`, `CHAVE_DO_MODULO.cobranca = "MODULO_COBRANCA"` (`lib/instalacao/modulos.ts:50-94`); `MODULOS_NA_TELA` (`app/admin/(protected)/sistema/_form.tsx:190`); `TEXTO_DO_MODULO` (`lib/recursos-opcionais/catalogo.ts:99`, `Record` exhaustive);
- **new** `MODULOS_SO_DA_INSTALACAO: readonly ModuloOpcional[] = ["cobranca"]` in `modulos.ts`, filtered in `app/app/settings/recursos/page.tsx:54`: the company (manager+) **doesn't** see "Billing your customers — Disconnected by whoever administers the server". Test asserts absence;
- in `MODULOS_AINDA_NAO_LIGAVEIS` (`modulos.ts:204`) during PR 2; exit at PR 3a.

**`/admin/cobranca`** (`app/admin/(protected)/cobranca/page.tsx`), tabs:
- **Overview:** publication checklist (§7a); TEST/PRODUCTION seal; "last provider notice X ago" (`max(received_at)`; "none in the last 90 days" beyond pruning); **"last successful read X ago"** = `max(relida_em)` of the rows with a provider that reconciliation selects (§8; the old `cancelada` of an active org stays out), red > 7h (it is the cron health: reconciliation rereads those rows every 6h); **owner problems**, derived from the state: "N customers with failing reads: invalid key" (`ultimo_erro='credencial_invalida'`), "N customers with two active subscriptions — cancel one in the provider panel" (`assinaturas_vivas > 1`), "N payments for a canceled subscription — grant a grace period or refund" (`ultimo_erro='pagamento_de_assinatura_cancelada'`); `error`/`dead` events.
- **Connection:** provider; key (`last4`); "Test and connect"; webhook URL; Asaas manual mode.
- **Plans:** create, edit, mark pattern, archive; refuses price < R$5; warns that price and range lock with subscriber.
- **Ruler:** tolerance (floor 5, ceiling 30, standard 7) — the screen says that it is due for late payment, and that the free trial that ends without payment does not wait for it (#2753).
- **Clients:** company, plan (and scheduled), status, due since, next due date, last reading (red > 26h, only in the lines that the reconciliation selects, §8), last error. Actions: give deadline, exempt, change plan, copy link, open in tenant.
- **Port:** `components/admin/AdminSidebar.tsx:34-110`; `NavItem` wins `modulo?`; the admin layout passes `modulosLigados`; input `{href:'/admin/cobranca', label:'Cobrança', modulo:'cobranca'}`. Watched by `tests/unit/admin-navegacao-completude.test.ts`.

**`/admin/tenants/[id]`:** with the key off, `TenantOverview.tsx:98-99,118-119` remains the same. Linked: "Billing" card (plan, scheduled, status, assign/exchange, give deadline, exempt and, outside of `ativa`, **Generate payment link**: field "CPF or CNPJ of the person paying" only on Asaas without a customer, pre-filled with the valid CNPJ from the registration; the link appears read-only with "Copy payment link", for the owner to send via WhatsApp) and "Old label: X" if `settings.plan` exists. `TenantActions.tsx` shows the **type** of the suspension; "Reactivate" only for administrative purposes; for collection, "Give deadline" and "Exempt".

**`/admin/tenants/new`:** key off → current form (`app/admin/(protected)/tenants/new/_form.tsx:88,281-298`, enum `plan`). On → select from `cobranca_planos` + "No charge (exempt)". `lib/schemas/tenant-creation.ts:14,19` wins `plano_id: z.string().uuid().optional()` alongside `plan`; audit metadata (`app/api/v1/admin/tenants/route.ts:222`) accompanies.

### End client

**`/app/settings/billing`** — chave desligada: placeholder atual (`app/app/settings/billing/page.tsx:17-52`) intocado. Ligada: `components/billing/PainelDaAssinatura.tsx`:
- status in plain language ("Free trial until…", "Up to date", "Overdue since…", "Cancelled, access until…", "New plan from…");
- use against limits (x/y people, x/y numbers, IA US$ spent/ceiling);
- actions: Subscribe / Pay now, Already paid, Manage payment, Switch plan, Cancel, Subscribe again;
- TEST MODE range when applicable.
- **Port:** existing input `lib/navigation/catalogo.ts:971-979` (without `modulo`, so as not to disappear with the key off), `minRole:"admin"`. Today the label is "Billing" (dictionary `es` "Facturación", `zh-CN` "账单") and "Plan and billing." It's just the description. The label changes to "Plan and billing", with a new entry in the dictionary (`es` "Plan y facturación", plus `zh-CN`), so that the message in §5 ("Settings › Plan and billing") points to an item that exists.

**Range at `app/app/layout.tsx`** (trial ≤ 7 days, `em_atraso`, scheduled cancellation), only handles `cobranca` and `modulosLigados`.

### Suspenso
**`/account-suspended`** (outside `app/app/`) becomes the hub: `requireAuth()` + `orgAtivaSemPortao()`.
- Org operante → redireciona para `/app`.
- kind `cobranca` + chave ligada + admin → `PainelDaAssinatura`.
- No admin → "Notify your company administrator".
- kind `administrativa` → current text with `emailDeSuporte()`.
- All: "Orders from LGPD" reusing `app/app/lgpd/requests/RequestsTable.tsx` (extract the data part if it depends on the layout of `/app`), and "Switch company" when there is another active org.
- **Port:** redirect from §4 item 3, email and Central links.

### Onboarding
Nothing new: automatic trial, track as door.

### i18n
All new screen, menu and e-mail text enters the dictionary with `es` (and `zh-CN` where the panel requires it) **in the same PR** as the screen; emails in the language of `organizations.locale`.

---

## 10. Settings

| Item | Where do you live | Encrypted? | Catalog (`lib/instalacao/catalogo.ts`) | Standard |
|---|---|---|---|---|
| On/off | `platform_config.MODULO_COBRANCA`, screen `/admin/sistema` | no | (module mechanism, not catalogue) | absent = off |
| `COBRANCA_PROVEDOR`, `COBRANCA_TOLERANCIA_DIAS` | `platform_config` | no | `controle:'edita'`, `telaDona:'cobranca'` | tolerance 7 (floor 5 in the code); only for late payment — trial expired without payment, don't wait (#2753) |
| `STRIPE_SECRET_KEY` (`rk_` recommended), `STRIPE_WEBHOOK_SECRET`, `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN` | `platform_config` `eh_segredo=true`, AES-256-GCM, key `AI_CRED_AES_KEY` off the bench (`baseline.sql:43400-43450`; `config.ts:193-245`) | Yes; screen sees `last4`; never in query string | `controle:'edita'`, `telaDona:'cobranca'` | without cipher key, nothing is recorded |
| `STRIPE_PORTAL_CONFIG_ID` | `platform_config`, written only by the machine | no | `controle:'diagnostico'` with reason; never read by `valorDaInstalacao` | — |
| `COBRANCA_API_BASE_URL_TESTE` | `lib/env.ts`, `z.string().optional().default("")`; loopback only (otherwise ignored, with log); at `.env.example` (`env-example-sync`), **no** at `.env.hostgator.example` | — | — | empty = URLs officers |

- `telaDona` (`catalogo.ts:73`) wins `"cobranca"` (`chave-da-instalacao-mora-numa-tela-so.test.ts`); readers use `valorDaInstalacao` (`painel-nao-promete-o-que-nao-cumpre.test.ts`).
- **Writing of keys `telaDona:'cobranca'` only via the Connection/Rule route** (§7a); generic actions refuse, with test. Without this, the generic action (which only checks `controle`) would exchange the key Stripe without `testarChave`, without keeping live signatures and with a single-line trail.
- No manual editing: `update.sh` does not change; Webhook URL comes from `NEXT_PUBLIC_APP_URL`; `SUPPORT_EMAIL` reused.
- Swap `AI_CRED_AES_KEY`: unreadable secrets → read fails as `credencial_invalida` → intact state, no suspension, and Overview shows.

---

## 11. Migrations, baseline, MANIFEST and types

**Numbers:** the next free **no merge** — the main goes to `0491`, and the ceiling is the main **plus** the heads of all open PR (number and stamp).

**Rules:** idempotent (`if not exists`, `create or replace`, `drop trigger if exists` + `create`, `drop constraint if exists` + backfill + `add`); without `BEGIN`/`COMMIT` nor temp table; appendix labeled before SCAN anon (`baseline.sql:42990`); tables before the final calls of `fn_proteger_tabelas_de_organizacao`/`fn_aplicar_travas_de_suporte` (`:43777`, `:43787`).

| PR | Migration (slug) | Content |
|---|---|---|
| 1 | `_org_operante_e_suspensao_tipada` | `suspended_kind` (backfill before CHECK); `fn_org_operante`; `fn_organizacao_estado_so_pelo_servidor` + trigger; `fn_suspender_organizacao`/`fn_reativar_organizacao`; kind `'org_reativada'` in single CHECK block of `agent_inbox_items` + rebuild; revoke both sources in each function |
| 2 | `_cobranca_planos_e_assinaturas` | the 2 tables (RLS, policy, revokes, grants); `fn_cobranca_ligada`, `fn_limite_do_plano`, `fn_cobranca_liberar_suspensoes`; the 3 triggers; `create or replace fn_create_tenant_with_owner` (holds `settings.plan`); `create or replace` of `fn_suspender_organizacao` (wins custody `org_isenta` of kind `cobranca`) and `fn_reativar_organizacao` (wins step 7, reset `ultimo_aviso` in the signature) — in PR 1 both **do not** mention `cobranca_assinaturas`, which does not yet exist (plpgsql only resolves the relationship when executed, and the `UPDATE` of step 7 would give `42P01` throughout reactivation); revoke of the two sources repeated; `drop column if exists ai_budget_cents, rate_limit_rps` |
| 3a | `_cobranca_webhook_e_avisos` | `'stripe','asaas'` in the single provider CHECK block; `uniq_webhook_events_log_cobranca`; kind `'cobranca'` in single block of `agent_inbox_items` + reconstruction |

- **MANIFEST:** one line per migration; `merge=union` → check duplicate after **each** merge.
- **Types:** regenerate `lib/database.types.ts`.
- **Vocabulary:** `suspended_kind`, `estado`, `provedor`, `modo`, `ultimo_aviso`, `ultimo_erro`, `intervalo`, `moeda` in the invariant.
- **Proof:** `pnpm test:db` (install `ON_ERROR_STOP=1` + update); CI on pg15 and pg17. `supabase/config.toml:29` says `major_version = 15` and the baseline doesn't use `GRANT MAINTAIN`; CLAUDE.md says otherwise and is corrected in PR 1 (DoD 16).
- **Fragments `.changes/`:**
  - PR 1: `corrigido` / `nada_mudou` — "suspending a company shuts down the AI and its submissions; anyone who has read-only access to the panel will no longer be able to change data."
  - PR 2: `alterado` / `nada_mudou` — the capability exists in the code but cannot yet be turned on (`MODULOS_AINDA_NAO_LIGAVEIS`), and nothing the operator sees changes. PRs 3a and 3b: `adicionado` / `capacidade_nova`. Valid because, with the key off, nothing that existed disappears or changes shape (§2.1, §9); the removed columns have no reader or screen.
- **Docs (DoD 16):** `docs/specs/01-spec-platform-base.md:101-102`; comment by `lib/campaigns/rodada.ts:100-102`; CLAUDE.md (pg15).

---

## 12. Tests

### Unit (`pnpm test:unit`, the entire suite, no path)

**Billing:**
- `lib/cobranca/regua.test.ts`: trial expiring; trial expired without provider suspends; open unexpired ticket does not suspend; 5-day floor with setting 0; `prazo_extra_ate`; final warning ≥ 48h; rereading > 1h blocks; `cancelada` with and without `proximo_vencimento`; reactivation; guard of kind; **paid after the final notice, the following month the ruler wakes up after the limit → first warns, only suspends 48 hours later**; org `suspended{administrativa}` receives no warning; org `redacted` → `cancelarNoFim`, no warning; **the two separate tolerance paths (#2753)**: trial expired without payment (final warning at the end of the test and suspension 48 hours later, identical with tolerance 7 or 30) × late subscription (configured tolerance sends: 7 → suspend, 30 → wait).
- `lib/cobranca/estado.test.ts`: translation; `vencida_desde` monotonic; **cancelling and resubscribing does not reset `vencida_desde`**; `proximo_vencimento` is not erased by null reading; `ultimo_aviso` resets when returning to `ativa`/`trial`; `plano_agendado_id` only applied to the paid turnaround.
- `stripe.test.ts`: second `v1` accepted, `v0` refused, `t` out of 300 s, body changed; `testarChave` by `livemode`; **one case per status**: `unpaid` no invoice open → overdue; `paused` → overdue; `past_due` → overdue; `active` with an open bill invoice within the validity period → up to date; `incomplete` → `existe=false` and `assinaturasVivas=1`; trial invoice R$0 does not count towards `jaPagou`; **self-cancelled + paid resubscription + old invoice opened → `ativa`** (subscription invoices); `linkDePagamento` null with main terminal.
- `asaas.test.ts`: constant time token; `includeDeleted=true` in the URL; **cancel (DELETE) on the 2nd of the paid month → `cancelada` with access until the end of the period**; **ACTIVE subscription only with `PENDING` → `existe=false` ("suspended click Subscribe and don't pay → remains suspended")**; `CONFIRMED` counts as paid; `REFUNDED`/chargeback reopen; `'2026-10-05'` → `2026-10-06T02:59:59Z` and text "05/10"; `trocarPlano` refuses with the current period pending and sends `updatePendingPayments:true` when paid; CPF/CNPJ.
- `lib/sentry/scrub.test.ts`: one vector per format (`sk_live_`, `rk_test_`, `whsec_`, `$aact_`).

**Predicate, authorization and limits:**
- `lib/agent-engine/edge/llm/orcamento.test.ts` (new; current budget decisions live in `tests/unit/orcamento-decisao.test.ts`) (`decidirTetoDoPlano`): BYOK never blocks; purpose exempt follows; `modo 'off'` from the org does not turn off the ceiling; `chave 'off'` hangs up.
- `credentials`/`run-model-call`: **injecting `42883` into the ceiling query proves that the `modo` of `ai_budgets` remains applied** and that `SQL_CONFIG_COM_ORCAMENTO` has not changed.
- `gate.test.ts`: `orgStatus` non-operative wins all vetoes.
- `tests/unit/dispatcher-org-parada.test.ts`: `pula` + org stop → `skipped` in `consumed_by`; literal list of the `roda`.
- `require-role.test.ts`: 403 `org_suspended`; `permiteOrgSuspensa` release; **`allowPlatformAdmin:true` with `support_readonly` → 403; with `full` and MFA in debt → 403; `"leitura"` releases `support_readonly`.**
- `resolveApiToken`: refuses without debiting the bucket.
- `sendMessageHandler`: `OrgNaoOperanteError` terminal does not settle.
- Generic configuration actions refuse key `telaDona:'cobranca'`.
- Connection route: localhost refused without `COBRANCA_API_BASE_URL_TESTE`, accepted with it; `placeholder.invalid` declined.
- Webhook: `23505` with line `received` reissue; with `processed` it responds 200 without reissuing; line recorded without headers and with body `{id,type}`.
- Signal handler: `relida_em` 10 s ago → `retry` with `retry_at`.
- Optional company features do not list `cobranca`.

**New fences:** `org-operante-uma-regua` (AST of decisions), `org-suspensa-so-nas-rotas-permitidas`, `admin-escrita-exige-scope-full` (by mechanism, `app/**`), `cron-respeita-org-operante`.

**Existing items that will now charge:** `cron-routes-scheduled`, `cron-audita-so-quando-ha-efeito`, `suspensao-nao-dispara-campanha`, `evento-de-fato-nao-fica-pendente`, `painel-nao-promete-o-que-nao-cumpre`, `chave-da-instalacao-mora-numa-tela-so`, `navegacao-completude`, `admin-navegacao-completude`, `env-example-sync`, `kind-check-migration-x-baseline`, `orcamento-uma-regua-de-gasto`, **`i18n-espanhol-cobre-a-tela`, `i18n-catalogo-do-menu`**, `skills-embutidas` (PR 5).

### Invariants (`pnpm test:db`, Postgres real, baseline install + update)
1. **Isolation with 2 tenants** (`cobranca-isolamento.test.ts`; `cobranca_assinaturas` on `TABLES` of `rls-isolation.test.ts`): admin of A reads only A; `agent` of A does not read; `authenticated` doesn't write (PATCH by PostgREST with real JWT); `anon` nothing; `cobranca_planos` invisible; **viewer of A reads 0 lines of `webhook_events_log` with provider in (`stripe`,`asaas`)**.
2. **State of the org only by the server:** with JWT from platform admin `support_readonly` **and** from `full`, `PATCH organizations set status`, exchange of `suspended_kind` and `INSERT organizations` by PostgREST → 42501; `fn_suspender_organizacao` (service_role) works; `updateTenant` for the session (name, zone) continues to work.
3. **Org suspended:** `emit_event` with service_role and with the org admin continues to work; LGPD approve issues; Active B remains normal.
4. **`fn_suspender`/`fn_reativar`:** jobs `pending` → `failed`; `queued` → `failed`; administrative prevails; idempotence; item `org_reativada` with count; `event_log` in the same transaction; `redacted` with residual `suspended_kind` does not break.
5. **Seats:** roof 2 → 3rd INSERT `PT402`; **two competing connections** → exactly one passes; provisional entered by `fn_create_tenant_with_owner` does not count; **Temporary INSERT via PostgREST (tenant admin JWT) → 42501; `UPDATE provisional_until_handover=false` above ceiling → `PT402`; `UPDATE organization_id` account**; key off or no line = no limit; e2e seeds pass.
6. **Channels:** same, with unarchive, `UPDATE organization_id`, `wacalls` out, lock shared with `fn_reserve_channel_connection`.
7. **Trial on creation:** key on + default → `trial`; `created_by` platform admin → nothing; key off → nothing; `fn_create_tenant_with_owner` with `plano_id` → line; without `plano_id` and key off → `settings.plan` recorded as today.
8. **Deduplication:** same `(provider, external_id)` → `23505`.
9. **Queue and scheduler:** `CLAIM_SQL` does not see suspended org job; `fireOneDue` advances without queuing.
10. **Reconciliation:** line `cancelada` from org `suspended{cobranca}` and line `cancelada` with checkout 10 days ago are included in the selection; `cancelada` old active org no.
11. **Existing scans:** `hardening-definer-varredura`, `vocabulario-banco-x-typescript`, `travas-de-suporte-cobrem-toda-tabela-na-instalacao`.

### E2E across the screen
Ambiente: `baseline.sql` + `bootstrap-owner`, `next build`/`next start`, missing optional envs.

**On CI (`SPECS_PARTE_*`):**
- **`cobranca-suspensao-e-limites.spec.ts`** (without provider): owner calls, creates plan (1 person, 1 number), assigns it to B; invitation in B refused with the plan message; owner suspends B; B's admin falls into `/account-suspended` with LGPD and the administrative suspension text (`emailDeSuporte()`, §9); `/app/inbox` redirects; API token from B → 403; message by `webhooks/in/[token]` real **is recorded** and neither `llm_calls` nor outbound is born; `support_readonly` clicks Suspend and sees the error; owner reactivates and B returns with zero outputs and the review item.
- **`cobranca-revendedor.spec.ts` [P0]** with **real receiver**: local HTTP stub (`tests/e2e/fixtures/provedor-de-cobranca.ts`) speaks subset Stripe/Asaas and **sends real signed warnings** to the real route (`COBRANCA_API_BASE_URL_TESTE` in loopback; the URL exception from §7a). Script: connect; checklist; registration → trial track → Subscribe with `trial_dias=0` plan → "Up to date" (with free trial, the panel shows "Free trial until DD/MM · 1st scheduled charge" until the paid turnaround); stub marks `past_due` → cron drained by endpoint → warnings → final warning → `agora` injected **only in pure function** → suspension; in the hub, "Pay now" with the stub still pending **doesn't** reactivate; "I've already paid" with the paid stub → reactivated; changing plans shows "valid from DD/MM".
- **`cobranca-desligada.spec.ts`:** single company self-hoster sees new tenant form, badge and Billing screen **as before**, no banner, no admin items, and "Optional Features" no charge.

**Outside CI** (`FORA_DO_CI`, "needs provider test key and public URL"): `cobranca-stripe-teste.spec.ts` (`sk_test_` + `stripe listen`, `4242…` and `4000 0000 0000 0341`); `cobranca-asaas-sandbox.spec.ts`.

Evidence at `evidence/`; journeys in `docs/testing/user-journey-map.md` (P0: first charge).

---

## 13. Living System

| Invariant | Concrete artifact |
|---|---|
| **Input** | `POST /api/v1/webhooks/cobranca/{stripe,asaas}`; cron `api/v1/cron/cobranca`; `POST /api/v1/cobranca/assinatura/{checkout,sincronizar,plano,cancelar,gerenciar}` (`gerenciar` → `ok({url})` from `urlDeGerenciar`, `null` → 409 `sem_portal`); `POST /api/v1/admin/cobranca/conexao` and shares of `/admin/cobranca` and `/admin/tenants/[id]`; trigger `fn_trial_na_criacao_da_org` |
| **Exit** | `organizations.status/suspended_kind`; `cobranca_assinaturas.estado/plano_id/ultimo_erro/assinaturas_vivas`; `agent_inbox_items` `org_reativada`, `cobranca`, `budget_exceeded ref_kind='plano'`; emails via `lib/email/roteador.ts` (customer and owner when exchanging keys); `PT402` → 409 `plan_limit_reached`; 403 `org_suspended` |
| **Log/activity** | `webhook_events_log` (pointer); `event_log cobranca.sinal`, `tenant.suspended`, `tenant.reactivated`; actions at the end of `lib/audit/actions.ts`: `cobranca.provedor_conectado`, `plano_salvo`, `plano_arquivado`, `checkout_iniciado`, `estado_mudou`, `plano_trocado`, `assinatura_cancelada`, `prazo_concedido`, `isencao_definida`, `modo_publicado`, `org_suspensa`, `org_reativada`, `rodada`, `modulo_desligado`; `logger` `cobranca.*` |
| **Screen** | `/admin/cobranca` (health, owner problems, customers); card in tenant; `/app/settings/billing`; track at `/app`; `/account-suspended` |
| **Door** | `AdminSidebar` with `modulo:'cobranca'`; `catalogo.ts:971`; switch at `/admin/sistema`; redirect from suspended; email and Central links |
| **Where is it configured** | Call `/admin/sistema`; keys, ruler and planes in `/admin/cobranca`; checklist tells you what’s missing; customer reads "admin has not yet connected billing" |
| **Anti-death** | (1) reconciliation by reading age, including `cancelada` suspended and recent checkout; (2) red "last successful read" > 7h (cron health) and per client > 26h; (3) "last notice from the provider X ago"; (4) `ultimo_erro` and `assinaturas_vivas` in Overview; (5) `cobranca.sinal` dead → `event_dead`; (6) unknown client webhook `status='error'`; (7) fences `cron-respeita-org-operante` and `cron-routes-scheduled` |
| **Loopback** | **Suspended whoever paid:** signal, reconciliation (which now reaches `cancelada` suspended) or "I've already paid" read `ativa` and reactivate; `estado_mudou` guards `statusBruto`. **Read failed:** intact state, `ultimo_erro` on screen, retry. **Ruler too hard:** set a deadline (reactivate immediately) or adjust tolerance; 5-day floor and 48h notice of current debt. **Wrong limit:** edit the plan. **Payment attempted to be undone administratively:** refused by kind; and the trigger in §2.1 prevents changing the kind through the back door. **Paid for canceled subscription:** appears to the owner. **Key off:** releases all |
| **AI↔human continuity** | Reactivation does not reprocess backlog; item `org_reativada` takes the human to conversations. Ceiling of the plan sends humans along the existing path |
| **Live map** | `docs/architecture/cobranca-do-revendedor.architecture.json`, nodes that mirror the maps `recursos-opcionais`, `teto-de-orcamento`, `organizacoes-e-acesso` and `central-avisos`, and a node for the table `event_log` (there is no map of it in `docs/architecture/`), each with ≥ 2 real edges within the new map |

---

## 14. Delivery order at PRs

### PR 0: ADR-0004 (`docs/adr/0004-cobranca-do-revendedor.md`), docs only
- Records the third axis: neither the maintainer billing, nor the "hosted instance" of the ADR of PR #307 (closed without merge; collides in number with ADR-0002 of main).
- **Section "Relationship with ADR-0002":** classifies the charge as **core capacity with installation key** (cash precedent, `0002…:179`), not table module: limit and trial triggers live in core tables and consult charge tables; D4 disapproves a provisioner that touches the table from outside the module; the alternative (tables by the provisioner + triggers in the baseline tolerating absence by `to_regclass`, D7) would put dynamic SQL in hot triggers of `user_organizations` and `channel_sessions`. Record the measured weight of the two empty tables (measured in PR 0 itself by whoever wrote it: apply the DDL of §2.2 and §2.3, with the indexes, in a disposable Postgres 17 — the ADR-0002 environment — and add `pg_total_relation_size` of the two tables; the ADR-0002 measured ~368 KB for five) and that this is **revision of condition 2 for this case, approved by the owner** (decision D-1). The text uses "keyed core capability", never "module".
- Reconcilia `docs/doctrine/operacao-de-agentes.md` §4 (`:115-120`): prohibitions 2 and 3 apply to agent maintainers and operators; seat and dealer plan are his setting, with zero limits by default.
- **`operacao-de-agentes.md:96,103-107`** (and the same statement in prose in `:32-33`, "today there is no plan, invoice or subscription table in the schema"): the loophole "Billing and plans" goes on to say that the **agent operator**'s billing is missing (axis 2), distinct from the reseller's billing (axis 3); the grep that "today returns 0" is replaced by a question that axis 2 answers (tables `cobranca_*` cannot be invisible to it due to name accident).
- `docs/specs/19-spec-console-de-agencia.md:91`: agency console still without billing.
- `VISION.md:61-62`: "we don't sell subscriptions; those who install can charge their own customers."
- `docs/growth/lp-plano.md:361` ("no user charges") is the maintainer's promise.
- Review, rule by rule (measure first), section 7 "Billing & Usage" of `docs/business-rules/00-business-rules-catalog.md:466-502`. B-03 (media retention, "fulfilled since migration 0432") and B-05 (initial Nuvemshop sync) do not handle billing and are **not** marked obsolete. B-01 (`usage_events`, table that does not exist in the baseline), B-02 and B-04 are checked against the code. B-04 is the rule for `rate_limit_rps` (`docs/specs/01-spec-platform-base.md:101`), the column that PR 2 deletes.
- Corrects `docs/doctrine/extensoes.md:159` ("not yet built") if the ADR-0002 machine already exists (`fn_modulo_instalar`, `baseline.sql:33108-33168`, present in main at `76355d4b9`) — PR 0 rechecks the SHA of the day with `grep -n 'fn_modulo_instalar' supabase/baseline.sql` before changing the text.

### PR 1: suspension that actually suspends (without key, all installation)
§4 entire; migration 1 (includes the org state trigger and the kind `org_reativada`); `operante.ts`; gate veto; `naOrgParada` in the 23 handlers; `requireRole` with scope and `"leitura"`; `requirePlatformAdminEscrita` + fence by mechanism; `system/update`; hub `/account-suspended` (LGPD + org swap); comment by `rodada.ts`; invariants 2–4 (file `tests/invariants/org-suspensa.test.ts`) and the e2e `tests/e2e/suspensao-administrativa.spec.ts` in `SPECS_PARTE_*` (no key or plan: owner suspends B; B's admin drops at `/account-suspended` with LGPD; `/app/inbox` redirects; B's API token → 403; message by `webhooks/in/[token]` is written and neither `llm_calls` nor outbound is born; `support_readonly` clicks Suspend and sees the error; owner reactivates and B returns with zero outputs and the item `org_reativada`). The `cobranca-suspensao-e-limites.spec.ts` plan steps are for PR 2; `pnpm test:db` location; fragment `corrigido`.

### PR 2: plans and limits
Migration 2; key (at `MODULOS_AINDA_NAO_LIGAVEIS`) and `MODULOS_SO_DA_INSTALACAO`; **test with the key locked on the screen** (`updateModuloDaInstalacao.ts:50` refuses to connect): invariants 5–7 and `cobranca-suspensao-e-limites.spec.ts` record `platform_config.MODULO_COBRANCA='ligado'` directly to the bank via the fixture, and the "owner turns on the screen" step of the spec only enters PR 3a, when the key leaves the list; `/admin/cobranca` with Plans and Clients (assign, exchange on trial, term, exempt); seat triggers (with temporary lock) and channels; AI ceiling in separate consultation; new tenant form with both modes; read-only billing + trial track; dead columns; spec 01.

### PR 3a: contract, Stripe and ruler
Migration 3; `lib/cobranca/*` (contract, Stripe, state, ruler, synchronize in phases); webhook, handler with coalesce, cron with extended reconciliation, warnings; phased checkout, portal, hub payment; scheduled plan change; Connection (sole key writer, email to admins), checklist, publication; owner issues in Overview; Sentry scrub; stub and e2e; the key comes out of `MODULOS_AINDA_NAO_LIGAVEIS`.

### PR 3b: Asaas
Adapter with `includeDeleted`, `existe` for confirmed payment, dates at the end of the day SP, storage of `trocarPlano`; CPF/CNPJ; token; API webhook confirmed in the sandbox (or manual); e2e outside the CI.

### PR 4: Coolify guide (`docs/saas/coolify.md`)
Supported path: `install.sh` via SSH on Coolify VPS (detects `coolify-proxy`, writes `REVERSE_PROXY=traefik`, discovers network `coolify` and entrypoints `http`/`https`: `install.sh:587-592, 651-744, 982-1041, 1418-1450`). Bank **Supabase Cloud** (single-server forces Caddy at 80/443, `install-single-server.sh:158-170`). Do not use compose through the panel (untrusted profiles, just one file, without `update.sh` or migrator). Check 307 and that `/api/v1/webhooks/cobranca/*` passes without inheriting `deskcomm-waha-block`. Update via `update.sh`. Sizing: measured in PR 4 by whoever writes the guide, on a real Coolify VPS installed by `install.sh`, with `docker stats --no-stream` (RAM and CPU from `app`, `worker`, `scheduler` and WAHA) at rest and with a test conversation; the guide publishes the number with the date and SHA.

### PR 5: SaaS kit
`docs/saas/` (reseller's journey; Stripe × Asaas — "Stripe BR = card + bill, without recurring Pix; Pix recurring = Asaas"; keys step by step; test and publish; ruler; change of plan at turnaround; invoice outside; terms with the end customer; `docs/saas/aulas/`). Skill `.agents/skills/deskcomm-saas/` (`SKILL.md` ≤ 500 lines, description ≤ ~800 characters, `agents/openai.yaml`, quote on 4 doors, `pnpm skills:sync`, "turn X to see" instead of numbers).

---

## 15. Residual risks

1. **Writing business data via PostgREST, Realtime and Storage by member of suspended org** follows RLS (decision D-12). Nothing that costs or costs passes through; The org state and limits are locked in the bank. Future hardening: scanning for restrictive policies `org_operante_write_*`, without touching `fn_support_write_allowed`.
2. **`support_readonly` still writes via PostgREST where the policy accepts `fn_is_platform_admin()`** outside of locked columns (e.g.: `user_orgs_insert`, `baseline.sql:4308`; `organizations` display fields). The charge is closed (trigger from §2.1 and seats); general tightening (`fn_is_platform_admin_full` in policies) is another PR.
3. **API routes with a suspended company respond 403 JSON `org_suspended`** — the 20 that called `resolveActiveOrg` (which redirects) became `orgAtivaDaApi` in PR 1, and the fence `tests/unit/api-nao-redireciona-org-suspensa.test.ts` fails anyone who returns to the redirect. To count: `grep -rln "orgAtivaDaApi(" app/api | wc -l`.
4. **Jobs `running` at the time of suspension** end the shift; gate and assert block output; an in-flight LLM call may incur a charge.
5. **Weak Asaaswebhook** (static token): body is just a pointer, never saved; decision always by re-reading.
6. **Provider down:** frozen state, no suspension without fresh reread.
7. **Refund/chargeback:** Asaas reopens for `lerSituacao`; Stripe only if the signature returns to `past_due` (without `charge.dispute` in this delivery).
8. **Trial abuse:** mitigation `signup_mode = com_aprovacao` (`lib/auth/politica-de-cadastro.ts:66`). Switching to the higher plane during the trial gives his AI ceiling in the trial (decision D-13).
9. **AI ceiling sums BYOK** (mixed org hits first).
10. **Blocking by AI ceiling** leaves `force_human` no auto-resume (`orcamento.ts:102-117`).
11. **API Derived:** Stripe (`Stripe-Version`, `current_period_end` in item, portal in account); Asaas (sandbox base, `User-Agent`, API webhook, `includeDeleted`). Checked on the day of each PR.
12. **New Cron only arrives in the release;** on a Coolify operated by the panel, never (hence PR 4).
13. **Two live subscriptions** created outside of the stream: shown to owner, not canceled alone.
14. **Turning off the switch does not cancel anything in the provider.**
15. **~20 unread `sendMessageHandler`** callers one by one as to settle; the gate stops the AI beforehand; test per caller with own settle closes acquaintances.
16. **Cron health in trial-only installation** (without provider): "last read" does not apply; suspension due to an expired trial depends on the scheduler, whose presence is guaranteed by `cron-routes-scheduled`, not observed on the screen.
17. **Stripe `vencida_desde` = the moment we noticed the delay** (up to 6 hours later than the real one, in favor of the customer).

---

## 16. Alternatives considered and rejected

The design went through three adversarial critics (security and isolation; doctrine, packaging and updating; money and state). Every blocking and high finding was applied. Below, what was refused **in whole or in part**, with the evidence. The numbering (1.x, 2.x, 3.x) is that of the critic who raised the finding.

**1.1 (critical 1, high — support_readonly by PostgREST): rejected part (2), `fn_is_platform_admin_full()` in policies `orgs_write_platform_admin` and `user_orgs_insert/update`.** Applied to part (1), the trigger from §2.1, which closes the three aforementioned attacks (a, b, c) **for any scope**. With the trigger, `full` also does not write these columns through PostgREST (every legitimate path is already service_role or define: `lib/auth/provision.ts:107-109,287-289`; `app/actions/settings/updateTenant.ts:68-80` does not touch the columns). Changing policies changes `support_readonly`'s power over non-billing data (name, zone, members) — it is general hardening and remains as risk 2, outside the scope of this capability. Seats entered via this route count towards the §5 trigger.

**1.2 (critical 1, high — bypass of `requireRole`): rejected only the detail "release bypass for methods that are not GET".** `requireRole` does not receive the method (`lib/auth/require-role.ts:52-53`). Instead: `allowPlatformAdmin: true` now requires `full` + MFA, and `"leitura"` releases any scope, with the fence guaranteeing that `"leitura"` only exists in handler `GET`. Same effect, without reading the method at runtime.

**1.4 (critical 1, medium — webhook line): declined `raw_body NULL`.** `raw_body` is `NOT NULL` (`supabase/baseline.sql:1898`); Overriding it would require changing the column for all providers. Applied equivalent: body `{id,type}` always (no PII, no from unknown client), null org, null headers, `asaas-access-token` in `PROIBIDOS`.

**1.5 (critical 1, medium — `cobranca.sinal` forgeable): refused reservation of `cobranca.sinal` at `emit_event`.** Applied coalescer (`retry` with `retry_at` when `relida_em` < 30 s, `lib/event-log/dispatcher.ts:45-48`) and HTTP outside the transaction. As a result, a forged signal costs a maximum of one reading for 30 s per org — the same as the "I've already paid" button already allows the same user — and does not hold lock or connection. Redefining `emit_event` requires copying the current derived body, and the baseline itself records that copying the wrong definition already reintroduced revoked behavior (`supabase/baseline.sql:28395-28400`, migration 0224). High risk due to zero gain after coalescing.

**2.J (critical 2, low — pulse at `platform_config`): refused to store the pulse anywhere.** It is derived: "last successful reading" = `max(relida_em)`, red > 7h, since reconciliation rereads every 6h every line it selects (§8). `STRIPE_PORTAL_CONFIG_ID` was accepted as `diagnostico`. Limit registered in risk 16.

**2.K (critical 2, low — D+90 pruning): refused to write `primeiro/ultimo_aviso_recebido_em`.** Applied sentence correction from §2.4. The checklist now also accepts "signature `ativa` exists with provider" as proof that the path worked, and this survives pruning without new storage. "Last warning X ago" says "none in the last 90 days" over the horizon, which is true.

**2.A (critical 2, high — ADR-0002): option (b)** (provisioner + triggers that tolerate missing table via `to_regclass`) rejected. Reason: Dynamic SQL within the hot triggers of `user_organizations` and `channel_sessions`, against two small tables. Option (a) was applied, with the review of condition 2 taken to the owner (decision D-1).

**2.C (critical 2, high — `settings.plan`): "delete and declare `exige_acao`" alternative rejected.** Applied to another output, non-destructive: nothing changes with the switch off. Deleting becomes the D-2 decision.

**3.3 (critical 3, high — Stripe `unpaid`/`paused`): additional invoice query `uncollectible` refused.** Applied mapping by subscription status (`past_due`, `unpaid`, `paused` → delay), which covers the three destinations that the panel offers after attempts. Counting `uncollectible` as past due would forever mark, as a debtor, an org whose debt the reseller forgave on the panel (the invoice continues `uncollectible` with the signature already `active`).

**3.4 (critical 3, high — `vencidaDesde` at Stripe): account `finalized_at + boleto.expires_after_days` declined.** Applied: there is only delay with status `past_due`/`unpaid`/`paused`, and `vencida_desde` is the instant we first saw this (monotonic). The proposed bill depends on the payment method for each invoice and the subscription bill configuration. That's more code and more API drift to gain a maximum of 6 hours, and this error favors the customer.

**3.8 (critical 3, high — upgrade/downgrade fraud):** the original review declined immediate upgrade and chose D-3. This decision was replaced by that of the owner in doc 146 (15/10/2026): upgrade is only applied after confirming proportional charging, while downgrade remains scheduled. Idempotent reservation, persistence of payment before returning the link, and blocking of another exchange while charges are pending close the race described in the finding. See revised D-3 and approved addendum.

**3.10 (critical 3, medium — Asaas `updatePendingPayments:true`): refused to switch to `false`.** Asaas generates the charge for the next cycle up to ~40 days in advance (unversioned search premise: PR 3b confirms it in the sandbox before the merge — creates monthly subscription, lists `GET /payments?subscription=` and reads `nextDueDate` before and after generating the next charge — and records in the PR whether `nextDueDate` is the due date of the pending charge or that of the next cycle; the retention of §6.2 and `proximoVencimento` depends on this answer). With `false`, this already generated charge would remain at the old price, and the new plan would be charged one cycle after it became valid. Applied in lieu: `trocarPlano` declines while billing for the current period is pending. After this storage, the only pending charge is that of the next period, and it is this charge that must carry the new amount. The defect highlighted (changing the bill that the customer already has or has already paid for in the current cycle) is closed.

**3.14 (critical 3, low — log insertion + emit): the single RPC `security definer` was rejected.** Applied the cheap alternative that the finding itself mentions: the `23505` on a line still `received` re-emits the signal, and the line becomes `processed` after the emit. There is no new define function (neither revoke nor entry into the scan) for a case that rereading already renders harmless.

**Medium accepted in addition to the request:** the email to all platform admin `full` upon key exchange (critical 1, finding 6) was included because it costs a call to `sendEmail`.
