# 08 — Voice and Tone

> **Source of truth:** this document. Every microcopy of the product must pass through here before going to production.

## Personality

DeskcommCRM's voice is **professional without being formal, direct without being dry, human without being casual**. The person reading is an attendant in the middle of 40 conversations — they need immediate clarity, not company.

The 4 canonical attributes:

- **Of course.** Short sentence, direct order, exact word. If a sentence needs to be re-read, it has failed.
- **Concise.** Each word carries weight. Button microcopy rarely exceeds 3 words; confirmation message rarely exceeds 2 sentences.
- **Confident.** No hedging ("maybe", "usually", "could be"). The system knows what happened and tells you what happened.
- **Calm.** No manufactured urgency, no celebration, no exclamation marks — except in destructive confirmation where caution matters.

## Language and grammar

- **PT-BR native Brazilian**, not translated. If the best expression is a structure specific to Portuguese, use; do not force literal English translation.
- **"You"**, always. Never "you" (regional), never "you" (the interface speaks to one person at a time), never formal third person ("the user must").
- **Avoid unnecessary anglicisms.** "user" yes, "user" no; "attendant" yes, "agent" only in technical contexts (logs, system settings). "flow" yes, "workflow" only in settings. "draft" yes, "draft" no in user visible UI.
- **Keep domain jargon when it is the correct term.** "SLA", "CTR", "conversion", "average ticket" — do not translate.

## Table of what YES x what NO

### Error messages

| ❌ No | ✅ Yes |
|--------|-------|
| "Oops! Something went wrong 😬" | "We were unable to complete this action. Please try again in a moment." |
| "Error 500 — Internal Server Error" | "We had a server problem. Your conversation was not lost." |
| "Save failed!" | "Unable to save. Check your connection." |
| "Access denied." | "You do not have permission for this action. Speak to the space admin." |

### Confirmations

| ❌ No | ✅ Yes |
|--------|-------|
| "Successfully saved! ✅" | "Saved." |
| "Conversation marked as resolved! 🎉" | "Conversation resolved." |
| "Awesome! Account created." | "Account created. You can now log in." |

### AI / automation

| ❌ No | ✅ Yes |
|--------|-------|
| "✨ Powered by AI" | "Service with AI. Response in up to 30 seconds." |
| "Smart suggestions" | "Automatic suggestions" |
| "Magically organized!" | "Organized by conversation context." |

### Destructive actions

| ❌ No | ✅ Yes |
|--------|-------|
| "Are you sure?? This action is IRREVERSIBLE!!!" | "Delete 3 conversations? This action cannot be undone." |
| "Careful! You will lose your data!" | "You are leaving this account. Your conversations continue in space." |

### Empty states

| ❌ No | ✅ Yes |
|--------|-------|
| "Nothing here yet 🌱" | "No conversations pending. When one arrives, it appears here." |
| "No results :(" | "No conversations found for 'order cancelled'. Try other terms or clear the filter." |
| "Empty list" | "You don't have open requests. Create one from a conversation." |

### Loading states

| ❌ No | ✅ Yes |
|--------|-------|
| "Carregando…" | "Carregando conversas." |
| "Please wait" | (skeleton without text, or) "Seeking." |
| "Hold on tight!" | "Sincronizando." |

## Microcopy patterns

### Empty states (3 partes)

1. **State** — what's happening now, no judgment.
2. **Cause** — why (optional if not obvious).
3. **Next step** — what to do now.

> "No pending conversations. All resolved so far — good! Create one manually or set up an input channel in **Settings > Channels**."

### Errors (3 partes)

1. **What happened** — in direct sentence.
2. **What does this mean** — implication for the user.
3. **Next step** — action to resolve or where to ask for help.

> "Failed to send the message. Your message was saved as a draft. Try resending in a few seconds or contact support if it persists."

### Destructive commit (with undo when possible)

> "You deleted 3 conversations. **Undo** (10s)"

Pattern: action in the past (“You deleted”), primary CTA in reversal verb (“Undo”), explicit countdown.

### Buttons

- 1–3 words. Verb in infinitive (`Salvar`, `Apagar`, `Marcar como resolvido`).
- Don't use "Click here" / "OK" / "Yes" / "No" — use the action verb (`Apagar` / `Cancelar`).
- In destructive commit, the button says **what will happen** (`Apagar`), not generic commit (`Confirmar`).

## Voice by context

### Technical error

Calm, without exclamation. Communicates that the system is aware of the problem.

> "The messaging server is unstable. We are investigating. Your conversations are saved; please try again in 1 minute."

### Destructive action

Careful, explicit about consequences, with confirmation of number when applicable.

> "Delete conversation with João Silva? The 12 messages will be removed from the space (but the customer remains in the CRM)."

### Sucesso

Sober. No exclamation, no emoji, no "🎉". The fact is the reward.

> "Conversation attributed to Maria. Notification sent."

### Onboarding / first-run

Welcoming but direct. It can be slightly warm, without being overly casual.

> "Welcome, Ana. Let's start by connecting your first service channel. It takes about 2 minutes."

### Notification (toast)

Single sentence, ≤ 60 characters ideal. Verb in the past.

> "Order #12.443 marked as shipped."

## Punctuation and symbols

- **Periods in complete sentences.** "Saved." (with a period) — communicates resolution.
- **Serial comma** (Oxford) is not standard in PT-BR; follow natural use.
- **Dashes** (—) are welcome to insert short context: "Request #12.443 — São Paulo".
- **Double quotation marks** ("…") in literal quotations, **single quotation marks** ('…') only in quotations within quotations.
- **Emoji**: never in error, success, or loading messages. Only accepted in educational or marketing product copy (not in the app).
- **Exclamation**: maximum 1 occurrence per view, and only in destructive confirmation ("Attention!") when care matters.

## Checklist before publishing microcopy

- [ ] Is it one sentence or at most two?
- [ ] Are verbs in the infinitive (buttons) or past tense (confirmation)?
- [ ] There's no "maybe", "oops", "oh", "gosh"?
- [ ] Report next step if empty/error?
- [ ] No emoji?
- [ ] No exclamation (except destructive)?
- [ ] Does it fit in 1 line in mobile viewport (≤ 64 chars)?
- [ ] Keep "you"? Isn't it "you" or "you"?
