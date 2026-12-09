# Defects Found While Producing the Screenshot-Based Course

**Date:** 24/10/2026 · **Code checked:** checkout `DeskcommCRM-curso` at `469012ee6`

## Context

These findings came from producing the screenshot-based course. 70 agents, divided into 14 modules
(Radar, Calendar, Quick replies, Pipelines, Contacts, Tasks, Agents, Follow-ups, Cases,
Connections, Webhooks, Performance, Meta Ads, and Activities), captured every screen in a fresh
installation seeded with the sample clinic, read the code to write the lessons, and noted issues.
This includes 3 Inbox findings already reproduced in the browser. The 238 raw notes (235 + 3) were
deduplicated because multiple agents in the same module described the same defect, then grouped
into **A**, product defect; **B**, product polish debt; and **C**, capture-environment or course
seed issue. The cited file and line for every A item were opened. "Confirmed in code" means the
cause exists as described; it does not mean the defect was reproduced — only the 3 Inbox findings
were. Items marked "plausible" were reported as such by the agent and remain unreproduced.

## Summary by screen

| Screen | A · High | A · Medium | A · Low | B |
|---|---:|---:|---:|---:|
| Radar | 1 | 3 | 0 | 2 |
| Agenda | 2 | 3 | 6 | 1 |
| Respostas rápidas | 1 | 2 | 2 | 1 |
| Inbox | 0 | 4 | 1 | 0 |
| Funis | 1 | 2 | 2 | 4 |
| Contatos | 1 | 8 | 2 | 5 |
| Tarefas | 1 | 2 | 3 | 1 |
| Agentes | 3 | 4 | 6 | 3 |
| Follow-ups | 3 | 1 | 2 | 2 |
| Casos | 1 | 1 | 4 | 2 |
| Conexões | 1 | 6 | 0 | 4 |
| Webhooks | 2 | 4 | 2 | 5 |
| Desempenho | 0 | 2 | 2 | 5 |
| Meta Ads | 1 | 1 | 1 | 0 |
| Atividades | 0 | 1 | 2 | 0 |
| **Total** | **18** | **44** | **35** | **35** |

Group C: 16 items (final paragraph).

---

## A · High severity

**A1. Follow-ups: the ready-made "Consulta · retomar quem sumiu na marcação" template has no limits.**
- Observation: the installed template has no "maximum silence," repetition limit, or "only if the team has replied" setting. On its first sweep, it reaches every contact silent for over a day, including people who went quiet months ago. People who never reply receive "Esta é a última vez que eu apareço sobre isso" again, and the cycle never ends. It also reaches patients who wrote but never received a response. No trigger verifies the promise that the appointment is still unbooked.
- Cause: `lib/followup/modelos/clinica.ts:54-58` (trigger uses only `threshold_minutes`). The three gaps correspond to warnings in `lib/followup/validate-publish.ts:157-177`.
- Fix: add `max_silence_minutes`, `max_enrollments_por_contato`, and `exige_resposta_da_equipe` to the template trigger, and add a test that rejects a template that produces a publish warning.
- Verification: confirmed in code.

**A2. Follow-ups: "Desativar" a flow does not stop sends already in progress.**
- Observation: the flow appears disabled, but existing enrollees continue receiving messages. No text warns the user.
- Cause: `app/api/v1/ai/followup-flows/[id]/disable/route.ts:50-53` only sets `status='disabled'` on the pointer. The engine (`lib/followup/engine.ts:1305`, `:1475`) reads the pointer without checking its status, and the database has no trigger to cancel enrollments.
- Fix: when disabling, cancel or pause the pointer's active enrollments (or make the engine check the status) and explain this in the confirmation.
- Verification: confirmed in code (no status reader). Not reproduced.

**A3. Webhooks: "Enviar lead de teste" creates a real customer and triggers automations.**
- Observation: the test creates a real contact and deal using the fixed phone number 11999990000, with no test marker. The "Quando entrar um contato novo" automations and flows run, so a welcome rule could send a WhatsApp message to +5511999990000, which may belong to a real person. Each test adds a "Lead de Teste" to the pipeline.
- Cause: `app/app/webhooks/_components/SourceDetail.tsx:255-262` sends a real POST to the source; `app/api/v1/webhooks/in/[token]/route.ts:1152` calls `kickLocalPipeline`.
- Fix: mark the submission as a test (payload flag) and skip automations, flows, and outbound messages for it, or validate without creating records.
- Verification: confirmed in code.

**A4. Quick replies (Inbox): selecting a quick reply silently deletes text the agent has already typed.**
- Observation: text typed in the field disappears and is replaced by the reply. In the image path, the field is cleared.
- Cause: `components/inbox/Composer.tsx:454` (`setText(conteudo)` instead of inserting at the cursor) and `:545` (`setText("")`).
- Fix: insert the reply at the cursor and preserve existing text.
- Verification: confirmed in code.

**A5. Agents: the "Volume de texto por atendimento" and "Custo máximo por atendimento" limits are not enforced.**
- Observation: the owner sets the limits, saves and publishes, and assumes spending is limited. It is not.
- Cause: `app/app/ai/agents/[id]/_components/AgentForm.tsx:1055` and `:1068` write `token_budget`/`cost_budget_cents`. No file in `lib/agent-engine` reads these fields. Only the old runtime `lib/ai/runtime/agent.ts` read them; it is `@deprecated` and no longer on the hot path.
- Fix: enforce both limits in agent-engine or remove the fields from the screen until they are supported.
- Verification: confirmed in code.

**A6. Agents: the "Não responder em grupos" and "Não responder às mensagens do próprio número" toggles and the "Quantos atendimentos ao mesmo tempo" selector have no effect.**
- Observation: the owner changes the settings, but behavior remains the same. Groups are always skipped whether the toggle is on or off.
- Cause: `TriggerEditor.tsx:137`, `:146`, `:170` write `ignore_groups`, `ignore_self`, and `concurrency`, but nothing in `lib/agent-engine` reads them. Group skipping is hard-coded in `lib/agent-engine/edge/crm/drain.ts:295-302`.
- Fix: remove the controls (group skipping is already a hard rule) or connect them to the engine.
- Verification: confirmed in code.

**A7. Agents: on an installation without an AI key, not even draft instructions can be saved.**
- Observation: the owner writes a prompt and clicks save, but is blocked by "Escolha a chave de acesso…". The text is not saved.
- Cause: `AgentForm.tsx:479-480` includes the missing credential in validation that prevents saving. The same file (`:489-500`) already removed the number requirement from that validation for the same reason.
- Fix: move the credential requirement to `bloqueioDePublicacao`, as was done for the number.
- Verification: confirmed in code.

**A8. Follow-ups: two messages say no flow runs without a published agent, but fixed-text flows can run without one.**
- Observation: "Sem um agente publicado armando o fluxo, o gatilho automático não dispara" (template gallery) and "Os fluxos abaixo só entram em ação… se este agente estiver publicado" (agent editor). Three of the four clinic templates trigger without an agent. Readers either configure an unnecessary agent or do not realize the flow is already sending messages.
- Cause: `app/app/ai/followups/_components/ModelosDialog.tsx:235` and `AgentForm.tsx:1419`. The actual rule is in `lib/followup/agent-followup-gate.ts:72-97` (`fluxoPedeAgente`, `agenteDoGatilhoAutomatico`).
- Fix: explain that only flows with an AI step require an agent, and indicate the requirement per template in the gallery.
- Verification: confirmed in code.

**A9. Contacts: a customer who has ever had a calendar appointment cannot be deleted, and the warning suggests an impossible remedy.**
- Observation: "Cancele ou apague o compromisso antes de excluir". Canceling does not help, and the calendar has no way to delete an appointment.
- Cause: `app/api/v1/contacts/_handler.ts:1011-1013` and `:1064-1069` count every `calendar_appointments` row regardless of status. The calendar's DELETE cancels the appointment (`app/api/v1/agenda/agendamentos/route.ts:321-325`). The text is in `hooks/contacts/useDeleteContact.ts:25-28`.
- Fix: count only appointments that have not been canceled, or unlink canceled appointments, and correct the warning.
- Verification: confirmed in code.

**A10. Tasks: the delete confirmation stays armed indefinitely.**
- Observation: an agent clicks the trash icon and changes their mind. The "Confirmar" button becomes invisible through opacity but stays armed. The next time the pointer passes over it, a single click deletes the task. This also happens on the deal detail page.
- Cause: `app/app/tasks/_components/ListaDeTarefas.tsx:178-199` (only the trash button has `onBlur`, and it disappears from view; "Confirmar" has neither `onBlur` nor a timeout). The same list is used in `components/kanban/TarefasDoNegocio.tsx:113`.
- Fix: clear the confirmation on `onBlur`/`onMouseLeave` of "Confirmar", or after a few seconds.
- Verification: confirmed in code.

**A11. Calendar: "Remarcar" uses the type and person selected on the page rather than the appointment's own.**
- Observation: with "Horários livres de" set to "Sessão de fisioterapia" (Ana), rescheduling Carlos's appointment shows "Ana · 50 min" and Ana's availability. Confirming moves Carlos's appointment to one of those times without warning, even outside his working hours. Dragging on the grid has the same effect.
- Cause: `app/app/agenda/_client.tsx:352-356` (availability is queried with the page's `tipo.id`), `:862-880` (the panel uses the page's type), and `:1116-1119` (`onRemarcar` stores only the ID). For user requests, the server only checks for overlap using the original type and owner (`app/api/v1/agenda/agendamentos/_handler.ts:571-597`, `:819-821`).
- Fix: open the rescheduling UI with the appointment's own `event_type_id` and owner.
- Verification: confirmed in code.

**A12. Calendar: the guest field promises an invitation that only goes out when Google is connected.**
- Observation: "O cliente com e-mail na ficha já recebe o convite." Without Google, no one receives an invitation, and the customer may miss the appointment because they were never notified.
- Cause: `app/app/agenda/_client.tsx:829-834`. The customer and guest emails are used only in `lib/calendar/google/sync-executor.ts:522-524` and `:692-694`.
- Fix: show the field and its help text only when the responsible person's calendar is connected to Google.
- Verification: confirmed in code.

**A13. Radar: proposals appear even when the Proposals feature is off, and the link returns 404.**
- Observation: the "proposta vencida sem retomada" panel shows the link `0007/2026`, which opens "404 — Página não encontrada". This affects companies that used Proposals and then disabled it.
- Cause: `lib/leads/radar-de-risco.ts:456-461` queries `crm_proposals` without checking the capability. `app/app/radar/_components/RiskRadarList.tsx:153` and `:185` always show the link, and `app/app/proposals/layout.tsx:20` returns `notFound()`.
- Fix: when "propostas" is absent from `capacidadesDaOrganizacao`, do not query or render either panel.
- Verification: confirmed in code.

**A14. Pipelines: "Sem resposta há X" shows time in the stage, but the cooling-off status is based on time since the last activity.**
- Observation: a deal with no activity for 29 hours that entered the stage 5 hours ago shows "Sem resposta há 5h" with an orange border. The number understates the urgency.
- Cause: the label uses `hoursInStage` (`lib/kanban/card-state.ts:111` and `:225`; `:834`, cited by the agent, is not the relevant line). Risk comes from `classifyRisk` using `last_activity_at` (`lib/leads/risk-radar.ts:70`).
- Fix: base the cooling-off label on hours since the last activity. Radar already returns `hours_since_activity`.
- Verification: confirmed in code.

**A15. Webhooks: "Últimos recebimentos" shows rejected submissions in green.**
- Observation: a submission without a name, phone number, or email appears as "Não entrou" in received leads but has a green dot in the source panel.
- Cause: `app/api/v1/webhooks/in/[token]/route.ts:268-282` logs `valid_signature: true, status: 'received'` before mapping and creating the lead. `SourceDetail.tsx:681` uses red only when `valid_signature === false`.
- Fix: update the log with the outcome (created or rejected, with the reason) and color the indicator accordingly.
- Verification: confirmed in code.

**A16. Meta Ads: saving a connection does not test the token.**
- Observation: an expired token, one that is too short, or one without `ads_read` shows "Conexão salva." and fails only later on the Meta Ads screen.
- Cause: `app/actions/settings/updateAdInsightsConnection.ts:148-161` only encrypts and saves the token. The code itself calls this "erro nº 1" (`app/app/settings/meta-ads/page.tsx:70-73`).
- Fix: call `/me/adaccounts` before saving and return a translated Meta error.
- Verification: confirmed in code.

**A17. Connections: the Telefone tab lets users register numbers without warning that telephony is an optional module and off by default.**
- Observation: the number is registered but never rings, and the screen does not explain why. The "Chamada de voz" tab has a warning.
- Cause: `components/connections/TelefoniaClient.tsx:104-120` has no module warning (telephony depends on `COMPOSE_PROFILES=telefonia` and a SIP trunk, according to `.env.example:156-172`, which was not opened for this check).
- Fix: detect when the module is off, show the same warning as `CanalVozClient.tsx:145`, and block registration.
- Verification: the missing warning was confirmed in code.

**A18. Cases: the timeline attributes every human decision to "Você", regardless of who made it.**
- Observation: Carlos opens a case Helena closed and reads "Você concluiu o caso". There is no way to tell who made the decision.
- Cause: `lib/ai/case-copy.ts:133-137` and `:151-152` use `HUMAN_ACTION_LABEL` without checking `actor_user_id`. Only the WhatsApp source gets special handling (`:146-150`).
- Fix: return the actor's name from the case GET; show "Você" only when `actor_user_id` matches the signed-in user.
- Verification: confirmed in code.

---

## A · Medium severity

**A19. Radar: a request remains visible after an agent records the next step in the Inbox.** Observation: returning to Radar from the menu within 30 seconds still shows the customer under "sem próximo passo". Cause: `salvar()` in `components/inbox/CRMSidePanel.tsx:204-212` does not invalidate `["leads-at-risk"]` (`hooks/leads/useAtRiskLeads.ts:33`), and `staleTime` is 30 seconds (`lib/query/client.ts:9`). Fix: invalidate `["leads-at-risk"]` when the request PATCH succeeds. Verification: confirmed in code.

**A20. Radar: there are two kinds of next step, and recording one does not clear the other warning.** Observation: the Radar row says "Sem próximo passo agendado"; the agent records the request's next step, but the warning remains. Cause: `RiskRadarList.tsx:295` checks for an appointment or scheduled follow-up, while `CRMSidePanel.tsx:1079` writes `demandas.proximo_passo`. Fix: rename the row warning to "No follow-up scheduled" or count the request's `proximo_passo`. Verification: confirmed in code.

**A21. Radar: taking over a deal from an AI agent does not update its row.** Observation: the conversation moves to the human agent and the button disappears, but the row still says "Agente: <nome>". Cause: `owner_kind === "ai"` takes precedence over `assignee_kind` in `RiskRadarList.tsx:236-240`. Fix: when `assignee_kind === "user"`, display "Agent: X · with human agent". Verification: confirmed in code.

**A22. Pipelines: a card marked won or lost keeps its orange border and "Sem resposta" label for up to 60 seconds.** Cause: the cooling-off indicator comes from `useAtRiskLeads` (`components/kanban/KanbanBoard.tsx:121-139`, polling every 60 seconds). Marking a deal won or lost invalidates only the board (`hooks/kanban/useUpdateLead.ts`, `onSettled`). Fix: invalidate `["leads-at-risk"]` when marking a deal won or lost or moving it. Verification: confirmed in code.

**A23. Pipelines: "Marcar como perdido" directs users to "Configurações › Funis" to create loss reasons, but that path does not exist.** Reasons are under "Etapas do funil" in the CRM group. Cause: `components/kanban/LoseLeadDialog.tsx:212`; the actual label is in `lib/navigation/catalogo.ts:519-520`. Fix: point to "CRM › Etapas do funil" and link to it. Verification: confirmed in code.

**A24. Calendar: "Sincronização Google" reports pending changes on an installation without Google.** Observation: every appointment shows "Há alterações aguardando sincronização.", and its owner sees "Tentar sincronizar novamente". Cause: `app/api/v1/agenda/agendamentos/[id]/route.ts:87` derives `configured` from how the appointment type is published without checking Google configuration or connectivity; see `components/calendar/SincronizacaoDoCompromisso.tsx:66-75` and `:158-160` and unconditional rendering in `DetalheDoCompromisso.tsx:140-147`. Fix: set `configured = false` when there are neither credentials nor an owner connection, so the UI shows "Somente no CRM". Verification: confirmed in code.

**A25. Calendar: the detail panel enables cancellation after 1 character, but the API requires 3.** Observation: entering "ok" and clicking the button returns an error. Cause: `components/calendar/DetalheDoCompromisso.tsx:366` uses `!reason.trim()`, while `app/api/v1/agenda/agendamentos/route.ts:136` uses `min(3)`; the list already requires 3 (`_client.tsx:1051`). Fix: `reason.trim().length < 3`. Verification: confirmed in code.

**A26. Calendar: the arrows in month view move 30 days, not one month.** Observation: starting on 31/01, one click jumps to 02/03 and skips February. Cause: `app/app/agenda/_client.tsx:452` (`passo = 30`, used at `:570` and `:579`). Fix: use `addMonths` in month view. Verification: confirmed in code.

**A27. Quick replies: the empty "/" menu says "Nenhum template. Crie em Configurações."** The screen is called "Respostas rápidas" and lives under Atendimento. Cause: `components/inbox/composer/TemplateMenu.tsx:35`. Fix: show "No quick replies. Create one under Atendimento › Respostas rápidas", with a link. Verification: confirmed in code.

**A28. Quick replies: a deleted reply remains in teammates' Inboxes for up to 60 seconds, and its image fails when used.** Cause: `hooks/inbox/useMessageTemplates.ts:38` (`staleTime: 60_000`, no realtime updates). Fix: refetch when the bar or "/" menu opens, or handle the attachment's 404 with a clear warning. Verification: confirmed in code.

**A29. Contacts: sorting by "Nome" does not use the name shown in the list.** Observation: Mariana, Roberto, Juliana… instead of A–Z; contacts without `display_name` go last. Cause: `components/contacts/ContactsTable.tsx:242` (`column="display_name"`) and `app/api/v1/contacts/_handler.ts:174` sort by display name, while the column shows `rotuloParaAEquipe`, which prioritizes `name`. Fix: sort using the same fallback sequence as the label (generated column or `coalesce`). Verification: confirmed in code.

**A30. Contacts: tag filter options come only from contacts that already match the filter.** Observation: after selecting one tag, others disappear. "Qualquer uma (OU)" cannot combine tags, and if the filter yields no results, "Tag" is disabled and the only way out is "Limpar filtros". Cause: `app/app/contacts/_client.tsx:133-145` derives options from `allContacts`; `:283` sets `disabled={tagOptions.length === 0}`. Fix: fetch tags for the whole organization and retain selected tags. Verification: confirmed in code.

**A31. Contacts: a search or filter with no results shows "Nenhum contato ainda — Contatos chegam automaticamente via WhatsApp ou Nuvemshop".** This also happens after typing 1 character and gives the impression that the database is empty. Cause: `app/app/contacts/_client.tsx:447-450` uses `EmptyContacts` (`components/empty/variants.tsx:61-62`) without distinguishing an empty database from no matches. Fix: show a no-matching-contacts state with "Limpar filtros". Verification: confirmed in code.

**A32. Contacts: "Iniciar conversa" appears with no connected WhatsApp number and returns "Sessão de canal não encontrada."** Cause: `components/contacts/ContactsTable.tsx:369-380` checks only `phone_number`; see also `app/api/v1/conversations/open-with-contact/route.ts:67-68`. Fix: hide or disable the button when there is no active session, with a warning that links to Connections. Verification: confirmed in code.

**A33. Contacts: "Duplicados" and "Juntar" are visible to all roles, but the route requires a manager.** Observation: an agent confirms the merge and receives 403. Cause: `app/app/contacts/_client.tsx:214-217` has no role check, while `app/api/v1/contacts/merge/route.ts:85` does. Fix: hide these actions from roles below manager. Verification: confirmed in the route code.

**A34. Contacts: bulk "Preencher campo personalizado" takes a free-text internal field name, and the server saves any key.** Observation: a typo creates a field that no screen displays, and the action appears to succeed. Cause: `components/contacts/BarraDeContatosEmLote.tsx:290-297` and `app/api/v1/contacts/bulk/route.ts:187-198`. Fix: offer a selector of fields defined in the pipeline and reject unknown keys on the server. Verification: confirmed in code.

**A35. Contacts: the "selecionar todos" checkbox selects items but does not deselect them.** Cause: `ContactsTable.tsx:222-236` calls `selecionarTodos`, which only adds to the selection (`hooks/contacts/useSelecaoEmLote.ts:32-38`). Fix: toggle the selection, clearing visible items if they are all selected. Verification: confirmed in code.

**A36. Contacts: the delete dialog says only "remove X e a conversa associada".** It does not warn that the customer's deals will be left without a customer (`crm_leads ON DELETE SET NULL`) or that messages disappear with the conversation. Cause: `ContactsTable.tsx:419`. Fix: list what will be deleted and what will be orphaned, as with appointments. Verification: the text was confirmed in code. The effect on `crm_leads` was not checked against the schema.

**A37. Tasks: the Editar and Apagar buttons are invisible on touchscreens.** Cause: `app/app/tasks/_components/ListaDeTarefas.tsx:162` (`opacity-0` + `group-hover`/`focus-within`). Fix: make them visible by default under `@media (hover: none)`. Verification: confirmed in code.

**A38. Tasks: two rules determine whether a task is overdue.** Observation: a task due today at 8 a.m., viewed at 2 p.m., appears under "Hoje" while counting as "1 atrasada" on the card and detail page. Cause: `lib/tarefas/tipos.ts:179-180` groups by the start of the day, while `:113-120`/`:136-148` use the exact time. The comment at `:131-134` says the rules are the same. Fix: use one function for both. Verification: confirmed in code.

**A39. Agents: paused agents show a "Rascunho" badge, and the "Pausado" filter returns nothing.** The filter also lacks a "Rascunho" option. Cause: `app/app/ai/agents/_components/AgentStatusBadge.tsx:44-45` maps "parado" to `draft`; the filter offers `paused` (`AgentsListFilters.tsx:49`). Fix: distinguish `paused` (with `paused_at`) from `draft` (never published) and align the filter. Verification: confirmed in code.

**A40. Agents: in Execuções, every run detail shows "Steps 0" and "Sem trace disponível.", and "Ver conversa" never appears.** Cause: the route deliberately returns `null` for `steps_count`, `tool_calls`, and `conversation_id` (`app/api/v1/ai/agents/[id]/runs/route.ts:106`, `:121-122`), and `app/app/ai/agents/[id]/_components/RunDetailDrawer.tsx:87` (and `RunsTable.tsx:141`) substitutes 0 for `null`. Fix: show "—" for null values and hide the trace when no trace data is available. Verification: confirmed in code.

**A41. Agents: "Aplicar como versão nova" publishes immediately, without a draft or the confirmation shown by Publicar.** Cause: the header of `app/api/v1/ai/agents/[id]/proposals/[pid]/apply/route.ts` says the click itself is the human approval step, and `ProposalsPanel.tsx:101` calls the route directly. Fix: open the same `PublishConfirmDialog` before applying. Verification: confirmed in code.

**A42. Agents: the "Publicado" badge does not warn when an agent cannot respond because its key is missing.** Cause: `deriveAgentStatus` and `AgentCard.tsx` do not check credentials. This happens only if the key disappears after publication, since publishing already requires one. Fix: show a missing-key badge when `credential_id` is null and the installation has no provider key. Verification: confirmed in code that the badge does not account for the key.

**A43. Follow-ups (plausible): on official WhatsApp, fixed-text messages are sent without checking the 24-hour window.** Clinic templates trigger after 24 hours or more of silence, so Meta is likely to reject them on that channel. Cause: `lib/followup/enviar-texto-fixo.ts:293-299` checks only the media path. Fix: apply the same rule to text and warn in the builder and gallery. Verification: the missing text check was confirmed; Meta's rejection was not reproduced.

**A44. Cases: a case marked "Aguardando o cliente" never expires.** The `lead_unresponsive` event is in the CHECK constraint and has a label, but nothing emits it. The stale-case watcher only checks `awaiting_human`. Cause: `lib/ai/case-copy.ts:122`, `app/api/v1/cron/case-stale-watcher/route.ts:123`, `:196`. Fix: have the watcher expire `awaiting_lead` cases after a timeout and emit `lead_unresponsive`. Verification: confirmed in code.

**A45. Connections: deleting a disconnected number does not show what depends on it.** Observation: "Não foi possível verificar o que está ligado a este número" appears when the WhatsApp service is not responding. Cause: `app/api/v1/channel-sessions/[id]/route.ts:178` calculates the impact, but `:211-213` returns 502 before delivering it. Fix: with `impact=1`, return the impact even if the live check fails. Verification: confirmed in code.

**A46. Connections: "N números conectados" counts all numbers, including disconnected ones.** Cause: `components/connections/ConnectionsClient.tsx:395` (`list.length`). Fix: count only numbers with status `WORKING`, or change the label to "N numbers in the list". Verification: confirmed in code.

**A47. Connections: without an official channel, "Templates da Meta" tells users to connect through "Conexões WhatsApp", which does not exist.** The correct destination is the "Conexão" subtab under "API Oficial (Meta)". Cause: `components/connections/TemplatesClient.tsx:168-169`. Fix: correct the text and link to the subtab. Verification: confirmed in code.

**A48. Connections: clearing "Teto diário de envios" and saving does not remove the limit.** The empty field suggests there is no limit, but 300 remains. Cause: the placeholder is set in `components/connections/AntiBanSheet.tsx:522`; the empty field is omitted from the request (`:206-208`); and the column is `NOT NULL DEFAULT 300` (`supabase/baseline.sql:1340`). Fix: show "300 (default)" as the placeholder and validate the field as required. Verification: confirmed in code.

**A49. Connections (likely): closing "Conectar novo WhatsApp" without pairing leaves an orphaned number and shows a red disconnection banner on every screen.** Cause: clicking creates the session (`ConnectionsClient.tsx:274-282`), and `SCAN_QR_CODE` is included in `STATUS_QUE_AVISAM` (`lib/channels/health.ts:53`). Fix: do not warn about sessions that never reached `WORKING`, and clean up abandoned pairings. Verification: session creation on click and the warning status were confirmed; cleanup behavior was not checked.

**A50. Connections (likely): the disconnected-connection banner does not update as users navigate.** It neither appears when the number disconnects nor disappears when it reconnects until the page is reloaded. Cause: `components/app/ConexaoCaidaBanner.tsx:43` receives its list from the server layout (`app/app/layout.tsx:144`, `:321`) and neither queries nor calls `refresh` on its own. Fix: give it a dedicated query with polling or realtime updates. Verification: the lack of refresh was confirmed in code; the effect was not reproduced.

**A51. Webhooks: the "Fonte ativa" toggle reverts after pausing or activating a source.** Observation: "Fonte pausada." appears, but the toggle and the "Ativa" badge stay unchanged until the panel closes. Cause: `app/app/webhooks/_components/SourceDetail.tsx:705` reads the `source.is_active` snapshot, and `onSuccess` (`:711-712`) only shows the notification. Fix: store the PATCH response in local state, as the panel does for other toggles. Verification: confirmed in code.

**A52. Webhooks: "Formulário pronto" shows visitors raw JSON when "URL de obrigado" is unset.** Observation: visitors see `{"data":{"lead_id":…}}` or a JSON error. Cause: `app/api/v1/webhooks/in/[token]/route.ts:337-341`. Fix: return an HTML thank-you page or error page for form submissions. Verification: confirmed in code.

**A53. Webhooks: after a source is created, its "URL de obrigado", pipeline, and entry stage cannot be viewed or edited.** Cause: the fields appear only in `CreateSourceDialog.tsx`; `SourceDetail.tsx` does not use `redirect_to`, `pipeline_id`, or `stage_id`. Fix: add all three fields to the source panel. Verification: confirmed in code.

**A54. Webhooks (plausible): the WordPress instructions do not work with Contact Form 7.** The fields `your-name` and `your-email` result in `sem_campo_mapeavel`; the seed data itself shows the rejection. Cause: the text in `SourceDetail.tsx:502-506`. Fix: map CF7 field names or explain how to map them. Verification: the text was confirmed; mapping was not checked.

**A55. Performance: users with the "viewer" role see "Desempenho" in the menu and reach an error screen that blames the network or the plan.** Cause: `lib/navigation/catalogo.ts:845-852` has no `minRole`, but every route requires `agent` (`app/api/v1/metrics/atrito/route.ts:99`, `attendants/route.ts:60`, `serie/route.ts:66`). The error text is in `app/app/metrics/_components/MetricsClient.tsx:104-105`. Fix: add `minRole: "agent"` to the catalog. Verification: confirmed in code.

**A56. Performance: "Passagens para humano" counts only handoffs with a linked deal.** Cause: `supabase/baseline.sql:32139` counts `crm_lead_activities type='handoff_triggered'`, which is recorded only when there is a lead (`lib/mcp/tools/handoff.ts:6`). Fix: count `ai.handoff_triggered` in `event_log`. Verification: confirmed in code.

**A57. Meta Ads: the screen says figures arrive "no momento em que você clica em Atualizar", but fetching is automatic.** Observation: the query runs when the screen opens and whenever the account or date range changes, costing 2 calls from the Meta quota each time. Without a connected account, the button mentioned does not even appear. Cause: `app/app/ads/meta/page.tsx:67`; `hooks/ads/useMetaAds.ts:74-93` uses `enabled: Boolean(contaId)`, and the `queryKey` includes the period. Fix: fetch only on click (`enabled: false` + `refetch`) or correct the copy. Verification: confirmed in code.

**A58. Activities: the count on "Por etiqueta" does not match the list its link opens.** Observation: the row shows "2", but the Inbox opens with 4. Cause: the report counts only conversation tags within the period (`app/api/v1/reports/tags/route.ts:350`); the link omits the period (`TagReportClient.tsx:155`), and the Inbox filter includes contact tags (`lib/inbox/marcador-da-conversa.ts:85`). Fix: use the same rules on both sides: pass the date range and conversation-only mode in the link, or include contact tags in the report. Verification: confirmed in code.

**A59. Inbox: the "?" shortcut (Shift+/) does not open "Atalhos de teclado", the only way to access that help.** Reproduced: Shift+/, "?", and Shift+Slash open nothing; "j" works. Cause: `components/inbox/InboxKeyboardShortcuts.tsx:71` registers `"shift+/"`, which the shortcut library does not match when the keyboard produces "?". Fix: register the resulting key (`"?"` with `useKey`) and cover it with a UI test. Verification: the line was confirmed and the defect reproduced.

**A60. Inbox: a newly added contact tag does not appear on the detail panel when the open conversation is not in the current list tab.** Reproduced twice: in Fila, with `?id=` for a conversation in Minhas, PATCH returns 200 and the tag is in the database, but the panel does not show it. It appears with `?filter=all`. Cause: not identified in this review; the panel probably reads from the tab's list cache. Fix: read the contact from the conversation's own query, not the list. Verification: reproduced; cause unconfirmed.

**A61. Inbox: after "Assumir e responder" on a handoff card, "Assumida por <nome>" appears late or only after a reload.** Cause: `hooks/inbox/useClaimConversation.ts:22-23` and `:27-28` invalidate `["conversations"]` and `["conversation", id]`, but not `["passagens", id]` (`hooks/inbox/usePassagensDaConversa.ts:37`). Fix: invalidate `["passagens", conversation_id]` on success. Verification: confirmed in code and reproduced.

**A62. Inbox: list rows show only the contact's tags, never the conversation's tags.** Observation: people arriving through the Por etiqueta link see conversations with no visible tags, making the filter look broken. Cause: `components/inbox/ConversationListItem.tsx:172` (`c.tags`). Fix: combine conversation and contact tags in the row. Verification: confirmed in code.

---

## A · Low severity

| # | Screen | What the user sees | Cause | Fix | Verification |
|---|---|---|---|---|---|
| A63 | Calendar | Every list row says "Agendamento", never the type ("Sessão de fisioterapia") | `app/app/agenda/page.tsx:301-321` does not populate `tipo`; `components/calendar/HistoricoDaAgenda.tsx:241` falls back | Include the type name by joining `calendar_event_types` | Confirmed |
| A64 | Calendar | "Mensagem do cliente usada como evidência" appears on appointments without a customer and is always empty | `components/calendar/DetalheDoCompromisso.tsx:273-293`; the route only fetches messages with `contact_id` (`[id]/route.ts:48`) | Hide the field without `contact_id` and reword the evidence label | Confirmed |
| A65 | Calendar | The Google card shows `GOOGLE_CALENDAR_CLIENT_ID/SECRET` and tells all members to "registrar no console" | `lib/calendar/google/config.ts:271-272`; `CartaoDaConexaoGoogle.tsx:96-110`; `page.tsx:272` always passes it through | Show technical details only to admins | Confirmed |
| A66 | Calendar | Opening an appointment by name drops `?tipo=`, so pressing F5 goes back to the first type | `HistoricoDaAgenda.tsx:236` | Preserve `tipo` in the link | Confirmed |
| A67 | Calendar | An appointment with no type offers Remarcar and returns "O tipo deste agendamento não existe mais." | `_handler.ts:572-579` | Hide Remarcar when the type is missing or show an accurate message | Confirmed |
| A68 | Calendar | The "Remarcar" panel does not identify the appointment being moved | No file cited | Include the customer, day, and time in the header, as on the cancellation panel | Seen in screenshot |
| A69 | Quick replies | No audio preview in "Enviar anexo"; it shows `uuid.wav`, "Legenda", and "Remover imagem" | `components/inbox/composer/AttachmentPreviewDialog.tsx:62-66`, `:88` | Add an audio player, a readable name, and a generic label | Confirmed |
| A70 | Quick replies | In the "/" menu, audio replies have no 🎧 and the row is blank | `TemplateMenu.tsx:44-45` (the toolbar has it: `BarraDeRecursos.tsx:42`) | Use the same indicator as the toolbar | Confirmed |
| A71 | Inbox | The "Ontem" separator covers the "Por que a IA passou para você" card header | No file cited | Adjust stacking (z-index/sticky) | Seen in screenshot |
| A72 | Pipelines | The Calendário tab says "não tem campo de data" despite "Fechamento previsto" | `components/kanban/CalendarioDoFunil.tsx:168-174` | Offer expected closing date as a default field | Confirmed |
| A73 | Pipelines | New organizations start with the "Pedidos" e-commerce pipeline and retail loss reasons | `supabase/baseline.sql:716-729` | Review the default for users who skip the pipeline step in onboarding | Partial: onboarding already offers niche pipelines (`lib/onboarding/pacotes-de-funil.ts`); e-commerce remains the default when skipped |
| A74 | Contacts | The detail page does not offer "Iniciar conversa" for a contact with a phone number and no conversation | `app/app/contacts/[id]/_client.tsx:362`; `components/kanban/ConversaNoDossie.tsx:37-41` | Pass `contactId`/`phone` | Confirmed |
| A75 | Contacts | Exported CSV uses commas and English headers; Brazilian Portuguese Excel opens it in one column (plausible) | `lib/contacts/exportar.ts:111-113` | Use `;` and Portuguese headers, or make it configurable | Format confirmed; Excel behavior untested |
| A76 | Tasks | The task badge overlaps "agora em <etapa>" on the card | `components/kanban/KanbanCard.tsx:304-316` | Let the badge shrink or wrap | Structure confirmed; overlap seen in screenshot |
| A77 | Tasks | Calendar opens "Editar tarefa" for read-only users, and Salvar returns 403 | `CalendarioDeTarefas.tsx:141-144` ignores `podeEditar` | Open read-only when the user lacks permission | Confirmed |
| A78 | Tasks | "+N mais" in the calendar is not clickable | `CalendarioDeTarefas.tsx:159-163` | Open the day's list | Confirmed |
| A79 | Agents | The "Arquivado" filter returns nothing without "Incluir arquivados" | `AgentsList.tsx:33-34` | Include archived agents when "Arquivado" is selected | Confirmed |
| A80 | Agents | "Despausar" appears for agents that were never published and always fails | `AgentRowMenu.tsx:49`; `_actions.ts:103-108` | Show it only with `paused_at` | Confirmed |
| A81 | Agents | "Reverter" appears on the currently published version and creates an identical copy | `VersionHistory.tsx:140-141` | Exclude the current version | Confirmed |
| A82 | Agents | Two "Estilo de resposta" cards; the second says "Desligada por você" even though no one chose it | `AjustesDeEstilo.tsx:29`, `:45-47` | Rename it and say it is off by default | Confirmed |
| A83 | Agents | "Fuso horário" is a free-text field that expects `America/Sao_Paulo` | `TriggerEditor.tsx:200-206` | Time zone selector (`Intl.supportedValuesOf`) | Confirmed |
| A84 | Agents | With unsaved changes to a published agent, the warning says "Sem rascunho para publicar." | `lib/ai/agents/bloqueio-de-publicacao.ts:102-104` (check order) | Check `alteracoesNaoSalvas` first | Confirmed |
| A85 | Follow-ups | The builder opens an installed template with "Início" and the end off-screen | `lib/followup/modelos/escada.ts:44`; `FlowCanvas.tsx:384` has no `minZoom` | Lower `minZoom` or use a multi-row layout | Missing `minZoom` confirmed |
| A86 | Follow-ups | When the agent editor is scrolled to Follow-up, the left half is blank | No file cited | Investigate the layout | Unconfirmed (seen in screenshot) |
| A87 | Cases | A long title cannot be read: truncated in the list and absent from the detail page | `CaseList.tsx:134`; `CaseDetail.tsx` does not use `title` | Show the title on the detail page and add `title=` in the list | Confirmed |
| A88 | Cases | "Abrir IA › Provedores" appears for all roles and leads to /403 | `CaseChatPanel.tsx:265-267`; `app/app/ai/providers/page.tsx:27` | Hide from roles below manager | Confirmed |
| A89 | Cases | Closed cases still show "Conversar sobre o caso — Pergunte antes de decidir." | No line cited (`CaseChatPanel.tsx`) | Reword it or hide it for closed cases | Seen in screenshot |
| A90 | Cases | On a fresh installation, "Modelo padrão" appears selected before a key has been configured | No file cited | Indicate the missing key in the selector | Seen in screenshot |
| A91 | Webhooks | Buttons to copy the address and secret have no `aria-label` | `SourceDetail.tsx:377-384`, `:581-588` | Add `aria-label` | Confirmed |
| A92 | Webhooks | The "Fonte ativa" toggle does not respect `webhooks.manage` | `SourceDetail.tsx:704-716` (only `isPending`) | `disabled={!podeGerirWebhooks}` | Confirmed |
| A93 | Performance | With "Mês" selected over 30 days, "Ganhos por período" shows 1 point, invisible without a marker | `app/api/v1/metrics/serie/route.ts:87`; `SeriePanel.tsx:168` (`dot={false}`) | Show a marker for a single point or use a monthly window | Confirmed in code; not reproduced |
| A94 | Performance | The "Insistência" note says "demandas que passaram por atendimento humano", but N counts requests with an agent case (plausible) | `lib/metrics/atrito.ts:219`; `insistencia` CTE in the baseline | Match the copy to the measurement | CTE not checked |
| A95 | Activities | "Últimos 7 dias" draws 8 bars (30 → 31), and Por etiqueta uses a different rule | `lib/reports/atividades.ts:206-210` vs. `lib/reports/etiquetas.ts:61-65` | Use the same full-day window for both | Confirmed |
| A96 | Activities | Latent: an `actor_kind='contact'` action would show a filled dot but count under "Automático" | `lib/leads/activity-vocabulary.ts:368` vs. `lib/reports/atividades.ts:188-192` | Align the two mappings | Confirmed (nothing currently writes `contact`) |
| A97 | Meta Ads | No walkthrough for generating the token in Meta for Developers | `app/app/settings/meta-ads/page.tsx:76` | Add a short guide with a link and expiration warning | Copy confirmed |

---

## B · Minor cosmetic issues

- **Radar:** "venceu em 2026-10-22" with an unformatted date (`RiskRadarList.tsx:157`); outdated comment about fixed windows (`lib/leads/risk-radar.ts:14`).
- **Calendar:** the same statuses have different names: Confirmado/Realizado/Não compareceu in the list (`lib/calendar/tipos.ts:95-101`), and Agendado/Compareceu/Faltou on the detail screen (`DetalheDoCompromisso.tsx:194-199`).
- **Quick replies:** literal backticks and "fila de anexos" in the audio help (`TemplateFormDialog.tsx:396`, `:323`; also in Spanish, `lib/i18n/dicionario.ts:10960`); "Scripts salvos" (`app/app/templates/page.tsx:31`, `catalogo.ts:214`); `aria-label` "Templates de script" (`TemplateMenu.tsx:32`).
- **Pipelines:** the technical slug stays next to the name after renaming ("Pacientes /pedidos", `app/app/kanban/_client.tsx:314`, `:590`); "neste pipeline" and an e-commerce placeholder in Novo Lead (`NewLeadDialog.tsx:353`); "custom fields" (`settings/tenant/pipelines/page.tsx:72`); the cooling-off card footer shows "em <etapa>" without elapsed time (`KanbanCard.tsx:314-316`).
- **Contacts:** raw source labels such as "manual" and "import_csv" on the detail page (`[id]/_client.tsx:440`); "Customer 360" in the subtitle (`_client.tsx:193`); jargon in bulk and merge dialogs ("com auditoria por contato", "dono validado um a um", "vira registro de fusão", `BarraDeContatosEmLote.tsx:198-199`, `:238`); "Mudou de estágio" instead of "etapa" (`lib/leads/activity-vocabulary.ts:107`, `:223`, also visible in Activities); repeated sentence on the Carteira panel.
- **Tasks:** "Outubro De 2026" (`capitalize` in `CalendarioDeTarefas.tsx:85`).
- **Agents:** English jargon on the Teste, Execuções, and Histórico tabs ("provider", "dry-run", "sample", "Tokens in/out", "Custo (cents)", "Steps", "Diff", "superseded", "revert"; `TestPanel.tsx`, `VersionHistory.tsx`); raw values on the card ("rag_bot" and the "default" badge, `AgentCard.tsx:78-80`, `:92-93`); unexplained "~N tokens" and "Tools adicionadas"/"Prompt:" (`PublishConfirmDialog.tsx:100`, `:109`); Segurança copy with "Jev" and contradictory wording (not found in this checkout, so it comes from another branch or the database); the example "8h às 18h" versus the 8h–20h default (not checked).
- **Follow-ups:** Fila shows the raw step ID ("resposta-2") instead of its name (`app/api/v1/ai/followups/queue/route.ts:117`), and the empty state says "Enrollments ativos" (`QueueTab.tsx:199`); jargon such as "Handoff", "Rollback", "nó", "aresta", "Inscrições", and "lead" (`FlowsList.tsx:176`, `PublishBar.tsx`, `NodePalette.tsx:39`).
- **Cases:** the menu description, "Os atendimentos que o agente conduziu…", does not describe what the screen shows (`lib/navigation/catalogo.ts:652`); the provider warning tells even admins "Peça a quem administra" (`CaseChatPanel.tsx:262`).
- **Connections:** raw status "WORKING" (`CanalOficialClient.tsx:96`, `CanalParceiroClient.tsx:156`); jargon such as "E.164", fields in "ms", "accountIds", "WABA", and "Ressincronizar webhook"; the hint says "Salvar" but the button says "Buscar perfis", and "Zernio" appears without context (`RedesSociaisClient.tsx:247`); nontechnical users see `WACALLS_API_BASE_URL` (`CanalVozClient.tsx:148`).
- **Webhooks:** Spanish placeholder "https://tusitio.com/gracias" outside `t()` (`CreateSourceDialog.tsx:152`); raw codes "http_404"/"redirect_not_followed" in Activity (`ActivityTab.tsx:366`, `call-webhook.ts:491`); help pointing to `docs/integration/webhooks-de-saida.md` (`ActionConfigForm.tsx:943`); "Run" in resend messages (`automation-rules/runs/[runId]/resend/route.ts`); technical blocks (external_id, ai_service_consent) at the top of the source panel.
- **Performance:** `` `visibility_mode='own'` `` and "Limiar de 0,7" on screen (`lib/metrics/atrito.ts:291`); decimal points, as in "27.8%" (`atrito.ts:419`, `:423`); durations over 1 hour still shown in minutes, as in "136min 46s" (`lib/metrics/canais.ts:91-98`); "p90", "Vetos por execução", "Turnos (mediana)", "balde"; the description "nos últimos 30 dias" also applies to Pipeline and Forecast, which are point-in-time snapshots (`catalogo.ts:848`).

---

## C · Outside the product

16 items, all from the capture environment or course seed data. The capture browser runs in en-US and shows `mm/dd/yyyy`, AM/PM, and "Choose File"; Playwright lacks `locale: 'pt-BR'` and `timezoneId: 'America/Sao_Paulo'`. The assembly tool's numbered badge covers nearby text and buttons. Captures and reviews are indexed only by lesson, and `conhecendo-a-tela` exists in 7 modules, so images overwrite one another. **A Quick replies screenshot exposed a webhook URL containing its token: check before publishing.** Seed issues: Fernanda's message fails without explanation; opening hours differ between lessons; impossible chronology (last activity before creation); duplicates with identical phone numbers; the "Pacientes" pipeline has slug `/pedidos` and e-commerce stages; an audio clip shows 0:00 and an image shows as a green square; the "Turma de Pilates" group appears as a contact; tasks lack the production emitter, leaving the timeline empty; the agent model is saved as `anthropic/claude-sonnet-4-6`, which leaves "Modelo" empty and repeats the provider on the card (`course/semear-demonstracao.ts:267`, whereas the product format has no prefix). The seed is not reset between captures, so test leads accumulate and an edit does not appear in subsequent screenshots. The address shows `127.0.0.1` because the public URL is missing. Quick reply order varies between captures despite the tie-breaker (`ordem`, `updated_at`, `id`). The chart was captured mid-animation.

## D · Review of new modules — resumed on 26/10/2026

The course grew to 61 modules, 259 lessons, and 1097 steps. This follow-up examined the authorship and reviews of the 46 new modules. Screenshots for these modules were taken on 24 and 26/10 from app version **1.89.0**; the assembly checkout was rebased afterward. These reports therefore **do not establish the product's current state after the rebase**. This task fixed no product defects.

The [detailed inventory with provenance](achados-revisao-2026-10-26.json) preserves the full description, cited files, and source of each observation. Findings from the skeptical and visual reviews with the same cause were combined. LGPD deadlines, audit labels, SMTP recovery, billing, and extensions are cross-referenced without creating a second defect for each screen. Additional visual observations are listed separately in that file and below; they have not been independently reproduced. Environment and course notes and rejected suggestions are categorized with reasons and were not promoted to confirmed defects.

**Evidence standard:** “code review” below means the cause was identified by reading the code, **not reproduced**. Hypotheses remain labeled as such in the inventory. Only three causes were specifically rechecked in this follow-up: impossible WhatsApp statuses on the dashboard, token scopes offered without consumers, and CNPJ accepted as unnormalized text. UI verification for the new modules requires the controller to recapture and review the screens.

### admin-audit

- **D001 · code review.** "Limpar" clears the date filter, but the fields still show the dates. components/admin/audit/AuditFiltersAdmin.tsx:206-209 calls onChange({}), and the datetime-local fields on lines 238-256 do not have a controlled value.
- **D002 · code review.** Query errors look like an empty list. app/admin/(protected)/audit/_client.tsx:24-27 ignores isError, so any 400 or 500 becomes "Nenhum evento encontrado / Ajuste os filtros" (AuditTable.tsx:90-93) with the count at "0 eventos". Source: `(app/api/v1/admin/audit/route.ts:15`.
- **D003 · code review.** The company filter offers only the first 30 companies. hooks/useAdminTenants.ts:48 requests limit=30, and _client.tsx:16-22 never calls fetchNextPage (the comment says "up to 200").
- **D004 · code review.** The Actor column displays the raw user ID: AuditTable.tsx:153 applies maskEmail to actor_user_id, which is an ID, not an email address.
- **D005 · code review.** The Actor field's 400 ms delay survives Limpar. Source: `AuditFiltersAdmin.tsx:174-183,`.

### admin-cadastro

- **D006 · code review.** The toggle promises a redirect that never happens: _form.tsx:60 says 'Quem abrir a tela de cadastro sem convite vê um aviso e é levado ao login', but app/(public)/signup/page.tsx:76-95 only shows the warning and an 'Entrar' button.
- **D007 · code review.** The warning for nontechnical administrators uses jargon: 'GoTrue', 'VPS', 'Em GoTrue próprio', and 'DISABLE_SIGNUP=true' in app/admin/(protected)/cadastro/page.tsx:82,97,113-116.
- **D008 · code review.** A queue without notifications (Living System: an output with no consumer): a new request does not notify the installation administrator (only an audit entry in app/actions/auth/recoverOrganization.ts:156-163), and the decision does not notify the requester (app/actions/registration/decide.ts:91-113 only saves and audits).
- **D009 · code review.** Rejections apply only while 'Cadastro com aprovação' is enabled: app/get-started/page.tsx:52-54 and recoverOrganization.ts:142-147 consult the request only in that mode. When the toggle is off, rejected accounts can open their own company without approval.
- **D010 · code review.** Pending requests go stale: someone who opens a company after the toggle is turned off keeps a 'pending' request forever because nothing closes it. The request reappears in the /admin/cadastro queue if the toggle is enabled again (lib/auth/registration-requests.ts:66-74).

### admin-cobranca

- **D011 · code review.** components/admin/tenants/CardDeCobranca.tsx:151: the warning 'Suspensa por falta de pagamento. Source: `(app/api/v1/admin/tenants/[id]/assinatura/route.ts:186-187`.
- **D012 · code review.** app/admin/(protected)/cobranca/_planos.tsx:212: the 'Plano do cadastro' badge remains on an archived plan because it does not check arquivado_em. Source: `(supabase/baseline.sql:47669`.
- **D013 · code review.** app/admin/(protected)/cobranca/_visao-geral.tsx:101: 'mais de 7 horas: confira se o agendador está rodando.' uses jargon ('agendador', the Compose scheduler service) and gives nontechnical resellers no actionable next step.
- **D014 · hypothesis.** app/admin/(protected)/cobranca/_conexao.tsx:150: the screen says Stripe 'aceita boleto' unconditionally, but Checkout does not specify payment methods (lib/billing/provedores/stripe.ts:52).

### admin-configuracao

- **D015 · code review.** app/admin/(protected)/configuracao/page.tsx:35: the email panel summary says "Sem isto o sistema não envia convite para a equipe nem recuperação de senha." This became outdated after the key and sender moved to /admin/email (DEC-009).
- **D016 · code review.** lib/installation/catalogo.ts:282: the explanation of "Chave que tranca as credenciais" says "inclusive as que você digita nesta tela".
- **D017 · code review.** app/actions/admin/salvarConfiguracaoDaInstalacao.ts:75-83: SUPPORT_EMAIL and LGPD_DPO_EMAIL are saved without email-format validation. Source: `(billing/page.tsx:80`.
- **D018 · code review.** lib/installation/catalogo.ts:148: the support email explanation ("mostra a quem usa") promises more than it delivers. Source: `(app/account-suspended/page.tsx:96-100`.

### admin-dashboard

- **D019 · code review.** The 'Alertas WAHA' card and WhatsApp alerts do not work: the route filters channel_sessions.status for ('ban_suspected', 'disconnected_unexpected') or 'disconnected' (app/api/v1/admin/dashboard/kpis/route.ts:80 and 121), but the schema accepts only STARTING, SCAN_QR_CODE, WORKING, STOPPED, and FAILED…
- **D020 · code review.** 'Pendentes >10min' and the 'Overflow' alert count only status = 'pending' (kpis/route.ts:73 and 170), ignoring 'open', even though the canonical queue is open + pending (lib/schemas/messaging.ts:285).
- **D021 · code review.** The alert count stops at 20: kpis/route.ts:339 truncates the result before returning it, and AlertsBanner.tsx:39 presents that truncated count as the actual total.
- **D022 · code review.** The Overflow alert reads at most 2,000 pending conversations across the entire installation (kpis/route.ts:171).
- **D023 · code review.** The 'Budgets IA' card and 'IA Budget' alert use ai_budgets.current_month_consumed_cents, a counter that only increases and is recalculated only by install.sh or update.sh (baseline.sql:11500-11516 and 13232-13235). Source: `kpis/route.ts:229-253`.
- **D024 · code review.** 'LGPD em Risco' excludes requests with status 'failed' (kpis/route.ts:86 and 137).
- **D025 · code review.** The 'alerts-platform' realtime channel has a listener (hooks/useAlertsRealtime.ts:39), but nothing broadcasts on it: the only other occurrence just creates the channel (lib/realtime/channels.ts:13).
- **D026 · code review.** Jargon and inconsistent labels appear on the screen for nontechnical users: 'Visão cross-tenant' (_client.tsx:48), 'Tenants Ativos' (KPICards.tsx:57), 'Alertas WAHA' (KPICards.tsx:79), and 'Overflow' (AlertItem.tsx:20). Source: `(kpis/route.ts:287`.

### admin-destinos-internos

- **D027 · code review.** lib/recursos-opcionais/catalogo.ts:212 describes Destinos internos as something that 'Libera endereços da rede interna, como um modelo de IA rodando na própria máquina.' This is false. Source: `(lib/ai/provider-validators.ts:351,`.
- **D028 · code review.** app/app/ai/providers/_components/PainelDeProvedores.tsx:661 points to a path that does not exist: 'só funciona se quem administra a instalação o tiver liberado em Destinos internos — e, mesmo liberado, ele não vale para o endereço que esta empresa escolhe aqui'.
- **D029 · hypothesis.** Even when allowlisted, an internal address using HTTP is rejected by the actual server: unsafe_url:https_required (outbound-url.ts:28-30) runs before the allowlist exception (destinos-internos-autorizados.ts:300-303).
- **D030 · code review.** app/admin/(protected)/destinos-internos/_form.tsx:28: after saving, the field is not updated with the list actually stored (deduplicated and normalized by the action in updateDestinosInternos.ts:64-74).
- **D031 · code review.** Only the site process clears the cached list after saving (destinos-internos-autorizados.ts:265).

### admin-email

- **D032 · code review.** The 'Nome que aparece como remetente' field (app/admin/(protected)/email/_form.tsx:216) is ignored for invitations, LGPD deliveries, and deadline notices.
- **D033 · code review.** The explanation for 'Chave do serviço de e-mail' (lib/installation/catalogo.ts:126-127) says 'Sem ela o sistema não consegue enviar e-mail nenhum — nem convite para a equipe, nem recuperação de senha'.
- **D034 · code review.** The screen does not say which external service is supported. Source: `(lib/email/resend.ts:71-74`.
- **D035 · code review.** Saving the 'Serviço externo de envio' card does not update the rest of the screen. salvarConfiguracaoDaInstalacao and voltarConfiguracaoAoPadrao only call revalidatePath('/admin/configuracao') (app/actions/admin/salvarConfiguracaoDaInstalacao.ts:114,144), and CampoEditavel does not call router.refresh().
- **D036 · code review.** The custom-server flow requires saving before testing. 'Testar conexão' checks only saved settings (lib/email/smtp.ts:97-99), and saving immediately routes ALL email through the custom server, with no automatic fallback to the external service (lib/email/roteador.ts:14-29, 83-85).
- **D037 · code review.** The warning banner uses jargon and a URL as its link text: 'Sem SMTP configurado' and 'Configurar em /admin/email' (components/admin/AvisoSemSmtp.tsx:42,51). Source: `(components/admin/AdminSidebar.tsx:72`.
- **D038 · hypothesis.** In the test error, only rejection with code 535 becomes 'recusou o usuário e a senha'. Source: `(lib/email/smtp.ts:104-105`.

### admin-extensoes

- **D039 · code review.** The phrase "X de Y empresa(s) com ela ligada" (app/admin/(protected)/extensoes/page.tsx:64, 67-73, 145-147) uses as its denominator the number of companies with a row in organization_extensions, not the server's total company count.
- **D040 · code review.** The two screens use different terms for the same state: Admin says "ligada" (page.tsx:147), while the company screen says "Ativa"/"Desativada"/"Ativa no CRM" (components/extensions/InstalledExtensionCard.tsx:159-160).
- **D041 · code review.** Admin lists ALL approved catalogs (page.tsx:54, with no limit), but the company screen reads only the 8 most recent (lib/extensions/service.ts:307-311, .limit(8)).
- **D042 · code review.** The Admin query of organization_extensions (page.tsx:64) is not paginated.

### admin-google

- **D043 · code review; complements A65.** Jargon for non-admins: in Calendar, users who do not administer the installation see 'Quem instalou o sistema precisa configurar GOOGLE_CALENDAR_CLIENT_ID e GOOGLE_CALENDAR_CLIENT_SECRET', with variable names in code styling (app/app/agenda/_components/CartaoDaConexaoGoogle.tsx:74-80; the list comes from…
- **D044 · code review.** Misleading promise for admins: 'Falta cadastrar o aplicativo do Google desta instalação. Source: `(CartaoDaConexaoGoogle.tsx:70`.
- **D045 · code review.** A nonexistent button: the data-testid=google-tem-no-ambiente notice says 'apagar o que está aqui faz o sistema voltar a usar as do arquivo' (app/admin/(protected)/google/_form.tsx:129), while the action comment says 'apagar é outro botão' (app/actions/settings/updateGoogleOAuth.ts:61).
- **D046 · code review.** A technical error shown to nontechnical users: if encryption is unavailable, the error notice says 'cifra indisponível nesta instalação (GUC app.nuvemshop_oauth_key ausente) — o segredo não foi gravado' (app/actions/settings/updateGoogleOAuth.ts:122-126).
- **D047 · code review.** Saving does not validate anything with Google: any ID of at least 10 characters and any key matching [A-Za-z0-9_-] are saved with 'Credenciais do Google salvas.' (updateGoogleOAuth.ts:57-85, 131-143).
- **D048 · code review.** Text in _form.tsx is not internationalized: 'Última alteração em ...' (line 147), 'Salvando…'/'Salvar' (171), the 'ID do cliente' label (85), and the instruction 'Cole exatamente isto em "URIs de redirecionamento autorizados"...' (79-80) do not use t().

### admin-inbox

- **D049 · code review.** Outdated text exposes an internal code to users: app/admin/(protected)/inbox/_components/AdminThread.tsx:110-113 says 'Use “Impersonate” (em breve, S-11.07) para responder.', but the feature already exists and is called 'Acompanhar organização' (components/admin/ImpersonateButton.tsx:98).…
- **D050 · code review.** Conversation status appears as raw technical English: AdminThread.tsx:72-74 prints conversation.status as-is ('Ai_handling', 'Claimed', 'Closed'). components/inbox/ConversationHeader.tsx:80-88 already has STATUS_LABEL for all 7 values and notes in a comment that a missing mapping 'imprime o token cru em… Source: `_components/AdminSidePanel.tsx:75-77`.
- **D051 · hypothesis.** Inflated audit history without an admin action (plausible, not reproduced): hooks/useAdminInboxRealtime.ts:18-20 invalidates ['admin','inbox'] on every INSERT into messages for any company. Source: `([id]/route.ts:106`.
- **D052 · hypothesis.** Admin list pagination (plausible, not reproduced): route.ts:111-114 builds the cursor with last_inbound_at.lt/eq, excluding rows where last_inbound_at is NULL. Source: `(route.ts:115-118`.
- **D053 · code review.** The Admin conversation detail does not fetch metadata or sent_on_behalf_of_user_id (app/api/v1/admin/inbox/conversations/[id]/route.ts:74-92).
- **D054 · code review.** The status filter offers dead options and hides the real ones: InboxList.tsx:60-65 and route.ts:15 accept only pending/open/resolved, but current code writes neither pending nor resolved (lib/inbox/comando-da-conversa.ts:191).
- **D055 · code review.** Cosmetic i18n and privacy debt: the labels 'Contato', 'Contato anonimizado', 'Bloqueado', 'Tenant', 'Slug:', 'Status:', and 'Abrir tenant' are hardcoded without t() (AdminSidePanel.tsx:30, 36, 52, 64, 73, 76, 82) and do not appear in Spanish.

### admin-incidents

- **D056 · code review.** The screen has no data source: no product code creates incidents. Source: `(app/api/v1/admin/incidents/[id]/resolve/route.ts:69-78`.
- **D057 · code review.** The 'Reconhecidos' filter has no way to reach that state: 'acknowledged' exists in the filter and badge (app/admin/(protected)/incidents/_client.tsx:25; components/admin/incidents/IncidentsTable.tsx:41,47), but there is no route or button to set an incident to it.
- **D058 · code review.** The 1,000-character limit for the resolution note exists only on the server (resolve/route.ts:19-24). Source: `(components/admin/incidents/ResolveIncidentDialog.tsx:67-75`.
- **D059 · code review.** The confirmation button uses AlertDialogPrimitive.Action (components/ui/alert-dialog.tsx:89-94), which closes the dialog when clicked.
- **D060 · code review.** The resolved incident detail does not show who resolved it: the 'Resolução' card shows only the note and date (app/admin/(protected)/incidents/[id]/_client.tsx:190-210), although resolved_by is saved (resolve/route.ts:74).
- **D061 · code review.** Company identification is inconsistent: the list shows display_name (IncidentsTable.tsx:166-167), while the detail shows the slug in monospace (incidents/[id]/_client.tsx:112-116).
- **D062 · code review.** Every detail GET records platform_admin.incident_viewed with incident_id (app/api/v1/admin/incidents/[id]/route.ts:64-73), including React Query's automatic refetch when returning to the tab after 30 seconds (hooks/useAdminIncident.ts:42).

### admin-lgpd

- **D063 · code review.** The risk badge ignores status: computeRiskLevel is called with only due_at/received_at (app/api/v1/admin/lgpd/requests/route.ts:157).
- **D064 · code review.** The red notice's 'Ver detalhes' link does not work: it points to /admin/lgpd?risk_level=expired (LgpdRiskBanner.tsx:45-49), but LgpdAdminClient initializes with useState({}) and never reads the URL (app/admin/(protected)/lgpd/_client.tsx:30).
- **D065 · code review.** The risk filter is applied after pagination: the server fetches 50 rows by deadline and only then filters by risk (app/api/v1/admin/lgpd/requests/route.ts:162-164).
- **D066 · code review.** The audit trail is truncated to the 50 OLDEST entries: order asc + limit 50 (app/api/v1/admin/lgpd/requests/[id]/route.ts:58-63).
- **D067 · code review.** The deadline expires at midnight UTC: on a Brazilian installation, the 'Vencido' badge and overdue status change at 9 p.m. Brasília time on the final day (lib/lgpd/sla.ts, comment for horasAteOFimDoPrazo).
- **D068 · code review.** The record detail shows raw jargon to administrators: 'Escopo' labels with raw values 'contact'/'tenant', 'Slug', 'Contact ID', and 'External customer ID' are untranslated ([id]/_client.tsx:331, 336, 340, 343); 'Origem' shows the raw value 'nuvemshop' (:330).

### admin-marca

- **D069 · code review.** app/admin/(protected)/marca/_estado.tsx:178-182: the small text 'O logo ainda é trocado no arquivo de instalação do servidor…' is outdated.
- **D070 · code review.** app/admin/(protected)/marca/_form.tsx:294 and :340: 'Deixe em branco para voltar ao nome padrão' and 'voltar à cor padrão do sistema' are inaccurate. Source: `(hostgator-setup-kit/install.sh:1467`.
- **D071 · hypothesis.** app/api/v1/marca/logo/route.ts:272 (plausible, not reproduced): uploading only the logo or icon sets seeded_from_env=false for the entire row.
- **D072 · code review.** lib/branding/css-personalizado.ts:131-161: rejections for custom CSS do not say WHICH rule or property was blocked ('Essa propriedade não é permitida…').
- **D073 · code review.** components/branding/CampoDoIconeDaAba.tsx:76-83: the favicon does not go through ajustarLogo, which the logo uses (CampoDeLogo.tsx:275).
- **D074 · code review.** app/admin/(protected)/marca/page.tsx:94: the subtitle 'O nome e a cor que este sistema mostra…' omits the logo, icon, and CSS edited on the same screen (cosmetic).

### admin-meta

- **D075 · code review.** CONFIRMED, minor: the /admin/meta heading (app/admin/(protected)/meta/_form.tsx:124) says 'É com estas duas informações que o sistema confere que cada mensagem recebida... veio mesmo da Meta'.
- **D076 · hypothesis.** PLAUSIBLE: after 'Gerar novo token', phone numbers registered automatically by the system in Meta may still have the old token saved there (webhook-override.ts:107-115). Source: `(components/connections/CanalOficialClient.tsx:129-148`.
- **D077 · code review.** CONFIRMED, minor: if encryption fails, the screen shows admins raw technical text: 'cifra indisponível nesta instalação (GUC app.nuvemshop_oauth_key ausente)' (app/actions/settings/updateMetaApp.ts:227, 242, 284, displayed by _form.tsx:85).

### admin-modulos

- **D078 · code review.** A Suspenso module cannot be restored through the UI. Source: `(supabase/baseline.sql:33479-33481`.
- **D079 · code review.** The suspension reason appears unprocessed to administrators. motivo_suspensao receives Postgres sqlerrm (supabase/baseline.sql:33532), and ModulosManager.tsx:90-93 displays it untranslated: technical text, often in English, for a nontechnical user.
- **D080 · code review.** The 'Acesso negado' page (app/admin/forbidden/page.tsx:36) says it is 'restrita a administradores da plataforma com MFA ativo' and instructs users to 'contate o time de operações'.
- **D081 · code review.** The screen uses jargon where nontechnical users will see it. Source: `(app/admin/(protected)/modulos/page.tsx:35`.
- **D082 · hypothesis.** The generic error message 'Não foi possível confirmar o resultado. Source: `(lib/modulos/service.ts:56`.

### admin-platform-admins

- **D083 · code review.** Broken link: "Ver runbook →" in the Platform Admins notice (components/admin/platform-admins/DBAOnlyNotice.tsx:32-37) points to /runbook/platform-admin-management.md.
- **D084 · code review.** The Platform Admins table does not show when, by whom, or why access was revoked. Source: `(app/api/v1/admin/platform-admins/route.ts:154-157`.
- **D085 · code review.** The screen notice uses jargon for the installation owner: "Conforme Spec 01 §3.4 T-04", "via SQL pelo DBA", "api_audit_log", and "read-only" (DBAOnlyNotice.tsx:16-28).
- **D086 · hypothesis.** (plausible, not yet reproduced) A platform admin with mfa_required=true and no enrolled code who opens /admin is redirected to /login/mfa. Source: `(app/(public)/login/mfa/page.tsx:26`.

### admin-sistema

- **D087 · code review.** The "Divulgação de pagamento no atendimento" setting does nothing and has a misleading name. Source: `(lib/agent-engine/guardrails/disclosure/template.ts:2,15`.
- **D088 · code review.** Promise verification shows contradictory states across two screens. Source: `(lib/agent-engine/agent/turn-knobs.ts:58`.
- **D089 · code review.** The /admin/sistema screen says "Cada escolha vale para todas as empresas daqui" (_form.tsx:93).
- **D090 · hypothesis.** Unconfirmed: on a single-server installation, the banner says password recovery 'não sai até configurá-lo aqui' (AvisoSemSmtp.tsx:45). Source: `(hostgator-setup-kit/_common.sh:759,`.
- **D091 · code review.** Technical jargon on the /admin/sistema screen, which is intended for nontechnical users: "entrega de webhook precisa vir assinada com o segredo da sessão" (_form.tsx:132); "devolve ao modelo a razão, para ele reescrever" (_form.tsx:187); "conferência de modelo" and "chamada de modelo por envio" (_form.tsx:219); "declarar um valor no…

### admin-tenants

- **D092 · code review.** The suspended-company banner always says 'Sem razão registrada.', even when a reason was saved. Source: `(app/admin/(protected)/tenants/[id]/_client.tsx:45-47`.
- **D093 · code review.** The 'Users' count in the list and 'Usuários' on the detail page include revoked memberships: user_organizations is counted without filtering revoked_at (app/api/v1/admin/tenants/_lista.ts:103; app/api/v1/admin/tenants/[id]/route.ts:84-86).
- **D094 · code review.** 'WAHA sessions' on the detail page and the 'WAHA' health card count channel_sessions from ALL providers (waha, meta_cloud, zernio, zernio_social, wacalls, datafy), without filtering provider='waha' (app/api/v1/admin/tenants/[id]/route.ts:129-131; app/api/v1/admin/tenants/[id]/health/route.ts:191-196).
- **D095 · code review.** The Nuvemshop health card shows 'Atenção' for every company that has never integrated a store: null status maps to NUVEMSHOP_DESCONHECIDO with health 'warning' (app/api/v1/admin/tenants/[id]/health/route.ts:118-125).
- **D096 · code review.** The status badge at the top of the detail page does not account for 'Onboarding': it shows 'Ativo' for a company listed as 'Onboarding' (app/admin/(protected)/tenants/[id]/layout.tsx:95-98 vs. components/admin/tenants/TenantsTable.tsx:49-50).
- **D097 · code review.** 'Audit Lag' is affected by the act of viewing it: the health page records platform_admin.tenant_health_viewed on every query (health/route.ts:318-327) and refreshes every 60 seconds (hooks/useTenantHealth.ts:22).
- **D098 · code review.** English or technical labels appear in the Portuguese UI: 'Users' (TenantsTable.tsx:161; the dictionary does not translate the key), 'WAHA sessions' (TenantOverview.tsx:167), 'Audit Lag' and 'Lag' (HealthGrid.tsx:107,139), and 'DPO email' (app/app/settings/tenant/_form.tsx:104).

### admin-usage

- **D099 · code review.** Counts are truncated above 1,000 rows. app/api/v1/admin/usage/route.ts:139-147, 159-163, 185-189, 264-268, 283-287 reads messages, conversations, and llm_calls rows and sums them in application code, but PostgREST returns at most 1,000 rows (supabase/config.toml:12). Source: `(lib/ai/usage/aggregate.ts:5-8`.
- **D100 · code review.** The chart title says "Custo AI / dia (R$)" (components/admin/usage/UsageCharts.tsx:120; also in lib/i18n/traducoes/en.json:3181 and lib/i18n/dicionario.ts:5711), but the values are in dollars (formatCentsUSD, lib/money.ts:133-135).
- **D101 · code review.** The CSV does not open correctly in Portuguese Excel (UsageTable.tsx:58-59): it uses commas as separators and periods for decimals, and is UTF-8 without a BOM.
- **D102 · code review.** The "Agente" column shows paused agents as if they were handling conversations. Source: `(app/api/v1/ai/agents/[id]/pause/route.ts:5-7`.
- **D103 · code review.** The "Mensagens / dia" chart counts personal contacts (route.ts:264-268), but the "Mensagens" column does not (route.ts:144-146), so the chart and table do not reconcile.
- **D104 · code review.** Chart days are counted in UTC (route.ts:257, 271, 290): events after 9 p.m. Brasília time fall on the following day. Source: `(route.ts:132-134`.
- **D105 · code review.** "Invoc. Source: `(route.ts:185-200`.

### admin-users

- **D106 · code review.** A server failure appears as an empty list. Source: `app/admin/(protected)/users/_client.tsx:35-39`.
- **D107 · code review.** The 'Filtrar por tenant' selector lists only the first 30 companies. Source: `(hooks/useAdminTenants.ts:48,`.
- **D108 · code review.** Cursor pagination repeats rows if someone signs in between pages. Source: `app/api/v1/admin/users/route.ts:310-322`.
- **D109 · code review.** Search is accent-sensitive. Source: `route.ts:284-290,`.
- **D110 · code review.** Accounts without a company membership are invisible in Admin. Source: `route.ts:92-104`.

### api-tokens

- **D111 · code review.** The screen offers permissions that nothing checks. "contacts:read", "contacts:write", "leads:read", "leads:write", "messages:read", "messages:write", and "audit:read" (ApiTokensClient.tsx:63-71) are not required by any route or tool.
- **D112 · code review.** No API-key path creates a contact. Source: `(app/api/v1/contacts/route.ts:169`.
- **D113 · code review.** An expired key appears as "Ativo". Source: `(lib/mcp/auth.ts:177-178`.
- **D114 · code review.** "Revogar" is irreversible and does not ask for confirmation (ApiTokensClient.tsx:168-178).
- **D115 · code review.** Jargon on the screen: "Tokens server-to-server. Source: `(ApiTokensClient.tsx:193`.
- **D116 · code review.** The list fetches last_used_at (route.ts:23) but has no last-used column.
- **D117 · code review.** The catalog has no role:ai_operator. Source: `(app/api/v1/agenda/agendamentos/route.ts:372`.

### app-no-celular

- **D118 · code review.** The 'Nova mensagem' Push toggle appears ON by default (prefsPadrao push: true, lib/notifications/prefs.ts:19-30), even when the browser has never granted permission. Source: `(notifications/_client.tsx:88-93`.

### automacoes

- **D119 · code review.** In the Activity tab, the step appears under the technical name "ai_decide" instead of "A IA decide". Source: `(app/app/webhooks/_components/ActivityTab.tsx:34-36`.
- **D120 · code review.** The copy in Settings › Automations promises more than it does: "Com o interruptor desligado, nenhuma regra consulta o modelo" (app/app/settings/automacoes/_interruptor.tsx:55).
- **D121 · code review.** The "A IA decide" step cannot be created or edited through the UI, only through the API (CaixaDaAutomacao.tsx:238; PainelDaCaixa.tsx:493-497).
- **D122 · code review.** When a company intentionally turns off the setting, runs become "Parcial" (with a warning), or "Falhou" (red) if the AI step is the rule's only step (lib/automation/engine.ts:421-427, where skipped counts as not sent).

### aviso-de-agendamento

- **D123 · code review.** Incorrect error text on the calendar screen: FRASE_DO_ERRO_DO_AVISO.canal_nao_aceita_aviso_livre says "...ela não serve para o aviso de caso." (lib/escalation/vocabulario-do-aviso.ts:79-80). Source: `(app/app/agenda/avisos/_components/AvisoDeAgendamento.tsx:163-164,`.
- **D124 · code review.** The key help lists only the origins 'IA, equipe ou Google Agenda' (AvisoDeAgendamento.tsx:259-261). Source: `(lib/calendar/google/mudanca-vinda-do-google.ts:1-12`.
- **D125 · code review.** The 'Conexão que envia os avisos' selector shows disconnected numbers without any indication (the only filter is aceitaMensagemLivre, AvisoDeAgendamento.tsx:124 and :209-213).
- **D126 · code review.** In the 'Últimos avisos' list, 'Cancelado' is both the event type (TITULO_DO_EVENTO, AvisoDeAgendamento.tsx:55) and the delivery status (FRASE_DO_STATUS_DE_AGENDAMENTO.cancelado, lib/calendar/vocabulario-do-aviso-de-agendamento.ts:48).
- **D127 · code review.** Deliveries held for the summary (para_o_resumo) have no date limit: represadasParaOResumo (lib/calendar/aviso-de-agendamento.ts:787-795) retrieves all of them, with no age filter.

### conversoes

- **D128 · code review.** The Meta connection card has no title (app/app/settings/conversoes/_form.tsx:101-104).
- **D129 · hypothesis.** Help for the 'Identificador do destino de conversões' field says to look 'no gerenciador de anúncios' (_form.tsx:113).
- **D130 · code review.** 'Enviar vendas pelo canal da conversa' is always shown (page.tsx:340), but only the Zernio partner-channel adapter implements reportConversion (lib/channels/conversao-pelo-canal.ts:80-82; lib/channels/adapters/zernio.ts).
- **D131 · hypothesis.** PLAUSIBLE: archived stages appear in Meta and Google stage-based rules. Source: `(app/actions/settings/salvarRegrasDeConversaoMeta.ts:80-85`.
- **D132 · code review.** The 'Conversões que não foram reportadas' list is truncated to the 20 most recent entries (lib/conversions/estado-da-conexao.ts:85,95), with no warning or link to view the rest.
- **D133 · code review.** Diagnostics show environment variable names to nontechnical administrators: 'GOOGLE_ADS_OAUTH_CLIENT_ID e GOOGLE_ADS_OAUTH_CLIENT_SECRET' (lib/conversions/historico.ts:275).
- **D134 · code review.** The 'Evento enviado à Meta' selector shows the technical English name in parentheses, for example 'Lead enviado (LeadSubmitted)' (_regrasMeta.tsx:170).
- **D135 · code review.** The pending list includes submissions already received by the platform and awaiting confirmation ('aguardando_processamento') under the title 'Conversões que não foram reportadas' (estado-da-conexao.ts:93; page.tsx:394).

### dados-externos

- **D136 · code review.** The 'Testar' button appears for every team member (app/app/integracao-dados/_components/ListaDeConexoes.tsx:211-218, without the canWrite guard), but the POST /api/v1/external-db/connections/[id]/test route requires an administrator (route.ts:42).
- **D137 · code review.** The External Data screen does not explain that an agent can use the database only when the 'Ver as tabelas do banco conectado' and 'Buscar dados no banco conectado' capabilities are enabled. Source: `(lib/mcp/tools/catalogo/dados-externos.ts:33,44`.
- **D138 · code review.** The latest test error appears raw and in English on the card (ListaDeConexoes.tsx:193-195). Source: `(lib/external-db/conexao.ts:156-162`.
- **D139 · code review.** The page for a disabled connection says 'Ative-a na lista para consultar os dados.' (app/app/integracao-dados/[id]/page.tsx:86), but the list has no activation toggle.

### distribuicao-de-atendimento

- **D140 · code review.** Copy does not match the button: the text in app/app/settings/atendimento/_form.tsx:287 says 'a IA só volta quando alguém clica em Devolver', but the conversation button is named 'Devolver ao automático' (components/inbox/ConversationHeader.tsx:455).
- **D141 · code review.** The label 'Tentativas antes de desistir' and text 'Ao estourar, a conversa fica na fila esperando alguém' (_form.tsx:187 and 201) promise that the system gives up.
- **D142 · code review.** The number's default destination has no fallback or warning: if the 'Atendente de destino padrão' is unavailable or at capacity, fn_channel_routing_claim returns capacity_changed. Source: `(lib/routing/worker.ts:246-251`.
- **D143 · code review.** Pitfall in the per-number card: selecting a custom rule under 'Como este número distribui' and clicking 'Salvar responsáveis' without selecting anyone creates a policy with an empty list (fn_set_channel_routing, baseline.sql:23013-23024). Source: `(_channels-form.tsx:49`.
- **D144 · code review.** First impression: attendant_availability.is_available defaults to false (baseline.sql:5894).

### equipe

- **D145 · code review.** The member revocation dialog uses jargon and makes a false claim: "perderá acesso ao tenant. Source: `(app/app/team/_components/TeamMembersClient.tsx:234`.
- **D146 · code review.** The Team screen and invitation flow show technical jargon to nontechnical users: subtitle "Gestão de membros, roles e atendimento do tenant." (app/app/team/page.tsx:55), "escolha a role compartilhada" (app/app/team/invite/page.tsx:24), and "Resend não configurado — link copiável abaixo (DEV)."… Source: `(app/api/v1/team/[user_id]/revoke/route.ts:68`.
- **D147 · code review.** "Copiar link" on an expired invitation copies a link that has already expired. Source: `(app/api/v1/team/invites/route.ts:50`.
- **D148 · code review.** A revoked member still has an active role selector (TeamMembersClient.tsx:102 checks only canManage and whether the member is the current user). Source: `(app/api/v1/team/[user_id]/_shared.ts:58-59`.
- **D149 · code review.** "Devolver acesso" does not fully undo the effects of revocation. Source: `(app/api/v1/team/[user_id]/reactivate/route.ts:81-84`.
- **D150 · code review.** The "Disponível" toggle has different effects in two places. Source: `(lib/calendar/consulta.ts:259-263`.
- **D151 · hypothesis.** The UI dialog promises "aparece para o membro sem sair da conta" (components/team/MemberInterfaceDialog.tsx:52), but there are no live updates.
- **D152 · code review.** The on-duty badge uses a clock frozen when the screen opened (AttendantsClient.tsx:559, useMemo with no dependencies).
- **D153 · code review.** The "Última atividade" column shows the last login date (last_sign_in_at), not the last activity (TeamMembersClient.tsx:85, 172-174).

### extensoes

- **D154 · code review.** components/extensions/ExtensionsManager.tsx:912: the Extensions screen heading says 'Antes de abrir Tarefas, o acesso e a ativação são conferidos novamente.' Tarefas is hardcoded, but since ADR-0003 each extension can open Calendar, Conversations, Contacts, Pipeline, or Radar.
- **D155 · code review.** components/extensions/ExtensionOperations.tsx:47 with supabase/baseline.sql:28326: the 'Configuração' receipt for a company (enabling/disabling a guide) is saved without publisher/name.
- **D156 · code review.** components/extensions/InstalledExtensionCard.tsx:249: the sentence 'Os guias aparecem no hub do CRM.' uses the technical term 'hub'.

### financeiro

- **D157 · code review.** Recurring accounts: after 'Adicionar', the form is NOT cleared (app/app/settings/tenant/financeiro/_client.tsx:394 calls criar.mutate without onSuccess; _recorrencias.tsx:156 calls onCriar without a clear callback).
- **D158 · code review.** 'Comissão' section (Comandas module): the Person type reads name/email (_comissao.tsx:25, 71, 115), but GET /api/v1/team/assignable returns full_name (app/api/v1/team/assignable/route.ts:23, 59) and does not include email.
- **D159 · code review.** Deactivating an account does not affect records that refer to it: the command's fn_finalizar rejects only account_id null and does not check the account's is_active (supabase/baseline.sql:34008-34018), and the recurring-entries cron does not filter inactive accounts (app/api/v1/cron/recurring-entries/route.ts:59-64).
- **D160 · code review.** Deactivation (accounts, payment methods, plans) and the '×' for recurring accounts take effect immediately, without confirmation (_client.tsx:447, _recorrencias.tsx:213-220), and no screen allows reactivation: the API accepts ?inativos=1 (app/api/v1/financeiro/catalogo/[tipo]/route.ts:71), but nothing uses it.
- **D161 · code review.** The recurring-account cron ignores the registration date: an account registered with a day of the month that has already passed generates the current month's pending entry on the next run (app/api/v1/cron/recurring-entries/route.ts:75-81).
- **D162 · code review.** Label mismatch: the recurring-account '×' has aria-label 'Remover lançamento recorrente' (_recorrencias.tsx:215), but the action only deactivates the entry.
- **D163 · code review.** The screen copy assumes Comandas is enabled: the 'Formas de pagamento' description ('quando a comanda é fechada', _client.tsx:214) and 'sem conta definida' notice also appear on a fresh installation, where the module is disabled (lib/modulos/catalogo.ts:29-36) and payment methods are unused.

### lgpd

- **D164 · code review.** Whole-store anonymization skips contacts: the 'tenant' loop in workers/lgpd-redact-worker.ts:384-391 filters is_anonymized=false while also advancing the offset (range(progress.batch_offset, ...)).
- **D165 · code review.** Deletions from Nuvemshop run without human approval: customer-redact and store-redact emit lgpd.redact_received directly (customer-redact/route.ts:234-236, store-redact/route.ts:234-236), and workers/lgpd-redact-worker.ts lacks the manually_approved gate that export has (workers/lgpd-export-worker.ts:118).
- **D166 · code review.** There is no way to register an LGPD request outside Nuvemshop: the only creators of lgpd_requests are the three Nuvemshop webhooks (createLgpdRequest in customer-data-request/route.ts:236, customer-redact/route.ts:209, store-redact/route.ts:208), while source 'admin_panel'/'api' exists in the type (lib/lgpd/repository.ts:20) without…
- **D167 · code review.** The SLA filter breaks the count and pagination: app/api/v1/lgpd/requests/route.ts:70-78 counts without the SLA filter, and :108-110 applies the filter only to the 25 rows on the page.
- **D168 · hypothesis.** Approval may leave the request stuck in 'Processando': in app/api/v1/lgpd/requests/[id]/approve/route.ts:166, failure of emit_event is only logged, and :173 changes the status to processing anyway.
- **D169 · code review.** The anonymization confirmation dialog does not show who will be deleted: ApproveButton.tsx:97-108 only shows 'Titular'/'Envio para' for data_request.
- **D170 · code review.** The 'Linha do tempo SLA' steps use calendar days (D+5, D+7, D+10, D+15 added as 24-hour periods, app/admin/(protected)/lgpd/requests/[id]/_client.tsx:48-59, 88-90) while the actual deadline uses business days. 'Entrega ao titular' and 'Anonimização concluída' turn green ('already passed') before the legal deadline.
- **D171 · code review.** Jargon and English on the LGPD screen: toast 'Aprovação registrada — request mudou para processing' (ApproveButton.tsx:71); 'O histórico de timestamps é preservado' and 'tenant' in anonymization copy (ApproveButton.tsx:43-49, RequestsTable.tsx:40); the 'Contact ID' and 'External customer ID' labels and the raw value of…
- **D172 · code review.** The type label differs between screens: the list says 'Solicitação dados' (RequestsTable.tsx:39) and the detail says 'Solicitação de dados' (_client.tsx:29).

### marca

- **D173 · code review.** Three screen messages promise that the original color 'fica no logo' or 'nos destaques', but it does not: lib/branding/linguagem.ts:293 ('A sua cor original continua no logo e nos destaques.'), :121 ('a sua fica reservada ao logo'), :100 ('ela aparece no logo'), and a… Source: `(lib/branding/css.ts:109`.
- **D174 · code review.** The help text 'Aparece no menu lateral, para quem trabalha aqui' (app/app/settings/marca/_form.tsx:333) applies only when there is no logo.
- **D175 · hypothesis.** When 'Nome de exibição' is blank, the installation name appears as its placeholder (_form.tsx:502, semAOrganizacao.name), but emails are not sent with that name. Source: `(lib/automation/actions/send-email.ts:402`.

### meta-ads-conexao

- **D176 · code review.** The invalid-format warning does not say WHICH field is invalid or what format it expects. Source: `(app/actions/settings/updateAdInsightsConnection.ts:84,`.
- **D177 · code review.** "Cole o token para poder salvar." (_form.tsx:144-147) also appears when a token shorter than 20 characters has already been pasted (_form.tsx:54).
- **D178 · code review.** "Desconectar" immediately deletes an unrecoverable secret without confirmation: the token and default account (_form.tsx:133-141; updateAdInsightsConnection.ts:210-214).
- **D179 · code review.** Deleting the default account while the account is connected and clicking "Salvar" clears the selection (sends null; _form.tsx:62 and updateAdInsightsConnection.ts:144-146).

### meta-de-vendas

- **D180 · code review.** For an attendant, the "Empresa" row in the "Meta do mês" card shows an incorrect sales count. /api/v1/metrics/metas counts won deals using the requester's access (app/api/v1/metrics/metas/route.ts:162-168), and crm_leads_select lets an agent see only their own and unassigned deals…
- **D181 · code review; complements A55.** A viewer (read-only) cannot open Performance: the page has no minRole (lib/navigation/catalogo.ts:846-853), but the APIs require agent (app/api/v1/metrics/attendants/route.ts:60).
- **D182 · code review.** The Performance card can remain stale for up to 30 seconds after a goal is corrected: useMetasDoMes has staleTime 30_000 (hooks/metrics/useMetasDoMes.ts:42-47), the cache is global (app/providers.tsx), and definirMetaMensal does not clear ['metrics','metas'] (it only calls revalidatePath,…
- **D183 · code review.** On the Sales Goal screen, the "Mês" selector does not reload anything. Source: `(app/app/settings/metas/_form.tsx:44-45,`.
- **D184 · code review.** The mfa_required error that the action can return (definirMetaMensal.ts:87) is missing from ERRO_EM_PORTUGUES (_form.tsx:25-31).
- **D185 · code review.** On the setup screen, the month comes from the SERVER clock (page.tsx:39, mesLocal() with new Date() on the server). Source: `(MetricsClient.tsx:67`.
- **D186 · code review.** The screen note uses internal development jargon: "Nesta primeira versão... ficam para as próximas fatias" and uppercase "EMPRESA" (app/app/settings/metas/page.tsx:68-70).

### modelos-de-proposta

- **D187 · code review.** No one reads the templates' optional 'Para que serve' field (proposal_templates.descricao). Source: `(app/api/v1/settings/proposal-templates/route.ts:167`.
- **D188 · code review.** The template editor's 'Obrigatória' checkbox has no effect on the document. Source: `([slug]/_client.tsx:180-183`.
- **D189 · code review.** The Settings hub does not filter the 'Modelos de proposta' card by capability or module. app/app/settings/page.tsx:34-45 does not pass capacidadesLigadas to NavHub (without that parameter, the hub does not filter: components/shell/NavHub.tsx:25-26), and the catalog entry has a capability but no module… Source: `(app/app/settings/tenant/proposals/layout.tsx:14`.
- **D190 · code review.** The AI import failure message reaches users in technical language. importar/route.ts:89 returns err.message, for example 'provider LLM desconhecido na config da org: …' or 'modelo não habilitado para a org (enabled_models): …' (lib/agent-engine/edge/llm/run-model-call.ts:105,113). Source: `(app/app/settings/tenant/proposals/modelos/_client.tsx:105,173`.
- **D191 · code review.** The template editor does not show which fields are available. Source: `([slug]/_client.tsx:202-209`.
- **D192 · code review.** 'Personalizar' saves a copy as soon as it is clicked, before any edits (route.ts:111-134).
- **D193 · code review.** The /app/settings/tenant/proposals/modelos and /modelos/[slug] pages do not check the user's role (page.tsx only calls requireAuth).

### notificacoes

- **D194 · code review.** Push notifications sent while the site is closed ignore per-type preferences: the server sends 'Lead atribuído', 'Lead ganho', 'Lead perdido', and 'Você foi mencionado' to every subscribed device without checking the per-category Push toggles (lib/notifications/push.handler.ts:286-316; lib/notifications/prefs.ts:133-135 itself acknowledges that '… Source: `(app/app/settings/notifications/_client.tsx:171-178`.
- **D195 · code review.** The push-status-ready card says 'In-app (toast) e Push (Chrome) já funcionam para as cinco categorias, inclusive com a aba fechada.' (app/app/settings/notifications/_push-neste-endereco.tsx:43-45).
- **D196 · code review.** A task reminder sent by WhatsApp contains only the task name, without saying it is a reminder or whether it is due soon or overdue (app/api/v1/cron/task-reminder/route.ts:415 uses texto.corpo; lib/tarefas/preferencia-de-lembrete.ts:242-249).
- **D197 · code review.** The WhatsApp field label says 'Número com DDD, só dígitos' (_tarefas.tsx:155) and does not ask for the country code, but without 55 the contact lookup never matches (lib/channels/phone-variants.ts:35-38 only adds '+'), and the reminder silently fails with reason sem_contato.
- **D198 · hypothesis.** Clearing the WhatsApp number and leaving the field saves an empty string, which validation rejects (regex ^[0-9]{8,15}$ in lib/tarefas/preferencia-de-lembrete.ts:111-115).
- **D199 · code review.** Minor: the no-keys card shows terminal commands ('bash hostgator-setup-kit/update.sh', 'npx web-push generate-vapid-keys') and .env variable names to every member, including nontechnical users without server access (app/app/settings/notifications/page.tsx:87-105).

### organizacao

- **D200 · code review.** The screen copy contradicts the rule: app/app/settings/tenant/_inbox.tsx:67 says the lock applies to someone opening 'uma conversa sem responsável', but lib/inbox/bloqueio-ate-assumir.ts:31 locks any conversation whose assignee is not the current user, including a coworker's conversation.
- **D201 · code review.** The 'URL política de privacidade' is not public: lib/legal/operador.ts:97-108, 120-122 populates politicaPropria only for a company member's session, so app/legal/privacy/page.tsx:20 redirects only logged-in team members.
- **D202 · code review.** The Danger Zone omits proposals: _danger-zone.tsx:79,107 lists 'mensagens, conversas, negócios, contatos, agendamentos e pedidos', but lib/settings/apagar-dados-operacionais.ts:66,142-147 also deletes crm_proposals and their PDFs.
- **D203 · code review.** CNPJ uniqueness is based only on exact text and is not validated: lib/schemas/settings.ts:90-95 accepts any text up to 20 characters, and baseline.sql:2383 (UNIQUE(cnpj)) does not normalize the format.
- **D204 · code review.** The organization form's 'Dados inválidos.' warning (app/app/settings/tenant/_form.tsx:58-61) does not identify the invalid field: users who exceed 120 characters for the name or 20 for CNPJ have no clue what to fix.

### perfil

- **D205 · code review.** 'Sair' signs out all devices without warning: the menu only says 'Sair' (components/shell/UserMenu.tsx:90-93), but the action performs a global sign-out and disables push notifications on every device (app/actions/auth/signOut.ts:18-23).
- **D206 · code review.** The personal time zone is saved but unused: Profile saves user_metadata.timezone (app/actions/settings/updateProfile.ts:41), and the only reader is Calendar, which only places it in a data-fuso attribute (app/app/agenda/page.tsx:66; app/app/agenda/_client.tsx:469).
- **D207 · code review.** The time zone appears as a technical identifier ('America/Sao_Paulo') in Profile (app/app/settings/profile/_form.tsx:27,119-123) and Organization (app/app/settings/tenant/_form.tsx:119-123), although lib/tempo/fusos.ts:33+ already has a readable name ('São Paulo (Brasil)').
- **D208 · hypothesis.** Plausible, unproven: saving Profile only calls revalidatePath('/app/settings/profile') (app/actions/settings/updateProfile.ts:82). Source: `(app/actions/settings/trocarIdioma.ts:59`.
- **D209 · code review.** Incorrect screen copy: the Profile subtitle says 'Informações pessoais. Source: `(app/app/settings/profile/page.tsx:34`.

### plano-e-cobranca

- **D210 · code review.** The cancellation banner offers a nonexistent action: with an 'active' subscription and cancela_no_fim=true, FaixaDaCobranca shows 'Sua assinatura termina em DD/MM.' with an 'Assinar de novo' link to /app/settings/billing (components/billing/FaixaDaCobranca.tsx:35-47). Source: `(components/billing/AcoesDaAssinatura.tsx:120`.
- **D211 · hypothesis.** Plan changes during a free trial promise the opposite of what happens: the server applies the change IMMEDIATELY when estado='trial' and trial_ate is in the future (lib/billing/troca.ts:186,370-376,406-407). Source: `(components/billing/AcoesDaAssinatura.tsx:355-366`.
- **D212 · code review.** 'Números conectados' counts more than connected numbers: lerUsoDaOrganizacao counts every non-archived channel_sessions entry except wacalls (lib/billing/uso.ts:39-44). Source: `(components/billing/PainelDaAssinatura.tsx:64`.
- **D213 · code review.** app/app/settings/billing/page.tsx:71-72: the screen where the support email appears tells end customers "Em breve — Fase 2" and "Billing entra na Fase 2 do roadmap.".

### propostas

- **D214 · code review.** The default validity period is ignored for manually created proposals. app/app/proposals/novo/_client.tsx:57-60,81 sets a fixed today + 15 days without reading 'Validade padrão (dias)'. Source: `(app/api/v1/proposals/route.ts:128-132`.
- **D215 · hypothesis.** Settings › Proposals gives no confirmation when saving (app/app/settings/tenant/proposals/_client.tsx:34-49).
- **D216 · code review.** The validity field has min=1 but no max=365 (_client.tsx:69-75), although the server rejects values above 365 (route.ts:17).
- **D217 · code review.** The helper for 'Avisar no WhatsApp da equipe…' only says 'Sem ele configurado e ligado, nada é enviado' (_client.tsx:96-98). Source: `(lib/propostas/aviso-no-whatsapp.ts:126-133`.

### recursos-opcionais

- **D218 · code review.** Modules fail closed when read. Source: `(lib/installation/modulos.ts:136-150`.
- **D219 · code review.** The subtitle under 'Em cada agente' says 'Estes se ligam em cada agente, em Agente de IA › Agentes.' (app/app/settings/recursos/page.tsx:145).
- **D220 · code review.** The company screen heading says 'Tudo o que se liga e desliga, num lugar só' (page.tsx:86), but the list omits installation- and server-level resources (Email, Google Calendar, Meta Official API, voice, Nuvemshop, Google Ads, Transcription, Who can create an account), in catalogo.ts:163-350 and page.tsx:55-57.
- **D221 · code review.** When enabled, the 'Login do Codex por assinatura' module appears as 'Disponível nesta instalação' with no Ajustar button. Source: `lib/navigation/catalogo.ts`.

### seguranca

- **D222 · code review.** Recovery searches only the first 200 users: useRecoveryCode calls admin.auth.admin.listUsers({ page: 1, perPage: 200 }) and searches for the email only on that page (app/actions/auth/useRecoveryCode.ts:~55-66).
- **D223 · code review.** A notice disappears before it can be seen: toast.success is immediately followed by window.location.reload() in salvarPolitica ('A política de verificação foi salva.', app/app/settings/security/_client.tsx:85-86) and when disabling verification ('Verificação desligada.', _client.tsx:382-383).
- **D224 · code review.** On code login, the 'Confiar neste dispositivo por 30 dias' checkbox appears below a field that is already focused and submits automatically after the sixth digit (components/auth/MfaForm.tsx:77-94).
- **D225 · code review.** The enrollment dialog opened by the 'Ativar' button in Security (motivo='escolha') has no cancel button and does not close with Esc (components/auth/MfaEnrollModal.tsx:88-223).
- **D226 · code review.** Technical jargon on screen: 'Habilite MFA antes de gerar códigos.' (app/app/settings/security/_client.tsx:106,264).
- **D227 · code review.** The voice-call panel says 'Ligada. Source: `(components/voice/PainelDeChamadaDeVoz.tsx:152`.
- **D228 · code review.** console.warn/console.error in production code: app/actions/auth/useRecoveryCode.ts (warning about missing service role and failure to delete factors).

### servidor-mcp-externo

- **D229 · code review.** Registering an external MCP server has no effect on any agent, and there is no UI entry point for it. Source: `(app/app/ai/agents/[id]/_components/ToolPicker.tsx`.
- **D230 · code review.** The screen does not show whether a server is already registered. Source: `(listarFerramentasMcpExternas.ts:87-90`.
- **D231 · code review.** Loading labels all come from a single 'pendente' state (CadastroDoServidorMcpExterno.tsx:95,207-211).
- **D232 · code review.** Removing does not ask for confirmation (CadastroDoServidorMcpExterno.tsx:135-149) and announces 'Servidor externo removido' even when nothing was registered.
- **D233 · hypothesis.** The anti-SSRF check on Save examines only the address text (lib/automation/outbound-url.ts).

### tags

- **D234 · code review.** The "Regras de agente" column and deletion warning count DISABLED automation rules. Source: `(lib/automation/engine.ts:268`.
- **D235 · code review.** Tag color picker: each dot's title is the hex code, for example '#cf3716' (app/app/settings/tags/_painel.tsx:441).
- **D236 · code review.** With one tag, the counter reads '1 Etiqueta · Página 1 / 1', with a capital E (app/app/settings/tags/page.tsx:122).

### tipos-de-agendamento

- **D237 · code review.** app/app/settings/tenant/agenda/_client.tsx:473: after creating a type, `setRascunho(VAZIO)` clears `default_owner_user_id`.
- **D238 · code review.** app/api/v1/agenda/tipos/route.ts:353: with `service_draft`, the route forces `default_owner_user_id: null` and silently discards "Quem atende", which the form continues to show prefilled with the creator (_client.tsx:533-555).
- **D239 · code review.** app/app/settings/tenant/agenda/_client.tsx:556: the draft hint says to open "Serviço e horários", but there is no button with that text.
- **D240 · code review.** app/app/settings/tenant/agenda/_client.tsx:659-665: the row shows reminder lead times as raw minutes ("1440, 120 min antes"), while the editor uses days/hours (_client.tsx:284-286).
- **D241 · code review.** components/calendar/DiasBloqueados.tsx:298: the "Reabrir" button also appears on days marked "aberto excepcionalmente".
- **D242 · code review.** app/app/settings/tenant/agenda/_client.tsx:894 + components/calendar/DiasBloqueados.tsx:176: the close-day form appears only for managers or admins (podeEditar). Source: `(app/api/v1/agenda/excecoes/route.ts:98,114,`.
- **D243 · code review.** i18n: text not using t(): "Desativar" (_client.tsx:696), "Reativar" (:721), toasts "Tipo desativado."/"Tipo reativado."/"Tipo alterado." (:692,:717,:798), and the edit form's "Nome" label (:805). Source: `(app/api/v1/agenda/tipos/route.ts:360`.
- **D244 · code review.** components/calendar/MeetComAcessoAberto.tsx:49-50,125: the self-host notice shows technical terms to every manager ("app OAuth", "Meet API do Google Cloud", "escopo meetings.space.created", "tela de consentimento") on a settings screen used by nontechnical users.

### trunk-sip

- **D245 · code review.** SIP trunk: saving a change with a blank password always fails, despite the gray text 'Deixe em branco para manter a atual' (app/app/settings/voip-trunk/_client.tsx:187). Source: `(app/api/v1/voip/trunk/route.ts:98`.
- **D246 · code review.** SIP trunk: the 'copiou' state does not reset after another Save (app/app/settings/voip-trunk/_client.tsx:76,101-105,243).

### Additional visual observations about the product

These items came from reviewer screenshots. They remain observations or hypotheses, **not independently reproduced in this follow-up**. D-item duplicates were attached to the corresponding cause in the inventory; setup notes, sample data, and stated limitations were kept in separate categories.

- **V001 · Admin — common terminology.** The Admin menu, banners, and audit log mix Portuguese, English, and internal codes.
- **V002 · admin-cadastro.** /admin/cadastro: with 'Cadastro apenas por convite' enabled, 'Cadastro com aprovação' is disabled, but its text still says 'Desligado: quem cria conta abre a própria empresa na hora.
- **V003 · admin-cadastro.** /admin/cadastro: the screen allows invitation-only signup while the 'Sem SMTP configurado' banner is active, without warning that invitations will not be emailed in this state.
- **V004 · admin-configuracao.** Incorrect short description for the 'Chave que assina os documentos de privacidade' (LGPD_SIGNING_KEY).
- **V005 · admin-dashboard.** On the tenant health page, the 'AUDIT LAG' card shows a yellow 'Atenção' badge with empty values ('—' for 'Último evento' and 'Lag').
- **V006 · admin-dashboard.** In the screenshot, the 'LGPD em Risco' card shows 4, while the alert list has only 2 visible LGPD rows.
- **V007 · admin-inbox.** Tenant page (/admin/tenants/<id>): the 'Plano' row shows an empty gray badge when the company has no plan.
- **V008 · admin-incidents.** The severity selector is too narrow: 'Todas severidades' touches the arrow and is clipped in every list screenshot (filtering p1–p3, reviewing p1–p3, resolving p5).
- **V009 · admin-incidents.** The Audit Trail does not show the visit that just occurred: it is empty on opening (p2), but later (p4) shows platform_admin.incident_viewed at 09:46:08, the time of that same visit.
- **V010 · admin-lgpd.** The red notice counts only the first page (50) of the unfiltered list (_client.tsx:38, useAdminLGPDRequests({}) without pagination).
- **V011 · admin-marca.** The "Cor da marca" and "Cor da marca no tema escuro" fields show a gray swatch with the light-colored placeholder "#7a5cd6" (purple).
- **V012 · admin-meta.** /admin/meta: the "Abrir Conexões em outra aba" link (data-testid meta-abrir-conexoes) wraps awkwardly, with "Abrir" on one line and "Conexões em outra aba" on the next.
- **V013 · admin-meta.** /admin/meta, "Gerar um novo token de verificação?" dialog: the text says "endereço do webhook", jargon for people installing without programming knowledge (the page says "servidor"/"Conexões").
- **V014 · admin-platform-admins.** In 'Concedido por', shortEmail (components/admin/platform-admins/PlatformAdminsTable.tsx:40-42) truncates the domain at its first dot, so 'ana@empresa.com' and 'ana@empresa.com.br' look identical ('ana@empresa').
- **V015 · admin-users.** Possible duplicate audit entries: Helena's record shows two organization.deleted entries in the same second (24/10 09:31:20) with the same code prefix (organization · a9166666…).
- **V016 · api-tokens.** The "Expira em (dias)" field uses placeholder="365".
- **V017 · automacoes.** Product copy on the Automations screen and Activity tab card: 'o passo a IA decide é pulado' and 'desligou todos os passos a IA decide' use the step name without quotation marks, making the sentence hard to read.
- **V018 · conversoes.** lib/conversions/estado-da-conexao.ts:160: the 'venda sem valor' message is the same for both platforms.
- **V019 · conversoes.** Numeric placeholders that look like real values ('123456789012345', '104987654321098', 'TEST12345', '+5511999998888') in _form.tsx, _identidadeDaMeta.tsx, and _linksRastreaveis.tsx.
- **V020 · dados-externos.** In the "Remover esta conexão?" confirmation, the "Remover" button is green like ordinary action buttons, although it should be red for a destructive action.
- **V021 · dados-externos.** In the MySQL 'Como criar um acesso só de leitura' guide, commands are clipped on the right ('TROQUE_POR_U…', "TO '") and require horizontal scrolling.
- **V022 · dados-externos.** The edit-password field text, 'Guardada — preencha só para trocar', is clipped at the field's default width.
- **V023 · distribuicao-de-atendimento.** The all-routes-blocked warning (aviso-combinacao-morta, _form.tsx ~250) uses bg-amber-50/60 with amber-500/40 border and appears almost white.
- **V024 · distribuicao-de-atendimento.** 'Voltar ao padrão da organização' confirms with the same message as Save: 'Responsáveis salvos.' (_channels-form.tsx:33, save(reset=true)).
- **V025 · equipe.** Atendimento tab, Horário column: the clock icon overlaps 'Não publicado', and Ana's 'Editar' touches the 'Disponível' toggle (cramped layout).
- **V026 · equipe.** Schedule editor: the header 'Sem janelas, o roteamento aceita conversa a qualquer hora...' remains after windows are published.
- **V027 · extensoes.** Likely, inferred only from screenshots and not checked in a live browser: the sidebar and top bar stop sticking when a list (Select) or notice (AlertDialog) opens while the page is scrolled.
- **V028 · extensoes.** Missing space after the semicolon in installed-card permissions: 'Abre Agenda;não lê seus dados.' / 'Abre Contatos e Tarefas;não lê seus dados.'.
- **V029 · financeiro.** The Accounts section says 'o valor aqui é só o ponto de partida', but the screen has no opening-balance field. opening_balance_cents exists in the API (lib/finance/catalogo.ts:46), but the form and list do not display it.
- **V030 · lgpd.** The same request shows a different delay in the list and detail (7c41e9a2).
- **V031 · lgpd.** A Completed request continues to show the deadline counting down.
- **V032 · lgpd.** There are two different rules for the 'yellow' state.
- **V033 · meta-ads-conexao.** Product (UX): the placeholder "act_123456789012345" in app/app/settings/meta-ads/_form.tsx:119 looks like a real value.
- **V034 · organizacao.** The Organization screen subtitle is in English for nontechnical users: "Dados da empresa, retenção de mídia, DPO.
- **V035 · organizacao.** The screen's explanation under "Perfil de interface" ("Perfil, segurança e acesso à equipe de quem administra continuam disponíveis") does not mention Notifications, Mobile App, or Organization, which are also essential in PORTAS_ESSENCIAIS.
- **V036 · plano-e-cobranca.** The "Trocar de plano" and "Cancelar assinatura" panels have no close or back button.
- **V037 · propostas.** Two screens are named "Propostas": the CRM screen (/app/proposals) and the AI screen (/app/ai/proposals, 'Melhorias que a IA sugere para si mesma').
- **V038 · trunk-sip.** SIP trunk: the screen heading uses server jargon ('Asterisk/AudioSocket', 'VPS', 'asterisk/pjsip.conf') on a Settings page that nontechnical administrators will open.

### Course-only fixes (outside the product)

- Restoration includes `country`, `currency`, and `media_retention_enforced`; new snapshots store the exact values. For older snapshots, baseline defaults are `null` (Brazil), `BRL`, and `true`.
- The primary organization is resolved through the owner's membership. Before cleanup, the database rejects any organization not among the IDs declared by the seeds; the primary organization cannot be included either. The company is no longer selected by creation date.
- The Meta App is restored from the snapshot even after a partial capture. Direct access requires local Postgres and the same organization resolved by the Supabase client. LGPD requests with IDs belonging to the demo are cleared before another lesson.
- The real token captured when creating a key is revoked through the UI in the lesson's `finally`; cleanup failure fails the capture. The next database preparation also revokes only that key by name and organization. Demo keys use a discarded hash of a random secret. Demo automation rules and follow-up pointers remain disarmed except in the module that recreates them; pointer status is not used as proof that old enrollments stopped—the database also recreates contacts/conversations, and the controller verified the environment had no workers/scheduler/WAHA.
- Organization › Save does not wait for a toast hidden by the capture tool: persistence is verified by reopening the page in the next step.
- Measurements with no intersection with the screenshot fail explicitly; partially visible targets are cropped at all four edges. Negative heights are never accepted. The two off-screen shortcuts in Distribution were removed, keeping the next step on its corresponding button.
- Screenshot dates and versions are preserved individually, and the footer distinguishes material updates from the actual capture dates.

The environment notes in section C remain as a record of the first round. The resolved items above should not be recorded again as product defects.
