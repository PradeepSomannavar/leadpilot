---
title: Empty States & Errors — Catalog
parent: README.md
fonte: Sub-PRDs + UX research
version: 0.1
date: 2026-04-28
---

# 06 — Empty States & Errors

> Standardized catalog in PT-BR. Every screen with state `empty | error | no-permission | loading-failed` must use one of these compositions. Phosphor Icons icons (consistency with base design-system).

## Principles

1. **Always say why**: Never "Error" without actionable reason.
2. **Always offer action**: primary + secondary when possible.
3. **Direct tone, not childish**: "No conversations" > "Oops! No conversations here :)".
4. **Request ID em erros server**: facilita suporte (Sub-PRD 01 §3.8).
5. **Reduce-motion respected**: no animated illustrations for those who opted.

## Format of each entry

`Tela / contexto` · **Phosphor Icon** · **Headline** · **Sub-copy** · **Primary Action** · **Secondary Action**

---

## A. Empty states (estado vazio benigno)

### A1. Primeira conversa — `/app/inbox`
- Icon: `ChatCircleDots`
- Headline: **No conversation yet**
- Sub-copy: When a customer sends a message to WhatsApp, it appears here. Check if the number is connected.
- Primary: `Ver conexão WhatsApp` → `/app/integrations/whatsapp`
- Secondary: `Convidar atendentes` → `/app/team/invite`

### A2. Filter with no results — `/app/inbox?filter=unread`
- Icon: `MagnifyingGlass`
- Headline: **No unread messages**
- Sub-copy: You're up to date. Want to see all conversations?
- Primary: `Ver todas` → reset filter
- Secondary: —

### A3. Empty pipeline — `/app/pipelines/[id]`
- Icon: `Kanban`
- Headline: **No cards in this pipeline**
- Sub-copy: Orders arrive automatically when Nuvemshop confirms sales. You can also create manually.
- Primary: `Criar lead manual`
- Secondary: `Ver conexão Nuvemshop` → `/app/integrations/nuvemshop`

### A4. Coluna Kanban vazia (inline)
- Icon: `ArrowDown` light gray
- Headline: **Drag cards here**
- Sub-copy: —
- Without CTAs (decorative state).

### A5. Empty contact list — `/app/contacts`
- Icon: `Users`
- Headline: **No contact**
- Sub-copy: Contacts are automatically created when you receive messages or sync orders from Nuvemshop.
- Primary: `Criar contato manual`
- Secondary: `Sincronizar Nuvemshop` → `/app/integrations/nuvemshop/sync`

### A6. Audit log vazio — `/app/audit`
- Icon: `ListMagnifyingGlass`
- Headline: **No actions recorded in the period**
- Sub-copy: Tente expandir o intervalo de datas ou remover filtros.
- Primary: `Limpar filtros`
- Secondary: —

### A7. LGPD no orders — `/app/lgpd/requests`
- Icon: `ShieldCheck`
- Headline: **Nenhum pedido LGPD pendente**
- Sub-copy: Orders arrive via Nuvemshop or directly from the owner. You will have D+7 (export) or D+15 (anonymization) to respond.
- Primary: `Solicitar anonimização manual` → `/app/lgpd/redact`
- Secondary: `Ver framework LGPD` (doc link)

### A8. Merge queue vazia — `/app/contacts/merge-queue`
- Icon: `GitMerge`
- Headline: **Nothing to merge**
- Sub-copy: When the system finds potentially duplicate contacts, they appear here for you to decide.
- Without CTAs.

### A9. No sessions WhatsApp — `/app/integrations/whatsapp`
- Icon: `WhatsappLogo`
- Headline: **No number connected**
- Sub-copy: Connect a number WhatsApp to start receiving messages. We recommend unique number, not personal.
- Primary: `Conectar número` → `/app/integrations/whatsapp/new`
- Secondary: `Ler boas práticas anti-banimento` (doc link)

### A10. AI usage 0 — `/app/ai/usage`
- Icon: `Robot`
- Headline: **No use of AI this month**
- Sub-copy: The AI starts responding as soon as you connect a WhatsApp number and activate an agent.
- Primary: `Configurar agent` → `/app/ai/agents`
- Secondary: —

---

## B. Errors (system failure)

### B1. 404 — Page not found — `/_not-found`
- Icon: `Question`
- Headline: **We couldn't find this page**
- Sub-copy: The address may be wrong or the item may have been removed.
- Primary: `Voltar pra inbox` → `/app/inbox`
- Secondary: `Ir pra início` → `/`

### B2. 403 — No permission — `/403`
- Icon: `Lock`
- Headline: **You do not have access to this area**
- Sub-copy: Your current role (`{role}`) does not allow you to see this. Ask the tenant admin to grant access.
- Primary: `Voltar` → router.back()
- Secondary: `Ir pra inbox` → `/app/inbox`

### B3. 500 — Server error — `/_error`
- Icon: `Warning`
- Headline: **Something went wrong on our end**
- Sub-copy: We have already been notified. If it persists, send this code to support: **`{request_id}`**
- Primary: `Tentar novamente` → reload
- Secondary: `Voltar pra inbox` → `/app/inbox`

### B4. 503 — Service unavailable — `/503`
- Icon: `CloudSlash`
- Headline: **We are experiencing instability now**
- Sub-copy: Some dependencies are down. New messages may take a while to appear. Track status: status.deskcomm.com
- Primary: `Tentar novamente em 30s`
- Secondary: `Ver status` → external link

### B5. Network offline — PWA-like global banner
- Icon: `WifiSlash`
- Headline: **No internet**
- Sub-copy: Your changes will be sent when the connection returns.
- Persistent top-of-page banner until reconnected; no buttons.

### B6. Permission denied (contextual modal)
- Icon: `Lock`
- Headline: **Action not allowed**
- Sub-copy: Your role `{role}` cannot `{action}`. Ask the tenant admin.
- Primary: `Entendi`
- Secondary: —

### B7. Subscription expired (SaaS Phase)
- Icon: `CreditCard`
- Headline: **Subscription expired**
- Sub-copy: Reactivate the subscription to continue serving. Their conversations are preserved.
- Primary: `Atualizar pagamento` → `/app/settings/billing`
- Secondary: `Falar com suporte`

### B8. Realtime reconnecting — inline banner (Sub-PRD 04 §3.12)
- Icon: `ArrowsClockwise` (animated except reduce-motion)
- Headline: **Reconnecting…**
- Sub-copy: New messages will appear as soon as the connection returns.
- Yellow top-of-content banner, dismissible after reconnection (turns green "Reconnected" 3s).

### B9. WAHA session FAILED — banner in session
- Icon: `WhatsappLogo` gray + error badge
- Headline: **Session {phone} crashed**
- Sub-copy: WhatsApp Web has been disconnected on the phone. Re-pair to continue.
- Primary: `Reconectar QR` → `/app/integrations/whatsapp/[id]/qr`
- Secondary: `Ver runbook` (link)

### B10. Nuvemshop token_expired
- Icon: `Storefront` + warning
- Headline: **Connection to Nuvemshop has expired**
- Sub-copy: New orders are not being imported. Reconnect in 1 minute.
- Primary: `Reconectar` → `/app/integrations/nuvemshop/connect`
- Secondary: `Ignorar até amanhã`

### B11. AI budget exhausted
- Icon: `Robot` + warning
- Headline: **Monthly AI Budget Reached**
- Sub-copy: Bot is {throttle: responding only with economic model | off}. Increase the limit or wait for the 1st.
- Primary: `Aumentar limite` → `/app/ai/budget`
- Secondary: `Manter desligado`

### B12. LGPD request expired (D+7 overflowed)
- Icon: `Clock` red
- Headline: **SLA exceeded — D+{N}**
- Sub-copy: This request should have been answered on D+7. Escalate to super-admin immediately.
- Primary: `Aprovar agora`
- Secondary: `Notificar super-admin`

### B13. Idempotency conflict (shown in form)
- Icon: `Warning`
- Headline: **We have submitted this operation before**
- Sub-copy: Use different idempotency-key or reload the page.
- Primary: `Recarregar`
- Secondary: —

### B14. Rate limit exceeded
- Icon: `HourglassMedium`
- Headline: **Too many requests**
- Sub-copy: Please wait {retry_after}s and try again.
- Inline banner that counts down.

### B15. Drag-drop conflict (toast)
- Icon: `ArrowsClockwise`
- Headline: **Card changed while dragging**
- Sub-copy: We update the position. Try dragging again if necessary.
- Toast 5s, no action.

### B16. Send failed (bubble-level)
- Icon: `WarningCircle` in red inside the bubble
- Headline (inline): **Failed to send**
- Sub-copy (tooltip): {error_code} — tap to resend
- Primary: tap resend
- Secondary: long-press → "Delete" menu

---

## C. Special states (not empty or error)

### C1. Loading (skeleton)
- Default: skeleton blocks with `animate-pulse` (`prefers-reduced-motion: no-preference`); static to reduce-motion.
- Threshold to display: >300ms (avoids flash on fast network).

### C2. Optimistic UI failed (rollback)
- Toast 5s "We couldn't save — we undo the change"
- No button; just informative.

### C3. No-permission inline (field disabled)
- Tooltip: "Only {role+} can edit"
- Cursor `not-allowed`.

### C4. Anonymized contact opened
- Top purple banner: **Contact anonymized on {date}** — Personal data was removed at LGPD's request.
- Without CTAs (irreversible).

### C5. Blocked contact (STOP detected)
- Light red banner: **Customer requested STOP** — Automatic shipments are blocked. You can still respond manually.
- Primary: `Desbloquear` (manager+)

### C6. Manager mode supervisor
- Purple banner: **Supervisor Mode** — Composer disabled. Your views are being audited.
- Without CTAs.

### C7. Window 24h expired
- Amber banner in thread header: **Last message from customer {N}h ago** — Submissions outside the 24-hour window may violate WhatsApp policy.
- Primary: continues to allow sending (does not block)

---

## D. Tom de voz padronizado (PT-BR)

| Do not use | Use |
|---|---|
| "Oops! Something went wrong :(" | "Something went wrong on our side" |
| "You Can't Do This" | "Your current role doesn't allow it" |
| "Reload the page" | "Try again" |
| "Error 500" without context | "Something went wrong — code {request_id}" |
| Emojis in errors | Text + Phosphor icon |
| Frases passivas longas | Frases curtas, ativas |

## E. Accessibility of the states

- Empty/error have `role="status"` (screen reader ad)
- Reconnect banners have `role="alert"` + `aria-live="polite"`
- Toasts have `role="status"` or `role="alert"` depending on severity
- Focus moves to primary action when status becomes active
- Colors are never the only signal: icon + text + color
