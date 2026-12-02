# Payment confirmed alone and invoice: the point is the core, the provider is the module

**02/Oct/2026.** Measured at `efed1d574`; **revised on 14/Oct/2026 against `ccbae41fd`**, because the
dealer charging (ADR-0004) and the extraction of the command for the module (0619) changed what exists.
It continues to be **research**: nothing in the design below has been decided or built. This document responds to a request from the community and serves as a
**proof case** of [ADR-0005](../../adr/0005-plataforma-de-modulos-de-terceiro.md): if the platform
of modules does not solve this case, it is not useful.

> *"I would also implement the central bank API that automatically confirms payments pix and
> also stripe, asaas… Even nubank nowadays generates a payment link. Send invoices."*
> — software engineer, product user

The order is right at the destination and is worth a correction along the way — and it is precisely this correction that
shows why this is platform architecture, not integration.

---

## What exists today (measured, not supposed)

**The box is core** and is already built: `financial_accounts`, `payment_methods` (shape name +
the account receiving the money), `financial_entries` (`direction`, `amount_cents`, `currency`,
`status in ('pending','paid')`, `paid_at`).

**The command is no longer a nucleus.** Since 0619 (09/10), `sales`, `sale_items` and the other tables in the
commands are only born where the official module `financeiro` is installed (ADR-0002), and
`financial_entries.sale_id` is left without FK where he is not:

```bash
head -1 supabase/migrations/20261009113329_0619_provisionadora_do_financeiro.sql
grep -n 'slug:' lib/modulos/catalogo.ts
```

**Charging with automatic confirmation already exists — but from another axis.** Since 05–06/10 (ADR-0004, accepted in
29/09), the center has **reseller charges**: the owner of the installation charges the companies he serves,
with checkout hosted Stripe or Asaas, Pix and recurring boleto by Asaas, a webhook signed in
`/api/v1/webhooks/cobranca/[provedor]` and the tables `cobranca_planos` and `cobranca_assinaturas`. She is
keyed capacity, off by default. **It is not** useful for the company to charge its end customer:

```bash
ls lib/cobranca/provedores/                 # contrato.ts, stripe.ts, asaas.ts
grep -oE 'create table (if not exists )?public\.(cobranc|charge|invoice|nota|documento_fiscal|recebiment)[a-z_]*' supabase/baseline.sql | grep -v 'cobranca_'
# vazio = nenhuma tabela de cobrança do cliente final nem de documento fiscal
```

What **doesn't** exist is the charge for **the company's end customer**: payment link, confirmation
automatic confirmation that the customer paid, and tax document. For the company's cashier, a payment method
called "Pix" is today just a label: someone looks at the bank statement and marks the entry as paid to
hand. It's exactly the work the order wants to eliminate.

---

## The path correction: the Central Bank does not confirm its Pix

The Central Bank publishes the Pix API standard and operates the infrastructure (SPI, and the DICT, which is the
key directory). Access to it is from **participating institution** - bank or institution
authorized payment. A CRM does not accredit itself as a participant, and it should not want to: this is
atividade regulada.

The person who confirms that a Pix has fallen is **the PSP of the account that received** — the bank or the retailer's gateway.
Each one explains this in a different way: a large bank usually requires a client certificate (mTLS) that is more
OAuth and returns a "Pix received" notice in a webhook; a gateway like Asaas, Stripe or Mercado Pago
resolves with API key and signed webhook; and there is a PSP that only offers a link generated on the screen, without an API
none — in this case there is no automatic confirmation to be integrated, and the module needs to say so
in the user's face instead of pretending.

**Architectural consequence:** there is no "integration of Pix". There are N providers, with N formats
of credentials, N warning formats and N state vocabularies. It is the definition of an extension point —
and it is the same format that the product has already solved **three** times: in the message channel (`ChannelAdapter`),
in ad conversion transport and — closest to this case — in the **advertisement provider agreement
charge** of axis 3 (`lib/cobranca/provedores/contrato.ts`, with Stripe and Asaas). Before drawing a
new contract, it's worth evaluating reusing that one: it already has `Situacao` reread in the API, `SinalDoWebhook`
and `ErroDoProvedor` without leaking provider body to log.

If each provider becomes code in the core, the Core grows fat forever and each client carries the
integrator of a bank that he doesn't use. If each provider becomes a fork, we return to the problem that the platform
exists to end.

**Because axis 3 remained in the nucleus and this would go to the module.** ADR-0004 agreed to maintain two
provider adapters **in core** ("the price of the charge surviving the upgrade"). That's not
contradicts the argument above, but restricts it: there are **two** providers, chosen by the project, to
**one** user per installation (the owner). Here the provider is the choice of **each company** — the bank or
gateway in which it already receives —, with a long tail of PSPs and credentials (including mTLS). It's the
long tail, not the "payment" theme, which pushes the provider to module. *Inference, not measurement:*
if the real demand is concentrated in two or three gateways, the axis 3 argument comes back into force and the
core path becomes cheaper.

---

## The design

### 1. The core gains RECEIVING, which no provider has

A core table — call it `recebimentos` — with the generic lifecycle and nothing specific to
provider. **No** `cobrancas`: `cobranca` is already the name of the entire axis 3 (the flag module in
`MODULOS_OPCIONAIS`, the tables `cobranca_*`, `lib/cobranca/`, the routes `/api/v1/cobranca/*` and the
webhook `/api/v1/webhooks/cobranca/[provedor]`), and give the same name to another money shaft
would confuse the two domains. This is **another axis**: the company charging its end customer, outside the
axis table of ADR-0004 (D1).

- `organization_id`, and optional link to contact and lead (reference, never duplicate); the link to
  command follows the pattern of `financial_entries.sale_id` — column without FK where module `financeiro` does not
  is installed;
- `amount_cents` + `currency` (the project money ruler), `due_at`, `description`;
- `status`: `rascunho` → `aguardando` → `paga` | `expirada` | `cancelada` | `estornada`;
- `provedor` (the slug of the module that serves it) and `provedor_ref` (the id out there);
- `unique (organization_id, provedor, provedor_ref)` and the provider's warning with
  `unique (organization_id, external_id)` + capture of `23505` — the same idempotence design as
  WhatsApp ingestion already uses, because PSP webhook repeats by design;
- the link and QR when the provider returns them.

**When the receipt is paid, the nucleus makes the entry** in `financial_entries`, in the account indicated by the
payment method, within the same transaction in which you mark receipt. This is the reason why the
receipt be a core and not a module: money hitting the cash register is invariant to the product, and the ADR-0002 D9 already
declined `jsonb` for domain with money. A module never writes to `financial_entries`.

`payment_methods` gains an optional link to the provider. So "Pix Itaú" is a form of payment that
knows which module executes it and which account the money falls into, without duplicating anything.

### 2. The module implements a provider, and that's it

Adapter contract, along the lines of what already exists in the message channel:

| Operation | What the module does |
|---|---|
| `criar_cobranca` | receives value, due date, payer and returns id, link and QR |
| `consultar` | reconciles state when warning is lost |
| `cancelar` | ends the charge outside |
| `estornar` | when the provider supports it |
| `capacidades` | declarative: pix, boleto, card, link, recurrence — and the host only offers what is declared |

The capabilities are **data**, as they are already in the channel: the core gates ask for the capability,
never by the name of the provider. This is what prevents Core from gaining a `if provedor === 'stripe'`.

The module **can only confirm the charge it created**. The writing enters via a host route,
with the module token, and the host checks the pair (module, charge) before anything else — a module
payment provider cannot mark the charge from another provider or organization as paid.

### 3. The provider's warning enters via a host route, not the module's — and only wakes up reading

A tokenized host route by (facility, organization), following the rule that ADR-0004 D4 already
accepted for axis 3: **warning is never a source of status**. The route checks the signature on the raw body
(constant time comparison), writes an idempotent pointer by `external_id`, responds quickly and
**wakes up** rereading; The provider's operation `consultar` decides whether the receipt has been paid,
rereads in its API. This is what `/api/v1/webhooks/cobranca/[provedor]` already does:

```bash
sed -n '1,12p' 'app/api/v1/webhooks/cobranca/[provedor]/route.ts'
```

Archiving the raw body for debugging remains useful, but as a diagnostic, never as input to the
decision. The module receives the event already assigned to an organization — it never chooses whose event it is.
pagamento.

### 4. The credential is located on the customer's VPS, behind a host proxy

This is the point that decides whether the case really works.

A module `connected` runs on the author's server. If he needed the customer's bank key, each
customer would hand over their own bank account credentials to a third party — unacceptable, and is the opposite of
reason why someone chooses self-host.

The output is the "secret behind the proxy" pattern that Zendesk and Atlassian use: the secret is kept
**encrypted in the customer's bank** (the product already encrypts channel credentials with `fn_encrypt_oauth`), the
module declares the destinations it can reach, and writes `{{segredo.chave}}` in place of the value. **THE
host makes the call**, injects the secret at send time, and never returns it to the module — reusing
SSRF protection and per-organization target rule that already exist in the outgoing webhook.

And a new piece, without which the main case does not exist: **the proxy must support certificate of
client (mTLS)**, because that's how the Pix API of big banks authenticates. Without that, just gateway
works, and the request to "confirm Pix directly at the bank" is left out. It's worth saying straight away: it's a piece
new from the host, not from the module.

### 5. Invoice: the same design, with a deliberate refusal

`documentos_fiscais` in core, with states (`emitindo`, `autorizado`, `rejeitado`, `cancelado`),
key, number, series, what was issued, and PDF/XML in Storage with signed URL. The emitter is module.

Refusal: **the first version does not save the A1 digital certificate of the customer's company.** Save
signing certificate on a 4 GB VPS without security module is assuming a responsibility
disproportionate to what the product is today, and a leak there is not "exposed data", it is a tax document
signed in the name of another company. The path for the first version is to integrate with an issuer that already
keeps the certificate and is already responsible for municipal and state compliance — which is, in fact, like
most systems resolve it. Saving the certificate locally returns to the table when there is
keep it.

It's also worth writing what the product **doesn't** promise: service invoice is municipal, with standard
nationwide in uneven adoption, and product rating is statewide. One module covers the municipalities that the issuer
his copper. Promising to "issue invoices" without this boundary would be announcing what does not exist — the
non-negotiable 11.

---

## Why this case is proof of the platform

It exercises, at once, everything that separates "real module" from "JSON package":

| What the case demands | Module class that needs to exist |
|---|---|
| billing screen, list and form | `data` (host rendered screen) |
| provider's own table (reconciliation, fees) | `data` (declared objects, host-compiled) |
| call the PSP and receive a notification | `connected` |
| bank credential and certificate | host secret proxy, with mTLS |
| "send the billing link to WhatsApp" | **suggested draft**, never direct shipping: token shipping does not go through the anti-ban chain |
| "charge the customer who didn't pay" | module automation action + overdue billing trigger |
| the AI agent informs whether the customer has paid | module AI tool, reading, with the result treated as data and not as an instruction |
| sell the module | billing by author, organization as unit (ADR-0005 D9, accepted 10/14) |

And it also shows the limit: none of this justifies letting a module decide within the agent's turn
or within the shipping chain. Payment is a cold road.

---

## What remains to be decided

1. **Does receipt come as a core or as an official module with tables?** Recommendation: **core**,
for the same reason that cash is the nucleus — money hitting the cash register is invariant to the product. What is it
of provider is in the module. (The command went to module at 0619; the cashier did not.)
2. **Does the proxy with mTLS come in with wave 2 or later?** Recommendation: **together**, otherwise the case
main order (Pix directly at the bank) is not fulfilled and the platform only works with a gateway.
3. **Which provider is first?** Recommendation: a gateway with a signed webhook and open documentation,
for end-to-end testing to be cheap; and a bank with mTLS right after, because it is the one that
validates the new part.
4. **Does the project maintain an official payment module, or has this been from the community since the beginning?**
Recommendation: an official, reference, which serves as a living example of authorship — and is what allows
charge the platform the same rate as a third party.

---

## Reply to the author of the request

In one sentence: **it's in the plan, and the request changed the plan for the better** — it became the case that the
module architecture must meet to be accepted. The only correction is that it does not integrate "the API of
Central Bank": each customer's PSP is integrated, and therefore the right answer is an extension point
with one module per provider, instead of a Pix integrator within the Core.
