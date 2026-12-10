# Targeted test of service and follow-up (#3475)

This script prepares the execution of six rounds against an existing bench. The file is not evidence: only `relatorio.json` produced by a run and inspected captures can record what was measured. Does not start app, Supabase or worker. It doesn't read `.env*`, it doesn't call seeds and it doesn't change specs, gates or invariants.

```sh
pnpm exec tsx tests/qa/verify-customer-service-followups-3475.ts --help
pnpm exec tsx tests/qa/verify-customer-service-followups-3475.ts --manifest /caminho/manifesto-sintetico.json
pnpm exec tsx tests/qa/verify-customer-service-followups-3475.ts --manifest /caminho/manifesto-sintetico.json --only dossie,inbox
```

The entire manifest is validated before opening resources. The selected destinations and fixtures are checked in the PG before any writing. Passwords and tokens are passed through variables whose **names** are in the manifest; their content does not go into the report. `--help` does not require an environment, reads a file or opens a connection. RC 0 can be partial: `core_complete` requires the six approved days; `complete` also requires the Push transport and invisible bubble guard subtests. Subprova `not_run` never became a success because there was a green unit.

## Environment provided by the coordinator

Export `QA_3475_BASE_URL`, `SUPABASE_DB_URL`, `QA_3475_DESTINO_ID`, `QA_3475_BUILD_SHA`, `QA_3475_BUILD_ID`, `QA_3475_CRON_SECRET` and the variables referred to by the manifest. The three target/build identifiers must match the bench manifest. The association between the served app and this build belongs to the coordinator who compiled and started the application; the script records it, without claiming that it compiled or installed it.

For `pausa`, `assinatura` and `ack`, `WAHA_API_BASE_URL` must be the **same address configured in the app**, on an exclusive and free loopback port. The script uploads a real HTTP receiver from `/api/sendText`, following `encerramento-atendimento.spec.ts`, and only closes the server that opened it. Busy port is a failure: it does not terminate another process. The signature is compared to the text that the transport received, as `messages.body` does not contain the signature line.

Fixtures belong to a unique organization whose slug starts with `qa-3475-`. The organization needs to be operational; Test users use email `.test` or `.invalid`. The scenario keeps the fixtures for investigation and **mutates** those inscriptions, conversations and campaigns; do not run twice with the same canceled enrollments. Use a disposable bench and rotate in sequence on the reserved bench.

## Manifest format (schema 1)

The Zod schema at the beginning of `.ts` is the complete contract. Fields:

The file `provar-atendimento-followups-3475.manifest.example.json` shows the format with fictitious identifiers. It is not an executable fixture: replace it with the records from the reserved bench before the test.

| Field | Content and precondition |
| --- | --- |
| `schema`, `synthetic` | `1` and `true` |
| `environment_id`, `build: {sha,id}` | Bench synthetic identity and the SHA/BUILD_ID it serves |
| `organization: {id,slug}` | Exclusive organization `qa-3475-*` |
| `users: {admin,manager,viewer,other_tenant}` | Each actor has `{id,email,password_env}`; `other_tenant` also has a distinct `organization_id`. Manager is manager/admin; viewer is viewer. Admin is mandatory in the subscription scenario, as starting Prospecting requires admin; may be omitted in others. No MFA on these bench actors; script fails if login requires another step |
| `enrollments: {dossie_dormente,dossie_coletando,inbox_dormente}` | Each fixture has `{id,contact_id,contact_name,conversation_id}`. They must exist in the indicated states, produced by the real flow. Do not insert step events by hand |
| `human` | `{conversation_id,pure_conversation_id,user_id,token_env,no_scope_token_env}`. Two new conversations, automatic and without silence; two real bearers of the org, only the first with `messages:on_behalf`; active attendant of the org. Transport released for synthetic phones |
| `signatures` | `{agent_id,agent_name,llm_mode,automation,prospecting}`. `llm_mode` is `byok` or `platform`. Signature IA/por_agente linked and reservation different from agent name |
| `signatures.automation` | `{rule_id,conversation_id,event_type,entity_type,entity_id,payload}`. Actual rule activates with action `send_ai_message` using the indicated agent and condition that accepts the event. The script issues the trigger by `emit_event` and calls the drain, **does not** call the send handler or inject LLM result |
| `signatures.prospecting` | `{campaign_id,candidate_id,config}`. Draft campaign with search succeeded; candidate selected in `new`, without corresponding line in `messages`. The UUID `message_id` is already reserved at creation and does not prove sending. Config accepted by the real start and `funnel_entry=on_start` API. Script starts the campaign via the route, reads the conversation created by the producer, anticipates only `next_send_at` from the fixture and calls the real cron |
| `notices` | `{agent_id,version_id,keyword_regex,cases,push_transport}`. `push_transport` is `null` to prove UI/decision/job without claiming delivery; or `{subscription_id,receipts_url,token_env}` to also require transport receipts |
| `notices.cases` | Exactly four `{name,conversation_id,contact_id,channel_session_id,body,type,expected_notice}` objects: `recusada/true`, `aceita/false`, `midia_sem_texto/true`, `ja_engajado/false`. `type` is text/audio. Conversations without a person in charge and without a business owner changing the rules; automatic agent published in the number and valid eligibility. Only the last one has real outbound from this agent in current service |
| `ack` | `{conversation_id,channel_session_id,session_name,webhook_token_env,hmac_secret_env,other_tenant_message_id}`. Active synthetic channel, actual path token and HMAC secret of the fixture. The message from the other organization has an external identifier that does not exist in the main organization |

For the subscription scenario, a published agent with real usable LLM is mandatory. In `byok` mode, `credential_id` must point to a real, active, validated credential. The default seed `seed-e2e-followup-agent.ts` writes dummy bytes: alone it does not satisfy this precondition. In `platform` mode, the coordinator attests to the actual fallback of the app by exporting `QA_3475_APP_PLATFORM_LLM_READY_FOR_SHA` with the served SHA; it is not a proof of model per se, as the scenario still requires the producer to actually generate and send. The app needs to use the credential; balance, consent, cap, window and pre-go-live need to allow synthetic phones. Without this, the scenario fails; Units with a dubbed model are not presented again as accepted by the producer.

The scenario waits for the JOIN `alerts-messages` confirmed by the Realtime server before inserting each inbound. Opening the page still does not prove that registration is complete.

For warnings, configure message preferences `in_app` and `push`, realtime working and VAPID in the app. The script observes toast, authenticated decision and the canonical result of the job: `vapid_ausente` fails and `ia_conduz` needs to appear in the negative controls. A job just consumed does not prove the decision.

Push transport is separate. With `push_transport` configured, the subscription must belong to the manager and use an endpoint supported by the product. The receiver must receive and **decipher real Web Push**, preserving synthetic receipts queryable by `GET receipts_url`, with `Authorization: Bearer` from the variable `token_env`. Answer: `{ "deliveries": [{ "id": "recibo-unico", "conversation_id": "uuid", "user_id": "uuid" }] }`. The receiver derives the conversation from the decrypted `href`; does not accept invented receipts. The script requires positive receipt and absence in negative control. Receiver controlled is not proof of acceptance by FCM. Test CA/DNS only in own processes or containers; Do not modify global trust, VPS `/etc/hosts`, allowlist or product guard. If the canonical path rejects the synthetic destination, record the limit and complete the remaining journeys.

## What each journey measures

- `dossie`: viewer does not cancel; other tenant does not read it. Manager enters the queue, cancels `dormente` and `coletando`, sees status and timeline without reloading; checks PG/event, reloads and runs tick without resurrecting.
- `inbox`: expands the contact panel, uses Stop on sleep, checks persistence/event, reload and tick without waking up.
- `pausa`: sending on behalf of attendant by real bearer, pure control without pause and refusal without scope; real receiver, five minute stamp and seal on screen. Wait **five real minutes** and check the automatic back, without editing the clock.
- `assinatura`: automation and first Prospecting by real producers, real LLM, persisted line and exact text with signature on the receiver; message visible in Inbox.
- `avisos`: real inbound INSERT whose trigger emits `message.received`, without duplicate event. Observes realtime/toast, queries the authenticated decision and measures the result of the job. Rejecting/accepting filter, media without text and agent already engaged. Push delivery only includes received/deciphered envelopes.
- `ack`: sends via Inbox to a real receiver, delivers ACKs via webhook with canonical HMAC and compares bank/indicators/reload. Covers invalid HMAC, `read → 2/1/-1` no regression, `sent → -1 → 2/3` recovering delivery/read, ACK1 preserving failure and isolation from the other organization.

Captures and reporting are under `evidence/customer-service-followups-3475/<run>/`. The report persists checks and hashes of the received text; does not record bearer, DSN, password, trace or HAR. The script does not modify `docs/testing/user-journey-map.md`; After execution and inspection, the coordinator records the journeys actually measured and the findings there.

The invisible bubble guard lives on `send_message` of the agent's turn. Common Send API/MCP does not cross this guard. The sandbox does not expose the `corpo_vazio` result of the tool; absence of a candidate alone would be ambiguous. The subproof `invisibleAgentTool` remains `not_run` until you observe an actual turn trying to send the invisible text and receiving the refusal. There is no empty scenario approved by reservation.

The execution of 10/26/2026 and the subproof separated by the real handler are in [evidence/atendimento-followups-3475](../../evidence/customer-service-followups-3475/README.md). The base runner continues to leave this subproof as `not_run`; the consolidated points to the separate report and preserves the limits of each run. This file is manual harness at `tests/qa`, outside the image and without automatic spec collection.
