# Spec 21 — Personal contact: hide and unusable

> Doctrine: [`sistema-vivo.md`](../doctrine/sistema-vivo.md) (invariants 3, 4 and 7: visible log, nothing off the radar, every loop closes).
>
> Base measurement: direct reading of the aforementioned files, on 10/03/2026.
> Blind review of v2: 14 points confirmed, 5 addresses corrected (see footer). Owner's rule: personal contact is never responded to within the CRM.

---

## 1. The problem is just ONE

Anyone who uses the same number for sales and for life — family, supplier, friend — delivers both worlds to the same operation. The AI takes over conversations that were about people, the inbox mixes work with life, and the pipeline gains cards that were never opportunities. Polluted inbox, nosy AI, and dirty pipeline are **symptoms of this**, not separate problems.

### Measured in code

| fact | where |
|---|---|
| personal brand **does not exist** in any contact | list select (`app/api/v1/contacts/_handler.ts`) lists columns without any personal tags |
| inbox lists by organization and doesn't know how to hide anyone | `app/api/v1/conversations/_handler.ts` sets `organization_id`; the unread filter is `unread_count_for_assignee` |
| house search by name, phone number and preview, via contact ids | `app/api/v1/conversations/_handler.ts` (safe term, `ilike`, id ceiling) |
| the count **ignores the search for purpose** | `app/api/v1/conversations/counts/route.ts` (repeating the search there would create a second ruler that diverges) |
| the board lists the least archived businesses in the pipeline | `app/api/v1/pipelines/[id]/board/route.ts` (reading of `crm_leads` by `pipeline_id`) |
| the AI already knows how to refuse blocked, human-forced and silenced — people it doesn't know | function `checkGuards` in `workers/ai-response-worker.ts` (skips `is_blocked` and `force_human`; skips post-handoff silence) |
| input path writes block BEFORE lead, in that order on purpose | function `aplicarEfeitosPosEntrada` in `lib/channels/pos-entrada.ts` (inverting turns the person who asked to leave into an opportunity) |
| RAG only ingests resolved and marked conversations, anonymized and leak protected | `lib/ai/rag/ingest/conversations.ts` (filter `usable_for_rag` + `resolved`, anonymization, isolation by organization) |
| lead context reads lock directly from source, no cache | `lib/agent-engine/edge/crm/get-lead-context.ts` |
| sensitive writing in contact already requires manager | `app/api/v1/contacts/merge/route.ts` uses `requireRole("manager")` |
| seal reads from column, never from tag | `components/contacts/ContactsTable.tsx` (tag `cliente` is removable by hand and by PATCH, so seal by tag would lie) |

---

## 2. Closed decisions

> Decided by the owner of the facility on 10/03/2026. It won't reopen without it.

| # | decision | consequence |
|---|---|---|
| **1** | **only manager and owner mark and unmark** | in the code: `requireRole("manager")` (the rank covers manager and admin; attendant does not hide conversations from the operation) |
| **2** | **the open business disappears from view but remains behind, and returns when unmarked** | hiding is not deleting: the board stops listing, the line remains in the bank, unmark relist |
| **3** | **personal contact is unusable: no sending via CRM, nor manual** | the veto follows the blocking pattern that `sendMessageHandler` in `app/api/v1/messages/_handler.ts` already applies to `is_blocked`, but in its own column and events (see §3.1 and §3.6): `is_blocked` continues to mean only unsubscribe/STOP |

---

## 3. The contract

### 3.1 Where the brand is

- Table `contacts`, new boolean column with prefix `is_`, in the pattern of `is_blocked` and `is_anonymized`. It's a new column on purpose: reusing `is_blocked` would mix unsubscribes with personnel in the audit and rules.
- Default value off. House triple: new file at `supabase/migrations/` with line `-- manifest:` in the header, idempotent appendix at `supabase/baseline.sql`; `MANIFEST.md` is historical and does not receive a line.

### 3.2 Mark and unmark

- Just manager and owner (`requireRole("manager")`). Tag records who tagged and when; unmarking records who unmarked and when.
- Marking cancels follow-up of pending flow (same behavior as blocking: complete stop, including dormant).
- Marking cancels pending individual returns. Today, single returns are only vetoed at the time of submission; for staff, the spec decides: cancel when booking, so as not to leave any rubbish pending.
- Marking removes the contact from the campaign with exit effect (marks exit without removing the line, as the exit request does).
- Native prospecting candidate who becomes personal becomes skipped (prospecting does not have a blocking state; skipped is the state that says no more calls).
- The tag is on the contact and applies to WhatsApp, Instagram and Facebook together: a contact has N conversations, one per session (`fn_upsert_wa_conversation`, one line per organization + contact + session). The sending robots already read the contact with each sending, so the veto applies to the three unbranded channels per conversation.

### 3.3 Shipping: all refused

- Every shipping route rejects marked contact, manually or automatically, at the same point where `sendMessageHandler` already refuses blocked.
- No exception for manager. Manager marks and unmarks, but does not send it to marked.
- Standard error of sending refused, without leaking contact data.

### 3.4 Answer: guard, but hide — and generate nothing

- The staff response comes in via normal ingest (contact and conversation recorded, unread stamp updated by the message marking SQL function).
- Once recorded, it disappears from everything: inbox, pipeline, search, counters, reports, AI search base and agent context.
- **Does not create business**: new marked message does not open business in the pipeline (open continues behind and returns when unmarked, decision 2).
- **Does not call the AI**: no work is queued and no shift runs to scheduled.
- Each path that reacts to the new message ignores people:
  - browser alert (`useInboundMessageAlerts` → `entregarAviso` on `lib/notifications/deliver.ts` → `emitNotification` on `lib/notifications/emit.ts` + `playSound` on `lib/notifications/sounds.ts`);
  - inbox in real time (`useConversationsRealtime` on `hooks/inbox/useConversationsRealtime.ts` + `useMessagesRealtime` on `hooks/inbox/useMessagesRealtime.ts`, via `useRealtimeChannel`): invalidation arrives, but the filtered list shows nothing;
  - push on cell phone (`webPushInboundHandler` → `montarPayloadDeInbound` on `lib/notifications/push_payload.ts` → `enviarPushDaOrg` on `lib/notifications/web_push.ts`);
  - follow-up hot (`aplicarEfeitosPosEntrada` → `acelerarPipelineDeEventos` → `followupReactivityHandler` on `lib/followup/reactivity.handler.ts` / `applyReactivityEvent` on `lib/followup/reactivity.ts` / `aplicarTextoNosFollowups` on `lib/followup/aplicar-inbound.ts`) and warm (`aplicarRespostasQueChegaram` on `lib/relogio/executar.ts`);
  - campanha (`campanhaRespostaHandler` → `aplicarRespostaNaCampanha`: staff response does not stamp anything);
  - Jev (`processSentiment` → `medirClima` in `lib/ai/decisao/clima.ts` → `observarPedidos`/`avisarAEquipe` in `lib/ai/decisao/pedidos.ts` → `aiHandoffFromSentimentHandler` in `workers/ai-handoff-from-sentiment.handler.ts`): staff does not enter the path and does not create a review item;
  - external webhook (`automationRulesHandler` → `executeCallWebhook`: personnel event does not match rule);
  - distribution (`runRoutingWorker`/`decideRouting`: staff conversation does not distribute);
  - metrics (`taxasDaCampanha`, counts, SQL tagging function, platform usage): personal does not add up.
  - external tools (`lib/mcp/tools/`: reading excludes personnel; writing refuses personnel): the external assistant does not read or write to personnel.
  - call (`workers/voice-agent`): staff call receives the same treatment as blocked — see finding and rule below.
- Counter in tab title does not exist (no `document.title` written in `app/`, `hooks/`, `components/` or `lib/`), so there is nothing to hide there.
- Everything only appears again when you deselect it, with the entire history.

### 3.5 Connection: same treatment as blocked

- Finding measured on 10/03/2026 (`workers/voice-agent/index.ts`, function `handleStasisStart`): today the blocked contact is NOT refused the call. The path resolves the contact (`resolveOrCreateCallerContact` to `lib/voip/resolve-caller.ts`, which does not read `is_blocked`), writes the line to `voice_calls`, rejects only the deal (`garantirLeadDaConversa` refuses blocked) and continues: returns control to the dialplan (`continueDialplan`) and the voice AI responds via the default agent. It is also a blocking defect, registered here.
- Spec rule: personal AND blocked are declined at the same point, before AI and before touching. When identifying the call contact, whether blocked or personal: records the call (hidden, like the message), hangs up (`hangupChannel`), no AI, no business, no ringing to attendant, no alert.
- The recorded call disappears from the voice history and only returns when undialing (personal) or unblocking (blocked).

### 3.6 Registration: audit and timeline

- Audit by issuer `audit` (`lib/audit/index.ts`), list `AUDIT_ACTIONS` (`lib/audit/actions.ts`; rule: adds at the end, never renames).
- New events at the end of the list, in the pattern of `contact.blocked` (issued in post-entry) and `contact.unblocked` (issued in the unlock route): one to mark, another to unmark, with who did it and when. These are new events on purpose, so as not to mix with unsubscribes.
- Who scored and when is only in the audit + timeline, without an extra column in the contact.
- Timeline by function `emitLeadActivity` (`lib/leads/activity-emitter.ts`): organization, contact, type, actor and reason without personal data.

### 3.7 Screen and ongoing service (decided by owner on 10/03/2026)

- Mark/unmark button in the conversation header and on the contact file; "Personal" filter in the Contacts list. A button on an existing screen does not create a new screen and does not require a port in the menu.
- When dialing, the conversation closes and leaves the attendant, with nothing hanging.

---

## 4. Acceptance criteria

1. Mark a contact with an active conversation and read the list: the conversation is not there. Sabotage: remove the filter from the list — the test breaks.
2. With the conversation marked, search by name, telephone number and preview: zero results. Sabotage: filter only the preview and let the ids pass — the test reports it.
3. Marks pending unreads and reads the count: the number falls exactly into the unreads of that contact. Sabotage: keep adding — the badge diverges from the list.
4. With an open deal, mark: the board does not list it, the line remains at the bank; new message: no business is born. Sabotage: erase the line instead of hiding it — the return comes empty and accuses.
5. Mark and open Contacts: "Personal" badge visible; edit the labels: the seal stays. Sabotage: read the label seal — disappears when editing and accuses.
6. Send inbound to marked: no work queued, no response, no business; no alerts, pushes, follow-ups, campaign stamps, Jev analytics, webhooks or redistributions. Sabotage by path: turn each effect back on — the test for that effect charges.
7. Try to send to marked (any paper): declined. Sabotage: release to manager — the test indicates.
8. Marking cancels pending flow and return, removes the campaign with exit and skips prospecting candidate. Sabotage: canceling only the flow — the feedback triggers later and accuses.
9. Audit stores the two new events and the timeline stores the record. Sabotage: reuse blocking events — name test accuses.
10. Filter personal, uncheck: conversation back in inbox and business back on the board, old messages all there. Sabotage: clear message when marking — the return comes empty and accuses.
11. Personal contact calls: the AI does not answer, no one receives the call, no business is created, the call is registered. Sabotage: letting the AI respond — the test indicates.

---

## 5. Out of scope

- Read your cell phone or import your calendar. Manually mark, one by one, by manager or owner.
- Delete anything. Mark hide; everything remains in the bank.
- Block on WhatsApp or change STOP. Unsubscription remains separate, with its own meaning.
- Anonymization LGPD. `is_anonymized` and privacy work continue as is.
- Automatic rule to guess who is personal. Only people score.
- New permission. The ceiling is manager/owner via existing rank.

---

## 6. What v4 changes (03/10/2026, second round of review)

New rule from the owner: marked contact is unusable (no sending, no manual). 6 more points:

1. **External tools (MCP) are included in the rule.** Measured in `lib/mcp/tools/`: `crmSearchContacts` and `crmGetContact` (`contacts.ts`), `crmListConversations`, `crmGetConversation` and `crmGetConversationHistory` (`conversations.ts`), `crmListLeads`, `crmGetLead`, `crmCreateLead`, `crmUpdateLead`, `crmMoveLeadStage` and `crmRetomarLead` (`leads.ts`), `crmSendWhatsappMessage` (`messages.ts`) and `crmStartConversationAndSend` (`start-conversation.ts`, opens or reopens 1:1 by the same route helper). Decision: reading (list, search, record, history) excludes personnel; writing (create lead, move, send, open conversation) personal refusal. Without this, the external assistant reads and writes to staff, bypassing decision 3.
2. **Call is included in the rule.** Overridden by §3.5: personnel or blocked call is refused at the same point, before the AI and before ringing.
3. **Contract cites the two main effects.** "Does not create business" and "does not call AI" are now in the contract (§3.4), not just in the acceptance.
4. **Criterion 3 corrected.** Previously it said "count the same as before" — wrong: when marked, staff's unread items are removed from the account and the number drops. Correct text: mark and the count drops exactly to the unread numbers for that contact.
5. **Screen (question to owner, point 5).** Proposal: select/uncheck button within the conversation (inbox header) and on the contact file; "Personal" filter in the Contacts list. Button on existing screen does not create a new screen and does not require a port in the menu (`lib/navigation/registry.ts`).
6. **Whoever is answering the phone (ask the owner, point 6).** Proposal: when making an appointment, the conversation ends and the attendant leaves, with nothing hanging.

Detalhe: who scored and when is only in the audit + timeline, without an extra column in the contact (less column, same test).
