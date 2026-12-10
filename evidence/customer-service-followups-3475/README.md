# Service and follow-ups — bench #3475

Synthetic test observed on 10/26/2026, on product `20f335eaede5c423a0fcc902d79eaabb103ea342`, production build `cyznjcUkNaQa9Fn5H6iU4`. Bank Supabase own (PG15), GoTrue and realtime, `baseline.sql` applied in install and update modes with `ON_ERROR_STOP=1`, bootstrap-owner and test accounts. The six selected scenarios passed in separate rounds; [consolidated report](relatorio-consolidado.json) points to the original reports without changing their states.

| Journey | Measurement | Report |
| --- | --- | --- |
| Dossier (#3455) | Viewer without button/POST403; other org404; manager cancels dormant/collecting via queue, immediate status and timeline, bank/event/reload and tick without waking | [basic](run-basico/relatorio.json) |
| Inbox (#3407) | Stop at the sleeper; an occurrence cancelled_manual, registration canceled and no clock; loaded reload offers Start, No Stop | [basic](run-basico/relatorio.json), [recheck loaded](reload-carregado/relatorio.json) |
| Pause (#3430) | Real bearer in the name of attendant, HTTP receiver, five-minute stamp; pure token does not pause and token without scope403. Waiting for five real minutes, then automatic on the screen | [basic](run-basico/relatorio.json), [recheck loaded](reload-carregado/relatorio.json) |
| Signature (#3424) | Automation and Prospecting by real producers, HTTP with controlled provider, persisted message, exact signature in the receiver WAHA and body in the Inbox | [signature/admin](run-assinatura-admin/relatorio.json) |
| Notices (#3426) | Four controls: decline/accept filter, non-text media, and agent's current anchor. JOIN Realtime confirmed before INSERT, positive toast and negative absence, authenticated decision and consumer Web Push branch | [diagnosis3 — only warnings passed this round](run-diagnostico-3/relatorio.json) |
| ACK (#3469) | Send UI→receiver; Invalid HMAC does not change, real HMAC; read→ACK2/1/-1 preserves status/hours, failed+ACK1 keeps failure, ACK2/3 recovers, late error does not regress. Bank, indicators and reload; orgB intact | [basic](run-basico/relatorio.json) |

The captures of the canceled states, Stop before/after, pause/return, subscription in both producers, toast and ACKs were inspected. `evidence/customer-service-followups-3475/run-basic/inbox-dormente-stalled.png` captured the screen while loading; the absence there is not proof. Recheck `reload-carregado/` waits for visible conversation, section and selector before checking absence and recording the capture. The human message is also loaded in the second record. Old images are preserved with this limit.

## Invisible bubble: real engine and positive control

[Report](real-engine/relatorio.json), invisible conversation at `evidence/customer-service-followups-3475/real-engine/invisible-inbox.png` and readable control at `evidence/customer-service-followups-3475/real-engine/valid-inbox.png`. Input came via webhook WAHA with real HMAC; post-entry issued the order and `drainTick` created the job. `claimJobs`, `withServiceJob`, `createInboundTurnHandler` and queue complete/fail are the same as the worker, executed once, without opening the other loops. The priority and timing of only the synthetic job were brought forward to select this case from the workbench.

The model's receiver issued `send_message` with a single U+200E (codepoint8206). In the second HTTP request, he observed the result `corpo_vazio`. Canonical trace wrote `is_dry_run=false`, tool failed and zero messages; no HTTP send WAHA nor outbound lines were created. To limit the attempt, the provider returned intentional **HTTP400 after the observation**: that's why the turn trace is failed/AI_APICallError. This proves the refusal and does not prove autonomous rewriting by the model.

The readable control of the same handler completed: an accepted tool, a message `sent`, an HTTP WAHA and the agent's exact signature, with the bubble visible. The first control formulation had raw UUID and was correctly vetoed by `internal_vocabulary_leak`; the text on the receiver has been corrected, without modifying or relaxing the product. `real-engine-attempt2-invisible.json` keeps the previous attempt.

The Test agent was **not** used as proof of this guard: `applyPreviewPolicy` intercepts the tool and returns simulated before executing. `llm-invisible-preview-attempt4.json` records this observation. The bench also needed the canonical seed `seedPlatformPlaybook`, normally executed at worker startup, without moving the existing pointer.

## Limits and preconditions corrected

- Provider LLM and transport WAHA are controlled HTTP receivers; they are neither an external model nor a real WhatsApp. There is no runtime stub, SQL mock or handler replacement. No claim FCM/Push delivered: no cryptographic envelope was received/decrypted.
- In the warnings, the four cases measure the INSERT/Realtime, the decision route and the Web Push job. **Does not measure the four complete AI dispatches via post-entry/handler.** The previous engagement line is a persisted historical fixture with `ai_actor_id`, sent status and current service stamp; it is not stated that it was produced by the LLM in this round. The actual engine pair was measured separately.
- Prospecting reserves `message_id` when creating a candidate: this does not mean sending. Preflight now requires new candidate and absence of corresponding message. Getting started also requires admin, crm_move_lead_stage tool, and allowed pipeline; the fixture received separate admin actor, new version published and two open stages. The manager used in the negatives was not promoted.
- The first round of warnings was inserted before the JOIN Realtime; The runner fix awaits Phoenix confirmation from the server. Previous attempts remain at `run-assinatura-avisos*` and are not displayed as green. No product changes were necessary on this bench.
- The test was on Supabase PG15 (supported floor); PG17 invariants are from the IC. There was no migration, baseline or change to frozen tests. Fresh installation with external providers or the entire E2E suite is not claimed.

Sources preserved by ancestry: @webtecnica (#3455, #3407, #3430, #3424, #3426) and @paulolimajr77 (#3469). Maintenance adaptations and credits are in the PR.

## Capture index

The paths below start from the repository root. Each capture has a stated role; previous attempts explain the bench adjustment and do not count as acceptance.

| Capture | What sustains |
| --- | --- |
| `evidence/customer-service-followups-3475/preflight/login-manager-real.png` | Real manager session in synthetic preflight |
| `evidence/customer-service-followups-3475/preflight/module-script-enabled-through-screen.png` | Module precondition linked by interface |
| `evidence/customer-service-followups-3475/run-basic/dossier-dormente-canceled-without-reload.png` | Dormant dossier canceled and immediate timeline |
| `evidence/customer-service-followups-3475/run-basic/dossier-collecting-canceled-without-reload.png` | Dossier collecting canceled and immediate timeline |
| `evidence/customer-service-followups-3475/run-basic/dormant-inbox-with-stop.png` | Stop Offered Before Cancellation |
| `evidence/customer-service-followups-3475/run-basic/inbox-dormente-stalled.png` | Historical record during charging; does not prove the absence of the button |
| `evidence/customer-service-followups-3475/reload-loaded/inbox-canceled-reload-loaded.png` | Section loaded after reload, without Stop and with Start selector |
| `evidence/customer-service-followups-3475/run-basic/human-five-minutes-pause.png` | Human pause after sending on behalf of attendant |
| `evidence/customer-service-followups-3475/run-basic/expired-automatic-return-pause.png` | Return to automatic after five real minutes |
| `evidence/customer-service-followups-3475/reload-loaded/expired-pause-message-loaded.png` | Return recheck with human message loaded |
| `evidence/customer-service-followups-3475/run-basic/ack-read-preserved-after-2-1-error-and-reload.png` | Reading preserved after ACKs delays and reload |
| `evidence/customer-service-followups-3475/run-basic/ack-failure-recovered-by-2.png` | Delivery confirmation recovers failure |
| `evidence/customer-service-followups-3475/run-basic/ack-failure-recovered-by-3.png` | Read commit recovers failure |
| `evidence/customer-service-followups-3475/run-subscription-admin/subscription-automation-message-in-conversation.png` | Body generated by automation visible in Inbox; exact signature measured on the receiver |
| `evidence/customer-service-followups-3475/run-subscription-admin/subscription-prospecting-message-in-conversation.png` | Body of the first Prospect visible in Inbox; exact signature measured on the receiver |
| `evidence/customer-service-followups-3475/run-diagnostics-3/notices-rejected-toast.png` | Positive Toast when the word is rejected by the filter |
| `evidence/customer-service-followups-3475/run-diagnostics-3/notices-rejected.png` | Status after observing positive toast |
| `evidence/customer-service-followups-3475/run-diagnostics-3/notices-media-without-text-toast.png` | Positive toast for media still no text |
| `evidence/customer-service-followups-3475/run-diagnostics-3/notices-media-without-text.png` | State after observation of media toast |
| `evidence/customer-service-followups-3475/run-diagnostics-3/notices-accepts.png` | Negative control with word accepted; absence confirmed by runner after JOIN |
| `evidence/customer-service-followups-3475/run-diagnostics-3/notices-ja-engajado.png` | Negative control with historical anchor of current service |
| `evidence/customer-service-followups-3475/real-engine/invisible-inbox.png` | Loaded conversation without invisible outbound bubble; refusal proven by the result of the tool |
| `evidence/customer-service-followups-3475/real-engine/valid-inbox.png` | Readable control from the same handler with the response visible |
| `evidence/customer-service-followups-3475/run-subscription-notices/failure-subscription.png` | Previous attempt: Prospecting precondition not satisfied |
| `evidence/customer-service-followups-3475/run-subscription-notices/failure-notices.png` | Previous attempt: INSERT before JOIN Realtime confirmation |
| `evidence/customer-service-followups-3475/run-subscription-notices-2/failure-subscription.png` | Second previous attempt at Prospecting; is not accepted |
| `evidence/customer-service-followups-3475/run-subscription-notices-2/failure-notices.png` | Second previous attempt at warnings; is not accepted |
| `evidence/customer-service-followups-3475/run-diagnostics-3/failure-subscription.png` | Round in which notices passed, but Prospecting still required admin actor; signature only accepted in the subsequent round |

## Play and end

The base runner is at `tests/qa/verify-customer-service-followups-3475.ts` with example manifest and contract alongside. [Manifesto for this execution](manifesto-sintetico.json) only contains IDs and variable names, without passwords/tokens. The auxiliary receiver and runner used in the real engine are as textual sources in `bancada/`; runner imports start from `scripts/qa/` in the served tree. They are not an installer nor do they open other services.

[Released feature milestone](bancada/recursos-liberados.json): app, receivers, Supabase, Redis, network and exclusive volumes closed/removed by IDs/exact project. No remaining listener/container/own volume; seven course containers remained active. There was no local Docker, prune, global context switching, copying/reading of .env or actual client data. The session with synthetic environment in process has been terminated.

[Revalidation of resumption](bancada/revalidacao-retomada.json): at 20:42Z the VPS continued without its own resources and with the seven course containers active. The consolidated version matches the original reports and the same build; no journey was rerun. The CI of head `b65041977` exposed the lack of canonical capture citations in this README: the directed guard reproduced two failures before this index and passed 70/70 after, without changing the test. E2E part 6 did not reach Playwright: failed to install ffmpeg. These states are not presented as green integral IC.
