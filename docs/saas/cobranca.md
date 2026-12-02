# Charge your customers

With **Stripe** or **Asaas** connected, DeskcommCRM itself charges each client company,
warns those who are late, suspends those who do not pay and releases those who have paid. The charge is **off**
in every installation: those who don't resell it never see it.

With another provider (Pix direct, separate link), billing is manual: see the
[manual path](#caminho-manual) at the end.

The design and decisions are in the spec
[`../superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md`](../superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md)
and in [ADR-0004](../adr/0004-cobranca-do-revendedor.md).

## Stripe or Asaas

| | Stripe (Brazil account) | Asaas |
|---|---|---|
| Since version | 1.78.0 | 1.79.0 |
| How the customer pays | Recurring card, charged alone every month. It is the only means tested in the system. There is no Pix | **Pix, bank slip or card**, chosen on the invoice for each charge. It is not automatic debit: the customer pays each invoice |
| What the customer reports | Card details, on the Stripe page | The **CPF or CNPJ** of the person paying, before signing. It goes directly to Asaas and is not saved in the system |
| Exchange card and view invoices | **Manage payment** button (Stripe portal) | There is no portal: the customer opens each month's invoice |
| Invoice | DeskcommCRM does not emit | DeskcommCRM does not emit; the broadcast, if you want, is on the Asaas panel |
| Minimum plan price | R$ 5.00 | R$ 5.00 |

Do you sell to small Brazilian companies that pay Pix or by bank slip? **Asaas.** Customer who
Do you prefer automatic card? **Stripe.** An installation works with one provider at a time.
Changing providers is only possible while no company actually pays for the current provider:
After that, the screen refuses, so as not to leave these signatures unread.

## Before you start

- The system at a **public https** address. Both providers only notify payment in a
  address like this; with the wrong domain, the Connection screen warns and does not allow you to connect. O
  address comes from the installation (`NEXT_PUBLIC_APP_URL` on `.env`), not from the browser.
- The **email sending** configured (panel › Email). Without it, delay warnings appear
  only within the system.
- The server cipher key (`AI_CRED_AES_KEY`), which the installer already generates. Without her the
  Connection is refused, because the provider's key is stored encrypted.

## Call and connect

1. **Call.** Dashboard › **Optional features** › **Bill your customers**. The item
   **Billing** appears in the panel menu. Companies that already exist are **exempt**:
   you choose who pays.
2. **Connect.** **Billing** › **Connection** tab › **Provider** field. **Always start with
   test key**.

### Stripe

1. In Stripe, under **Developers › API Keys**, copy the test key (`sk_test_` or
   `rk_test_`).
2. Paste in **Secret Key** and click **Test and Connect**.
3. The **TEST MODE** seal appears and "Payment reminders arrive in …". The system
   register the payment advice (the webhook) at Stripe alone.

A restricted key (`rk_`) needs writing to **products**, customers, subscriptions, checkout,
portal and notices (webhooks), and reading invoices. "Test and connect" reads customers and registers
the portal and the payment notice, but does not touch products: a key without **products** connects, and the
error only appears when the first customer clicks on **Subscribe**, because it is at checkout that the system
creates the plan product at Stripe.

### Asaas

1. Start with Asaas's **sandbox** account (the test account, where no payments are real). Under **Integrations › API Keys**, copy the
   chave: the sandbox one starts with `$aact_hmlg_` and the production one with `$aact_prod_`. It's fur
   start of the key so the system knows if it is a test.
2. Paste in **Asaas** API Key and click **Test and Connect**.
3. The **TEST MODE** seal appears, "Key connected" with only the last 4 characters and
   "Payment notices arrive on …". Normally the system registers the notice at Asaas
   alone, via the API.
4. If the box **"One step left: register the payment notice at Asaas"** appears, follow it:
   at Asaas, **Integrations › Webhooks** › **Add** (or edit the notice that already has the same
   address and just change the token), fill in the fields as shown in the table, paste the **URL of the
   warning** and **Authentication Token**, check the events listed and click **Ready, now
   I registered**. The token appears **only once**: if you leave the screen without copying it, connect again.

The person who notifies the payer is the ruler of the system, and he asks Asaas not to send his notices.
Even so, whoever pays can also receive the standard warning from Asaas: in the test account, the
client warning configuration remained on (8 out of 8 warnings with some channel, in
`evidence/cobranca-asaas/smoke-asaas.txt`), and whether the warning actually arrives has not been measured. Se
bother you, turn off warnings for that client on the Asaas dashboard.

## Plans

**Plans** tab:

| Field | What to know |
|---|---|
| Plan name | Up to 60 characters |
| Price (R$) | From R$5.00 |
| Billing interval | Monthly or Annual |
| Free trial days | From 0 to 90; the default is 14. **0 = entry paid:** the company created under this plan is suspended until the provider confirms the first payment |
| Maximum people | Empty = no limit |
| Maximum connected numbers | Empty = no limit |
| AI usage ceiling per month (US$) | Only for the company using the installation's AI key. With the company's own key (BYOK), it does not apply |

- **Save plan** saves. Then, in the plan that those who sign up alone should win, click
**Use when registering** (the standard plan).
- With charging on, **every new company is born with a plan**: what the person chooses on the payment screen
registration (the list shows the plans visible to companies and is already marked in the standard) or, without
choose (input by Google, integration), the default.
- **No standard plan, but with plans visible to companies:** "Login with Google" disappears from the screen
registration process, registration without a plan is refused and integration (`/api/v1/tenants/provision`)
receives `409 plano_obrigatorio`. The Plans tab notifies you when you are in this situation. Who
Enter for the first time with Google through the login screen and choose the plan on the next screen.
- **No plan at all** (no standard and none visible to companies): everything as before billing
per plan — anyone who signs up alone is **exempt** (uses for free and without limit) and Google
  aparece.
- A plan's price and range **lock** when someone signs up for it. To change, archive and create
other.
- Plan negotiated with a single client: **Hide from companies**. He earns the "Only you" seal
assigns", and the company neither sees nor chooses it.

## Test and publish

1. Create a test company with another email address of yours and, under **Billing plan**, choose a plan.
2. Open the invitation in an incognito window, go to **Settings › Plan and billing** and sign:
   - **Stripe:** click **Subscribe** and pay with test card `4242 4242 4242 4242`,
any future validity and any CVC.
   - **Asaas:** fill in **CPF or CNPJ of the person paying** (without a valid document the button remains
off), click **Sign** and then **Open invoice**. Confirm payment of
test through the sandbox, go back and click on **Already paid**: Pix confirm in minutes, invoice in
up to 1 business day.
3. In **Billing › Overview**, the "First billing: what's missing" list shows what's left
   is missing.
4. Did it work? Go back to **Connection** and change it to the production key (`sk_live_`/`rk_live_` or
`$aact_prod_`). Until then, real customers **can't pay**, and a banner warns of this. Se
some company has signed up for a trial, the screen notifies you that it is back to the free trial; confirm in
**Publish anyway**.

The screen test purchase was proven against the real Stripe, in test mode. With the
Asaas, it was proven against Asaas's test account by program and, by screen, against a
Asaas simulator; the purchase **through the screen** against the real test account has not yet been
done. (For those auditing: Stripe screen test passed on 10/08/2026, commit `f2a65a7ae`;
of Asaas is `scripts/smoke-asaas.ts` and `tests/e2e/cobranca-asaas.spec.ts`.)

## The ruler

**Ruler** tab › **Tolerance days** (from 5 to 30, default 7) › **Save ruler**.

| When | What happens |
|---|---|
| Day 0 | Unidentified payment notice, with link to pay |
| Tolerance day minus 2 | Final notice, with the date of suspension |
| Day of tolerance, and at least 48 hours after the final warning | The company is suspended |
| Paid | It starts working again on its own, immediately, without triggering what was stopped |

A warning is also issued 3 days before the end of the free trial, and the suspended company continues
You should receive a reminder per week. Free trial expired without payment enters the rule as
delay. Notices will be sent by email, with the **brand of the client company**, to each administrator
of it, appear in the Central and in a banner at the top of the system. Those who don't manage the company just see
a notice to call whoever administers it.

Suspend **shut** AI and company submissions. Incoming messages remain saved, and
When reactivating nothing comes out in a burst.

## Switch plans

The change is valid for the company (Settings › Plan and billing › **Switch plan**) and for
you (Tenants › company › Billing card › **Change plan**). The rules:

- **In the free trial**, the exchange is valid immediately.
- **After the test, the company upgrades the plan:** it immediately pays the difference proportional to the
  days remaining in the period. The new plan and its limits are valid when the provider confirms
  this payment (Pix and card: minutes; bank slip: up to 1 business day), and the renewal date does not change.
  The charge for the difference is valid until the end of the period in which it was made: it is not paid until then, it is
  canceled at the provider; pay after that, the new plan is only valid from the next renewal
  pay. Differences below R$5.00 (near the end of the period) are not charged: the exchange is
  scheduled for renewal.
- **With a difference awaiting payment**, choosing another plan cancels this charge in the
  provider. If it has already been paid, the exchange is refused for a few minutes, while the paid plan is
  applied.
- **Dropping the plan** is **scheduled** and becomes the next charge paid, with no credit than
  left. The next invoice will come out with the new price.
- **You (the owner) changing the plan after the test**, up or down, is also
  agendado: negotiated plan does not pay difference.
- **Overdue**, or with the test expired without a signature, the exchange is refused: regularize it first.
- **At Asaas**, with the monthly payment for the period still open, the exchange is refused until payment
  be confirmed.
- **Only between plans with the same interval.** Monthly to annual (or the opposite) is declined:
  cancel and subscribe to the new plan.
- **With a payment link still open** in the free trial, the system expires the old link in
  provider and the exchange is valid; If you can't expire it, decline until the link is paid or expires.
- **Use above the new plan** (extra people or numbers) is refused, with the list of what to remove.
- The company only chooses plans offered to it; the negotiated plan, only you assign it.

## Send the payment link to the company

When the company is not going to enter the system to sign (the client asked "send me Pix"), it generates
the link for it: **Tenants** › company › card **Billing** › **Generate payment link**, and send it
by WhatsApp with **Copy payment link**. The button appears on every subscription that has not yet
is **Up to date**: free trial, late or cancelled. Exempt company does not have the button
(assign a plan first).

- **At Asaas**, the first time you ask for the **CPF or CNPJ of the person paying**, already filled in with the CNPJ of the
registration when it checks out. The document goes directly to Asaas and is not saved in the system.
- **The provider's client is born with the email address of the company's oldest administrator**, never the
yours or that of another owner of the installation, even if you still appear as the administrator of the installation
(companies created before 12/09). The first time, company without another administrator with email
is refused. There are two cases:
  - **the company you just created for someone else:** until the invitation is accepted, the only
You are its administrator, provisionally. Generate the link after acceptance;
  - **the company where the only administrator is yourself:** refusal does not go away alone.
Invite a company admin in Team and generate the link after they accept.

Once the client exists at the provider, the email is no longer requested and refusal does not happen.
- **Clicking again returns the same link** for as long as it is valid. With the invoice already opened in
provider, the button returns her link, without creating another subscription. At Asaas, after the warning
provider, the company sees the same link in Settings › Plan & Billing › **Pay Now**.
At Stripe she doesn't see the link: her **Subscribe** opens the same session while it's valid.
- **At Stripe, the link is valid for 24 hours.** That's it, generate it again.
- **Changing the plan during the free trial** expires the open link: generate another one after the change.
- **The link generated with the test key dies when published.** Generate again after exchanging the
production key.
- **Whoever pays for Stripe returns to the system's login screen**, and not to a login page.
"payment received". Payment does not depend on this return: confirmation comes from the notice of the
provider. Tell the customer to close the tab after paying.

## Give deadline, exempt and monitor

In **Tenants** › company › card **Billing**:

- **Give deadline by** [date] › **Give deadline**: up to 60 days.
- **Make exempt**: the company does not pay and has no limits.

The two instantly reactivate a company suspended for lack of payment.

Under **Billing › Overview**, "Billing status" shows the last notice from the provider and the
last reading, and "Problems to solve" points out cases such as a key that stopped working or
customer with two active subscriptions. The scheduler rereads each signature every 6 hours; reading
with more than 7 hours it shows "Check if the scheduler is running". The **Customers** tab has a
line per company that pays, with **Copy payment link**.

**Turning off** charging makes plan limits no longer valid and frees up companies
suspended for non-payment (the screen shows how many). Nothing is canceled at the provider.

## Invoice

DeskcommCRM **does not issue invoices**, with either provider. Issuing is an obligation
yours, as the service provider. Asaas offers to issue a service note on their account;
Check with your accountant before calling.

## Caminho manual

For those who use another provider or have not turned on automatic billing:

1. In the provider, create a subscription or payment link for each customer.
2. Control in a spreadsheet: company, plan, value, due date, payment method, status,
last payment, notice sent.
3. Combine the rule in the contract ([`contrato-e-lgpd.md`](contrato-e-lgpd.md)) and notify us by
WhatsApp, at the same time every month.
4. Did not pay on time: panel › Tenants › company › **Suspend tenant**, with the reason (minimum
   de 10 caracteres). Pagou: **Reativar tenant**.

The automatic ruler does not change the suspension that you create by hand: it does not warn or reactivate this
enterprise.
