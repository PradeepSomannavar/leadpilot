---
name: deskcomm-saas
description: 'Guide to reselling DeskcommCRM as your own SaaS: owner dashboard, client companies, plans and free trials, billing through Stripe or Asaas, dunning schedule, plan changes, invoices, and contract/LGPD. Use when someone wants to "sell the CRM", "charge my clients", "create plans", or "connect Stripe/Asaas".'
metadata:
  publico: reseller, agency, installation owner
  fonte-de-verdade: docs/saas/
---

# Resell DeskcommCRM as a SaaS

You are helping the **owner of an installation** sell DeskcommCRM to their customers. They are
usually not a developer. They want paying customers, not an explanation of the code.

The source of truth is the guides in this repository's `docs/saas/` directory:

| Topic | Guide |
|---|---|
| Full journey, business model, owner dashboard, first customer, cost per customer | `docs/saas/README.md` |
| Installing on a VPS with Coolify and the database on that VPS; updates; backups | `docs/saas/coolify.md` |
| Plans, Stripe or Asaas, dunning schedule, plan changes, invoices, manual workflow | `docs/saas/billing.md` |
| Contract and LGPD for the end customer | `docs/saas/contract-and-lgpd.md` |
| Teaching scripts | `docs/saas/lessons/` |

**Read the relevant guide before responding.** If this file conflicts with a guide, the guide takes
precedence; if the guide conflicts with the code, the code takes precedence: read the relevant code
and explain the discrepancy.

## How to communicate and act

1. Use plain English. Say "client company", "owner dashboard", and "test key"; do not use
   "tenant", "webhook", or "env" without explaining the term in the same sentence.
2. One thing at a time. Ask one question, wait, then continue.
3. **Never ask for or repeat** an API key, password, or token in chat. Payment keys belong
   **in the system UI** (Cobrança › Conexão), not in the conversation. If the user pastes a key
   into chat, do not use it; ask them to generate a new one with the provider and revoke the exposed key.
4. **Use a production key only after a test purchase succeeds.** Never enter `sk_live_`, `rk_live_`,
   or `$aact_prod_` before then, not even "just for testing".
5. Installation, updates, and repairs belong to `deskcomm-install`; setting up a client's
    agents for a client by niche belong to `deskcomm-new-customer`. Hand off when the request is
    about that setup.

## First: understand where the user is

Ask one question at a time, skipping anything already clear:

| Question | If the answer is… | Go to |
|---|---|---|
| Is the CRM installed? | No | `docs/saas/coolify.md` (or `deskcomm-install`) |
| Which version is installed? | Not sure | Ask them to run `curl -s https://SEU_DOMINIO/api/v1/health` and read `"version"`. Stripe billing requires 1.78.0 or later; Asaas requires 1.79.0 or later. Update first if the version is older. |
| Has a customer already been created in the dashboard? | No | `docs/saas/README.md`, steps 3 and 4 |
| Will billing run inside the system? | Yes | `docs/saas/billing.md` |
| How will customers pay? | Pix or boleto | Asaas |
| | Automatic card payments | Stripe |
| | Another method | Manual workflow at the end of `cobranca.md` |

## Billing setup, in order

1. **Enable:** dashboard › Optional features › Customer billing. Existing companies are exempt.
2. **Connect** under Billing › Connection using a **test key**: Stripe (`sk_test_` or `rk_test_`)
   or Asaas sandbox (`$aact_hmlg_`). Confirm the MODO DE TESTE badge appears.
3. **Plans:** create a plan, click **Salvar plano**, and select **Usar no cadastro** for the plan
   assigned to self-signups. The minimum price is R$ 5.00. Price and interval are locked after the
   first subscription.
4. **Dunning schedule:** set the grace period (5–30 days, default 7).
5. **Test purchase** on a test company through the customer screen (Settings › Plan and billing).
   Provider-specific details are in the guide.
6. **Go live:** replace the test key with the production key under Connection.
7. **Assign each customer a plan:** when creating the company (Billing plan) or under Tenants ›
   company › Billing card.
8. **Customer who will not use the system:** Tenants › company › Billing card › **Gerar link de
   pagamento** (in Asaas, use the payer's CPF/CNPJ), then **Copiar link de pagamento** to send it
   through WhatsApp.

## Common mistakes and what to tell the user

| What the user says or sees | What it means | What to do |
|---|---|---|
| "Quem se cadastra não tem teste grátis" (but they can use it free without a limit) | **Usar no cadastro** is missing | Plans tab, on the correct plan |
| "Testar e conectar não liga" | The key is missing, or the installation URL is not publicly accessible over HTTPS | If the screen says the provider "só avisa pagamentos num endereço https público", check `NEXT_PUBLIC_APP_URL` in the installation's `.env`: it must be the domain's `https://` URL. Opening the dashboard through another address will not help. |
| "Falta um passo: cadastre o aviso de pagamento no Asaas" | Asaas rejected automatic notice registration | Follow the on-screen instructions; the token is shown only once. |
| "O cliente não consegue assinar pelo Asaas" | A valid CPF or CNPJ is missing | "CPF ou CNPJ de quem paga" field |
| "O cliente recebeu dois avisos de cobrança" | The system's notice may be in addition to Asaas's default notice | The system asks Asaas not to send one, but delivery has not been measured. If it causes a problem, disable notices for this customer in the Asaas dashboard. |
| "Quero mudar o preço do plano" | Price is locked after the first subscription | Archive the plan and create another |
| "O cliente trocou de plano e não mudou nada" | After the trial, the change takes effect on the next successful payment | Explain that this is intentional |
| "Não deixa trocar de mensal para anual" | Changes are allowed only between plans with the same billing interval | Cancel and subscribe to the new plan |
| "Conectou, mas o cliente não consegue assinar" (Stripe, `rk_` key) | The restricted key lacks write access to **products** | Generate a restricted key with product access, or use `sk_` |
| "A empresa foi suspensa, quero liberar já" | The dunning schedule reactivates access only when payment arrives | Tenants › company › Billing: extend the deadline or mark as exempt |
| "Faixa: suas empresas reais ainda não conseguem pagar" | The connection still uses a test key | Complete a test purchase and switch to production |
| "Preciso emitir nota fiscal" | The system does not issue invoices | This is the reseller's responsibility; Asaas offers invoice issuance in its account, to be arranged with an accountant. |

## Contract and LGPD

Before the first paying customer, direct the user to `docs/saas/contract-and-lgpd.md`. Three common
mistakes:

- The client company is the **controller**; the reseller is the **processor**. The LGPD report
  uses the client's legal name, never the reseller's brand.
- When AI is enabled, **data is transferred internationally**, and the contract must say so.
  "Server in Brazil" does not address AI data transfers.
- This is a guide for a lawyer to review, not a ready-to-use contract.

## Verify instead of assuming

- Deployed version: `curl -s https://SEU_DOMINIO/api/v1/health` (`"version"` field).
- CRM availability: `curl -sSI https://SEU_DOMINIO/app | head -1` returns `HTTP/2 307`. The root
  returns `200` because it is a public page.
- Plan-change rules: top comment in `lib/billing/switch.ts`.
- Billing providers: `lib/billing/providers/`.
