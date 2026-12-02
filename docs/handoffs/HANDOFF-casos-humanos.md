# HANDOFF — Human Cases

> **READ at the beginning of each advance. FEED at the end of each wave** with: progress, tests run+results, bugs found/fixed, what was left behind, what was added, current status. Zero invisible progress.
> Cadence (spec §11.4): back = test run; front = **real Playwright clicks + UX/clarity assessment**; front+back = integrated. If it breaks → fix it before moving on. Agent/messaging proof ONLY in a REAL account/conversation.

- **Spec:** `docs/specs/15-spec-casos-humanos.md`
- **Plan:** `docs/superpowers/plans/2026-07-23-casos-humanos.md`
- **Ledger SDD:** `.superpowers/sdd/progress.md` (section "HUMAN CASES")
- **Execution:** subagent-driven (implementer fresco/task + task review + final review)

## Estado atual
**Waves 1-6 complete and revised. Wave 7 (E2E test) PARTIAL** — interrupted by WEEKLY API limit (resets 25/Jul 02h). All green code: `test:unit` 533/533, `test:db` 236, typecheck/lint 0.

### What the E2E test showed (docs/evidence/casos-humanos/, 7 screens, real scenario "subscription inactive after payment", agent anthropic real)
- **PROVEN on the screen:** case opening by AI (summary/blocker written by the agent) · list with "Waiting for you" · detail with labeled blocks · action "I need customer information" → badge becomes "Waiting for the customer" + panel disabled with the right reason · conclusion → "Open (0)" tab + empty state. **UX approved by me**: clear, teaches, whose-the-ball is obvious, 3 unambiguous actions, zero raw enum. The W6 fix (without pre-selection) confirmed live.
- **NOT tried live (re-prove after reset):** step C — lead responds → AI calls `provide_case_update` alone. In the test, the model responded to the client but did not call the tool (the `case_id` was missing in the context). **Fixed in code** (`getCaseAwaitingLead`, commit f111c58) but the re-test fell into the limit; The test continued with the transition applied by hand (honestly documented in the case timeline).
- **NOT proven:** sending REAL outbound to the lead (WAHA) at each stage; end-to-end lineup (E). It needed re-running.

**5 real bugs found and fixed** (none would appear in typecheck/test with mock — all from INTERACTION between waves):
1. Case transition + non-atomic effects → case stuck without recovery (`a124444`).
2. `cases_enabled` in 2 of 7 copies of `VERSION_COLUMNS` → toggle was deselected and reverted on save (`e698c72` + anti-divergence test).
3. "Completed" pre-selected → attendant closed if accidentally (`8b1a906`).
4. case-reply-turn discarded the conclusion (checked "open", but W5 already transitioned) → AI never forwarded it to the lead (`f111c58`).
5. provide_case_update unreachable on common path (model without case_id when lead responds) (`f111c58`).

### COMPLETE LIVE PROOF of bug#4 (Jul 24, after Rafael adds credit Anthropic)
Case worker (worktree, code f111c58) isolated as the only consumer (the feat/operacao-visivel worker was paused with authorization and RESTORED at the end). I re-enqueued `case_reply_turn(resolved)` for the resolved case `be89f3cf` (conversation WhatsApp REAL, E2E Wave12 session) and the shift ran ENTIRE: published config → tools mounted → `llm: chamada concluída` → chain `before_send` (incl. casePromiseGate) → **OUTBOUND message sent to lead**, status `sent`, external_id REAL `3EB07D762269E6C12BEDDA`:
> "Carlos, good news! 🎉 The financial team located your payment and reactivated your subscription — access is now available! Can you enter the portal now and confirm that everything is ok?"
Job `done`, zero error. **The human's internal note became a message to the client and WAS SENT.** With the old code, the handler would give no-op (bug#4) and nothing would come out — Carlos would never know. Bug#4 proven end-to-end in the real system.

### (history) 1st re-run attempt — bug#4 proven at handler level, rest blocked by credit
- Worker restarted with code f111c58 (the one that was alive was from Jul 23, pre-fix, no-watch).
- **LIVE PROOF of the bug#4:** I re-queued `case_reply_turn(resolved)` for the resolved case `be89f3cf` and the NEW worker gave **0 no-op / 5 lines reaching the API** → the handler proceeded to `runAgentTurn` in a resolved case (the old one would give no-op before LLM). Real integration (worker+bank).
- **BLOCK (needs Rafael):** credential Anthropic from org e2e NO CREDIT ("credit balance is too low") → no model shift completes. Stages C (lead→provide_case_update) and D/E (real outbound) cannot be tested live until there is credit OR exchange for a funded credential (that of OpenAI gpt-4o has already been validated in previous waves).
- Pre-existing Wart from the E2E environment: `ephemeral_token_insert_failed` (duplicate api_tokens prefix) prevents the MCP DA TELA tools from mounting — does not affect the native case tools (open/provide/send).
- bug#2 (toggle) remains stuck in the drift test; living proof in the browser was blocked (read-only agent form for manager; :3000 is an old build, :3010 is dev with the toggle present but disabled).

### LIVE PROOF of stage C / bug#5 (Jul 24) — DONE
I set up a NEW case `ef1aaf1c` in awaiting_lead (human request: "confirm the owner's CPF") + inserted the client's inbound message responding to CPF, and queued a REAL inbound_turn. A finding that became a learning experience: on the 1st attempt the case did NOT transition — because Lia (published agent of the conversation) was with `cases_enabled=false`, so `provide_case_update` and the block getCaseAwaitingLead did NOT mount correctly (gating working, not a bug). I called `cases_enabled=true` in the published version and re-fired:
- Case `awaiting_lead` → **`awaiting_human`**; new event `lead_provided` (actor=lead): "Client reported that the holder's CPF is 312.456.789-09...". Job inbound_turn `done`.
- In other words: the model saw the block getCaseAwaitingLead (case_id + the ask), saw the client's response and **called provide_case_update alone** — the exact fix for bug#5. Without it (case_id missing from the context), the model would be useless.

**LOOP A→B→C→D PROVEN LIVE with the corrected code.** (D/conclusion→outbound real = bug#4 above; C/lead→provide_case_update = here.) I restored everything: Lia's cases_enabled back to false, feat/operacao-visivel worker back, case worker stopped. Test artifacts left in DB dev (cases be89f3cf/ef1aaf1c) as evidence — harmless in e2e org.

### Epic ready for merge review. Nothing merged (branch feat/inbox-multimodal).
**CENTRAL INVARIANT (W4) IS SAFE** — review opus confirmed: lead never receives promise-from-human without open case (structural guarantee: fail-safe re-runs the entire chain, zero sends outside of it).
**Execution note:** 2 implementers fell due to session limit (W4 1st attempt, W5). Both resumed without loss — W5 was green in the tree and was verified/committed by the controller.
**Scope decision:** need_lead_info DOES NOT set up a new cron (agent already has schedule_followup); lead_unresponsive→warning is as documented enhancement.
Minors open for FINAL review: (a) `revoke all from anon` in the 2 tables (forward-fix 0067); (b) 1 skip test:db; (c) doc comment W3b; (d) detector: press false positives ("it can help you", "pass the link") — candidate W6; (e) PRE-EXISTING: before-send doc mentions before-send.test.ts non-existent (string without snapshot test).

## What this epic delivers
Case/ticket system: the AI delegates a task to a back-office human and **continues to own the conversation** with the lead (AI↔human asynchronous loop), with a hard anti-hallucination guarantee (gate that prevents the AI from promising a human without opening a case). New and **parallel** to the existing handoff.

## Waves
- [x] **W0** confirmar runtime + HANDOFF
- [x] **W1** schema (migration 0066: agent_cases + agent_case_events + cases_enabled + CHECKs case_reply_turn) — review Approved
- [x] **W2** repository + data tools (open/provide) + JobKind — review Approved
- [x] **W3a** agent-config.casesEnabled + tools open/provide no turno (gated) + bloco de sistema + drop CaseIds.leadId — review Approved
- [x] **W3b** handler case_reply_turn + registro no worker — review Approved
- [x] **W4** anti-hallucination guardrail (fail-safe auto-open; adversarial scenarios as assertions) — review OPUS Approved ← critical requirement SAFE
- [x] **W5** agent activation (cases_enabled) + API routes + escalation bridge (performHumanHandoff) — commit 86e7c20, review in progress
- [x] **W6** Case UI (3 structured actions, pt-br labels, translated timeline) — review Approved post-fix
- [ ] **W7** E2E proof of the complete loop in REAL account/conversation + on-screen UX evaluation

## Log
- 2026-07-23 **W0**: runtime confirmed (`AGENT_DISPATCH_CONSUMER`=engine default, .env.example/.env.hostgator.example=engine; `workers/agent-worker/main.ts:188`). Fixed spec/plan (string `engine`, not `agent-engine`). Spec ambiguities resolved in extractions: canonical handoff = `performHumanHandoff` (human-handoff.ts:149); guardrail = new gate at before-send.ts; UI = polling 60s (useAgentInbox). No production code yet.

### VALIDATED BY RAFAEL (Jul 24, manual test on screen) — "It worked 100%!"
Rafael ran the entire loop by hand through the UI, in a CLEAN case (fd622ad2 "Reschedule delivery of the 2nd copy", new info = CEP): clicked "I need customer info" → IA asked CEP to the lead at WhatsApp → Rafael responded as the lead → IA called provide_case_update alone → case returned to "Waiting for you" with the CEP on the timeline. Loop A→B→C→D validated by the user, not just me.
Learning from the test: his 1st attempt "didn't update" because the ef1aaf1c test case was POLLUTED (the CPF was already in the message history of a previous test of mine), so the AI went ahead and called provide_case_update before the client confirmed. It was NOT a bug — it was dirty test data. Clean case (information that the AI doesn't know) solves it. Lesson: when setting up proof of provide_case_update, the information requested from the lead must NOT already exist in the conversation history.
Cross-session worker conflict documented in memory reference_shared_worker_cross_session.
