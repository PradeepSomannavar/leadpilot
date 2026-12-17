# Continuity of first payment

Destino: core. No changes to schema, financial trigger, provider or authentication configuration.

## Authority and path

SignupForm sends `continuar_pagamento` only for the explicit choice of a non-trial plan, outside of an invitation. `signUp` revalidates the plan offered before creating the account. Only a new identity actually created by GoTrue can generate the intent, linked to user, planned company UUID, plan, nonce, version and seven days of validity. `INTERNAL_SECRET` signs HMAC SHA-256 receipt; there is no public secret reserve. The audit accepts authenticated INSERT from tenants: their mere presence **does not** authorize charging. Only the verified signature proves the origin. Absence, expiration, tampering or unavailable secret maintain manual continuation.

`ensureTenantForUser` checks the receipt before INSERT and uses the company UUID chosen by the server. It does not take this UUID from the editable metadata. Without a valid receipt, it retains the native UUID generation. Existing membership keeps returning before any provisioning; collision of the reserved UUID does not generate a second company with another UUID. Intent reading that fails closes provisioning and preserves the native error/recovery path. Continuation requires exact equality between this signed UUID and the session company: another company from the same person/plan does not inherit the acceptance.

Anti-scanner confirmation, invitation, Google, recovery and MFA retain their handlers. After Auth, the financial gate continues to block access to the product. The hub recognizes `pagamento_inicial_pendente=true`, with no paid period or active subscription, and takes administrators out of support mode at `/cobranca/contratar`. Request LGPD and help continue in the hub. Subsequent debt and administrative suspension maintain its flow. Users without financial paper receive guidance, without automatic checkout.

The financial port shares a ruler between hub and continuation: organization admin or full platform power, always outside of support mode. Paperless read-only platform admin remains in the hub; there is no loop redirect nor new financial authority. Session guard/MFA and `requireRole` remain native. State `cancelada` withdraws automatic continuation even with an unexpired receipt; the screen reports the status and a resume requires a current click.

The continuation GET only reads the status of the session organization and price/period of the plan in the bank. The component starts native POST only when it has received valid intent, the mandatory data already exists and the company does not yet have an invoice or customer at the provider (`checkout_url` and `provedor_cliente_id` null). Failed reading does not bring down the screen: without state it shows try again and the support; no readable intention, just manual continuation. CPF/CNPJ missing requests to be completed and a single Continue for payment; typing does not send. It does not keep documents in the intention or in the audit. Invitation, trial and unintentional login do not create automatic payment.

## Money, competition and return

`POST /api/v1/cobranca/assinatura/checkout` preserves requireRole, native support, MFA and module. The automatic continuation re-reads the receipt, which only proves the intention: the idempotent key is the click (`Idempotency-Key`), never the nonce, and the same plan is required before the reservation CAS. Reservation also filters this plan. Still valid link or existing signature are reused by the native mechanism. Failures do not trigger an automatic retry loop. The manual path requires authenticated current click as before.

The return goes through the native Strict cookie bridge and fixed destination allowed. Before leaving the gateway, local history gains `retomar=1`, avoiding automatic redirection when returning. `voltou=1` and I've already paid only call native sync. Only `estado=ativa` **and** `org_operante=true` lead to onboarding. Success queries or human declarations are not permitted for use. Annual value shows the total paid at once; price does not come from the URL.

## Ruler and return from provider

CONFIRMED by code: `aplicarRegua` uses `primeiroPagamentoPendente`, which requires the initial brand, no paid period and subscription not yet active. In this state, and while the company is suspended due to charges, the ruler does not schedule a notice of default; reactivated by "Give deadline" without having paid, it will notify and suspend again when the deadline expires. An old start mark on an active or paid subscription period does not silence the legitimate delay. Cancellation and financial synchronization retain their native paths, and real notice retry remains deduplicated.

CONFIRMED by code: adapter Asaas configures `callback.successUrl` with `voltou=1` and `autoRedirect=true` in the signature and first invoice; idempotent invoice update also covers subscription recovered after retry. The callback is **best effort**: Asaas requires that `successUrl` be from the domain registered in the seller's account, and the account without a domain refuses the entire creation. Therefore, a return URL that is not HTTPS (outside the loopback injected for testing), or that has a credential or fragment, follows **without** callback; 4xx refuses POST with callback is redone once without it (4xx did not process; 5xx/network is never redone); and PUT failure on the invoice only goes to the log (`cobranca.asaas.callback_nao_aplicado`), without dropping the link. Without a callback, the charge is the same, and the return is I've already paid, which is read again. No callback marks payment or accepts value/plan from the URL. UNMEASURED: The exact status and `code` that Asaas returns for unregistered domain callback.

## Living System Checklist

1. Input: validated form, new GoTrue identity, signed audit and current status of the session org.
2. Output: hub → `/cobranca/contratar` → native checkout → feedback bridge → sync → onboarding.
3. Registration: `auth.signup_requested` receives signed intent; `cobranca.checkout_iniciado` continues in the native financial helper.
4. Screen: continuation shows plan/period, status and recoverable error; hub maintains LGPD and recovery.
5. Port: redirect from financial hub, Continue to payment link in help, native return from provider. Outside of `app/app/**`, it is not a blocked product menu item.
6. Anti-death: missing document, absence of provider, error and pending return always show next step. No automatic external resending.
7. Configuration: plans and provider on native administrative surfaces; module turned off keeps its gates; Provider failure appears below.
8. AI/human continuity: there is no agent, conversation or handoff in this authenticated hire; does not change existing mechanisms.
9. Feedback loop: errors allow explicit retries; pending checkout is reused; the native commit reevaluates state and access. It does not create learning or financial approval through the screen.
10. Map: `continuidade-primeiro-pagamento.architecture.json`, with concrete entrances and exits.

## Proof and limits

Targeted tests check adulterated/expired signature, person and plan link, unintentional negative, first payment versus debt, LGPD, support/papers, single POST/StrictMode, document, reservation, error, insecure link and pending/confirmed return. The commit and recovery handlers are reused in regression. Bank, Auth and gateway are doubles; does not prove email delivery or actual settlement. Build, served UI and promotion have their own receipts; cannot be inferred from these tests.
