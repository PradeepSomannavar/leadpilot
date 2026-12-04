# Pre-go-live from WhatsApp

Contract implemented in issue [#573](https://github.com/melgarafael/DeskcommCRM/issues/573).
Estado: **CONFIRMED by code and tests**, not a messaging simulator.

## Behavior

- Tenant or platform administrator configures each channel in **Connections › Configure AI Access**.
- New channels created by QR, onboarding, official connection or partner provider are born in testing with an empty list. Reconnections and previous channels are not changed.
- Numbers are registered with DDI before there is contact/conversation. The list is normalized, deduplicated and recognizes the Brazilian variant with/without ninth digit.
- In testing, only the channel list authorizes automatic responses. Form, campaign, automation or return to automatic DO NOT authorize anyone outside of it.
- Empty list blocks all; removing a number blocks future automatic responses. Messages received and manual assistance continue in Inbox.
- Open to public disables the list restriction without deleting it. The agent still needs to be published/linked; opt-out, silence and human attribution remain valid.
- Tests use the real WhatsApp and have normal costs. **Agent Testing** in the editor remains a separate flow, without sending to the channel.

## Technical contract

`GET/PATCH /api/v1/channel-sessions/:id/ai-access`, admin only.
GET returns `{data:{mode,test_phone_numbers}}`; PATCH receives
`{mode:"open"|"pre_go_live",test_phone_numbers:string[]}`.
Legacy mode `allowlist` is read without being converted to open or test implicitly.

Source of truth: `channel_sessions.metadata`.
`ai_gate="allowlist"` + `ai_gate_mode="pre_go_live"` selects test;
`ai_test_phone_numbers` stores the list per channel, without TTL.
`ai_gate="open"` ignores the list. No test marker, legacy allowlist
continues using `contacts.ai_authorized_at` and its deadline.

RPC `fn_configurar_pre_go_live_canal` writes only the three keys to one
Atomic UPDATE, filtered by non-archived organization/channel. `ai_gate_mode`
receives the REAL MODE of the call (`open`/`pre_go_live`, the same vocabulary as
PATCH): opening to public records `open` again, and the test marker exists
only while the channel is under test. Does not replace the
other metadata keys and does not modify contacts or history. RUN only
to service_role; the API resolves tenant/session role, never the body.

The allowlist BY ORIGIN continues by script
(`scripts/ativar-gate-elegibilidade-ia.ts`), which writes `ai_gate` and `ai_gate_mode`
in the SAME instruction: the target is valid in both fields, so connect the gate by source
does not return the channel to test mode with the old list. The script preflight
promises the verdict that `gate.ts` executes.

`gate.ts` is the decision shared by the adapters pg/Supabase, drain,
shifts, legacy runtime, handoff and follow-up. Automation `send_ai_message`
checks before model; the silence sweep uses the same rule. The sink
`sendMessageHandler` rereads before sending non-human messages: if the
operator closed the channel during generation, records failure `pre_go_live`,
no shipping or opt-out. Redrive pending messages at `session-reconciler.ts`
also re-reads the list before each direct resend to WAHA. Read failure does not send.
A request already delivered to the provider cannot be collected using this method.

## Live system

- Input: administrator decision on `ChannelAiAccess` and phone number received by ingestion.
- Output: eligibility rule, drain/shifts and message sink.
- Log: `channel.ai_access_updated` in Audit Log, with mode and count, never phones. Late blocking appears in the message status.
- Surface/door: existing navigation Connections item; panel in QR, official and partner connections.
- Continuity: inbound continues to be registered in Inbox; the team responds manually. Test list does not remove human silence nor opt-out.
- Anti-death: restriction is deliberate and visible; The next step is to authorize testers, respond manually, or open to the public. Does not create follow-up to circumvent the restriction.
- Loopback: operator observes test conversations in Inbox, adjusts the agent and explicitly releases/restricts the channel. There is no auto-opening.
- Mapa: `docs/architecture/pre-go-live-whatsapp.architecture.json`.

## Evidence and limits

- `pre-go-live.test.ts`, `gate.test.ts`, `consulta-supabase.test.ts`, `drain.test.ts`: elegibilidade e compatibilidade.
- `ai-access/route.test.ts`: RBAC, tenant, validation, failures and auditing without numbers.
- `tests/invariants/pre-go-live-canal.test.ts`: real baseline database, privileges, isolation, removal, first conversation and update without loss of metadata. Opening to the public returns `ai_gate_mode="open"`.
- `gate-volta-a-autorizacao-por-origem.test.ts`: new screen ORDER → open to public → gate by origin, with the engine agreeing with the script preflight (issue #602).
- `tests/e2e/pre-go-live-whatsapp.spec.ts`: real bootstrap/auth/DB and interface, including reload and mobile viewport.
- `messages-handler-desfechos.test.ts`: bloqueio no sink e envio humano preservado.
- `tests/invariants/agent-watchdog.test.ts`: forwarding with real HTTP database and receiver; number removal blocks pending message before reaching transport.

E2E Won't Pair a Phone or Pay for a Model Call: Prove the Setup
on screen with real bank. Eligibility and absence of submission are proven
in integration/unit testing; an end-to-end conversation with
an external WhatsApp device.
