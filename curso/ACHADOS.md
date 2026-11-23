# Defects Found While Producing the Screenshot-Based Course

**Data:** 24/10/2026 · **Código conferido:** checkout `DeskcommCRM-curso` em `469012ee6`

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
- Cause: `app/app/agenda/_client.tsx:829-834`. The customer and guest emails are used only in `lib/agenda/google/sync-executor.ts:522-524` and `:692-694`.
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

**A24. Calendar: "Sincronização Google" reports pending changes on an installation without Google.** Observation: every appointment shows "Há alterações aguardando sincronização.", and its owner sees "Tentar sincronizar novamente". Cause: `app/api/v1/agenda/agendamentos/[id]/route.ts:87` derives `configured` from how the appointment type is published without checking Google configuration or connectivity; see `components/agenda/SincronizacaoDoCompromisso.tsx:66-75` and `:158-160` and unconditional rendering in `DetalheDoCompromisso.tsx:140-147`. Fix: set `configured = false` when there are neither credentials nor an owner connection, so the UI shows "Somente no CRM". Verification: confirmed in code.

**A25. Calendar: the detail panel enables cancellation after 1 character, but the API requires 3.** Observation: entering "ok" and clicking the button returns an error. Cause: `components/agenda/DetalheDoCompromisso.tsx:366` uses `!reason.trim()`, while `app/api/v1/agenda/agendamentos/route.ts:136` uses `min(3)`; the list already requires 3 (`_client.tsx:1051`). Fix: `reason.trim().length < 3`. Verification: confirmed in code.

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
| A63 | Calendar | Every list row says "Agendamento", never the type ("Sessão de fisioterapia") | `app/app/agenda/page.tsx:301-321` does not populate `tipo`; `components/agenda/HistoricoDaAgenda.tsx:241` falls back | Include the type name by joining `calendar_event_types` | Confirmed |
| A64 | Calendar | "Mensagem do cliente usada como evidência" appears on appointments without a customer and is always empty | `components/agenda/DetalheDoCompromisso.tsx:273-293`; the route only fetches messages with `contact_id` (`[id]/route.ts:48`) | Hide the field without `contact_id` and reword the evidence label | Confirmed |
| A65 | Calendar | The Google card shows `GOOGLE_CALENDAR_CLIENT_ID/SECRET` and tells all members to "registrar no console" | `lib/agenda/google/config.ts:271-272`; `CartaoDaConexaoGoogle.tsx:96-110`; `page.tsx:272` always passes it through | Show technical details only to admins | Confirmed |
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
- **Calendar:** the same statuses have different names: Confirmado/Realizado/Não compareceu in the list (`lib/agenda/tipos.ts:95-101`), and Agendado/Compareceu/Faltou on the detail screen (`DetalheDoCompromisso.tsx:194-199`).
- **Quick replies:** literal backticks and "fila de anexos" in the audio help (`TemplateFormDialog.tsx:396`, `:323`; also in Spanish, `lib/i18n/dicionario.ts:10960`); "Scripts salvos" (`app/app/templates/page.tsx:31`, `catalogo.ts:214`); `aria-label` "Templates de script" (`TemplateMenu.tsx:32`).
- **Pipelines:** the technical slug stays next to the name after renaming ("Pacientes /pedidos", `app/app/kanban/_client.tsx:314`, `:590`); "neste pipeline" and an e-commerce placeholder in Novo Lead (`NewLeadDialog.tsx:353`); "custom fields" (`settings/tenant/pipelines/page.tsx:72`); the cooling-off card footer shows "em <etapa>" without elapsed time (`KanbanCard.tsx:314-316`).
- **Contacts:** raw source labels such as "manual" and "import_csv" on the detail page (`[id]/_client.tsx:440`); "Customer 360" in the subtitle (`_client.tsx:193`); jargon in bulk and merge dialogs ("com auditoria por contato", "dono validado um a um", "vira registro de fusão", `BarraDeContatosEmLote.tsx:198-199`, `:238`); "Mudou de estágio" instead of "etapa" (`lib/leads/activity-vocabulary.ts:107`, `:223`, also visible in Activities); repeated sentence on the Carteira panel.
- **Tasks:** "Outubro De 2026" (`capitalize` in `CalendarioDeTarefas.tsx:85`).
- **Agents:** English jargon on the Teste, Execuções, and Histórico tabs ("provider", "dry-run", "sample", "Tokens in/out", "Custo (cents)", "Steps", "Diff", "superseded", "revert"; `TestPanel.tsx`, `VersionHistory.tsx`); raw values on the card ("rag_bot" and the "default" badge, `AgentCard.tsx:78-80`, `:92-93`); unexplained "~N tokens" and "Tools adicionadas"/"Prompt:" (`PublishConfirmDialog.tsx:100`, `:109`); Segurança copy with "Jev" and contradictory wording (not found in this checkout, so it comes from another branch or the database); the example "8h às 18h" versus the 8h–20h default (not checked).
- **Follow-ups:** Fila shows the raw step ID ("resposta-2") instead of its name (`app/api/v1/ai/followups/queue/route.ts:117`), and the empty state says "Enrollments ativos" (`QueueTab.tsx:199`); jargon such as "Handoff", "Rollback", "nó", "aresta", "Inscrições", and "lead" (`FlowsList.tsx:176`, `PublishBar.tsx`, `NodePalette.tsx:39`).
- **Cases:** the menu description, "Os atendimentos que o agente conduziu…", does not describe what the screen shows (`lib/navigation/catalogo.ts:652`); the provider warning tells even admins "Peça a quem administra" (`CaseChatPanel.tsx:262`).
- **Connections:** raw status "WORKING" (`CanalOficialClient.tsx:96`, `CanalParceiroClient.tsx:156`); jargon such as "E.164", fields in "ms", "accountIds", "WABA", and "Ressincronizar webhook"; the hint says "Salvar" but the button says "Buscar perfis", and "Zernio" appears without context (`RedesSociaisClient.tsx:247`); nontechnical users see `WACALLS_API_BASE_URL` (`CanalVozClient.tsx:148`).
- **Webhooks:** Spanish placeholder "https://tusitio.com/gracias" outside `t()` (`CreateSourceDialog.tsx:152`); raw codes "http_404"/"redirect_not_followed" in Activity (`ActivityTab.tsx:366`, `call-webhook.ts:491`); help pointing to `docs/integracao/webhooks-de-saida.md` (`ActionConfigForm.tsx:943`); "Run" in resend messages (`automation-rules/runs/[runId]/resend/route.ts`); technical blocks (external_id, ai_service_consent) at the top of the source panel.
- **Performance:** `` `visibility_mode='own'` `` and "Limiar de 0,7" on screen (`lib/metrics/atrito.ts:291`); decimal points, as in "27.8%" (`atrito.ts:419`, `:423`); durations over 1 hour still shown in minutes, as in "136min 46s" (`lib/metrics/canais.ts:91-98`); "p90", "Vetos por execução", "Turnos (mediana)", "balde"; the description "nos últimos 30 dias" also applies to Pipeline and Forecast, which are point-in-time snapshots (`catalogo.ts:848`).

---

## C · Outside the product

16 items, all from the capture environment or course seed data. The capture browser runs in en-US and shows `mm/dd/yyyy`, AM/PM, and "Choose File"; Playwright lacks `locale: 'pt-BR'` and `timezoneId: 'America/Sao_Paulo'`. The assembly tool's numbered badge covers nearby text and buttons. Captures and reviews are indexed only by lesson, and `conhecendo-a-tela` exists in 7 modules, so images overwrite one another. **A Quick replies screenshot exposed a webhook URL containing its token: check before publishing.** Seed issues: Fernanda's message fails without explanation; opening hours differ between lessons; impossible chronology (last activity before creation); duplicates with identical phone numbers; the "Pacientes" pipeline has slug `/pedidos` and e-commerce stages; an audio clip shows 0:00 and an image shows as a green square; the "Turma de Pilates" group appears as a contact; tasks lack the production emitter, leaving the timeline empty; the agent model is saved as `anthropic/claude-sonnet-4-6`, which leaves "Modelo" empty and repeats the provider on the card (`curso/semear-demonstracao.ts:267`, whereas the product format has no prefix). The seed is not reset between captures, so test leads accumulate and an edit does not appear in subsequent screenshots. The address shows `127.0.0.1` because the public URL is missing. Quick reply order varies between captures despite the tie-breaker (`ordem`, `updated_at`, `id`). The chart was captured mid-animation.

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
- **D014 · hypothesis.** app/admin/(protected)/cobranca/_conexao.tsx:150: the screen says Stripe 'aceita boleto' unconditionally, but Checkout does not specify payment methods (lib/cobranca/provedores/stripe.ts:52).

### admin-configuracao

- **D015 · code review.** app/admin/(protected)/configuracao/page.tsx:35: the email panel summary says "Sem isto o sistema não envia convite para a equipe nem recuperação de senha." This became outdated after the key and sender moved to /admin/email (DEC-009).
- **D016 · code review.** lib/instalacao/catalogo.ts:282: the explanation of "Chave que tranca as credenciais" says "inclusive as que você digita nesta tela".
- **D017 · code review.** app/actions/admin/salvarConfiguracaoDaInstalacao.ts:75-83: SUPPORT_EMAIL and LGPD_DPO_EMAIL are saved without email-format validation. Source: `(billing/page.tsx:80`.
- **D018 · code review.** lib/instalacao/catalogo.ts:148: the support email explanation ("mostra a quem usa") promises more than it delivers. Source: `(app/account-suspended/page.tsx:96-100`.

### admin-dashboard

- **D019 · leitura.** O cartão 'Alertas WAHA' e os alertas de WhatsApp não funcionam: a rota filtra channel_sessions.status em ('ban_suspected', 'disconnected_unexpected') ou 'disconnected' (app/api/v1/admin/dashboard/kpis/route.ts:80 e 121), mas o schema só aceita STARTING, SCAN_QR_CODE, WORKING, STOPPED e FAILED…
- **D020 · leitura.** 'Pendentes >10min' e o alerta 'Overflow' contam só status = 'pending' (kpis/route.ts:73 e 170) e ignoram 'open', embora a fila canônica seja open + pending (lib/schemas/messaging.ts:285).
- **D021 · leitura.** A contagem de alertas para em 20: kpis/route.ts:339 corta antes de devolver, e AlertsBanner.tsx:39 mostra esse total cortado como se fosse o total real.
- **D022 · leitura.** O alerta de Overflow lê no máximo 2000 conversas pendentes da instalação inteira (kpis/route.ts:171).
- **D023 · leitura.** O cartão 'Budgets IA' e o alerta 'IA Budget' usam o contador ai_budgets.current_month_consumed_cents, que só acumula e é recalculado apenas no install.sh ou no update.sh (baseline.sql:11500-11516 e 13232-13235). Fonte: `kpis/route.ts:229-253`.
- **D024 · leitura.** 'LGPD em Risco' exclui os pedidos com status 'failed' (kpis/route.ts:86 e 137).
- **D025 · leitura.** O canal em tempo real 'alerts-platform' tem quem escuta (hooks/useAlertsRealtime.ts:39), mas ninguém transmite nele: a única outra ocorrência só cria o canal (lib/realtime/channels.ts:13).
- **D026 · leitura.** Jargão e rótulos inconsistentes na tela para leigos: 'Visão cross-tenant' (_client.tsx:48), 'Tenants Ativos' (KPICards.tsx:57), 'Alertas WAHA' (KPICards.tsx:79), 'Overflow' (AlertItem.tsx:20). Fonte: `(kpis/route.ts:287`.

### admin-destinos-internos

- **D027 · leitura.** lib/recursos-opcionais/catalogo.ts:212 descreve Destinos internos como algo que 'Libera endereços da rede interna, como um modelo de IA rodando na própria máquina.' Isso é falso. Fonte: `(lib/ai/provider-validators.ts:351,`.
- **D028 · leitura.** app/app/ai/providers/_components/PainelDeProvedores.tsx:661 aponta um caminho que não existe: 'só funciona se quem administra a instalação o tiver liberado em Destinos internos — e, mesmo liberado, ele não vale para o endereço que esta empresa escolhe aqui'.
- **D029 · hipótese.** Mesmo liberado na lista, um endereço interno com http é recusado no servidor de verdade: unsafe_url:https_required (outbound-url.ts:28-30) roda antes da exceção da lista (destinos-internos-autorizados.ts:300-303).
- **D030 · leitura.** app/admin/(protected)/destinos-internos/_form.tsx:28: depois de salvar, o campo não é atualizado com a lista que de fato foi gravada (sem duplicatas e normalizada pela action em updateDestinosInternos.ts:64-74).
- **D031 · leitura.** Só o processo do site zera a lista guardada depois de salvar (destinos-internos-autorizados.ts:265).

### admin-email

- **D032 · leitura.** O campo 'Nome que aparece como remetente' (app/admin/(protected)/email/_form.tsx:216) é ignorado em convites, entrega da LGPD e avisos de prazo.
- **D033 · leitura.** A explicação da 'Chave do serviço de e-mail' (lib/instalacao/catalogo.ts:126-127) diz 'Sem ela o sistema não consegue enviar e-mail nenhum — nem convite para a equipe, nem recuperação de senha'.
- **D034 · leitura.** A tela não diz qual serviço externo é aceito. Fonte: `(lib/email/resend.ts:71-74`.
- **D035 · leitura.** Salvar no quadro 'Serviço externo de envio' não atualiza o resto da tela. salvarConfiguracaoDaInstalacao e voltarConfiguracaoAoPadrao só chamam revalidatePath('/admin/configuracao') (app/actions/admin/salvarConfiguracaoDaInstalacao.ts:114,144), e CampoEditavel não chama router.refresh().
- **D036 · leitura.** O fluxo do servidor próprio obriga a salvar antes de testar. 'Testar conexão' confere só o que está salvo (lib/email/smtp.ts:97-99), e salvar já desvia TODO o envio para o servidor próprio, sem volta automática ao serviço externo (lib/email/roteador.ts:14-29, 83-85).
- **D037 · leitura.** A tarja de aviso usa jargão e um endereço como texto de link: 'Sem SMTP configurado' e 'Configurar em /admin/email' (components/admin/AvisoSemSmtp.tsx:42,51). Fonte: `(components/admin/AdminSidebar.tsx:72`.
- **D038 · hipótese.** No erro do teste, só a recusa com código 535 vira 'recusou o usuário e a senha'. Fonte: `(lib/email/smtp.ts:104-105`.

### admin-extensoes

- **D039 · leitura.** A frase "X de Y empresa(s) com ela ligada" (app/admin/(protected)/extensoes/page.tsx:64, 67-73, 145-147) usa como denominador o número de empresas com uma linha em organization_extensions, e não o total de empresas do servidor.
- **D040 · leitura.** As duas telas usam vocabulário diferente para o mesmo estado: o Admin diz "ligada" (page.tsx:147) e a tela da empresa diz "Ativa"/"Desativada"/"Ativa no CRM" (components/extensions/InstalledExtensionCard.tsx:159-160).
- **D041 · leitura.** O Admin lista TODOS os catálogos admitidos (page.tsx:54, sem limite), mas a tela da empresa só lê os 8 mais recentes (lib/extensions/service.ts:307-311, .limit(8)).
- **D042 · leitura.** A leitura de organization_extensions no Admin (page.tsx:64) não tem paginação.

### admin-google

- **D043 · leitura; complementa A65.** Jargão para quem não administra: quem não administra a instalação vê na Agenda 'Quem instalou o sistema precisa configurar GOOGLE_CALENDAR_CLIENT_ID e GOOGLE_CALENDAR_CLIENT_SECRET', com os nomes das variáveis em fonte de código (app/app/agenda/_components/CartaoDaConexaoGoogle.tsx:74-80, e a lista vem de…
- **D044 · leitura.** Promessa enganosa para o admin: 'Falta cadastrar o aplicativo do Google desta instalação. Fonte: `(CartaoDaConexaoGoogle.tsx:70`.
- **D045 · leitura.** Botão que não existe: o aviso data-testid=google-tem-no-ambiente diz 'apagar o que está aqui faz o sistema voltar a usar as do arquivo' (app/admin/(protected)/google/_form.tsx:129), e o comentário da action diz que 'apagar é outro botão' (app/actions/settings/updateGoogleOAuth.ts:61).
- **D046 · leitura.** Erro técnico em aviso para leigo: se a cifra não estiver disponível, o aviso de erro mostra 'cifra indisponível nesta instalação (GUC app.nuvemshop_oauth_key ausente) — o segredo não foi gravado' (app/actions/settings/updateGoogleOAuth.ts:122-126).
- **D047 · leitura.** Salvar não valida nada com o Google: qualquer ID com 10 ou mais caracteres e qualquer chave com [A-Za-z0-9_-] gravam com 'Credenciais do Google salvas.' (updateGoogleOAuth.ts:57-85, 131-143).
- **D048 · leitura.** Textos fora do i18n em _form.tsx: 'Última alteração em ...' (linha 147), 'Salvando…'/'Salvar' (171), o rótulo 'ID do cliente' (85) e a orientação 'Cole exatamente isto em "URIs de redirecionamento autorizados"...' (79-80) não passam por t().

### admin-inbox

- **D049 · leitura.** Texto velho e com código interno à vista do usuário: app/admin/(protected)/inbox/_components/AdminThread.tsx:110-113 mostra 'Use “Impersonate” (em breve, S-11.07) para responder.', mas o recurso já existe e se chama 'Acompanhar organização' (components/admin/ImpersonateButton.tsx:98).…
- **D050 · leitura.** A situação da conversa aparece como a palavra técnica em inglês: AdminThread.tsx:72-74 imprime conversation.status cru ('Ai_handling', 'Claimed', 'Closed'). components/inbox/ConversationHeader.tsx:80-88 já tem o STATUS_LABEL que traduz os 7 valores e avisa no próprio comentário que um buraco 'imprime o token cru em… Fonte: `_components/AdminSidePanel.tsx:75-77`.
- **D051 · hipótese.** Histórico de auditoria inflado sem ação do admin (plausível, não reproduzido): hooks/useAdminInboxRealtime.ts:18-20 invalida ['admin','inbox'] a cada INSERT em messages de qualquer empresa. Fonte: `([id]/route.ts:106`.
- **D052 · hipótese.** Paginação da lista do Admin (plausível, não reproduzido): route.ts:111-114 monta o cursor com last_inbound_at.lt/eq, o que exclui as linhas com last_inbound_at NULL. Fonte: `(route.ts:115-118`.
- **D053 · leitura.** O detalhe da conversa no Admin não busca metadata nem sent_on_behalf_of_user_id (app/api/v1/admin/inbox/conversations/[id]/route.ts:74-92).
- **D054 · leitura.** O filtro de situação oferece opções mortas e esconde as reais: InboxList.tsx:60-65 e route.ts:15 só aceitam pending/open/resolved, mas nenhum código atual grava pending nem resolved (lib/inbox/comando-da-conversa.ts:191).
- **D055 · leitura.** Débito cosmético de i18n e de privacidade: os rótulos 'Contato', 'Contato anonimizado', 'Bloqueado', 'Tenant', 'Slug:', 'Status:' e 'Abrir tenant' estão fixos no código, sem t() (AdminSidePanel.tsx:30, 36, 52, 64, 73, 76, 82), e não viram espanhol.

### admin-incidents

- **D056 · leitura.** Tela sem fonte de dados: nenhum código do produto cria incidentes. Fonte: `(app/api/v1/admin/incidents/[id]/resolve/route.ts:69-78`.
- **D057 · leitura.** Filtro 'Reconhecidos' sem caminho: o status 'acknowledged' existe no filtro e no selo (app/admin/(protected)/incidents/_client.tsx:25; components/admin/incidents/IncidentsTable.tsx:41,47), mas não há rota nem botão que leve um incidente a esse estado.
- **D058 · leitura.** O limite de 1000 caracteres da nota de resolução só existe no servidor (resolve/route.ts:19-24). Fonte: `(components/admin/incidents/ResolveIncidentDialog.tsx:67-75`.
- **D059 · leitura.** O botão de confirmar usa AlertDialogPrimitive.Action (components/ui/alert-dialog.tsx:89-94), que fecha a janela no clique.
- **D060 · leitura.** O detalhe do incidente resolvido não mostra quem resolveu: o quadro 'Resolução' exibe só a nota e a data (app/admin/(protected)/incidents/[id]/_client.tsx:190-210), embora resolved_by seja gravado (resolve/route.ts:74).
- **D061 · leitura.** Inconsistência de identificação da empresa: a lista mostra o display_name (IncidentsTable.tsx:166-167) e o detalhe mostra o slug em fonte mono (incidents/[id]/_client.tsx:112-116).
- **D062 · leitura.** Cada GET do detalhe grava platform_admin.incident_viewed com incident_id (app/api/v1/admin/incidents/[id]/route.ts:64-73), e isso inclui as recargas automáticas do React Query ao voltar o foco para a aba depois de 30s (hooks/useAdminIncident.ts:42).

### admin-lgpd

- **D063 · leitura.** Selo de risco ignora a situação: computeRiskLevel é chamado só com due_at/received_at (app/api/v1/admin/lgpd/requests/route.ts:157).
- **D064 · leitura.** Link 'Ver detalhes' do aviso vermelho não funciona: aponta para /admin/lgpd?risk_level=expired (LgpdRiskBanner.tsx:45-49), mas LgpdAdminClient começa com useState({}) e nunca lê a URL (app/admin/(protected)/lgpd/_client.tsx:30).
- **D065 · leitura.** Filtro de risco aplicado depois da paginação: o servidor busca 50 linhas por prazo e só então filtra por risco (app/api/v1/admin/lgpd/requests/route.ts:162-164).
- **D066 · leitura.** Trilha de auditoria cortada nas 50 mais ANTIGAS: order asc + limit 50 (app/api/v1/admin/lgpd/requests/[id]/route.ts:58-63).
- **D067 · leitura.** Prazo acaba à meia-noite UTC: em instalação brasileira, o selo 'Vencido' e o 'em atraso' viram às 21h (Brasília) do último dia (lib/lgpd/sla.ts, comentário de horasAteOFimDoPrazo).
- **D068 · leitura.** Detalhe da ficha mostra jargão cru ao administrador: rótulos 'Escopo' com o valor bruto 'contact'/'tenant', 'Slug', 'Contact ID', 'External customer ID' sem tradução ([id]/_client.tsx:331, 336, 340, 343); 'Origem' mostra o valor bruto 'nuvemshop' (:330).

### admin-marca

- **D069 · leitura.** app/admin/(protected)/marca/_estado.tsx:178-182: a frase miúda 'O logo ainda é trocado no arquivo de instalação do servidor…' está desatualizada.
- **D070 · leitura.** app/admin/(protected)/marca/_form.tsx:294 e :340: 'Deixe em branco para voltar ao nome padrão' e 'voltar à cor padrão do sistema' são imprecisos. Fonte: `(hostgator-setup-kit/install.sh:1467`.
- **D071 · hipótese.** app/api/v1/marca/logo/route.ts:272 (plausível, não reproduzido): enviar só o logo ou o ícone grava seeded_from_env=false na linha inteira.
- **D072 · leitura.** lib/branding/css-personalizado.ts:131-161: as recusas do CSS personalizado não dizem QUAL regra ou propriedade foi barrada ('Essa propriedade não é permitida…').
- **D073 · leitura.** components/branding/CampoDoIconeDaAba.tsx:76-83: o ícone da aba não passa pelo ajustarLogo que o logo usa (CampoDeLogo.tsx:275).
- **D074 · leitura.** app/admin/(protected)/marca/page.tsx:94: o subtítulo 'O nome e a cor que este sistema mostra…' omite o logo, o ícone e o CSS que a mesma tela edita (cosmético).

### admin-meta

- **D075 · leitura.** CONFIRMADO, leve: o cabeçalho de /admin/meta (app/admin/(protected)/meta/_form.tsx:124) diz 'É com estas duas informações que o sistema confere que cada mensagem recebida... veio mesmo da Meta'.
- **D076 · hipótese.** PLAUSÍVEL: depois de 'Gerar novo token', os números que o sistema registrou sozinho na Meta continuam com o token antigo gravado lá (webhook-override.ts:107-115). Fonte: `(components/connections/CanalOficialClient.tsx:129-148`.
- **D077 · leitura.** CONFIRMADO, leve: na falha de cifra, a tela mostra ao administrador um texto técnico cru: 'cifra indisponível nesta instalação (GUC app.nuvemshop_oauth_key ausente)' (app/actions/settings/updateMetaApp.ts:227, 242, 284, exibido por _form.tsx:85).

### admin-modulos

- **D078 · leitura.** Um módulo Suspenso não tem como ser recuperado pela tela. Fonte: `(supabase/baseline.sql:33479-33481`.
- **D079 · leitura.** O motivo da suspensão aparece cru para quem administra. motivo_suspensao recebe o sqlerrm do Postgres (supabase/baseline.sql:33532), e ModulosManager.tsx:90-93 exibe esse texto sem tradução: mensagem técnica, muitas vezes em inglês, para um usuário leigo.
- **D080 · leitura.** A página 'Acesso negado' (app/admin/forbidden/page.tsx:36) diz 'restrita a administradores da plataforma com MFA ativo' e manda 'contate o time de operações'.
- **D081 · leitura.** A tela usa jargão onde um leigo vai ler. Fonte: `(app/admin/(protected)/modulos/page.tsx:35`.
- **D082 · hipótese.** A mensagem de erro genérica 'Não foi possível confirmar o resultado. Fonte: `(lib/modulos/service.ts:56`.

### admin-platform-admins

- **D083 · leitura.** Link quebrado: o "Ver runbook →" do aviso de Platform Admins (components/admin/platform-admins/DBAOnlyNotice.tsx:32-37) aponta para /runbook/platform-admin-management.md.
- **D084 · leitura.** A tabela de Platform Admins não mostra quando, por quem nem por que um acesso foi revogado. Fonte: `(app/api/v1/admin/platform-admins/route.ts:154-157`.
- **D085 · leitura.** O aviso da tela é escrito em jargão para quem é o dono da instalação: "Conforme Spec 01 §3.4 T-04", "via SQL pelo DBA", "api_audit_log", "read-only" (DBAOnlyNotice.tsx:16-28).
- **D086 · hipótese.** (plausível, ainda não reproduzido) Um admin da plataforma com mfa_required=true e sem código cadastrado que abre /admin é mandado para /login/mfa. Fonte: `(app/(public)/login/mfa/page.tsx:26`.

### admin-sistema

- **D087 · leitura.** A chave "Divulgação de pagamento no atendimento" não faz nada e tem nome enganoso. Fonte: `(lib/agent-engine/guardrails/disclosure/template.ts:2,15`.
- **D088 · leitura.** A conferência de promessa mostra estados que se contradizem entre duas telas. Fonte: `(lib/agent-engine/agent/turn-knobs.ts:58`.
- **D089 · leitura.** A tela /admin/sistema afirma "Cada escolha vale para todas as empresas daqui" (_form.tsx:93).
- **D090 · hipótese.** Dúvida, ainda não confirmada: na instalação de servidor único, a tarja diz que a recuperação de senha 'não sai até configurá-lo aqui' (AvisoSemSmtp.tsx:45). Fonte: `(hostgator-setup-kit/_common.sh:759,`.
- **D091 · leitura.** Jargão técnico no texto da tela /admin/sistema, que é para leigos: "entrega de webhook precisa vir assinada com o segredo da sessão" (_form.tsx:132); "devolve ao modelo a razão, para ele reescrever" (_form.tsx:187); "conferência de modelo" e "chamada de modelo por envio" (_form.tsx:219); "declarar um valor no…

### admin-tenants

- **D092 · leitura.** A faixa de empresa suspensa sempre mostra 'Sem razão registrada.', mesmo quando o motivo foi gravado. Fonte: `(app/admin/(protected)/tenants/[id]/_client.tsx:45-47`.
- **D093 · leitura.** A contagem 'Users' (lista) e 'Usuários' (ficha) inclui vínculos revogados: user_organizations é contada sem filtro de revoked_at (app/api/v1/admin/tenants/_lista.ts:103; app/api/v1/admin/tenants/[id]/route.ts:84-86).
- **D094 · leitura.** 'WAHA sessions' (ficha) e o cartão 'WAHA' (saúde) contam channel_sessions de TODOS os provedores (waha, meta_cloud, zernio, zernio_social, wacalls, datafy) sem filtrar provider='waha' (app/api/v1/admin/tenants/[id]/route.ts:129-131; app/api/v1/admin/tenants/[id]/health/route.ts:191-196).
- **D095 · leitura.** O cartão Nuvemshop da saúde fica em 'Atenção' em toda empresa que nunca integrou loja: status null cai em NUVEMSHOP_DESCONHECIDO com saude 'warning' (app/api/v1/admin/tenants/[id]/health/route.ts:118-125).
- **D096 · leitura.** O selo de situação no topo da ficha não calcula 'Onboarding': mostra 'Ativo' para uma empresa que a lista mostra como 'Onboarding' (app/admin/(protected)/tenants/[id]/layout.tsx:95-98 contra components/admin/tenants/TenantsTable.tsx:49-50).
- **D097 · leitura.** O 'Audit Lag' se contamina com a própria leitura: a página de saúde grava platform_admin.tenant_health_viewed em toda consulta (health/route.ts:318-327) e se atualiza a cada 60 segundos (hooks/useTenantHealth.ts:22).
- **D098 · leitura.** Rótulos em inglês ou técnicos na interface em português: 'Users' (TenantsTable.tsx:161; o dicionário não traduz a chave), 'WAHA sessions' (TenantOverview.tsx:167), 'Audit Lag' e 'Lag' (HealthGrid.tsx:107,139) e 'DPO email' (app/app/settings/tenant/_form.tsx:104).

### admin-usage

- **D099 · leitura.** Números truncados acima de 1.000 linhas. app/api/v1/admin/usage/route.ts:139-147, 159-163, 185-189, 264-268 e 283-287 lê as linhas de messages, conversations e llm_calls para somar no código, mas o PostgREST devolve no máximo 1.000 linhas (supabase/config.toml:12). Fonte: `(lib/ai/usage/aggregate.ts:5-8`.
- **D100 · leitura.** O título do gráfico diz "Custo AI / dia (R$)" (components/admin/usage/UsageCharts.tsx:120; também em lib/i18n/traducoes/en.json:3181 e lib/i18n/dicionario.ts:5711), mas os valores são em dólar (formatCentsUSD, lib/money.ts:133-135).
- **D101 · leitura.** O CSV não abre direito no Excel em português (UsageTable.tsx:58-59): usa vírgula como separador e ponto como decimal, e é UTF-8 sem BOM.
- **D102 · leitura.** A coluna "Agente" mostra agente pausado como se estivesse atendendo. Fonte: `(app/api/v1/ai/agents/[id]/pause/route.ts:5-7`.
- **D103 · leitura.** O gráfico "Mensagens / dia" conta contatos pessoais (route.ts:264-268), e a coluna "Mensagens" não conta (route.ts:144-146), então gráfico e tabela não fecham.
- **D104 · leitura.** Os dias dos gráficos são contados em UTC (route.ts:257, 271 e 290): o que acontece depois das 21h de Brasília cai no dia seguinte. Fonte: `(route.ts:132-134`.
- **D105 · leitura.** "Invoc. Fonte: `(route.ts:185-200`.

### admin-users

- **D106 · leitura.** Uma falha do servidor aparece como lista vazia. Fonte: `app/admin/(protected)/users/_client.tsx:35-39`.
- **D107 · leitura.** O seletor 'Filtrar por tenant' só lista as 30 primeiras empresas. Fonte: `(hooks/useAdminTenants.ts:48,`.
- **D108 · leitura.** A paginação por cursor repete linhas quando alguém faz login entre uma página e outra. Fonte: `app/api/v1/admin/users/route.ts:310-322`.
- **D109 · leitura.** A busca diferencia acento. Fonte: `route.ts:284-290,`.
- **D110 · leitura.** Contas sem vínculo com empresa ficam invisíveis no Admin. Fonte: `route.ts:92-104`.

### api-tokens

- **D111 · leitura.** A tela oferece permissões que nada confere. "contacts:read", "contacts:write", "leads:read", "leads:write", "messages:read", "messages:write" e "audit:read" (ApiTokensClient.tsx:63-71) não são exigidas por nenhuma rota nem ferramenta.
- **D112 · leitura.** Nenhum caminho com chave cria contato. Fonte: `(app/api/v1/contacts/route.ts:169`.
- **D113 · leitura.** Chave vencida aparece como "Ativo". Fonte: `(lib/mcp/auth.ts:177-178`.
- **D114 · leitura.** "Revogar" é irreversível e não pede confirmação (ApiTokensClient.tsx:168-178).
- **D115 · leitura.** Jargão na tela: "Tokens server-to-server. Fonte: `(ApiTokensClient.tsx:193`.
- **D116 · leitura.** A lista busca last_used_at (route.ts:23) mas não tem coluna de último uso.
- **D117 · leitura.** O catálogo não tem role:ai_operator. Fonte: `(app/api/v1/agenda/agendamentos/route.ts:372`.

### app-no-celular

- **D118 · leitura.** O interruptor Push de 'Nova mensagem' aparece LIGADO por padrão (prefsPadrao push: true, lib/notifications/prefs.ts:19-30) mesmo quando o navegador nunca deu permissão. Fonte: `(notifications/_client.tsx:88-93`.

### automacoes

- **D119 · leitura.** Na aba Atividade, o passo aparece com o nome técnico "ai_decide" em vez de "A IA decide". Fonte: `(app/app/webhooks/_components/ActivityTab.tsx:34-36`.
- **D120 · leitura.** A frase da tela Configurações › Automações promete mais do que faz: "Com o interruptor desligado, nenhuma regra consulta o modelo" (app/app/settings/automacoes/_interruptor.tsx:55).
- **D121 · leitura.** O passo "A IA decide" não pode ser criado nem editado pela interface, só pela API (CaixaDaAutomacao.tsx:238; PainelDaCaixa.tsx:493-497).
- **D122 · leitura.** Quando a empresa desliga a chave de propósito, as execuções viram "Parcial" (com aviso), ou "Falhou" (vermelho) se o passo da IA for o único da regra (lib/automation/engine.ts:421-427, com skipped contando como não-enviado).

### aviso-de-agendamento

- **D123 · leitura.** Frase de erro errada na tela da agenda: FRASE_DO_ERRO_DO_AVISO.canal_nao_aceita_aviso_livre diz "...ela não serve para o aviso de caso." (lib/escalacao/vocabulario-do-aviso.ts:79-80). Fonte: `(app/app/agenda/avisos/_components/AvisoDeAgendamento.tsx:163-164,`.
- **D124 · leitura.** A ajuda da chave lista só as origens 'IA, equipe ou Google Agenda' (AvisoDeAgendamento.tsx:259-261). Fonte: `(lib/agenda/google/mudanca-vinda-do-google.ts:1-12`.
- **D125 · leitura.** O seletor 'Conexão que envia os avisos' mostra números desconectados sem nenhuma indicação (o filtro é só por aceitaMensagemLivre, AvisoDeAgendamento.tsx:124 e :209-213).
- **D126 · leitura.** Na lista 'Últimos avisos', a palavra 'Cancelado' é ao mesmo tempo o tipo do evento (TITULO_DO_EVENTO, AvisoDeAgendamento.tsx:55) e a situação da entrega (FRASE_DO_STATUS_DE_AGENDAMENTO.cancelado, lib/agenda/vocabulario-do-aviso-de-agendamento.ts:48).
- **D127 · leitura.** As entregas guardadas para o resumo ('para_o_resumo') não têm limite de data: represadasParaOResumo (lib/agenda/aviso-de-agendamento.ts:787-795) pega todas, sem filtro de idade.

### conversoes

- **D128 · leitura.** O cartão de conexão com a Meta não tem título (app/app/settings/conversoes/_form.tsx:101-104).
- **D129 · hipótese.** A ajuda do campo 'Identificador do destino de conversões' manda procurar 'no gerenciador de anúncios' (_form.tsx:113).
- **D130 · leitura.** 'Enviar vendas pelo canal da conversa' aparece sempre (page.tsx:340), mas só o adaptador do canal parceiro Zernio implementa reportConversion (lib/channels/conversao-pelo-canal.ts:80-82; lib/channels/adapters/zernio.ts).
- **D131 · hipótese.** PLAUSÍVEL: etapas arquivadas aparecem nas regras por etapa da Meta e do Google. Fonte: `(app/actions/settings/salvarRegrasDeConversaoMeta.ts:80-85`.
- **D132 · leitura.** A lista 'Conversões que não foram reportadas' corta nas 20 mais recentes (lib/conversoes/estado-da-conexao.ts:85,95) sem aviso nem link para ver o resto.
- **D133 · leitura.** O Diagnóstico mostra nomes de variável de ambiente ao administrador leigo: 'GOOGLE_ADS_OAUTH_CLIENT_ID e GOOGLE_ADS_OAUTH_CLIENT_SECRET' (lib/conversoes/historico.ts:275).
- **D134 · leitura.** O seletor 'Evento enviado à Meta' mostra o nome técnico em inglês entre parênteses, por exemplo 'Lead enviado (LeadSubmitted)' (_regrasMeta.tsx:170).
- **D135 · leitura.** A lista de pendências mistura envios que a plataforma já recebeu e aguardam confirmação ('aguardando_processamento') sob o título 'Conversões que não foram reportadas' (estado-da-conexao.ts:93; page.tsx:394).

### dados-externos

- **D136 · leitura.** O botão 'Testar' aparece para qualquer pessoa da equipe (app/app/integracao-dados/_components/ListaDeConexoes.tsx:211-218, sem a trava canWrite), mas a rota POST /api/v1/external-db/connections/[id]/test exige administrador (route.ts:42).
- **D137 · leitura.** A tela de Dados externos não avisa que o agente só usa o banco se tiver as capacidades 'Ver as tabelas do banco conectado' e 'Buscar dados no banco conectado' ligadas. Fonte: `(lib/mcp/tools/catalogo/dados-externos.ts:33,44`.
- **D138 · leitura.** O erro do último teste aparece cru e em inglês no cartão (ListaDeConexoes.tsx:193-195). Fonte: `(lib/external-db/conexao.ts:156-162`.
- **D139 · leitura.** O aviso da página de uma conexão desativada diz 'Ative-a na lista para consultar os dados.' (app/app/integracao-dados/[id]/page.tsx:86), mas na lista não existe chave de ativar.

### distribuicao-de-atendimento

- **D140 · leitura.** Texto que não bate com o botão: o texto da tela em app/app/settings/atendimento/_form.tsx:287 diz 'a IA só volta quando alguém clica em Devolver', mas o botão da conversa se chama 'Devolver ao automático' (components/inbox/ConversationHeader.tsx:455).
- **D141 · leitura.** O rótulo 'Tentativas antes de desistir' e o texto 'Ao estourar, a conversa fica na fila esperando alguém' (_form.tsx:187 e 201) prometem que o sistema desiste.
- **D142 · leitura.** Destino padrão do número sem plano B e sem aviso: se o 'Atendente de destino padrão' está indisponível ou com a capacidade cheia, fn_channel_routing_claim devolve capacity_changed. Fonte: `(lib/routing/worker.ts:246-251`.
- **D143 · leitura.** Armadilha no quadro por número: escolher só uma regra própria em 'Como este número distribui' e clicar em 'Salvar responsáveis' sem marcar ninguém cria a política com a lista vazia (fn_set_channel_routing, baseline.sql:23013-23024). Fonte: `(_channels-form.tsx:49`.
- **D144 · leitura.** Primeira impressão: attendant_availability.is_available nasce false (baseline.sql:5894).

### equipe

- **D145 · leitura.** O diálogo de revogar membro tem jargão e uma afirmação falsa: "perderá acesso ao tenant. Fonte: `(app/app/team/_components/TeamMembersClient.tsx:234`.
- **D146 · leitura.** Na tela de Equipe e no convite aparece jargão técnico para o leigo: o subtítulo "Gestão de membros, roles e atendimento do tenant." (app/app/team/page.tsx:55), "escolha a role compartilhada" (app/app/team/invite/page.tsx:24), "Resend não configurado — link copiável abaixo (DEV)."… Fonte: `(app/api/v1/team/[user_id]/revoke/route.ts:68`.
- **D147 · leitura.** "Copiar link" de um convite Expirado copia um link já vencido. Fonte: `(app/api/v1/team/invites/route.ts:50`.
- **D148 · leitura.** Um membro revogado continua com o seletor de papel ativo (TeamMembersClient.tsx:102 só testa canManage e se é a própria pessoa). Fonte: `(app/api/v1/team/[user_id]/_shared.ts:58-59`.
- **D149 · leitura.** "Devolver acesso" não desfaz por inteiro o que a revogação fez. Fonte: `(app/api/v1/team/[user_id]/reactivate/route.ts:81-84`.
- **D150 · leitura.** A chave "Disponível" tem efeitos diferentes em dois lugares. Fonte: `(lib/agenda/consulta.ts:259-263`.
- **D151 · hipótese.** O diálogo de interface promete "aparece para o membro sem sair da conta" (components/team/MemberInterfaceDialog.tsx:52), mas não há atualização ao vivo.
- **D152 · leitura.** O selo de plantão usa um relógio congelado no momento em que a tela abriu (AttendantsClient.tsx:559, useMemo sem dependência).
- **D153 · leitura.** A coluna "Última atividade" mostra a data do último login (last_sign_in_at), não a última atividade (TeamMembersClient.tsx:85, 172-174).

### extensoes

- **D154 · leitura.** components/extensions/ExtensionsManager.tsx:912: o cabeçalho da tela de Extensões diz 'Antes de abrir Tarefas, o acesso e a ativação são conferidos novamente.' Tarefas está escrito fixo no texto, mas desde a ADR-0003 cada extensão pode abrir Agenda, Conversas, Contatos, Funil ou Radar.
- **D155 · leitura.** components/extensions/ExtensionOperations.tsx:47 com supabase/baseline.sql:28326: o recibo de 'Configuração' de uma empresa (ligar/desligar um guia) é gravado sem publisher/name.
- **D156 · leitura.** components/extensions/InstalledExtensionCard.tsx:249: a frase 'Os guias aparecem no hub do CRM.' usa o termo técnico 'hub'.

### financeiro

- **D157 · leitura.** Contas de todo mês: depois de 'Adicionar', o formulário NÃO é limpo (app/app/settings/tenant/financeiro/_client.tsx:394 chama criar.mutate sem onSuccess; _recorrencias.tsx:156 chama onCriar sem callback de limpar).
- **D158 · leitura.** Seção 'Comissão' (módulo Comandas): o tipo Pessoa lê name/email (_comissao.tsx:25, 71, 115), mas GET /api/v1/team/assignable devolve full_name (app/api/v1/team/assignable/route.ts:23, 59) e não traz email.
- **D159 · leitura.** Desativar uma conta não afeta quem aponta para ela: fn_finalizar da comanda só recusa account_id null e não confere is_active da conta (supabase/baseline.sql:34008-34018), e o cron recurring-entries não filtra conta inativa (app/api/v1/cron/recurring-entries/route.ts:59-64).
- **D160 · leitura.** Desativar (contas, formas, planos) e o '×' das contas fixas agem na hora, sem confirmação (_client.tsx:447, _recorrencias.tsx:213-220), e nenhuma tela permite reativar: a API aceita ?inativos=1 (app/api/v1/financeiro/catalogo/[tipo]/route.ts:71), mas nada a usa.
- **D161 · leitura.** Cron de contas fixas não olha a data de cadastro: uma conta cadastrada com um dia que já passou no mês gera o lançamento pendente do mês corrente na rodada seguinte (app/api/v1/cron/recurring-entries/route.ts:75-81).
- **D162 · leitura.** Inconsistência de rótulo: o '×' das contas fixas tem aria-label 'Remover lançamento recorrente' (_recorrencias.tsx:215), mas a ação só inativa.
- **D163 · leitura.** Textos da tela presumem Comandas ligado: a descrição de 'Formas de pagamento' ('quando a comanda é fechada', _client.tsx:214) e o aviso 'sem conta definida' aparecem também na instalação nova, onde o módulo vem desligado (lib/modulos/catalogo.ts:29-36) e a forma de pagamento não é usada em lugar nenhum.

### lgpd

- **D164 · leitura.** Anonimização da loja inteira pula contatos: o loop do 'tenant' em workers/lgpd-redact-worker.ts:384-391 filtra is_anonymized=false e, ao mesmo tempo, avança o offset (range(progress.batch_offset, ...)).
- **D165 · leitura.** Apagamentos vindos da Nuvemshop rodam sem aprovação humana: customer-redact e store-redact emitem lgpd.redact_received direto (customer-redact/route.ts:234-236, store-redact/route.ts:234-236), e workers/lgpd-redact-worker.ts não tem o portão manually_approved que o export tem (workers/lgpd-export-worker.ts:118).
- **D166 · leitura.** Não há como registrar um pedido LGPD fora da Nuvemshop: os únicos criadores de lgpd_requests são os 3 webhooks da Nuvemshop (createLgpdRequest em customer-data-request/route.ts:236, customer-redact/route.ts:209, store-redact/route.ts:208), e source 'admin_panel'/'api' existe no tipo (lib/lgpd/repository.ts:20) sem…
- **D167 · leitura.** Filtro de SLA quebra o contador e a paginação: app/api/v1/lgpd/requests/route.ts:70-78 conta sem o filtro de SLA, e :108-110 aplica o filtro só nas 25 linhas da página.
- **D168 · hipótese.** Aprovação pode deixar o pedido preso em 'Processando': em app/api/v1/lgpd/requests/[id]/approve/route.ts:166 a falha do emit_event só é logada, e :173 muda o status para 'processing' mesmo assim.
- **D169 · leitura.** A janela de confirmação da anonimização não mostra quem vai ser apagado: ApproveButton.tsx:97-108 só mostra 'Titular'/'Envio para' para data_request.
- **D170 · leitura.** Etapas da 'Linha do tempo SLA' em dias corridos (D+5, D+7, D+10, D+15 somados em 24h, app/admin/(protected)/lgpd/requests/[id]/_client.tsx:48-59, 88-90) enquanto o prazo real é em dias úteis. 'Entrega ao titular' e 'Anonimização concluída' aparecem verdes ('já passou') antes do prazo legal.
- **D171 · leitura.** Jargão e inglês na tela de LGPD: o toast 'Aprovação registrada — request mudou para processing' (ApproveButton.tsx:71); 'O histórico de timestamps é preservado' e 'tenant' nos textos da anonimização (ApproveButton.tsx:43-49, RequestsTable.tsx:40); os rótulos 'Contact ID' e 'External customer ID' e o valor cru de…
- **D172 · leitura.** Rótulo do tipo diferente entre telas: a lista diz 'Solicitação dados' (RequestsTable.tsx:39) e o detalhe diz 'Solicitação de dados' (_client.tsx:29).

### marca

- **D173 · leitura.** Três frases da tela prometem que a cor original 'fica no logo' ou 'nos destaques', e isso não acontece: lib/branding/linguagem.ts:293 ('A sua cor original continua no logo e nos destaques.'), lib/branding/linguagem.ts:121 ('a sua fica reservada ao logo'), lib/branding/linguagem.ts:100 ('ela aparece no logo') e a… Fonte: `(lib/branding/css.ts:109`.
- **D174 · leitura.** O texto de ajuda 'Aparece no menu lateral, para quem trabalha aqui' (app/app/settings/marca/_form.tsx:333) vale só sem logo.
- **D175 · hipótese.** O campo 'Nome de exibição' em branco mostra como placeholder o nome da instalação (_form.tsx:502, semAOrganizacao.name), mas o e-mail não sai com esse nome. Fonte: `(lib/automation/actions/send-email.ts:402`.

### meta-ads-conexao

- **D176 · leitura.** O aviso de formato errado não diz QUAL campo está errado nem qual é o formato. Fonte: `(app/actions/settings/updateAdInsightsConnection.ts:84,`.
- **D177 · leitura.** A frase "Cole o token para poder salvar." (_form.tsx:144-147) aparece também quando já há algo colado com menos de 20 caracteres (_form.tsx:54).
- **D178 · leitura.** "Desconectar" apaga na hora, sem confirmação, um segredo que não pode ser recuperado: o token e a conta padrão (_form.tsx:133-141; updateAdInsightsConnection.ts:210-214).
- **D179 · leitura.** Ao apagar a conta padrão com a conta ligada e clicar em "Salvar", a escolha é apagada (envia null; _form.tsx:62 e updateAdInsightsConnection.ts:144-146).

### meta-de-vendas

- **D180 · leitura.** Para o atendente, a linha "Empresa" do quadro "Meta do mês" mostra um número de vendas errado. /api/v1/metrics/metas conta os negócios ganhos com o acesso de quem pediu (app/api/v1/metrics/metas/route.ts:162-168), e o crm_leads_select deixa o agent ver só os negócios dele e os sem dono…
- **D181 · leitura; complementa A55.** O viewer (somente leitura) não abre o Desempenho: a página não tem minRole (lib/navigation/catalogo.ts:846-853), mas as APIs exigem agent (app/api/v1/metrics/attendants/route.ts:60).
- **D182 · leitura.** O quadro do Desempenho fica desatualizado por até 30 segundos depois de corrigir a meta: useMetasDoMes tem staleTime 30_000 (hooks/metrics/useMetasDoMes.ts:42-47), o cache é global (app/providers.tsx) e definirMetaMensal não limpa ['metrics','metas'] (só chama revalidatePath,…
- **D183 · leitura.** Na tela de Meta de vendas, o seletor "Mês" não recarrega nada. Fonte: `(app/app/settings/metas/_form.tsx:44-45,`.
- **D184 · leitura.** O erro mfa_required, que a action pode devolver (definirMetaMensal.ts:87), não está em ERRO_EM_PORTUGUES (_form.tsx:25-31).
- **D185 · leitura.** Na tela de cadastro, o mês vem do relógio do SERVIDOR (page.tsx:39, mesLocal() com new Date() no servidor). Fonte: `(MetricsClient.tsx:67`.
- **D186 · leitura.** A nota da tela usa jargão interno de desenvolvimento: "Nesta primeira versão... ficam para as próximas fatias" e "EMPRESA" em caixa alta (app/app/settings/metas/page.tsx:68-70).

### modelos-de-proposta

- **D187 · leitura.** O campo 'Para que serve (opcional)' dos modelos (proposal_templates.descricao) não é lido por ninguém. Fonte: `(app/api/v1/settings/proposal-templates/route.ts:167`.
- **D188 · leitura.** A caixa 'Obrigatória' do editor de modelo não tem efeito no documento. Fonte: `([slug]/_client.tsx:180-183`.
- **D189 · leitura.** O hub de Configurações não filtra o cartão 'Modelos de proposta' por capacidade nem por módulo. app/app/settings/page.tsx:34-45 não passa capacidadesLigadas ao NavHub (sem esse parâmetro, o hub não filtra: components/shell/NavHub.tsx:25-26), e a entrada do catálogo tem capacidade mas não tem modulo… Fonte: `(app/app/settings/tenant/proposals/layout.tsx:14`.
- **D190 · leitura.** A mensagem de falha da IA na importação de modelo chega ao usuário em linguagem técnica. importar/route.ts:89 devolve err.message, por exemplo 'provider LLM desconhecido na config da org: …' ou 'modelo não habilitado para a org (enabled_models): …' (lib/agent-engine/edge/llm/run-model-call.ts:105,113). Fonte: `(app/app/settings/tenant/proposals/modelos/_client.tsx:105,173`.
- **D191 · leitura.** O editor de modelo não mostra quais campos existem. Fonte: `([slug]/_client.tsx:202-209`.
- **D192 · leitura.** 'Personalizar' grava a cópia no clique, antes de qualquer edição (route.ts:111-134).
- **D193 · leitura.** As páginas /app/settings/tenant/proposals/modelos e /modelos/[slug] não verificam o papel do usuário (page.tsx só faz requireAuth).

### notificacoes

- **D194 · leitura.** Push com o site fechado ignora a escolha por tipo: o servidor envia 'Lead atribuído', 'Lead ganho', 'Lead perdido' e 'Você foi mencionado' a todo aparelho inscrito sem consultar os interruptores de Push por linha (lib/notifications/push.handler.ts:286-316; o próprio lib/notifications/prefs.ts:133-135 admite que 'o… Fonte: `(app/app/settings/notifications/_client.tsx:171-178`.
- **D195 · leitura.** O cartão push-status-pronto diz 'In-app (toast) e Push (Chrome) já funcionam para as cinco categorias, inclusive com a aba fechada.' (app/app/settings/notifications/_push-neste-endereco.tsx:43-45).
- **D196 · leitura.** O lembrete de tarefa por WhatsApp manda só o nome da tarefa, sem dizer que é um lembrete nem se está perto de vencer ou já venceu (app/api/v1/cron/task-reminder/route.ts:415 usa texto.corpo; lib/tarefas/preferencia-de-lembrete.ts:242-249).
- **D197 · leitura.** O rótulo do campo de WhatsApp diz 'Número com DDD, só dígitos' (_tarefas.tsx:155) e não pede o código do país, mas sem o 55 a busca do contato nunca casa (lib/channels/phone-variants.ts:35-38 só prefixa '+'), e o lembrete cai em silêncio no motivo sem_contato.
- **D198 · hipótese.** Apagar o número de WhatsApp e sair do campo grava string vazia, que a validação recusa (regex ^[0-9]{8,15}$ em lib/tarefas/preferencia-de-lembrete.ts:111-115).
- **D199 · leitura.** Menor: o quadro sem chaves mostra comandos de terminal ('bash hostgator-setup-kit/update.sh', 'npx web-push generate-vapid-keys') e nomes de variável .env a qualquer membro, inclusive leigos sem acesso ao servidor (app/app/settings/notifications/page.tsx:87-105).

### organizacao

- **D200 · leitura.** Texto da tela diz o contrário da regra: app/app/settings/tenant/_inbox.tsx:67 diz que a trava vale para quem abre 'uma conversa sem responsável', mas lib/inbox/bloqueio-ate-assumir.ts:31 trava qualquer conversa cujo responsável não é quem está na tela, inclusive a que é de um colega.
- **D201 · leitura.** 'URL política de privacidade' não chega ao público: lib/legal/operador.ts:97-108 e 120-122 só preenche politicaPropria com sessão de um membro da empresa, então app/legal/privacy/page.tsx:20 só redireciona a equipe logada.
- **D202 · leitura.** A Zona de perigo omite as propostas: _danger-zone.tsx:79 e 107 listam 'mensagens, conversas, negócios, contatos, agendamentos e pedidos', mas lib/settings/apagar-dados-operacionais.ts:66 e 142-147 também apaga crm_proposals e os PDFs delas.
- **D203 · leitura.** O CNPJ é único só como texto exato e não é validado: lib/schemas/settings.ts:90-95 aceita qualquer texto de até 20 caracteres, e baseline.sql:2383 (UNIQUE(cnpj)) não normaliza o formato.
- **D204 · leitura.** O aviso 'Dados inválidos.' do formulário da organização (app/app/settings/tenant/_form.tsx:58-61) não diz qual campo está errado: quem passa de 120 caracteres no nome ou de 20 no CNPJ não tem pista do que corrigir.

### perfil

- **D205 · leitura.** 'Sair' desconecta todos os aparelhos sem avisar: o menu só diz 'Sair' (components/shell/UserMenu.tsx:90-93), mas a ação faz o signOut global e desliga os avisos (push) em todos os aparelhos (app/actions/auth/signOut.ts:18-23).
- **D206 · leitura.** Fuso horário pessoal é gravado e não é usado: o Perfil grava user_metadata.timezone (app/actions/settings/updateProfile.ts:41), e o único lugar que o lê é a Agenda, que só o põe num atributo data-fuso (app/app/agenda/page.tsx:66; app/app/agenda/_client.tsx:469).
- **D207 · leitura.** O fuso aparece pelo código técnico ('America/Sao_Paulo') no Perfil (app/app/settings/profile/_form.tsx:27,119-123) e na Organização (app/app/settings/tenant/_form.tsx:119-123), embora lib/tempo/fusos.ts:33+ já tenha o nome legível ('São Paulo (Brasil)').
- **D208 · hipótese.** Plausível, não provado: salvar o Perfil chama só revalidatePath('/app/settings/profile') (app/actions/settings/updateProfile.ts:82). Fonte: `(app/actions/settings/trocarIdioma.ts:59`.
- **D209 · leitura.** Texto da tela errado: o subtítulo do Perfil diz 'Informações pessoais. Fonte: `(app/app/settings/profile/page.tsx:34`.

### plano-e-cobranca

- **D210 · leitura.** Faixa de cancelamento oferece uma ação que não existe: com a assinatura 'ativa' e cancela_no_fim=true, FaixaDaCobranca mostra 'Sua assinatura termina em DD/MM.' com o link 'Assinar de novo' para /app/settings/billing (components/cobranca/FaixaDaCobranca.tsx:35-47). Fonte: `(components/cobranca/AcoesDaAssinatura.tsx:120`.
- **D211 · hipótese.** Troca de plano no teste grátis promete o contrário do que acontece: o servidor aplica a troca NA HORA quando estado='trial' e trial_ate está no futuro (lib/cobranca/troca.ts:186, 370-376, 406-407). Fonte: `(components/cobranca/AcoesDaAssinatura.tsx:355-366`.
- **D212 · leitura.** 'Números conectados' conta mais do que números conectados: lerUsoDaOrganizacao conta todo channel_sessions não arquivado, exceto wacalls (lib/cobranca/uso.ts:39-44). Fonte: `(components/cobranca/PainelDaAssinatura.tsx:64`.
- **D213 · leitura.** app/app/settings/billing/page.tsx:71-72: a tela onde o e-mail de suporte aparece mostra ao cliente final "Em breve — Fase 2" e "Billing entra na Fase 2 do roadmap.".

### propostas

- **D214 · leitura.** A validade padrão é ignorada nas propostas criadas à mão. app/app/proposals/novo/_client.tsx:57-60 e 81 preenche hoje + 15 dias fixos, sem ler 'Validade padrão (dias)'. Fonte: `(app/api/v1/proposals/route.ts:128-132`.
- **D215 · hipótese.** Configurações › Propostas não confirma quando salva (app/app/settings/tenant/proposals/_client.tsx:34-49).
- **D216 · leitura.** O campo de validade tem min=1 mas não tem max=365 (_client.tsx:69-75), embora o servidor recuse acima de 365 (route.ts:17).
- **D217 · leitura.** A dica da chave 'Avisar no WhatsApp da equipe…' diz só 'Sem ele configurado e ligado, nada é enviado' (_client.tsx:96-98). Fonte: `(lib/propostas/aviso-no-whatsapp.ts:126-133`.

### recursos-opcionais

- **D218 · leitura.** Os módulos falham fechados na leitura. Fonte: `(lib/instalacao/modulos.ts:136-150`.
- **D219 · leitura.** O subtítulo da parte 'Em cada agente' diz 'Estes se ligam em cada agente, em Agente de IA › Agentes.' (app/app/settings/recursos/page.tsx:145).
- **D220 · leitura.** O cabeçalho da tela da empresa diz 'Tudo o que se liga e desliga, num lugar só' (page.tsx:86), mas a lista deixa de fora os recursos da instalação e do servidor (E-mail, Google Agenda, API Oficial da Meta, voz, Nuvemshop, Google Ads, Transcrição, Quem pode criar conta), em catalogo.ts:163-350 e page.tsx:55-57.
- **D221 · leitura.** O módulo 'Login do Codex por assinatura', quando está ligado, aparece como 'Disponível nesta instalação' sem botão Ajustar. Fonte: `lib/navigation/catalogo.ts`.

### seguranca

- **D222 · leitura.** Recuperação só procura nos primeiros 200 usuários: useRecoveryCode chama admin.auth.admin.listUsers({ page: 1, perPage: 200 }) e procura o e-mail só nessa página (app/actions/auth/useRecoveryCode.ts:~55-66).
- **D223 · leitura.** Aviso que some antes de aparecer: toast.success seguido de window.location.reload() na linha seguinte, em salvarPolitica ('A política de verificação foi salva.', app/app/settings/security/_client.tsx:85-86) e ao desligar a verificação ('Verificação desligada.', _client.tsx:382-383).
- **D224 · leitura.** No login com código, a caixa 'Confiar neste dispositivo por 30 dias' fica depois de um campo que já abre com o cursor e envia sozinho no sexto dígito (components/auth/MfaForm.tsx:77-94).
- **D225 · leitura.** A janela de cadastro aberta pelo botão 'Ativar' em Segurança (motivo='escolha') não tem botão de cancelar nem fecha com Esc (components/auth/MfaEnrollModal.tsx:88-223).
- **D226 · leitura.** Jargão técnico na tela: 'Habilite MFA antes de gerar códigos.' (app/app/settings/security/_client.tsx:106,264).
- **D227 · leitura.** O painel de chamada de voz afirma 'Ligada. Fonte: `(components/voice/PainelDeChamadaDeVoz.tsx:152`.
- **D228 · leitura.** console.warn/console.error em código de produção: app/actions/auth/useRecoveryCode.ts (aviso de service role ausente e falha ao apagar fatores).

### servidor-mcp-externo

- **D229 · leitura.** Cadastrar o servidor MCP externo não tem efeito em nenhum agente, e não há porta na interface para isso. Fonte: `(app/app/ai/agents/[id]/_components/ToolPicker.tsx`.
- **D230 · leitura.** A tela não mostra se já existe servidor cadastrado. Fonte: `(listarFerramentasMcpExternas.ts:87-90`.
- **D231 · leitura.** Os rótulos de carregamento vêm de um único estado 'pendente' (CadastroDoServidorMcpExterno.tsx:95, 207-211).
- **D232 · leitura.** Remover não pede confirmação (CadastroDoServidorMcpExterno.tsx:135-149) e anuncia 'Servidor externo removido' mesmo quando não havia nada cadastrado.
- **D233 · hipótese.** A checagem anti-SSRF no Salvar é só sobre o texto do endereço (lib/automation/outbound-url.ts).

### tags

- **D234 · leitura.** A coluna "Regras de agente" e o aviso de exclusão contam regras de automação DESLIGADAS. Fonte: `(lib/automation/engine.ts:268`.
- **D235 · leitura.** Seletor de cor da etiqueta: o title de cada bolinha é o código hex, por exemplo '#cf3716' (app/app/settings/tags/_painel.tsx:441).
- **D236 · leitura.** Contador com 1 etiqueta sai como '1 Etiqueta · Página 1 / 1', com E maiúsculo (app/app/settings/tags/page.tsx:122).

### tipos-de-agendamento

- **D237 · leitura.** app/app/settings/tenant/agenda/_client.tsx:473: depois de criar um tipo, `setRascunho(VAZIO)` zera `default_owner_user_id`.
- **D238 · leitura.** app/api/v1/agenda/tipos/route.ts:353: com `service_draft`, a rota força `default_owner_user_id: null` e descarta em silêncio o "Quem atende" que o formulário continua mostrando já preenchido com o criador (_client.tsx:533-555).
- **D239 · leitura.** app/app/settings/tenant/agenda/_client.tsx:556: a dica do rascunho manda abrir "Serviço e horários", mas não existe botão com esse texto.
- **D240 · leitura.** app/app/settings/tenant/agenda/_client.tsx:659-665: a linha mostra as antecedências do lembrete em minutos crus ("1440, 120 min antes"), enquanto o editor trabalha em dias/horas (_client.tsx:284-286).
- **D241 · leitura.** components/agenda/DiasBloqueados.tsx:298: o botão "Reabrir" aparece também nos dias marcados como "aberto excepcionalmente".
- **D242 · leitura.** app/app/settings/tenant/agenda/_client.tsx:894 + components/agenda/DiasBloqueados.tsx:176: o formulário de fechar dia só aparece para gerente ou administrador (podeEditar). Fonte: `(app/api/v1/agenda/excecoes/route.ts:98,114,`.
- **D243 · leitura.** i18n: textos sem t(): "Desativar" (_client.tsx:696), "Reativar" (:721), toasts "Tipo desativado."/"Tipo reativado."/"Tipo alterado." (:692,:717,:798) e o rótulo "Nome" do formulário de edição (:805). Fonte: `(app/api/v1/agenda/tipos/route.ts:360`.
- **D244 · leitura.** components/agenda/MeetComAcessoAberto.tsx:49-50,125: o aviso de self-host mostra a todo gerente termos técnicos ("app OAuth", "Meet API do Google Cloud", "escopo meetings.space.created", "tela de consentimento") numa tela de configuração usada por leigos.

### trunk-sip

- **D245 · leitura.** Trunk SIP: salvar uma alteração com a senha em branco sempre falha, apesar do texto cinza 'Deixe em branco para manter a atual' (app/app/settings/voip-trunk/_client.tsx:187). Fonte: `(app/api/v1/voip/trunk/route.ts:98`.
- **D246 · leitura.** Trunk SIP: o estado 'copiou' não volta ao normal depois de um novo Salvar (app/app/settings/voip-trunk/_client.tsx:76,101-105,243).

### Observações visuais adicionais do produto

Estes itens vieram das capturas dos revisores. Permanecem observações ou hipóteses, **sem reprodução independente nesta retomada**. As duplicatas dos itens D foram anexadas à causa correspondente no inventário; notas de montagem, dados de exemplo e limitações anunciadas ficaram em categorias próprias.

- **V001 · Admin — vocabulário comum.** O menu, as faixas e a auditoria misturam português, inglês e códigos internos no Admin.
- **V002 · admin-cadastro.** /admin/cadastro: com 'Cadastro apenas por convite' ligado, a chave 'Cadastro com aprovação' fica desabilitada, mas o texto dela continua 'Desligado: quem cria conta abre a própria empresa na hora.
- **V003 · admin-cadastro.** /admin/cadastro: a tela deixa ligar o cadastro só por convite com a faixa 'Sem SMTP configurado' ativa e não avisa que, nesse estado, os convites não saem por e-mail.
- **V004 · admin-configuracao.** Frase curta errada na 'Chave que assina os documentos de privacidade' (LGPD_SIGNING_KEY).
- **V005 · admin-dashboard.** Na página de saúde do tenant, o cartão 'AUDIT LAG' mostra o selo amarelo 'Atenção' com valores vazios ('—' em 'Último evento' e 'Lag').
- **V006 · admin-dashboard.** Na foto, o cartão 'LGPD em Risco' mostra 4 e a lista de alertas tem só 2 linhas de LGPD visíveis.
- **V007 · admin-inbox.** Página do tenant (/admin/tenants/<id>): a linha 'Plano' mostra um selo cinza vazio, sem texto, quando a empresa não tem plano.
- **V008 · admin-incidents.** O seletor de gravidade é estreito demais: o texto 'Todas severidades' encosta na setinha e aparece cortado em todas as fotos da lista (filtrando p1–p3, conhecendo p1–p3, resolvendo p5).
- **V009 · admin-incidents.** O Audit Trail não mostra a visita que acabou de acontecer: na abertura (p2) aparece vazio, mas depois (p4) mostra platform_admin.incident_viewed às 09:46:08, horário dessa mesma visita.
- **V010 · admin-lgpd.** O aviso vermelho conta só a primeira página (50) da lista sem filtro (_client.tsx:38, useAdminLGPDRequests({}) sem paginar).
- **V011 · admin-marca.** Os campos "Cor da marca" e "Cor da marca no tema escuro" mostram o quadradinho cinza com o placeholder "#7a5cd6" (roxo) escrito em clarinho.
- **V012 · admin-meta.** /admin/meta: o link "Abrir Conexões em outra aba" (data-testid meta-abrir-conexoes) quebra no meio, com "Abrir" numa linha e "Conexões em outra aba" na seguinte.
- **V013 · admin-meta.** /admin/meta, janela "Gerar um novo token de verificação?": o texto fala em "endereço do webhook", jargão para quem instala sem saber programar (a página diz "servidor"/"Conexões").
- **V014 · admin-platform-admins.** Em 'Concedido por', shortEmail (components/admin/platform-admins/PlatformAdminsTable.tsx:40-42) corta o domínio no primeiro ponto, então 'ana@empresa.com' e 'ana@empresa.com.br' aparecem iguais ('ana@empresa').
- **V015 · admin-users.** Pode ser auditoria em dobro: na ficha da Helena aparecem duas entradas organization.deleted no mesmo segundo (24/10 09:31:20) com o mesmo começo de código (organization · a9166666…).
- **V016 · api-tokens.** O campo "Expira em (dias)" usa placeholder="365".
- **V017 · automacoes.** Texto do produto, na tela Automações e no cartão da aba Atividade: 'o passo a IA decide é pulado' e 'desligou todos os passos a IA decide' trazem o nome do passo sem aspas, e a frase fica truncada para quem lê.
- **V018 · conversoes.** lib/conversoes/estado-da-conexao.ts:160: a mensagem de 'venda sem valor' é uma só para as duas plataformas.
- **V019 · conversoes.** Placeholders numéricos com cara de valor real ('123456789012345', '104987654321098', 'TEST12345', '+5511999998888') em _form.tsx, _identidadeDaMeta.tsx e _linksRastreaveis.tsx.
- **V020 · dados-externos.** Na confirmação "Remover esta conexão?", o botão "Remover" é verde, o mesmo verde dos botões de ação normais, quando deveria ser vermelho de ação perigosa.
- **V021 · dados-externos.** No guia 'Como criar um acesso só de leitura' do MySQL, os comandos saem cortados na direita ('TROQUE_POR_U…', "TO '") e precisam de rolagem lateral.
- **V022 · dados-externos.** O texto que aparece no campo Senha ao editar, 'Guardada — preencha só para trocar', é cortado na largura padrão do campo.
- **V023 · distribuicao-de-atendimento.** Aviso da combinação que trava tudo (aviso-combinacao-morta, _form.tsx ~250) usa bg-amber-50/60 com borda amber-500/40 e fica quase branco.
- **V024 · distribuicao-de-atendimento.** 'Voltar ao padrão da organização' confirma com a mesma frase do salvar: 'Responsáveis salvos.' (_channels-form.tsx:33, save(reset=true)).
- **V025 · equipe.** Aba Atendimento, coluna Horário: o ícone de relógio fica por cima do texto 'Não publicado', e o 'Editar' da Ana encosta na chave 'Disponível' (layout apertado)
- **V026 · equipe.** Editor de horário: o cabeçalho 'Sem janelas, o roteamento aceita conversa a qualquer hora...' continua aparecendo depois que as janelas são publicadas
- **V027 · extensoes.** Provável, deduzido só das fotos e não conferido num navegador ao vivo: o menu lateral e a barra do topo deixam de ficar fixos quando uma lista (Select) ou um aviso (AlertDialog) abre com a página rolada.
- **V028 · extensoes.** Falta o espaço depois do ponto e vírgula na permissão dos cartões instalados: 'Abre Agenda;não lê seus dados.' / 'Abre Contatos e Tarefas;não lê seus dados.'.
- **V029 · financeiro.** A seção Contas diz 'o valor aqui é só o ponto de partida', mas a tela não tem campo de saldo inicial. opening_balance_cents existe na API (lib/financeiro/catalogo.ts:46), só que o formulário e a lista não mostram esse valor.
- **V030 · lgpd.** O atraso aparece diferente na lista e no detalhe do mesmo pedido (7c41e9a2).
- **V031 · lgpd.** Pedido Concluído continua com o prazo contando.
- **V032 · lgpd.** Há duas réguas para o 'amarelo'.
- **V033 · meta-ads-conexao.** Produto (UX): o placeholder "act_123456789012345" em app/app/settings/meta-ads/_form.tsx:119 parece um valor real.
- **V034 · organizacao.** Subtítulo da tela Organização em inglês para o leigo: "Dados da empresa, retenção de mídia, DPO.
- **V035 · organizacao.** A explicação da própria tela sob "Perfil de interface" ("Perfil, segurança e acesso à equipe de quem administra continuam disponíveis") não cita Notificações, App no celular nem Organização, que também são essenciais em PORTAS_ESSENCIAIS.
- **V036 · plano-e-cobranca.** Os quadros "Trocar de plano" e "Cancelar assinatura" não têm botão de fechar ou voltar.
- **V037 · propostas.** Existem duas telas chamadas "Propostas": a de CRM (/app/proposals) e a de IA (/app/ai/proposals, 'Melhorias que a IA sugere para si mesma').
- **V038 · trunk-sip.** Trunk SIP: o texto do topo da tela usa jargão de servidor ('Asterisk/AudioSocket', 'VPS', 'asterisk/pjsip.conf') numa tela de Configurações que um administrador leigo vai abrir.

### O que foi corrigido no curso, fora do produto

- A restauração inclui `country`, `currency` e `media_retention_enforced`; snapshots novos guardam os valores exatos. Para snapshot antigo, os padrões do baseline são `null` (Brasil), `BRL` e `true`.
- A organização principal é resolvida pelo vínculo do dono. Antes da limpeza, a base recusa qualquer organização que não tenha um dos ids declarados pelas sementes; nem a principal pode entrar nesse conjunto. Não se escolhe mais a empresa pela data de criação.
- O App da Meta volta ao snapshot mesmo depois de uma captura parcial. O acesso direto exige Postgres local e a presença da mesma organização resolvida pelo client Supabase. Pedidos LGPD de ids próprios da demonstração são limpos antes de outra lição.
- O token real fotografado ao criar uma chave é revogado pela UI no `finally` da lição; falha de limpeza reprova a captura. A próxima preparação da base também revoga somente essa chave pelo nome e organização. Chaves cenográficas têm hash de segredo aleatório descartado. A regra de automação e os ponteiros de follow-up de demonstração ficam desarmados fora do módulo que os recria; não se usa o status do ponteiro como prova de que inscrições antigas pararam — a base também recria os contatos/conversas, e o ambiente foi conferido sem workers/agendador/WAHA pelo controlador.
- Organização › Salvar não espera um toast oculto pelo capturador: a persistência é conferida ao reabrir a página no passo seguinte.
- Medidas sem interseção com a foto falham explicitamente; alvos parcialmente visíveis são recortados nas quatro bordas. Nenhuma altura negativa é aceita. Os dois atalhos fora da foto em Distribuição foram removidos, mantendo o passo seguinte com o botão correspondente.
- As datas e versões das fotos são preservadas individualmente, e o rodapé distingue a atualização do material das datas reais de captura.

As anotações de ambiente da seção C continuam como histórico da primeira rodada. Os itens resolvidos acima não devem voltar a ser registrados como defeitos do produto.
