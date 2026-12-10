# HANDOFF — Epic "Operation Visible" (agent transparency screens)

> ⚠️ **PERMANENT INSTRUCTION (do not remove):** read at the BEGINNING of every session that
> work on this epic; UPDATE + COMMIT at the end of EACH advancement. Rule of
> Rafael: progress only counts on VISIBLE PROOF (screenshot Playwright, output
> test). Each feature tested TWICE: localhost (dev) AND VPS after publishing.
> Maker≠checker: each feature reported to the Maestro with evidence.

## Fixed context

- **Epic:** Operation Visible — give a screen to what the agent's engine already does in the dark.
  Ordem: F2(i) anti-ban transparency → F2(ii) knobs → F1 notice center → F3 flywheel proposals.
- **Screen owner:** Terminal C (FRONTEND). **Backend:** Terminal B (knobs read/write, apply-proposal).
- **Where:** branch `feat/operacao-visivel` (base main post-merge b1003cf).
- **Proof VPS:** http://<ip-vps-producao-removido>:18080 (compose `deskcomm-fusion`, deploy by git bundle — see docs/vendaval-vps-deploy-comandos.md).
- **Engine data:** `before_send_traces` (attempt vetoes), `channel_knobs` (+ `channel_sessions.daily_message_limit`), `agent_inbox_items`, `flywheel_distiller_proposals`.

## Current status

| Feature | Status | Proof |
|---|---|---|
| F2(i) reason for retention in the conversation | ✅ local | endpoint GET `/api/v1/conversations/[id]/retention` + `lib/inbox/retention-copy.ts` (code→pt-br layman) + `RetentionNotice` above composer. Typecheck+lint zero in diff. Playwright localhost: `.superpowers/evidence/operacao-visivel-f2i-localhost.png` (veto `outside_window` seeded → "Outside submission window (7am–10pm, no Sunday)…"). Missing: VPS test. |
| F2(ii) knobs | ✅ local | Terminal B backend (GET/PUT `/api/v1/ai/pacing`, branch `epic/op-visivel-backend` merged); UI = "Send Protection" button on the Connections card → `AntiBanSheet` (window, Sunday, rhythm+jitter in seconds, daily ceiling, time zone, warm-up ladder explained; empty field = engine default). Playwright localhost: saved window 8–21 → SQL `channel_knobs` = `8|21`. Evidence `operacao-visivel-f2ii-localhost.png`. Missing: VPS test. |
| F1 notice center | ✅ local | GET `/api/v1/ai/inbox` (+open_count) and PATCH `/api/v1/ai/inbox/[id]` (agent+, audit `ai.inbox_item_updated`); page `/app/ai/inbox` (Open/Resolved tabs, severity badge, mark resolved/reopen); bell `AlertsBell` on TopBar with counter. Playwright localhost: `.superpowers/evidence/operacao-visivel-f1-localhost.png` (3 seeded warnings → resolves 1 → bell 3→2 live). Missing: VPS test. |
| F3 flywheel proposals | ✅ local | B's backend (GET `/api/v1/ai/agents/[id]/proposals` + POST apply, migration 0053 applied remotely via Management API); UI = "Proposals" tab in AgentTabs (`ProposalsPanel`: pending/applied badge, admin button "Apply as new version"). Playwright localhost: apply → version 4 published, pointer moved, proposal with applied_version_id (proved SQL). Veto path TESTED: offline session → 422 `channel_session_offline`, proposal remains pending. Evidence `operacao-visivel-f3-localhost.png`. Missing: VPS test. |

## STATUS: 4/4 FEATURES PROVADAS EM PARIDADE LOCAL↔VPS ✅

All with screenshot Playwright local AND on VPS (http://<ip-vps-producao-removido>:18080), + SQL test where there is mutation:
- **F2(i)** veto warning in conversation: local + VPS (REAL conversation from SDR agent "Gabriel", veto `outside_window` → "Outside the sending window (7am–10pm)…").
- **F1** notice center + bell: local (6→2 resolving) + VPS (6 real notices, incl. genuine agent handoff; resolve 6→5, updated bell).
- **F2(ii)** anti-ban protection: local (SQL `8|21`) + VPS (SQL `9|20`).
- **F3** flywheel proposals: local (v4 published) + VPS (12 REAL distiller proposals; apply → v3 published, pointer moved; SQL proven). Migration 0053 applied to the VPS by Terminal B.

Evidence: `.superpowers/evidence/operacao-visivel-{f1,f2i,f2ii,f3}-{localhost,vps}.png` (8 files, gitignored — local).

## VPS Parity (2nd test — COMPLETED)

- VPS = http://<ip-vps-producao-removido>:18080, compose `deskcomm-fusion`, Supabase cloud database `<projeto-producao-removido>` (role `agent_worker` in `.env`).
- Branch `feat/operacao-visivel` (commit 551ca1f) published by git bundle + `git reset --hard`; image rebuild `app` in progress (VPS had 7.6G RAM without swap → the `tsc` of the build overflowed and dropped the connection; I created a 4G swapfile, the build passed tsc again).
- **F3 block on VPS:** migration 0053 (columns `applied_*` in `flywheel_distiller_proposals`) is not in the VPS database (`applied_cols=0`) and `agent_worker` does not own the table; project is outside my Management API token. Delegate to Terminal B (owner of the deploy credentials) to apply the idempotent ALTER. F1/F2i/F2ii do not depend on 0053.

## Decisions and problems

- Translation of vetoes is a pure module (`lib/inbox/retention-copy.ts`): 3 families — protection (pacing/spinning, amber tone), compliance (stop/LGPD, destructive tone), quality (promise/disclosure, neutral tone; the wizard corrects it alone).
- Retention endpoint is read-only via session client (RLS covers `before_send_traces`); NULL knobs resolved with `PACING_DEFAULTS` (import sanctioned — lint-pacing doctrine).
- Polling 30s in the hook (veto is born in the worker, outside of message realtime).
- Local proof seed: row `before_send_traces` with `payload.seed='operacao-visivel-f2i'` in job — clean up after epic.
- 401 from `crm_leads` in the inbox console is pre-existing (CRMSidePanel), not from this epic.
