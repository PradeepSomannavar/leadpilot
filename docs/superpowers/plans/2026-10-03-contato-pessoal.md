# Plan — Request 2: personal contact leaves the operation (entire spec 21)

> Source: `docs/specs/21-spec-conversa-pessoal-sai-da-operacao.md` (branch `spec/contato-pessoal-sai-da-operacao` @ `bc609979b`).
> Base measurement: direct reading of the mentioned files, on 10/03/2026, in the spec branch.
> Rule of this plan: every item mentions file + function + current section open now. §12 was closed on 10/03/2026 — nothing was left for later.
> Nothing here is product code — it's the map for whoever implements it.

## Stuck decisions (with justification)

| # | decision | why |
|---|---|---|
| D1 | New column: `contacts.is_personal boolean DEFAULT false NOT NULL` | Prefix `is_`, in the pattern of `is_blocked` (`supabase/baseline.sql:1367`) and `is_anonymized`. Reusing `is_blocked` would mix unsubscribe with personnel in the audit and rules (spec §3.1, already decided). |
| D2 | Who marked/when is ONLY in audit + timeline, without extra column | Already decided in spec §3.6 ("no extra column in contact"). Less column, same test. |
| D3 | Marking/unmarking requires `requireRole("manager")` (manager and owner), NOT `admin` | Spec decision 1. Measured and purposeful difference against unblocking: `POST .../unblock` requires `requireRole("admin")` (`app/api/v1/contacts/[id]/unblock/route.ts:61`) because undoing unsubscribe reopens the channel that the customer closed (right of the holder). Personnel is an operational decision, not LGPD — manager can. |
| D4 | New audit events, proposed names: `contact.marked_personal` and `contact.unmarked_personal` | Parallels to `contact.blocked` / `contact.unblocked` (issued in `lib/channels/pos-entrada.ts:268` and `unblock/route.ts:89`). Names locked by name test (criterion 9). |
| D5 | Timeline: 2 new types in the closed vocabulary, proposed names: `contact_marked_personal` / `contact_unmarked_personal` + labels in `ACTIVITY_LABELS` | `emitLeadActivity` (`lib/leads/activity-emitter.ts:111`) requires `type: ActivityType`; `ACTIVITY_LABELS` is `Record<ActivityType, string>` EXHAUSTIVE (`lib/leads/activity-vocabulary.ts:185`) — new type without label does not compile. Proposed labels: "Marked as personal" / "Unmarked as personal". |
| D6 | Timeline uses the open contact business; without an open business, skips the timeline in silence | `crm_lead_activities.lead_id` is NOT NULL (the merge documents this in `merge/route.ts:128-131`). Contact without business has nowhere to hang the line; audit continues to be valid as evidence. Fire-and-forget like the rest (`activity-emitter.ts:49-56`). |
| D7 | Campaign output uses status NEW `personal`, not `opted_out` | `fecharPorOptOut` (`lib/campanhas/resposta.ts:171-198`) scores `opted_out` and feeds the opt-out rate (`taxasDaCampanha`, `lib/campanhas/metricas.ts:73-82`). Reusing inflators “asked people to stop” who never asked. New status enters `STATUS_DO_DESTINATARIO` (`lib/campanhas/tipos.ts:24`) + `TERMINAIS_DE_DESPACHO` + CHECK of migration 0375 (the `vocabulario-banco-x-typescript` invariant monitors parity — see comment at `tipos.ts:1-9`). |
| D8 | Unchecking DOES NOT reactivate anything (follow-up, campaign, prospecting) | Mirrors the unblocking: "Does not reactivate follow-ups or campaigns that the blocking canceled" (`unblock/route.ts:43-53`). History intact, everything APPEARS again by filter (decision 2 of the spec). |
| D9 | `crm_propose_contact_field` (MCP) DOES NOT change | It is not on the spec list §6 item 1. Proposal does not record anything — one person confirms it later (`lib/mcp/tools/contacts.ts:177-188`). Human in the middle = outside the unusable rule. |
| D10 | `getContactHandler` continues opening personnel file | The tab is where the uncheck button lives (spec §3.7). The person who refuses is TOOL MCP (`crm_get_contact`), not the handler — same design as #2158 (`contacts.ts:100-158`). Ditto `getConversationHandler`: the API now returns 404 to staff (from inbox to direct link), and unchecking happens via the Contacts tab. |

---

## F1 — Bank (do it first; everything else depends on the column)

### Step 1 — Migration + baseline + index
- **What changes:** creates `contacts.is_personal`, partial index, extends the script trigger, adjusts the campaign recipient CHECK.
- **Where:**
  - New file `supabase/migrations/<carimbo>_0534_contato_pessoal.sql` (0534 free, confirmed on 10/03/2026 against `origin/main` — biggest 0533 — and against the diffs of the 13 open PRs that touch migrations, none with 0534; see §12 item 6).
  - Header with line `-- manifest:` (pattern measured at 0533, first line of the file).
  - `ALTER TABLE public.contacts ADD COLUMN is_personal boolean DEFAULT false NOT NULL` (espelha `baseline.sql:1367`).
  - `CREATE INDEX IF NOT EXISTS idx_contacts_org_personal ON public.contacts (organization_id) WHERE (is_personal = true)` (espelha `baseline.sql:2656`).
  - Extend the trigger `trg_contato_encerra_roteiro_com_humano_ou_opt_out` (migration 0397, described in `supabase/migrations/MANIFEST.md:437`): also fire on the false→true turn of `is_personal`, with its own reason (proposed: `pessoal`, not `opt_out`).
  - `ALTER TABLE campaign_recipients DROP CONSTRAINT ... / ADD CONSTRAINT` including `personal` in CHECK (parity with `STATUS_DO_DESTINATARIO` in `lib/campanhas/tipos.ts:24-35`, charged by the `vocabulario-banco-x-typescript` invariant).
  - Idempotent appendage at the end of `supabase/baseline.sql` (the current tail is the appendage of 0531 — `update public.crm_leads ... source = c.channel`). `MANIFEST.md` does NOT receive a line (it is historical).
- **Test:** `tests/invariants/` new (e.g. `contato-pessoal-coluna.test.ts`): column exists with default false; partial index exists; CHECK accepts `personal`; trigger 0397 cancels `coletando` when marking personnel.
- **Sabotage:** `DEFAULT true` — every contact is created personally and the list empties, the test indicates; remove the trigger's own reason — canceled script comes out as `opt_out` and the reason test reports.

### Step 2 — TypeScript types that mirror the column
- **What changes:** add `is_personal: boolean` wherever `is_blocked` appears.
- **Where (current section):**
  - `lib/types/contacts.ts:15-17` (`is_blocked: boolean; blocked_reason...` + `is_anonymized`) — the file header tells you to mirror the schema (`contacts.ts:1-4`).
  - `SELECT_COLS` in `app/api/v1/contacts/_handler.ts:36-37` (list of columns without any personnel tags — the very fact that spec §1 measured).
  - `SELECT_COLS` em `app/api/v1/conversations/_handler.ts:86-96` — embed `contacts:contact_id (..., is_blocked, ...)` e `ContactSummary` em `hooks/inbox/useConversationsRealtime.ts:15-34` (`is_blocked`, `is_anonymized` lado a lado).
  - `ContactRow` em `lib/agent-engine/edge/crm/get-lead-context.ts:154-164` + query `:210-214` (`select ... is_blocked ...`).
- **Test:** unit — type requires column (typecheck breaks if missing); test for `SELECT_COLS` returns `is_personal`.
- **Sabotage:** remove `is_personal` from `SELECT_COLS` in the inbox — seal and filter read `undefined` and the test indicates.

---

## F2 — Mark/unmark (order heart)

### Step 3 — Routes + Zod + guards + audit
- **What changes:** new files `app/api/v1/contacts/[id]/personal/route.ts` (POST mark) — and unmark the same file via DELETE (or `POST .../personal/remove`; decide on implementation, just one file).
- **Where (current template):** `app/api/v1/contacts/[id]/unblock/route.ts:54-99` — entire recipe: `requireSupportWrite()` first (`:55`, from `lib/impersonate/support.ts`, same pattern as merge `merge/route.ts:80`), `requireRole(...)` (`:61`), `z.uuid()` no path (`:65`), `createAdminClient()` + filter `organization_id` programmatic (`:69-78`, anti-pattern 10), `audit()` no phone (`:88-96`), `ok()`/`fail()` (never Response in hand).
  - Differences against the template: `requireRole("manager")` (D3; the merge uses `"manager"` in `merge/route.ts:85`), Zod only validates the uuid (no body).
  - `"contact.marked_personal"` and `"contact.unmarked_personal"` at the **END** of `AUDIT_ACTIONS` (`lib/audit/actions.ts:1013-1016`, after `"conversions.meta_identity_updated"`; file rule: appends at the end, never renames — `actions.ts:1-30`).
- **Test:** unit mirroring `app/api/v1/contacts/[id]/unblock/route.test.ts` (measured template: audits action with actor/org/contact and WITHOUT phone — `:107-111`): attendant receives 403; `support_readonly` barred; brand manager; audit with the two new events.
- **Sabotage:** exchange `"manager"` for `"agent"` — attendant scores and the 403 test reports; reuse `contact.blocked` — the name test (criterion 9) finds fault.

### Step 4 — Marking effects (fixed order, all on the same route)
- **What changes (in this order):** 1) `update contacts is_personal=true`; 2) cancel follow-ups; 3) cancels individual returns; 4) campaign exit; 5) prospecting becomes a skip; 6) closes conversations + removes the attendant; 7) audit + timeline.
- **Where (current part of each effect):**
  1. `update contacts set is_personal=true where organization_id+id` (unblock default `:72-78`).
  2. Cancels `followup_enrollments` of the contact with status at `STATUS_ALCANCADOS_PELO_OPT_OUT` (`lib/followup/reactivity.ts:85`: alive + `dormente` + `coletando` — "total stop, including dormant"), proposed reason `pessoal`, without reactivation. Manual cancellation template: `LIVE_STATUSES` in `app/api/v1/ai/followups/enrollments/[id]/cancel/route.ts:28` + audit `followup_enrollment.cancelled`.
  3. Cancel pending individual return (`cron_jobs` — promises have their own cancel route in `app/api/v1/ai/followups/promises/[id]/cancel/route.ts`; here it is direct UPDATE by `contact_id` + audit `followup.cancelled`, which is the action of the individual promise — `actions.ts:392-393` comment on the difference flow × promise).
  4. `update campaign_recipients set status='personal', eligibility_status='excluded', exclusion_reason=<novo motivo> where contact_id+org and status in (pending, queued, ...)` — mirrors `fecharPorOptOut` (`resposta.ts:185-197`), with its own status/motive (D7). New reason proposed in `MOTIVOS_DE_EXCLUSAO` (`tipos.ts:~60-...`, list starting with `sem_telefone, telefone_invalido, opt_out, anonimizado, recusou_marketing`).
  5. `update prospecting_candidates set status='skipped', error=<motivo> where contact_id+org and status in ('new','queued')` — `skipped` is the "do not call again" state (measured in `lib/prospecting/store.ts:432` and `:579`, `:593` documents that `skipped` for another reason does not return due to the operator's redial — so the reason itself matters).
  6. For each open conversation of the contact: `fn_service_status(p_status='closed')` via admin (template in `app/api/v1/conversations/[id]/close/route.ts`, excerpt read until `:50`) + `fn_conversation_assign(p_to_user_id=null, p_reason='release', p_enforce_expected=false)` (template in `.../[id]/release/route.ts:45-52`; `enforce=false` because the person marking is not necessarily the owner). Audit `conversation.closed` + `conversation.released` when there is an effect (patch defaults to `conversations/_handler.ts:529-547`).
  7. `audit({action:"contact.marked_personal"...})` + `emitLeadActivity` (`activity-emitter.ts:111`) with the contact's open business (routing contact→business: `emitAgentActivityForContact` in `lib/leads/agent-activity.ts:50-88` shows the pattern; in the route the client Supabase is used instead of `pg.Pool`), `reason` without PII, new types D5. No open business: only audit (D6).
- **Test:** unit per effect (7 tests): flow+dormant+collecting canceled; single return canceled; recipient with `status='personal'` (not `opted_out`); candidate `skipped`; closed and ownerless conversations; audit + timeline present.
- **Sabotage by effect:** cancel only the flow and leave the return — the return triggers later and the test fails (criterion 8); use `opted_out` — the opt-out rate changes and the test fails; delete the recipient line instead of marking exit — the metric loses the denominator and accuses.

### Step 5 — Deselect
- **What changes:** `update is_personal=false` + `audit contact.unmarked_personal` + timeline `contact_unmarked_personal`. NOTHING more (D8).
- **Where:** same route as in Step 3 + same molds.
- **Test:** uncheck → conversation returns to inbox, business returns to board, old messages intact (criterion 10).
- **Sabotage:** clear messages when marking — the return comes empty and the test indicates (criterion 10); reactivate follow-up when unchecking — the "non-reactive" test indicates.

---

## F3 — Message input (save, but hide, without generating anything)

### Step 6 — Post-entry returns early + birth refuses (double defense)
- **What changes:** staff inbound records contact/conversation/message and unread stamp (like today), but generates NOTHING: no business, no AI (queue and response), no follow-up, no campaign.
- **Where:**
  - `aplicarEfeitosPosEntrada` (`lib/channels/pos-entrada.ts:134-171`): insert the cut AFTER `aplicarOptOut` (`:157`) and BEFORE `guardarOrigemDaPagina`/`abrirDemanda` (`:158-159`). **STOP continues ahead**: `ehPedidoDeOptOut` (`lib/opt-out/deteccao.ts`, via `:243`) runs first and records `is_blocked` like today — the 1-2-3 order documented in `pos-entrada.ts:19-32` does not change, the cut goes between step 1 and 2. Cut skips: `avaliarCampanha`, `acelerarPipelineDeEventos` (hot follow-up, `:162-169`) and `pedirDespachoDoAgente` (`:419-445`, event `ai_agent.dispatch_requested` — without it, no shift runs: "does not call the AI (queue AND response)").
  - `garantirLeadDaConversa` (`lib/leads/nascimento-do-lead.ts:257-277` — refusal blocked with `{criado:false, motivo:"contato_bloqueado"}` in `:277`): same refusal for personnel (`contato_pessoal`). Defense in Depth: Covers the direct calling voice agent (`workers/voice-agent/index.ts:130`) and any future callers.
- **Test:** unit `pos-entrada-pessoal.test.ts` (template: `tests/unit/pos-entrada-*.test.ts`, mentioned in `pos-entrada.ts:32`): staff inbound → recorded message, zero events `ai_agent.dispatch_requested`, `garantirLeadDaConversa` returns `contato_pessoal`; STOP personnel still blocks (order preserved).
- **Sabotage:** move the cutoff to BEFORE the opt-out — personnel STOP does not block and the order test indicates; remove the refusal from birth — the voice worker creates lead and the test accuses.

---

## F4 — Hide (E) + all paths from §3.4 (D), one by one

### Step 7 — Inbox list, search, counter
- **What changes:** staff conversation does not appear in the list, in the search (name, telephone number AND preview) or in the counts.
- **Where:**
  - `listConversationsHandler` (`conversations/_handler.ts:149-410`): Delete conversations whose contact is personal. Primitive measure: the search already resolves contact ids before the main query (`:328-369`, with ceiling `TETO_DE_CONTATOS_NA_BUSCA` `:47` + `idsQueCabemNaURL` `:73-84`). Prescribed: search for the org's personal ids (`select id from contacts where organization_id+is_personal=true`) and apply `.not("contact_id","in",...)` in the main query + `.eq("is_personal", false)` in the search contact subquery (`:328-356`, which today only filters `is_anonymized=false` in `:335`). No ids: preview filter follows alone (same pattern as `else` in `:365-369`).
  - `GET counts` (`conversations/counts/route.ts:111-121`, factory `countExact` with `organization_id` + auxiliaries): apply the same exclusion on the 6 counts (`fila, automatico, mine, all, closed, archived` — `:134-169`). Without it, the badge diverges from the list — the defect that this file exists to prevent (`counts/route.ts:28-48`, watched over by `tests/unit/badge-espelha-o-filtro.test.ts` mentioned in `:41-42`). Criterion 3: when marking, the count falls exactly on the unread numbers for that contact.
  - `getConversationHandler` (`:416-441`): 404 for personnel (D10 — disappears even by direct link).
  - `listMessagesHandler` (`messages/_handler.ts:266-331`): refuse when the conversation is personal (defense; the conversation is no longer reachable by the list).
- **Test:** criterion 1 (mark with active conversation → list without it), criterion 2 (search by name/phone/preview → zero), criterion 3 (count falls exactly on the unread ones).
- **Sabotage:** remove the `.not` from the main query but keep the one from the subquery — search by preview finds the conversation hidden and the criterion 2 test accuses it; keep adding to the counts — badge diverges from the list and the criterion 3 test fails.

### Step 8 — pipeline board (disappears from view, continues behind)
- **What changes:** open personnel business is not listed; the line continues on the bench and returns when unmarked (decision 2).
- **Where:** `GET board` (`app/api/v1/pipelines/[id]/board/route.ts:464-470` — reads `crm_leads` by `pipeline_id`, less archived): exclude leads whose `contact_id` is personal (same id primitive as in Step 7). Attachments (`withOwnerAgents :52, withScores :186, withConversas :258, withMarcadoresDoContato :338, withNextActions :376`) operate on the already filtered list — nothing to change in them. `withMarcadoresDoContato` reads `contacts` (`:348-354`); including `is_personal` in this select is NOT an alternative to the filter (the card would already be born).
- **Test:** criterion 4 (brand with open business → board without card, line in the bank; new message → no business is created — covered by Step 6).
- **Sabotage:** delete the line (`delete`) instead of excluding it from reading — the return is empty and the test fails (criterion 4).

### Step 9 — RAG and agent context
- **What changes:** staff conversation is never ingested; shift never uses it.
- **Where:**
  - `ingestConversationsBatch` (`lib/ai/rag/ingest/conversations.ts:157-166` — filter `usable_for_rag + resolved`): exclude personal contact conversations (join/`not in` by `contact_id`). + When marking (Step 4): `update conversations set usable_for_rag=false where contact_id` — without this, conversation already ingested remains in the collection (the batch filter is `rag_review_status is null`, `:165`).
  - `getLeadContext` (`get-lead-context.ts:204-346`): include `is_personal` in the contact select (`:210-214`) and indicate in the payload (`contact.is_personal`, next to `is_blocked` in `:330-336`).
  - `checkGuards` (`workers/ai-response-worker.ts:627-657` — select with `contacts(... is_blocked, force_human)` in `:627`, `skip("contact_blocked")` in `:656`): include `is_personal` in select + `skip("contact_personal")` — mirrors `skip("force_human")` (`:657`, "same guard family").
- **Test:** resolved+marked personal conversation does not enter the batch; shift for staff is `skip` before any call.
- **Sabotage:** exclude only from the batch but do not reset `usable_for_rag` when marking — marked conversation after ingest remains responsive and the test reports.

### Step 10 — The 12 paths from §3.4 (checklist path by path)
Each path: read `is_personal` from contact and skip (`skipped`, no effect). "Motive skip" template: `webPushInboundHandler` returns `{status:"skipped", detail:...}` (`push.handler.ts:142-144,163-165`).

| # | path | where (open now) | prescribed cut |
|---|---|---|---|
| 1 | browser alert | `useInboundMessageAlerts` (`hooks/notifications/useInboundMessageAlerts.ts:111-150`: `onChange` resolves `contactId` into `:136`, calls `entregarAviso` into `:140`) | after solving `contactId`, read `is_personal`; if personal, returns without `entregarAviso` (`lib/notifications/deliver.ts:19` — the choke; `emit.ts`/`sounds.ts` downstream do not change) |
| 2 | inbox realtime | `useConversationsRealtime` (`hooks/inbox/useConversationsRealtime.ts:120`) + `useMessagesRealtime` (`hooks/inbox/useMessagesRealtime.ts:15`) via `useRealtimeChannel` | consequence of Step 7: invalidation arrives, filtered list shows nothing. Test: personal realtime INSERT does not add line |
| 3 | push | `webPushInboundHandler` (`lib/notifications/push.handler.ts:149-166`, consumes `message.received` in `:153`) → `montarPayloadDeInbound` (`push_payload.ts:15`) → `enviarPushDaOrg` (`web_push.ts:31`) | `skipped detail:"contato_pessoal"` at `handle` before `handleInbound` |
| 4 | hot follow-up | `followupReactivityHandler` (`lib/followup/reactivity.handler.ts:14-43`, consumes `message.received` in `:17`, calls `applyReactivityEvent` in `:22` + `aplicarTextoNosFollowups` in `:26`) | `applyReactivityEvent` (`reactivity.ts:422`) reads `is_blocked` in `:461-466` — include `is_personal` in the select and treat it the same (cancels everything); `aplicarTextoNosFollowups` (`aplicar-inbound.ts:141`) returns early |
| 5 | warm follow-up | `aplicarRespostasQueChegaram` (`lib/relogio/executar.ts:47-91`: scans `waiting_reply` in `:53-58`, reads last inbound in `:73-81`) | skip enrollment whose contact is personal before `aplicarRespostaInbound` (`:87`) |
| 6 | campaign | `campanhaRespostaHandler` (`lib/campanhas/resposta.handler.ts:19-58`, consumes `message.received` — event that is born in the TRIGGER of `messages`, `:5-7`) → `aplicarRespostaNaCampanha` (`resposta.ts:109-157`) | return `{atribuiu:false, optOut:0}` to personal (does not stamp `replied_at`); `fecharPorOptOut` (`:171-198`) is not played (reads `is_blocked`) |
| 7 | Jev | `medirClima` (`lib/ai/decisao/clima.ts:103`) → `observarPedidos` (`pedidos.ts:277-282`, early-return when there is nothing to ask in `:284-286`) / `avisarAEquipe` (`pedidos.ts:456`) → `aiHandoffFromSentimentHandler` (`workers/ai-handoff-from-sentiment.handler.ts:18-20`) | with Step 6 the shift does not run and the Jev of the shift is not asked; belt: `observarPedidos` returns `nada` for personal contact (same pattern as early-return in `:284`) — **caller body (`processSentiment`) NOT open, see §12** |
| 8 | webhook/automation | `automationRulesHandler` (`lib/automation/engine.handler.ts:8-18`, signs `TRIGGER_EVENTS` in `:15`, delegates to `runAutomationForEvent` in `:17`) → `executeCallWebhook` (`lib/automation/actions/call-webhook.ts:297`) | `handle` resolves the event contact and returns `skipped` to personnel — personnel event does not match rule |
| 9 | distribution | `runRoutingWorker` (`lib/routing/worker.ts:74-128`, pull `ROUTING_EVENT_TYPE` pending at `:92-99`) + `decideRouting` (`lib/routing/decide.ts:75`) | personal conversation does not distribute (jump to `processEvent` for personal contact — **`processEvent` body NOT open, see §12**) |
| 10 | metrics | `taxasDaCampanha` (`lib/campanhas/metricas.ts:73-82`) + counts (Step 7) | status `personal` does not go into sent/delivered/responded — rates follow by construction; **message marking and "platform usage" SQL function NOT localized, see §12** |
| 11 | MCP reading/writing | see F6 (Step 12) | — |
| 12 | link | see F7 (Step 13) | — |
- **Test (criterion 6):** inbound to marked → no work queued, no response, no business; no alerts, pushes, follow-ups, campaign stamps, Jev, webhooks or redistributions. One test per path (unit in handler with fixture personal contact).
- **Sabotage by path:** turn each effect back on — the test for that effect reports (the spec literally asks for this).

---

## F5 — Send refused (F) + MCP (G) + call (H)

### Step 11 — All shipping route declines (no exception for manager)
- **What changes:** `sendMessageHandler` personal refusal at the same point in the block.
- **Where:** `app/api/v1/messages/_handler.ts:473-481` (`if (c.contacts?.is_blocked) throw 403 "Contato bloqueou o atendimento."`) — current section of the select in `:399-400` (`contacts:contact_id(phone_number, wa_identity, wa_lid, is_blocked)`) and type `Joined` in `:463-468`. Add `is_personal` to both + `if (c.contacts?.is_personal) throw 403` with your own message (proposal: "Contact marked as personal."), without leaking data (spec §3.3). This handler is the output port for ALL callers (`:394-416` documents REST+MCP+bearer).
  - Contact card: branch `input.type === "contact"` rereads the contact shared at `:599-624` (checks `is_anonymized` `:625` and `is_blocked` via `row.is_blocked` `:623`) — decline staff there too.
  - `readStopFlags` (`lib/agent-engine/guardrails/before-send.ts:1372-1385` — `select (is_blocked or force_human) as stopped` in `:1381`, and `select is_blocked as stopped` in the branch `humanMeetingCommand` in `:1380`): include `or is_personal` in BOTH (staff do not receive it even via meeting).
- **Test:** criterion 7 — try to send to marked as attendant, manager and admin: 403 in all three roles.
- **Sabotage:** release to manager (`if role==manager skip`) — the test accuses (the spec literally asks for this sabotage).

### Step 12 — MCP: read delete, write refuse (tool by tool)
- **Where (open files):**
  - `lib/mcp/tools/contacts.ts`: `crm_search_contacts` (`:27-94`, call `listContactsHandler` in `:37` — automatic exclusion via Step 13) and `crm_get_contact` (`:100-158`): reject staff in the tool with `{permitido:false, motivo:"contato_pessoal", mensagem:...}` — #2158 template (`:124-132`, refuse with reason in text for the model). `crm_propose_contact_field` (`:189-260`): no change (D9).
  - `lib/mcp/tools/conversations.ts`: `crm_list_conversations` (`:55-...`, calls `listConversationsHandler` in `:66` — automatic exclusion), `crm_get_conversation` and `crm_get_conversation_history` (calls `getConversationHandler`/`listMessagesHandler` — automatic refusal via Steps 7/11): check friendly reason in the tool.
  - Names measured by grep (NOT open bodies — see §12): `crm_list_leads`, `crm_get_lead`, `crm_create_lead`, `crm_update_lead`, `crm_move_lead_stage`, `crm_retomar_lead` (`leads.ts:103,147,198,272,316,365`), `crm_send_whatsapp_message` (`messages.ts:40-41`), `crm_start_conversation_and_send` (`start-conversation.ts:77-78`).
- **Rule:** reading (list, search, record, history) excludes personnel; writing (create lead, move, resume, send, open conversation) personal refusal. `crm_send_whatsapp_message` inherits the refusal from `sendMessageHandler` (Step 11); `crm_start_conversation_and_send` requires an explicit refusal (opening a conversation does not go through send).
- **Test:** each tool with personal contact fixture: reading not list; writing returns refusal.
- **Sabotage:** letting `crm_get_contact` open a personnel file — leaks phone number/email to the external assistant and the test reports it.

### Step 13 — Contact List excludes by default + "Personal" filter
- **What changes:** `listContactsHandler` deletes personals by default; `?pessoais=true` personal ONLY list (filter screen + uncheck).
- **Where:** `listContactsHandler` (`contacts/_handler.ts:92-280`) — `.eq("is_personal", false)` after fusion filter (`:152`); new parameter in `contactListQuerySchema` (`lib/schemas/contacts.ts:128-167`) — proposed `pessoais: z.coerce.boolean().default(false)` (when true, inverts to `.eq("is_personal", true)`).
- **Test:** default list without personnel; `?pessoais=true` personal only; MCP search inherits.
- **Sabotage:** inverted default — the Contacts list is emptied for everyone and the test reports.

### Step 14 — Connection: same treatment as blocked, before AI and before ringing
- **What changes:** blocked OR personal call is recorded (hidden), disconnected, no AI, no business, no ringing, no alert.
- **Where:** `handleStasisStart` (`workers/voice-agent/index.ts:65-150`): after `resolveOrCreateCallerContact` (`:85`, which DOES NOT read `is_blocked` — found in spec §3.5, `resolve-caller.ts:26-58`) and after the INSERT in `voice_calls` (`:102-115`, the recorded call), BEFORE `garantirLeadDaConversa` (`:128-143`, which already refuses blocked — `nascimento-do-lead.ts:277` — and starts refusing personnel through Step 6) and BEFORE `continueDialplan` (`:149`): read `is_blocked/is_personal` from the contact; if either, `hangupChannel(channel.id, "normal")` (template `:74,119`) + `end_reason` itself (`end_reason` is free — `index.ts:19-20`: proposed `contato_pessoal` / `contato_bloqueado`).
  - "The one for personnel is HIDDEN, the one for blocked appears as rejected": the call screen filters personnel by `contacts.is_personal` (join like inbox) and shows blocked with `end_reason` — **screen `app/app/calls/_client.tsx` NOT open, see §12**.
- **Test:** criterion 11 — personal contact calls: AI does not answer, no one receives, no business, call registered (line at `voice_calls` with `end_reason='contato_pessoal'`).
- **Sabotage:** let `continueDialplan` run — the voice AI responds and the test reports.

---

## F6 — Screen (I)

### Step 15 — Button, seal, filter (3 places, no new screen)
- **What changes:** mark/unmark button in the conversation header AND in the form; "Personal" stamp read from column; "Personal" filter in Contacts. No port in menu (`lib/navigation/registry.ts` is not touched — button on existing screen).
- **Where:**
  - Header: `ConversationHeader` (`components/inbox/ConversationHeader.tsx:80-108` — receives `conversation: ConversationWithContact`, already uses `conversation.contacts` in `:103`; action hooks like `useClaimConversation` in `:89`). New button + new hook `hooks/contacts/usePersonalContact.ts` mirroring `useUnblockContact` (`hooks/contacts/useUnblockContact.ts:17-29`: `useMutation` + invalidates `["contact", id]`, `["contacts"]`, `["conversations"]`). Visible to manager+ (`ROLE_RANK`, record pattern at `[id]/_client.tsx`: `ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin` — here `>= ROLE_RANK.manager`).
  - Ficha: `ContactDetailClient` (`app/app/contacts/[id]/_client.tsx` — import `useUnblockContact` in `:27`, use in `:80`, stamps `is_blocked`/`is_anonymized` + "Unlock" button with `AlertDialog` and gate `isAdmin`). Mirror the block for staff with manager gate (D3) — **Unblock button requires admin; the personnel one requires a manager: two gates side by side, each with its own reason in commentary**.
  - Seal in the list: `ContactsTable` (`components/contacts/ContactsTable.tsx:226-238` — `Badge "Bloqueado"` of `c.is_blocked` in `:227`, with the warning that the seal is read from the column and never from the tag in `:230-233`). Add `Badge "Pessoal"` from `c.is_personal` (criterion 5: editing tags does not delete the stamp).
  - Filtro: `ContactsListClient` (`app/app/contacts/_client.tsx:51-86` — estados `search/tags/tagMode/source` + `filters` via `useContactList` em `:86`): estado `soPessoais` + UI no barra de filtros (`:155-...`) passando `pessoais` (Etapa 13).
- **Test:** criterion 5 (seal visible; edit labels; seal remains) + gate test (attendant does not see the button) + e2e of clicking mark→some→Personal filter→unmark→return (criterion 10 on the screen).
- **Sabotage:** read the label seal (`tags`) instead of the column — disappears when editing and the test reports it (the spec literally asks for this sabotage).

---

## F7 — Evidence, fragment, destination, pre-flight (J+K)

### Step 16 — The 11 criteria as a test × sabotage matrix
| criteria | test (file proposed at `tests/unit/`) | sabotage that leaves red |
|---|---|---|
| 1 list disappears | `contato-pessoal-lista.test.ts` | remove `.not` from the list |
| 2 zero search (name, telephone, preview) | same + `contato-pessoal-busca.test.ts` | filter only the preview, let ids pass |
| 3 count falls into unread | `contato-pessoal-contagem.test.ts` | keep adding to counts |
| 4 board hides, line stays, nothing is born | `contato-pessoal-funil.test.ts` | `delete` instead of excluding from reading |
| 5 column seal | `contato-pessoal-selo.test.ts` | read sticker seal |
| 6 the 12 paths are silent | 1 test per handler (§Step 10) | turn each effect back on |
| 7 shipping refusal on all paper | `contato-pessoal-envio.test.ts` (attendant, manager, admin) | release manager |
| 8 cancels flow+return, exits campaign, skips prospecting | `contato-pessoal-marcar-efeitos.test.ts` | cancel just the flow |
| 9 audit + timeline, new events | `contato-pessoal-auditoria.test.ts` (exact names D4/D5) | reuse blocking events |
| 10 uncheck everything back, history intact | `contato-pessoal-volta.test.ts` | clear message when dialing |
| 11 call refused and registered | `contato-pessoal-voz.test.ts` | let the AI answer |
| isolation 2 orgs | `contato-pessoal-isolamento.test.ts` (org A brand; org B with the same phone number nothing changes — template: `tests/invariants/envio-nao-alcanca-conversa-de-outro-tenant.test.ts`, mentioned in `messages/_handler.ts:415`) | filter without `organization_id` |

### Step 17 — Screen Proof (How, with this limited machine)
- **Measured limitation:** daemon Docker STOPPED on this machine (`docker ps` → `failed to connect ... dockerDesktopLinuxEngine`). Consequence: `pnpm test:db` (Postgres ephemeral) and `pnpm test:e2e` (app + seeded bank) DO NOT run here.
- **What runs here:** `pnpm gov:verify` (typecheck + lint + `lint:channels` + `lint:role-rank` + `test:unit`), test by test (`pnpm vitest run <arquivo>`).
- **Screen test:** (a) turn on the Docker Desktop and run `pnpm test:e2e` with the script mark→some→Personal→unmark→back (two test contacts, prints); or (b) delegating to IC (`e2e` is mandatory check — see AGENTS.md). `curl` does not count as proof of UX. Without `pnpm test:db` green + visual proof, the PR does not declare ready (DoD).
- **Agent×direct pair** (doctrine `docs/doctrine/prova-em-par.md`): the Jev/campaign acceptance case measures the pair (screen + direct call tool with the same text) and only counts when both agree.

### Step 18 — Fragment `.changes`, destination, pre-flight
- **Fragment:** `.changes/contato-pessoal-sai-da-operacao.md` — measured pattern (`.changes/2026-10-03-nos-de-acao-no-followup.md`): front-matter `impacto`/`secao`/`titulo` + body in pt-BR + `Contribuição de @...`. `impacto: capacidade_nova` (valid values in `docs/doctrine/versionamento.md:126`: `nada_mudou | capacidade_nova | exige_acao`). Check with `pnpm release:conferir`.
- **Target: core** — operates with zero extensions; no core journey depends on extension; no SDK/marketplace.
- **Pre-flight:** `pnpm gov:verify` zero; `pnpm test:db` + `pnpm test:e2e` (with Docker); no touch `Dockerfile*`/`docker-compose*`/`hostgator-setup-kit/` → `pnpm test:shell` dismissed; migration with `-- manifest:` + appendix in baseline (house triple); tested RLS (tenant-aware table); visual proof (Step 17); Living System Checklist (`docs/doctrine/sistema-vivo.md`).

---

## Size and division of PR (response to item 5)

**Estimated count: ~40 files** (without tests: ~28; new unit tests: ~12).
- Bank: 2 (new migration + `baseline.sql`).
- Types/schemas: 5 (`lib/types/contacts.ts`, `contacts/_handler.ts` SELECT_COLS, `conversations/_handler.ts` SELECT_COLS, `hooks/.../useConversationsRealtime.ts` ContactSummary, `lib/schemas/contacts.ts`, `lib/campanhas/tipos.ts`, `lib/leads/activity-vocabulary.ts` — 7 in practice).
- Routes: 1 new (`contacts/[id]/personal/route.ts`) + 1 test.
- Guards/input: 5 (`pos-entrada.ts`, `nascimento-do-lead.ts`, `ai-response-worker.ts`, `before-send.ts`, `get-lead-context.ts`).
- Hide: 5 (`conversations/_handler.ts`, `counts/route.ts`, `contacts/_handler.ts`, `board/route.ts`, `rag/ingest/conversations.ts`).
- Sending: 1 (`messages/_handler.ts`).
- Consumers §3.4: 8 (`push.handler.ts`, `reactivity.ts`, `aplicar-inbound.ts`, `relogio/executar.ts`, `campanhas/resposta.ts`, `automation/engine.handler.ts`, `routing/worker.ts`, Jev `pedidos.ts`).
- MCP: 5 (`contacts.ts`, `conversations.ts`, `leads.ts`, `messages.ts`, `start-conversation.ts`).
- Voice: 1 (`voice-agent/index.ts`) + call screen.
- Screen: 6 (`ConversationHeader.tsx`, `usePersonalContact.ts`, `[id]/_client.tsx`, `ContactsTable.tsx`, `contacts/_client.tsx`, + test).
- Audit: 1 (`actions.ts`). Fragment: 1.

**The PR needs to be divided into 3 slices** (Rafael reviews one at a time; each green slice alone):
- **Slice 1 — bank + mark/unmark** (Steps 1–5 + 18 partial): migration, types, routes, audit, timeline. Reviewable without knowing the rest.
- **Slice 2 — hide + silence** (Steps 6–11): input, list/search/accounts/board/RAG/context/guards, send, the 12 paths.
- **Slice 3 — MCP + voice + screen** (Steps 12–17): tools, binding, buttons/stamp/filter, e2e proofs.
- Required order: 1 → 2 → 3 (2 uses the column and routes; 3 uses the filters).

---

## 12. §12 closed on 10/03/2026 (nothing left for later)

1. **Trigger 0397, measured body:** `supabase/migrations/20260923230000_0397_roteiro_encerra_com_humano_e_prazo.sql` + `MANIFEST.md:437`: trigger `trg_contato_encerra_roteiro_com_humano_ou_opt_out` only fires on the false→true turn of `force_human` or `is_blocked`. Marking people doesn't turn either of them → the trigger DOESN'T stick. Decision: when dialing, the route code cancels the contact's `coletando` route via the same path as the follow-up cancellation (the trigger does not extend: trigger is for data invariant, personnel route is screen action effect).
2. **CHECK 0375 + new status `personal` (worth D7, not reuse):** `campaign_recipients_status_check` (`supabase/baseline.sql:36211-36214`) DOES NOT accept `personal` today. Migration 0534 (the same as `is_personal`) changes the lock to include `personal`, idempotent (`drop constraint if exists` + `add`, in the 0375 pattern), with an appendix in the baseline. Current data fits in the new lock (it only adds value). `personal` goes into `STATUS_DO_DESTINATARIO` and `TERMINAIS_DE_DESPACHO` (`lib/campanhas/tipos.ts:24-56`); the invariant `vocabulario-banco-x-typescript` (`tests/invariants/vocabulario-banco-x-typescript.test.ts`) must remain green.
3. **Bodies MCP, open:** `crmListLeads`→`listLeadsHandler` (`leads.ts:102-136`), `crmGetLead`→`getLeadHandler` (`:146-164`), `crmSendWhatsappMessage`→`sendMessageHandler` (`messages.ts:40-97`), `crmStartConversationAndSend`→`openSharedContactConversation`+`sendMessageHandler` (`start-conversation.ts:90-157`). Measured conclusion: tools that delegate to shared handlers inherit the free rule; own points only in `openSharedContactConversation` (`lib/messaging/open-shared-contact-conversation.ts`) and in direct readings (`crmGetContact`, `crmGetConversation`, `crmGetConversationHistory`, `crmGetLead`). `lib/automation/start-conversation.ts` exports `sessaoProntaParaEnvio` (`:20`) + `ensureConversation` (`:46`) — same single point.
4. **Consumer bodies, open:** `processEvent` (`lib/routing/worker.ts:133-183`: reads conversation, skips if status outside of open/pending/claimed/ai_handling — staff skip enters after reading, `markDone` with own reason); `observarPedidos` (`lib/ai/decisao/pedidos.ts:277-330`, early-return `nada` — staff returns `nada` before asking); `fn_mark_conversation_message` (`supabase/baseline.sql:5014-5029`, unread sum in inbound — no change, filter is read); use of platform (`app/api/v1/admin/usage/route.ts:122`, account `messages` by org — excludes staff); `useMessagesRealtime` (`hooks/inbox/useMessagesRealtime.ts:15`, sign `messages` of the conversation — invalidation arrives, filtered list does not show); `emitNotification` (`lib/notifications/emit.ts:39`) + `playSound` (`lib/notifications/sounds.ts:50`) — downstream of `entregarAviso`, no change.
5. **Call screen, open:** `/app/calls` reads `/api/v1/calls` (another concept table: `useCallsQuery.ts:53`); voice history route (`voice/calls/history`) without consumer on screen — test covers route output. `ConversationHeader` read up to line 120 (contact via `conversation.contacts`); rest measured in the button implementation (Step 15 already mentions anchors).
6. **Migration competition, diffs open today:** 13 PRs open play `supabase/migrations/` (numbers 0428-0432, 0487, 0491, 0492, 0502, 0504, 0510, 0511, 0522, 0523, 0526×2, 0530) — none use 0534. Largest in new `origin/main`: 0533. **0534 free**, confirmed against main + diffs.
7. **Derives from base:** `main` brought to the branch in this task (merge without conflict). Anchors rechecked after merge: `contacts/_handler.ts` SELECT_COLS `:36-37`, list `:127`, merge `:137`; `conversations/_handler.ts` list `:177`; board `:468`. Implementer measures the exact section when touching (permanent rule of the plan).
