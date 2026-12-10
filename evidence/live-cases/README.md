# Proof on screen — epic "living cases"

Bancada: Supabase isolated (own ports, without touching another session), `supabase/baseline.sql`
applied from scratch — 139 tables, install mode with `ON_ERROR_STOP=1` —, `scripts/seed-e2e-credentials.ts`
and `scripts/seed-e2e-escalation.ts`, production build (`next build` + `next start`) on port 3107,
**no AI key** (the stunt `INTERNAL_AGENT_RUN_STUB`, which is how the CI runs). It's the closest to
a newly installed VPS that this machine allows.

> **What is a statement and what is an image.** From now on, all layout measurements have been made
> by `getBoundingClientRect` / `getComputedStyle` INSIDE the browser, directed by
> Playwright — the images illustrate, it's the measurement that says it. Catch `fullPage` lies about
> fixed element position (sidebar appears stacked in the middle of the content); is
> rolled capture artifact, not layout defect.

---

## The three specs of the test on screen (wave 12)

| functionality | spec | where it runs |
|---|---|---|
| chat with the case AI | [`tests/e2e/case-conversation.spec.ts`](../../tests/e2e/case-conversation.spec.ts) | `SPECS_PARTE_2` |
| warning at WhatsApp — the screen for a new installation | [`tests/e2e/notice-of-case-in-whatsapp.spec.ts`](../../tests/e2e/notice-of-case-in-whatsapp.spec.ts) | `SPECS_PARTE_2` |
| notice on WhatsApp — the actual sending | [`tests/e2e/notice-of-case-arrives-in-whatsapp.spec.ts`](../../tests/e2e/notice-of-case-arrives-in-whatsapp.spec.ts) | `FORA_DO_CI`, with the reason written in the workflow |
| the transition to human arrives with context | [`tests/e2e/passagem-com-contexto.spec.ts`](../../tests/e2e/passagem-com-contexto.spec.ts) | `SPECS_PARTE_3` |

---

## 1. Talk to the AI that opened the case

| image | what it shows |
|---|---|
| [`evidence/live-cases/chat/10-open-case.png`](evidence/live-cases/chat/10-open-case.png) | the case opened by a `manager`: what the customer needs, why the AI crashed, the decisions and the "Chat about the case" panel — with the **persona warning** ("The AI that opened this case is no longer live... the person responding is the organization's default assistant") |
| [`evidence/live-cases/chat/20-question-typed.png`](evidence/live-cases/chat/20-question-typed.png) | the team's question on the field, before sending |
| [`evidence/live-cases/chat/30-ai-reply.png`](evidence/live-cases/chat/30-ai-reply.png) | **the test**: question and answer with author ("Team question" / the name of the AI) and time, without touching the customer's conversation |
| [`evidence/live-cases/chat/40-phone.png`](evidence/live-cases/chat/40-phone.png) | the same screen at 390px wide — measurement: **zero** horizontal scrolling |
| [`evidence/live-cases/chat/50-colleague-ve-to-question.png`](evidence/live-cases/chat/50-colleague-ve-to-question.png) | **sharing**: another person on the team (`agent`) opens the same case and sees the question of who arrived first |
| [`evidence/live-cases/chat/60-agent-without-visibility.png`](evidence/live-cases/chat/60-agent-without-visibility.png) | with the organization at `visibility_mode='own'`, the `agent` who does not own the conversation sees **"No cases open"** |
| [`evidence/live-cases/chat/61-link-direct-not-delivery.png`](evidence/live-cases/chat/61-link-direct-not-delivery.png) | and the direct link to the case **also doesn't deliver** — the hiding queue and the opening detail would be the back door of RLS |
| [`evidence/live-cases/chat/70-contact-anonimizado.png`](evidence/live-cases/chat/70-contact-anonimizado.png) | anonymized contact: the field disappears and the sentence that **explains the reason** enters |

Measured by tool in this journey (1440×1000 window): "Ask" button visible
(`offsetParent` not null), source `Atkinson Hyperlegible` (the product one, not the system one),
background with resolved color, panel inside the window, horizontal scrolling **0** at 1440px and
390px. The panel does not contain `case_chat`, `purpose`, `llm_call`, `undefined`, `null` or
`error_code`.

**What these images DO NOT prove:** the "AI keyless" state — the stuntman
`INTERNAL_AGENT_RUN_STUB` injects a key, so `ia_configurada` is always true under
him. That branch is guarded by `tests/unit/`.

### The three old images, which remain as a record and not as proof

[`evidence/live-cases/chat/01-entered.png`](evidence/live-cases/chat/01-entered.png) shows blank login screen (the name promises otherwise);
[`evidence/live-cases/chat/03-case-details.png`](evidence/live-cases/chat/03-case-details.png) shows the loading Contacts screen, not any case details;
[`evidence/live-cases/chat/02-cases-list.png`](evidence/live-cases/chat/02-cases-list.png) is the only one of the three that shows what the name says. The complete trial
is at `docs/testing/user-journey-map.md`. The remaining captures from the first attempt —
[`evidence/live-cases/chat/10-list.png`](evidence/live-cases/chat/10-list.png), [`evidence/live-cases/chat/20-login-result.png`](evidence/live-cases/chat/20-login-result.png), [`evidence/live-cases/chat/30-cases.png`](evidence/live-cases/chat/30-cases.png),
[`evidence/live-cases/chat/31-open-case.png`](evidence/live-cases/chat/31-open-case.png), [`evidence/live-cases/chat/32-question-typed.png`](evidence/live-cases/chat/32-question-typed.png), [`evidence/live-cases/chat/33-reply.png`](evidence/live-cases/chat/33-reply.png) and
[`evidence/live-cases/chat/40-chat-with-reply.png`](evidence/live-cases/chat/40-chat-with-reply.png) — are from manual exploration that preceded the spec.
Capture `evidence/live-cases/chat/20-login-result.png` stores an ENVIRONMENT finding: "Incorrect email or password" with the
correct password, because the bench's authentication service returned 500 due to timeout on the
database and the product translates this to invalid credential. That's why the login helper
specs tries four times.

---

## 2. The warning on WhatsApp

### 2a. The screen that a NEW installation encounters (runs in CI)

| image | what it shows |
|---|---|
| [`evidence/live-cases/notice/10-manager-not-enters.png`](evidence/live-cases/notice/10-manager-not-enters.png) | a `manager` opens the address and gets **403** — the screen chooses a connected number and sends customer data to a cell phone |
| [`evidence/live-cases/notice/20-notice-screen.png`](evidence/live-cases/notice/20-notice-screen.png) | the screen opened by `admin` (with two-step verification), with the alert **"This system does not yet have an internet address"** BEFORE the form |
| [`evidence/live-cases/notice/30-configured-but-rejected.png`](evidence/live-cases/notice/30-configured-but-rejected.png) | number and connection saved, and the switch remains **stuck** — the product refuses to turn on a warning whose link would not open anything |
| [`evidence/live-cases/notice/40-test-rejected-with-reason.png`](evidence/live-cases/notice/40-test-rejected-with-reason.png) | "send test notice" **refusal saying what's missing and who can fix it**, not "it didn't work" |
| [`evidence/live-cases/notice/50-phone.png`](evidence/live-cases/notice/50-phone.png) | the same screen at 390px — horizontal scrolling **0** |
| [`evidence/live-cases/notice/60-delivery-rejected-in-screen.png`](evidence/live-cases/notice/60-delivery-rejected-in-screen.png) | **the honest refusal end to end**: with a real open case and the drain turned, the delivery becomes line `falhou / sem_endereco_publico` and the list on the screen explains why |

Two more from the exploration that preceded the spec: [`evidence/live-cases/notice/40-screen-as-manager.png`](evidence/live-cases/notice/40-screen-as-manager.png) and
[`evidence/live-cases/notice/50-notice-screen.png`](evidence/live-cases/notice/50-notice-screen.png).

Measured by tool: the alert block comes BEFORE the form in the DOM thread
(`compareDocumentPosition`), the "Save" button is reachable, with the product source and
inside the window, and the visible text does not contain `config_aviso_de_caso`,
`channel_session_id`, `sem_endereco_publico`, `waha` nor `http://`.

### 2b. Real sending, with an HTTP receiver instead of WhatsApp

This is the `FORA_DO_CI` spec: it needs a public `NEXT_PUBLIC_APP_URL`, and the
CI's `.env.e2e` points to `localhost` by construction. Round on this bench with
`NEXT_PUBLIC_APP_URL=https://crm.bancada-casos-vivos.example.com` and an HTTP server
true on the port that `.env.e2e` declares as transport.

| image | what it shows |
|---|---|
| [`evidence/live-cases/notice/70-configured-and-enabled.png`](evidence/live-cases/notice/70-configured-and-enabled.png) | with a public address, the blocking alert disappears and the switch **unlocks** |
| [`evidence/live-cases/notice/71-test-sent.png`](evidence/live-cases/notice/71-test-sent.png) | "Test notice sent" — and the receiver logged **a** `POST /api/sendText` |
| [`evidence/live-cases/notice/72-delivery-sent.png`](evidence/live-cases/notice/72-delivery-sent.png) | the "Latest sent notices" list with the status **sent** |
| [`evidence/live-cases/notice/73-row-of-time-of-case.png`](evidence/live-cases/notice/73-row-of-time-of-case.png) | in the case timeline, **"We notified support at WhatsApp"** — whoever opens the case knows that the team has already been notified |

**The text that actually came out** is in
[`evidence/live-cases/notice/notice-that-exited.txt`](evidence/live-cases/notice/notice-that-exited.txt), recorded by the spec itself from the body
that arrived at the receiver:

```
🔔 DeskcommCRM: novo caso esperando você

Tipo: Outro
Assunto: Desconto fora da alçada lote mejiut
Cliente: Escalação
O que o cliente precisa: Cliente de 200 unidades pedindo 20% de desconto.
Por que a IA travou: a política do agente vai até 10%

Abrir: https://crm.bancada-casos-vivos.example.com/app/ai/cases?caso=37cdf572-…

Responder aqui não chega ao cliente — abra o link para responder.
```

Assertions about this body: **has** the subject, the **first** name of the client and the link of the
case; **doesn't have** the last name, **doesn't have** the customer's phone number (`+5531977776666` or
`977776666`) and **there are** no excerpts of conversation; ends with the line that prevents the team from
respond to the void. The transport key goes in the **header**, never in the URL. Drain from
new twice keeps **one** sending (idempotence).

---

## 3. The transition to human arrives with context

| image | what it shows |
|---|---|
| [`evidence/live-cases/handoff/10-card-in-conversation.png`](evidence/live-cases/handoff/10-card-in-conversation.png) | the card **"Why the AI gave it to you"** inside the thread: reason in Portuguese, "The customer wants", "The AI has already tried" (numbered, with the outcome) and "Last words from the customer" in quotation marks |
| [`evidence/live-cases/handoff/20-card-in-phone.png`](evidence/live-cases/handoff/20-card-in-phone.png) | the same card at 390px, entire and without side scrolling |
| [`evidence/live-cases/handoff/30-notification-center-points-to-for-to-conversation.png`](evidence/live-cases/handoff/30-notification-center-points-to-for-to-conversation.png) | the Central with "The assistant passed a service to a human" and the gesture **"Open conversation"** pointing to that conversation |
| [`evidence/live-cases/handoff/40-card-recognized.png`](evidence/live-cases/handoff/40-card-recognized.png) | after "Assume and respond": the card stops inviting and starts saying **who assumed** |
| [`evidence/live-cases/handoff/50-notification-center-without-the-notice.png`](evidence/live-cases/handoff/50-notification-center-without-the-notice.png) | and the warning came out of the Central offices **alone** — proof of the trigger, no one pressed "resolve" |

Measured by tool: card height > 40px (a 0px card is mounted and
invisible), fits in the window, the conversation does not scroll to the side at 1440px or 390px, and the
"Own and Respond" invitation is **inside the window** — see the find below. The card does not
contains `requested_human`, `suspected_optout`, `ferramenta_do_modelo` nor `motivo_codigo`.

**The finding that only measurement could take.** The first round measured the "Assume and respond" button
at **y=1008 in a 720px window** — mounted, clickable by program and **below the fold
wire**. Cause: `ChatThread` decided "opening has already finished" by the page counter of the
MESSAGE consultation, and the card arrives from its own consultation, after the first painting
— in a conversation without messages (normally after a passage) the guard "the user is
reading the history" took effect on someone who hadn't happened anything, and the thread never
went down to the card. Fixed the cause at `components/inbox/ChatThread.tsx`, and the measurement
of the button against the window is the ratchet that prevents it from turning.

**What this spec does NOT prove:** the path the model itself decides to go through (the tool
`request_human_handoff`) and the passage through `suspected_optout` — the only one that cannot offer
"Own and respond". Both are saved by `tests/unit/cartao-da-passagem.test.ts`
about the pure function that JSX consumes.
