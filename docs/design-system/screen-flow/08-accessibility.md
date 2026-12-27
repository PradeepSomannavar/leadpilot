---
title: Accessibility
parent: README.md
fonte: WCAG 2.1 AA + design-system base + Sub-PRD 04 §4.3
version: 0.1
date: 2026-04-28
---

# 08 — Accessibility

> Minimum AA commitment. Attendant spends 8h+/day on the product: keyboard-first is a productivity requirement, not an inclusion bonus. Reduce-motion respected in all animation.

## 1. Canonical keyboard shortcuts

### 1.1 Globals (on any screen `/app/*`)

| Shortcut | Action |
|---|---|
| `Cmd/Ctrl + K` | Global search (contacts, leads, conversations) |
| `?` | Show shortcuts cheatsheet (modal) |
| `g` then `i` | Go to `/app/inbox` |
| `g` then `p` | Go to Pipeline (last visited) |
| `g` then `c` | Go to `/app/contacts` |
| `g` then `s` | Go to `/app/settings` |
| `Esc` | Closes outermost modal/dialog/drawer |

### 1.2 Inbox (`/app/inbox`)

| Shortcut | Action |
|---|---|
| `j` | Conversation below the list |
| `k` | Conversation up the list |
| `Enter` | Open focused conversation |
| `r` | Focus composer to respond |
| `e` | Resolve current conversation |
| `a` | Claim ("I care") |
| `m` | Mark as unread |
| `Cmd/Ctrl + Enter` | Send message (in composer) |
| `/` | Open quick replies menu |
| `n` | New internal note |

### 1.3 Kanban (`/app/pipelines/[id]`)

| Shortcut | Action |
|---|---|
| `j/k` | Next/previous card in current column |
| `h/l` | Previous/next column |
| `Enter` | Open focused card |
| `Space` | Starts "move mode": arrows move between stages, Enter confirms |
| `Cmd/Ctrl + A` | Selects all visible (bulk mode) |
| `Esc` | Exit bulk mode |

### 1.4 Composer

| Shortcut | Action |
|---|---|
| `Cmd/Ctrl + Enter` | Send |
| `Cmd/Ctrl + V` | Paste image (clipboard image support) |
| `Tab` | Exit composer (access toolbar) |
| `:emoji:` | Auto-complete emoji |

Finalized shortcuts granted for Spec Sub-PRD 04 §9; The list above is an initial proposal.

## 2. Keyboard navigation (Tab order)

Every authenticated screen must be **entirely** navigable with `Tab` / `Shift+Tab` / `Enter` / `Esc` / arrows:

1. **Skip link** (`Pular pra conteúdo principal`) — first focusable element in each layout
2. **Header**: logo, global search, notifications bell, profile menu
3. **Sidebar**: items in reading order
4. **Main content**: visual reading order
5. **Modals**: focus trapped inside the modal; `Esc` close; focus returns to the element that opened

### Focus visible
- Ring `ring-2 ring-sage-500 ring-offset-2 ring-offset-background` on every focusable element
- Never remove outline with `outline:none` without visible replacement
- `focus-visible:` (not `focus:`) to avoid mouse ring

## 3. ARIA roles & labels

### 3.1 Critical custom components

| Component | Scroll | Labels |
|---|---|---|
| `<ConversationList>` | `listbox` (or `list` + `listitem`) | `aria-label="Lista de conversas"`, items with `aria-selected` |
| `<KanbanBoard>` | `region` | `aria-label="Quadro {pipeline.name}"` |
| `<KanbanColumn>` | `list` | `aria-label="Estágio {stage.name} com {count} cards"` |
| `<KanbanCard>` | `listitem` or `button` | `aria-label="{lead.title}, valor {value}, {tags}"` |
| `<MessageBubble>` | `article` | `aria-label="Mensagem {role} em {time}"` |
| `<HandoffBanner>` | `alert` | `aria-live="assertive"` — attendant needs to know now |
| `<NotificationBell>` | `button` | `aria-label="Notificações ({count} novas)"`, `aria-expanded` |
| `<PresenceDot>` | `status` | `aria-label="{name} está {online/busy/offline}"` |
| `<ComposerBar textarea>` | `textbox` | `aria-label="Compor mensagem"`, `aria-multiline="true"` |
| `<MFAInput>` | `group` of 6 inputs | `aria-label="Código TOTP de 6 dígitos"` |
| `<KanbanCard dragging>` | keeps role `button` | `aria-grabbed="true"` (deprecated but still read by NVDA) + `aria-describedby` with instructions |

### 3.2 Live regions

- `<ToastViewport>`: `role="region"`, `aria-live="polite"` (default toasts) or `aria-live="assertive"` for critical errors
- Banner "Reconnecting…": `role="alert"`, `aria-live="polite"`
- Notification of new message: `aria-live="polite"` so as not to interrupt reading
- Handoff alert: `aria-live="assertive"` (attendant needs to stop what he is doing)

### 3.3 Forms

- Every `<input>`/`<textarea>` has `<label>` associated with it (not placeholder-only)
- Validation errors: `aria-invalid="true"` + `aria-describedby="{id}-error"`
- Required fields marked visually AND with `aria-required="true"`
- Loading buttons: `aria-busy="true"` during request

## 4. Contrast

The sage/zinc palette of the base design-system already confirms AA. Specific validations:

| Combination | Reason | OK? |
|---|---|---|
| Main text (`zinc-900`) about `background` (`zinc-50`) | 16:1 | ✅ AAA |
| Secondary text (`zinc-600`) about `background` | 7:1 | ✅ AAA |
| Text on sage button (`white` about `sage-600`) | 5.2:1 | ✅ AA |
| Low sentiment (white text on red) | need ≥4.5:1 | confirm in Spec |
| Disabled States | 3:1 minimum (UI components) | confirm |

**Never use color as the only signal**: status `failed` has icon `WarningCircle` + text + color; status `online` has dot + text + color.

## 5. Reduce-motion

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Specific applications:
- **Skeletons**: static (without `animate-pulse`)
- **Toasts**: appear without slide
- **Drag-drop**: instant movements (without ease)
- **Auto-scroll** in thread: direct jump, without smooth
- **Realtime banner**: no rotating icon (static or simple icon)

## 6. Screen reader announcements

### 6.1 Critical events to be announced

| Event | Live region | Text |
|---|---|---|
| New inbound message | polite | "New message from {name}: {preview 80 chars}" |
| Handoff triggered | assertive | "Bot escalated to human. Reason: {trigger_reason}" |
| Conversation attributed to me | polite | "You took over the conversation with {name}" |
| Message sent | (do not announce — visual already shows) | — |
| Message failed to send | assertive | "Failed to send — tap to resend" |
| LGPD request received | polite | "New order LGPD from {name}, deadline T+7" |
| WAHA session crashed | assertive | "Session WhatsApp {phone} disconnected" |
| Drag-drop conflict | polite | "Card changed while dragging — updated" |
| Realtime reconnecting | polite | "Reconnecting to server" |

### 6.2 Reading order in open inbox

1. Conversation selected from the list (announced when it changes)
2. Thread header (name + presence + actions)
3. Last message visible in the thread
4. Composer with label "Compose message"
5. Side panel: contact name + current lead

## 7. Focus management

### 7.1 Modals
- Focus goes to the 1st focusable element when opening
- Foco gets trapped (Tab cycles inside)
- `Esc` closes; focus returns to the element that fired

### 7.2 Navigation between routes
- Focus goes to `<h1>` of the new page (programmatically, `tabIndex={-1}`)
- Skip link always available

### 7.3 New content notifications
- **Don't** move focus automatically when new message arrives
- Advertise via live region
- Attendant decides when to go there

### 7.4 Forms with error
- Foco moves to 1st field with error when submit failure
- Error messages linked via `aria-describedby`

## 8. Mandatory tests

### 8.1 Manual
- Browse complete inbox with keyboard only (login → claim → reply → resolve)
- Navigate Kanban with arrows + Space (move mode)
- Open modal → close with Esc → focus returns correctly

### 8.2 Screen reader
- VoiceOver (Safari macOS) — mandatory checklist before release P0
- NVDA (Firefox Windows) — Phase 1.5

### 8.3 Automated
- `axe-core` integrated in E2E tests (CI blocks merge if critical found)
- `eslint-plugin-jsx-a11y` no lint (CI)

## 9. Internationalization (future consideration)

PT-BR unique in MVP. But:
- Strings always via lookup, never hardcoded in JSX
- `<html lang="pt-BR">` no layout root
- Datas via `Intl.DateTimeFormat('pt-BR')`
- Moeda via `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })`
- Allows ES/EN to enter without refactoring (Post-MVP phase)

## 10. Specific inputs

- **CPF**: input with mask `000.000.000-00`, check digit validation, `inputMode="numeric"`
- **E.164 telephone**: input with default country code `+55`, visual mask `(11) 99999-9999`
- **Data**: native `<input type="date">` em desktop; bottom sheet picker em mobile
- **Money (cents)**: input formatado, armazenado em cents

## 11. Checklist per release

Before marking P0 as ready, validate on each screen:
- [ ] Tab order faz sentido visual
- [ ] Focus visible on every focusable element
- [ ] Atalhos documentados funcionam
- [ ] Screen reader announces critical changes
- [ ] Reduce-motion respeitado
- [ ] Contraste AA validado
- [ ] Modal trap-focus + Esc
- [ ] Forms with `<label>` + accessible error
- [ ] Images with descriptive `alt` (media in messages: alt = filename + type)
- [ ] ax-core passes without `critical` or `serious`
