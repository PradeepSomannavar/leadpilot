# E2E Journey Map & Tests — Fresh VPS User Experience

> DeskcommCRM open-source product QA source of truth. Each case here is
> exercised **by real frontend** (Playwright), with real test accounts and
> real resources (`baseline.sql` fresh bank, WAHA site, webhook receiver
> real). Curl/API only as a diagnosis, never as proof of UX.
>
> Persona: **lay user** who ran `install.sh` on a VPS and opened the browser.
> Reference environment: 100% zero bank + `bootstrap-owner.ts` (what the kit does).

## Conventions

Joint service (#2542/#2848): repetition with manager, guest, uninvited colleague and viewer is **pending**, with the neighboring organization and removal/re-entry between open sessions. Scope, controls and limits measured in [atendimento-conjunto-2848.md](atendimento-conjunto-2848.md); It is still not green visual proof.

- `[P0]` first impression — bug here is public shame; top priority.
- `[P1]` daily routine of the operator/attendant.
- `[P2]` exploration/edge.
- Resultado: `PASS` / `FAIL(bug#)` / `WARN` (funciona mas UX ruim).
- Evidence: screenshot/trace at `.superpowers/evidence/vps-qa/`.
- **Case that passes through AI agent measures the PAR** (law in
[`../doctrine/prova-em-par.md`](../doctrine/prova-em-par.md), #489): in addition to the `PASS` on the screen, the
case records the measurement of the **directly called tool, with the same input text**, and only
counts as `PASS` when they both agree. He disagreed, what was measured was the model — the defect
remains where it was.

---

## J1 — Onboarding of the first user `[P0]`

Code context: first user is born from `scripts/bootstrap-owner.ts`
(install.sh); Anyone who is invited and does not yet have an account enters via `/signup?invite=`.
Wizard: welcome → whatsapp → (nuvemshop se `NUVEMSHOP_ENABLED`) → setup-ai →
**test** → invite-team → done. The order, labels and final summary come from a
source only (`lib/onboarding/passos.ts`) — there were three lists that disagreed. Gate:
`organizations.onboarded_at`. Mandatory MFA for admin right after the wizard.

| # | Case | Expectation |
|---|------|-------------|
| J1.1 | Login with bootstrap credentials | enters and is redirected to `/onboarding` (org without `onboarded_at`) |
| J1.2 | Login with wrong password | clear message "Incorrect email or password", no stack |
| J1.3 | Welcome: terms not accepted | advance button disabled |
| J1.4 | Welcome: org name + saved timezone | writes `display_name`/`timezone`, advances to WhatsApp; the selector continues to work if the browser translation replaces the selected text (`components/ui/select.test.tsx`, `tests/e2e/vps-fresh-onboarding.spec.ts`). Local evidence with simulated translation and synthetic data: `evidence/select-traducao-do-navegador/localizacao-selecionada.png` |
| J1.5 | Connect WhatsApp: WAHA active → QR appears | session created, QR renders via proxy, status poll runs |
| J1.6 | Connect WhatsApp: "Skip for now" | advances to the correct step (setup-ai when Nuvemshop off) |
| J1.7 | IA Setup: create default agent | `ai_agents` created **and the published version points to the provider the installation chose**, with the model curated FROM THAT provider; advances. **No AI key** (`install.sh` lets it skip, and is the fresh VPS environment in CI): the agent is born draft, without version, the notice names the provider and "Continue without publishing" advances to "Where it organizes" (`tests/e2e/vps-fresh-onboarding.spec.ts`) |
| J1.8 | Invite team: send invitation WITHOUT Resend configured (fresh VPS reality) | UI **doesn't lie**: shows that email hasn't been sent + offers `accept_url` copiable |
| J1.9 | Done: "Ir para o Inbox" | seta `onboarded_at`, cai no `/app/inbox` |
| J1.10 | Gate MFA post-onboarding | blocker appears; curl TOTP + view/save recovery codes works end to end |
| J1.11 | Abandon in the middle and return (close browser in step 3) | resumes exactly on the pending step |
| J1.12 | Try `/app/inbox` before completing | redirect pro onboarding, no loop |
| J1.13 | Reopen `/onboarding` after completion | redirect to app (wizard does not reopen) |
| J1.14 | Stepper with Nuvemshop disabled | numbering/steps do not break visually |
| J1.15 | Setup IA: bank error when listing numbers (publication cannot be decided) | UI **doesn't lie**: agent created as a draft, causes technique on the screen and exits to the next step; clicking again does NOT create a 2nd agent · **PASS** (`tests/unit/onboarding-agente-nao-publicado.test.ts`, `tests/unit/onboarding-setup-ai-aviso.test.tsx`) |
| J1.16 | Installation chose OpenRouter (installer option [1]) | the published agent uses `openrouter`, never `anthropic` — the version's provider beats the organization's at runtime, so publishing the wrong provider delivers a "Published" that dies in every message · **PASS** (`tests/unit/onboarding-agente-nao-publicado.test.ts`) |
| J1.17 | Installation on a provider whose catalog has not yet synchronized (real state of a new VPS: the baseline seeds ZERO models OpenRouter) | does not publish and **says the right reason**: draft due to lack of model, without accusing WhatsApp; offers exit to next step · **PASS** (`tests/unit/onboarding-agente-nao-publicado.test.ts`, `tests/unit/onboarding-setup-ai-aviso.test.tsx`) |
| J1.18 | Can't read which provider the installation chose (error in `select` of `organizations`) | don't publish with a kick - publish "anthropic" when you don't know it's the original defect on new clothes · **PASS** (`tests/unit/onboarding-agente-nao-publicado.test.ts`) |
| J1.19 | The delivered agent can use the CRM | was born with the capabilities of the "Sell and move the pipeline" package turned on and the input pipeline in scope — before it came with `tool_ids` and `pipeline_ids` empty, that is: it was chatting and didn't create leads or move cards · **PASS** (`tests/unit/onboarding-agente-nao-publicado.test.ts`, `tests/unit/capacidades-padrao-do-onboarding.test.ts`) |
| J1.20 | pipeline scope reaches REAL shift (agent-engine) | the bridge that mounts the shift tools passes `pipeline_ids`; without this, the field was decorative and all lead writing was rejected, with the ability turned on on the screen · **PASS** (`tests/unit/ponte-do-agente-passa-o-escopo.test.ts`) |

| J1.22 | Guest who **doesn't have an account yet** | the acceptance screen offers "I don't have an account yet", signup receives the invitation, does not ask for a company name and blocks the email; upon confirmation, the person goes to acceptance instead of gaining their own organization — before they became **admin of a shell company**, with an outside wizard and administrator MFA · **PASS** (`lib/auth/convite-no-signup.test.ts`, `tests/e2e/invite-lifecycle.spec.ts` cases 10–12) |
| J1.23 | Invitation expired or sent to another email, at signup | failure CLOSED: does not provision any organization and explains it at login. Falling into provisioning here would return the J1.22 defect for anyone who took the time between creating the account and confirming the email · **PASS** (`lib/auth/convite-no-signup.test.ts`) |

| J1.24 | See the employee answer before finishing | new step between training and calling the team: rehearsal with the real runtime (`is_dry_run`), nothing sent by WhatsApp. It handles the three states — no agent, agent in draft, and the normal case — and the error appears here, not with the first real client · **PASS** (`tests/e2e/vps-fresh-onboarding.spec.ts`, `lib/onboarding/passos.test.ts`) |
| J1.25 | Step 1 shows what the installation has already brought | provider hired, WhatsApp ready, pipeline created — each line MEASURED. And the name field is empty when the organization still has the installer's "My Company", instead of forcing the person to delete it · **PASS** (`lib/instalacao/ambiente.test.ts`) |
| J1.26 | The number of customers is no longer born from e-commerce | new step between training and seeing him respond. `trg_seed_default_pipeline_for_org` sows "Abandoned cart / Separated / Sent" throughout EVERY organization, and the clinic would open her board and read this. The suggestion comes from the SAME model that will serve — if it fails, the owner finds out now and not with the first customer · **PASS** (`tests/e2e/wizard-do-funcionario.spec.ts`, `lib/onboarding/proposta-de-funil.test.ts`; without AI key, on fresh VPS: `tests/e2e/vps-fresh-onboarding.spec.ts` — the warning "not yet live" + model ready, and what the screen shows is what is recorded) |
| J1.27 | The table **teaches the employee how to follow it** | MEASURED on 2026-08-13: **312 steps in 43 funnels, 4 with `agent_stage_hint`** — and the 4 from test organizations. Every real installation was born with `coberturaDoFunil()` returning `mudo: true`: the wizard had the pipeline in scope (J1.20) and didn't know what any column meant. Here a column is NAME + DESTINATION inseparable · **PASS** (`tests/invariants/quadro-do-onboarding.test.ts`, 7 cases against Postgres from the baseline) |
| J1.28 | Without an AI key, the step still delivers a picture | failure OPEN in the information, CLOSED in the action: six frames ready per branch, chosen based on what the owner wrote in step 1, and the screen SAYS that the suggestion did not come. Returning an error would leave the person with the e-commerce pipeline, which is the defect that the step exists to fix · **PASS** (`lib/onboarding/sugerir-funil.test.ts`, `tests/e2e/wizard-do-funcionario.spec.ts`) |
| J1.29 | Step 1 asks **what the business does** | it was the data that was missing from the entire product: without it, the three prompt models said "online store" and the picture was born from e-commerce — the two defects came from the same source, an installation that never asks which branch it entered · **PASS** (`tests/e2e/wizard-do-funcionario.spec.ts`) |
| J1.30 | Without the AI key, the training step ASKS for the key | step 1 measured and wrote "The artificial intelligence key is missing" — correct diagnosis, no way out: the person would have to discover on their own that there is a credentials screen, and where. Now she pastes the key in the step where the key starts to import, one click before the employee is born with it · **PASS** (`tests/e2e/wizard-do-funcionario.spec.ts`) |
| J1.31 | The key is tested with a GENERATION, not a listing | "Validated" never meant "works": the validator hits `GET /v1/models`, which responds 200 with a zero account. `provarSaldo` existed and **no screen called it** (event without consumer, anti-pattern nº 3 of CLAUDE.md). Now the training step checks and says the result — and distinguishes "no credit" from "I couldn't check", which ask for opposite advice · **PASS** (`lib/instalacao/prova-de-credito.test.ts`, `tests/e2e/wizard-do-funcionario.spec.ts`) |
| J1.32 | The window between registering the key and it being confirmed | MEASURED by going through the wizard: whoever pasted the key read "I couldn't test the credit" and "The artificial intelligence key is missing" in the same second — both sentences tell you to re-register what is already there. Validation runs in the BACKGROUND, so the window always exists; the portrait now distinguishes confirmed from in-verification, and the screen waits instead of acknowledging · **PASS** (`lib/instalacao/retrato.test.ts` — the file had no test before) |
| J1.33 | Two-step verification is no longer enforced | MEASURED by going through the wizard: "Start using" delivered the owner to a full-screen blocker asking for an authenticator application — a seventh step that the progress bar never announced, and that EVERY self-host installation received, because `install.sh` creates the owner as a platform admin. Now it's a choice: `platform_admins.mfa_required` (which existed and **was never read** — decorative control) and `organizations.settings.security.mfa_required`, both with a non-requiring pattern · **PASS** (`tests/e2e/mfa-opcional.spec.ts`, `lib/auth/politica-mfa.test.ts`) |
| J1.34 | Turn verification on and off, via the screen | the only point of registration for the product was the blocker itself — without a button in Settings › Security, making registration optional would make protection UNACHIEVABLE. And turning off didn't exist anywhere: `enrollMfa` only deletes unchecked factor. Turning off the factor itself requires session `aal2`, otherwise a stolen session turns off protection with one click · **PASS** (`tests/e2e/mfa-opcional.spec.ts`) |
| J1.35 | Registering and PROVING are different questions | `mfaEmDivida()` started by consulting the policy, so whoever activated the check voluntarily would have the factor ignored in the session — the same as not having it. With optional registration, this would become the central hole in the change. Now whoever HAS a factor always proves it, whatever the role · **PASS** (`tests/unit/require-role-mfa.test.ts` — the manager's case REVERSED, and the inversion tightens) |
| J1.36 | The credit test does not fail a good key because of the reasoning model | MEASURED on a fresh installation (2026-09-26, `baseline.sql` + `bootstrap-owner.ts`) with a valid key OpenAI and **with credit**: the default curated model spends the only token thinking and the API responds 400 "max_tokens or model output limit was reached" — which is the test WORKING, because the rejected key is 401 and the non-existent model is 404. Read as failed, the screen said that the test failed passed, with the **raw body of the provider** and the false suggestion of lack of credit (the attendant's publication does not depend on this proof: it requires WhatsApp connected, `first-publication.ts:114`). Now this 400 counts as success, and the screen tells you in Portuguese what to do, per error bucket · **PASS** (`lib/instalacao/prova-de-credito.test.ts`); the TELA proof was not made — it would require a real key to a reasoning model, and that is what is needed to close the case. Evidence from #1697 (same classifier, surpassed by this one): `provarSaldo("openai", <chave real>, "gpt-5.6-terra")` → `{ ok: true }`, and the screen on a fresh install showed "Tested now: key responded and has credit." — the path to SUCCESS; new failure phrases continue without proof on screen |

> **Layered coverage (J1.22/J1.23):** the decision to *not provision* is unit proven, because it is a pure function and runs on the mandatory gate. The screen case covers the visible path (CTA → signup with token → right fields). What is **not** covered end to end is the return of the email confirmation link: it would require an email box in e2e, and the spec that would do this is the fresh installation one, which is outside the CI.

> **The J1 journey now has GATE.** `tests/e2e/wizard-do-funcionario.spec.ts` runs on the CI (SPECS_PARTE_1) and covers the entire wizard on the screen — from login to "Start using" — creating the OWN organization, because the shared seed delivers one already onboarded and resetting it would send the following specs into onboarding. Only the test with a real answer is left out, which requires an AI key with a balance. `vps-fresh-onboarding.spec.ts` **also now has a gate** — the PR #983 actually raised WAHA and Redis on the IC and put it at `SPECS_PARTE_4`; this line said the opposite, and anyone who wants today's status asks the workflow: `git show origin/main:.github/workflows/e2e.yml | grep -A4 'FORA_DO_CI:'`. It remains the most complete proof of a fresh installation, and having a gate does not exempt it from running on a real VPS: the CI applies the `baseline.sql` and `scripts/bootstrap-owner.ts`, not the entire `install.sh`.

> **OPEN FIND (it's not regression, it's first impression):** going through the entire wizard in a fresh tenant, the "Start using" button delivers the owner to Inbox and the FIRST thing he sees is a two-step verification blocking modal — a seventh step that the wizard's progress bar never announced. Mandatory MFA for `admin` is a product decision and is correct; What is wrong is that it appears as a surprise after six steps that presented themselves as the complete path. Natural fix: become a wizard step, or at least be announced on the final screen. Outside the scope of the front of the customer board.

> **J1.21 — CLOSED.** The onboarding agent was born `kind='rag_bot'` (the bank's default, from when the product only had the old format), opened in the legacy editor — Temperature, Top K, Similarity threshold — and the capabilities it received turned on were **invisible** to the owner: they worked at runtime and had no configuration surface, which is invariant 6 of the broken Vivo System.
>
> What stopped the change was that the new editor required `credential_id`, while installation via the kit works with the `.env` platform key and there is no line in `ai_provider_credentials` — the owner would end up on a screen where he cannot save anything. Resolved on both ends: `versionShapeSchema` accepts `credential_id: null` (= the installation key), the selector offers this option, and the version route **refuses** null when the environment does not have a key from that provider (closed failure — otherwise it would publish an agent that dies in every message).
>
> MEASURED on the screen, in a fresh tenant: the employee created in the wizard opens in the current editor, with "Access key: The key of this installation (anthropic)", the "Sell and move pipeline" package active, and the capacity count it brings. (The number came from here: it already said 12 when it was 16, and the ceiling went from 20 to 25. For today's value: `pnpm exec tsx -e 'import("@/lib/ai/agents/capacidades-padrao").then(m => console.log(m.capacidadesPadraoDoOnboarding().length))'`.)

## J2 — Connect WhatsApp and Connection Center `[P0]`

| # | Case | Expectation |
|---|------|-------------|
| J2.1 | Central lists the session created in onboarding | card with coherent status |
| J2.2 | Connect new WhatsApp (admin) | STARTING session → SCAN_QR, QR visible in dialog |
| J2.3 | QR scanned with real cell phone (**needs Rafael**) | WORKING status, "Connected" card |
| J2.4 | Reconnect session | returns to SCAN_QR/WORKING without duplicating session |
| J2.5 | WAHA knocked down (docker stop) | clear banner, buttons disabled, 503 friendly |
| J2.6 | Role agent does not see connect button | gate admin respected in UI |
| J2.7 | AntiBanSheet: edit rhythm/window/ceiling | saves, persists to `channel_knobs`, window validation |

## J3 — AI agents `[P0]` (creation) / `[P1]` (routine)

| # | Case | Expectation |
|---|------|-------------|
| J3.1 | Default onboarding agent appears at `/app/ai/agents` | consistent list |
| J3.2 | Create new agent using the builder: draft → publish | publish blocks EXPLAINED (credential, number) |
| J3.3 | Knowledge sources: 4 visible slots, honest status | no misleading "Coming soon" in the main path |
| J3.4 | Inbound message → bot responds (WAHA + real AI key) | response arrives in the conversation, `sent_via='bot'` |
| J3.5 | Bot DOES NOT respond when human took over (claim) | guard `assignee_kind='user'` |
| J3.6 | Handoff G1 ("I want to talk to a human") | conversation goes to human queue, visible warning |
| J3.7 | AI Gateway key missing | visible feedback (today: silent skip — UX bug candidate) |
| J3.8 | Agent notice center (bell) | events appear with lay copy |
| J3.9 | Flywheel proposals: apply bullet | new version published, badge updates |
| J3.10 | Choose what the agent can do, per working day | 6 packages in Portuguese, with explanation and counting — not a list of monospaced `crm_*` · **PASS** (`tests/e2e/capacidades-do-agente.spec.ts`) |
| J3.11 | Calling "Answer and reply" DOES NOT give you the right to send WhatsApp | the critical risk capacity is highlighted, requiring individual marking; turning off the journey takes her along · **PASS** |
| J3.12 | Advanced mode: capacity sheet + technical name | the technical `name` only appears here; Outside of it, the layman reads the label, what he touches and scratches · **PASS** |
| J3.13 | Choice survives save and reload | the server accepts the list (the same screen ceiling, `TETO_TOOLS_POR_AGENTE`, single source) and the state returns the same · **PASS** |
| J3.14 | See if what is connected is working (Capabilities tab) | uses, failures, how many came from testing, last time — and what to do with each number · **PASS** (numbers written by the actual audit issuer) |
| J3.15 | The ceiling refuses passage, explaining in Portuguese | **PASS** — exercisable since the catalog grew (57 capabilities). `capacidades-do-agente.spec.ts` calls "Answer" on the 8 seed and proves the refusal for 1 place. The statement "not exercisable today, with 16 capacities in the catalog" WON |

## AI access keys `[P0]`

- E2E budget: 60 s for MFA login, validation and cleanup; validation polling remains limited to 15 s. In the CI `36079389278` run of PR #1566, the trace recorded 24.6 s waiting for the next TOTP window, consuming almost all of the old 30 s global limit. Rerunning E2E should confirm the fit.

- `[P0]` Paste invalid key and understand why — `tests/e2e/credenciais-de-ia.spec.ts`. Findings corrected on 2026-09-02: list of models pasted by comma on the card; "Validating…" eternal after restart; error in code (`auth_failed_401`, in card and toast); dialogue without saying when to use each provider or where to get the key; "in use" count deviating from DELETE. **PASS** — actually executed against real browser (Supabase local pg17 + baseline + Chromium) on 2026-09-02, after the machine's Docker (previously unavailable) returned. The execution itself found a SIXTH defect that code reading had not found: `descreverErroDeValidacao` did not classify `TypeError` (the name that Node's `fetch()` uses for network/DNS failure) as a network error, and the card showed "Validation failed (TypeError)." raw instead of the friendly phrase — fixed in `lib/ai/credenciais/erro-de-validacao.ts`, with test case. Evidence in `.superpowers/evidence/credenciais-de-ia.png`.

## J32 — Call Jev to notice the angry customer `[P1]` (2026-09-23)

Jev (System One, from TypeSafe AI) measures the mood of each customer message,
usually in less than a second, in place of or alongside the usual AI. Born disconnected;
calling sends each customer message to the US, one at a time and without the rest of the
conversation, then ask for acceptance from whoever manages it. It's `[P1]` and not `[P0]`: none of it is in the way of someone who has just
install.

Specs: `tests/e2e/jev-decisoes-rapidas.spec.ts` (part 5 of `e2e`, against the stuntman
HTTP `scripts/duble-jev-e2e.mjs`, which writes each call to a file that the spec reads) and
`tests/e2e/jev-chave-real.spec.ts` (outside CI: requires paid key; skips without it).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J32.1 | Search for "jev" in ⌘K | the search leads to Providers, where is the card | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt) and in manual testing in the field with the REAL key (Chromium driven as a layman, newly installed clinic): ⌘K "Jev" → Providers |
| J32.2 | Keyless card | says what Jev is, takes TypeSafe to get the key and opens the paste dialog at Jev (format `apikey_…`) | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt) and in the manual test in the field with the REAL key (Chromium driven as a layman, newly installed clinic) |
| J32.3 | Paste the key | the key test passes (the stuntman received the `GET /v1/models` with the right key) and the card is ready to connect | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt) and in the manual test in the field with the REAL key (Chromium driven as a layman, newly installed clinic): validated on the real TypeSafe |
| J32.4 | Key validated, Jev turned off, and a message from the client arrives and is drained | no questions go to the supplier (D6). The positive control is J32.7: same customer, same conversation, only the switch changes | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt); in the field test, switched off: 4 calls to Jev before, 4 after |
| J32.5 | Call without checking acceptance | the button is locked; the route refuses with `jev_exige_aceite` (proven with `app/api/v1/ai/jev/route.test.ts`) | **PASS** on screen (field test: "Connect Jev" disabled until acceptance is marked) and on the route (unit) |
| J32.6 | Call with acceptance, and let Jev decide | observing (with the usual AI), with the agreement block on the screen — the observation feedback loop — → **task confirmation dialog** (its effect on production and "You can go back to just observing whenever you want"; canceling doesn't change anything; pausing and observing again don't ask for confirmation) → deciding; alone when the company doesn't have the usual AI. The agreement NUMBER (above zero) cannot be reached on the screen in this environment: the usual AI has a false key; it is proven in `CartaoDoJev.test.tsx` and `app/api/v1/ai/jev/route.test.ts` | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt) (concordance block under observation); "Deciding alone" **PASS** on screen with the real key. The confirmation dialog (screen test of wave 2 asked: the click decided without explanation): **PASS in unit/jsdom** (`CartaoDoJev.test.tsx`, the three tasks and cancel); the spec (`helpers/jev.ts › ligarOJev`) started to confirm through the dialog, **without having been executed after the adjustment**. The NUMBER of agreement above zero remains proven only in unit (without ever real AI in this environment) |
| J32.7 | Second message from the same customer via the WhatsApp webhook | the stuntman receives the weather question with the key pasted, the version `jev-1.13.0` and ONLY the last message (without the one from J32.4, which is in the same conversation), with telephone and email exchanged for `[PHONE]`/`[EMAIL]` | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt); with the real key, TypeSafe measured angry=0.0025 and happy=0.745 (323/751 ms) |
| J32.8 | IA › Executions, "See Jev's decisions" | the measurement appears with "Jev (TypeSafe AI)", the model returned and without "failed"; the filter "Only Jev" is marked | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt) and in the manual test in the field with the REAL key (Chromium driven as a layman, newly installed clinic): "Showing only the Jev" and "The Jev decided." |
| J32.9 | The card after measurement | "Measured messages" goes up by at least 1 (ours; another that returned to the queue after the drain also counts — the proof that it was OURS is that of the stuntman, in J32.7) | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt) and in manual testing in the field with REAL key (Chromium driven as a layman, newly installed clinic): measured messages, **perceived angry customers**, cost and time |
| J32.10 | The Jev as an AI that talks | missing from "Default Template", "Measure Conversation Mood" point selector, and new agent AI selector | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt); derivation **PASS** (`tests/unit/provedores-de-decisao-catraca.test.ts`) |
| J32.11 | The Jev in the onboarding "Which one did you hire" | absent | **PASS** on screen — field test in a fresh installation WITHOUT key: "Which one did you hire" lists Anthropic, OpenAI, Google, OpenRouter and DeepSeek, without the Jev |
| J32.12 | Disconnect | returns ready to connect, and reconnecting does not ask for acceptance again | **PASS** — `jev-decisoes-rapidas.spec.ts` green on 2026-09-24 (fresh bench: pg15 + `baseline.sql` + `bootstrap-owner.ts`, production build, stunt) and in the manual test in the field with the REAL key (Chromium driven as a layman, newly installed clinic): "Submission accepted by the company on …", reconnect without new acceptance |
| J32.13 | The same journey against the real API | the paid key passes the test, the pinned version responds, and the measurement appears in Executions | **PASS** local at 2026-09-24 (`jev-chave-real.spec.ts`, 7.5s, owner key) — follows **OUT OF CI** (requires `JEV_API_KEY`) |
| J32.14 | Failure prompting action (key refused, no credit) | notice in the Central saying what to do and whether the usual AI actually measured it; updated when the outcome worsens; closed alone when Jev measures again | **PASS** on screen in the field test: the real TypeSafe refused the key → critical warning in the Central ("The Jev stopped measuring the mood of the conversations…") → correct key stuck to the screen → warning closed alone, with `resolved_at` |
| J32.15 | Irritation perceived by Jev | the passage to human says "(noticed by Jev)" only in what the team reads | **PASS** on screen in the field test: title and summary of the pass say "(perceived by Jev)"; the message to the customer does not mention Jev |
| J32.16 | The second task: "Notice attempted manipulation" (wave 2, block 2.1) | with the Jev turned on when accepting each message, it appears on the card with the "New" stamp and the phrase of what that means, **observing alone** (R7), with its buttons — including "Pause this task", the exit of those who don't want it without turning off the entire Jev, and "Keep only observing", which removes the stamp without changing anything; "Letting Jev decide" the weather doesn't change hers; her agreement ("they gave the same warning (none, light or strong) in X and Y", but "only Jev would give the strong warning in N") comes from `jev_observacoes`; the time card says the Jev SUM when she decides; with the "Detect attempt to manipulate the assistant" check turned off ("Check before sending" tab of any agent, which the card names and turns on via link), the task says "Does not run" (no comparison, without "Let Jev decide", without making the card "observe") and leaves the "Used in" key — and Security starts to say that the check comes ON from the server, which is what the worker does | **PASS in unit/jsdom** (`CartaoDoJev.test.tsx`, `PainelDeProvedores.test.tsx`, `app/api/v1/ai/jev/route.test.ts`). **NOT proven on screen**: CI's e2e does not raise the agent-worker, and this round did not `next build`. The IC spec was adjusted to click the "Let Jev decide" CLIMATE (with two tasks observing, the button on the entire card would be two), without having been executed after the adjustment |
| J32.17 | The Jev on the agent's shift (the anti-manipulation layer) | linked layer, outside the preview and in the turn of the new message (`inbound_turn`): Jev receives ONLY what the customer typed in the last message — media does not come out, neither the transcription/text read from it nor the agent's frame (finding from verification 2.1: `skillSignal` carried an entire report) — and the line in `jev_observacoes` + `llm_calls` comes out tied to the job, one per message (the retry does not duplicate); observing is worth the usual AI; deciding, the higher of the two (never lowers the "high"); without the usual AI, "no signal"; rejected key becomes an error line in Executions (the "Last failure" on the card, per task) with origin `jev_observacao` — the screen does NOT state a consequence or "there was no other AI", because the usual AI decided (finding from check r2); the spending cap that brings down the usual AI does not lose the cost of the Jev already called (R8); layer off, task off and preview do not call Jev | **PASS** on `test:db` by the production broadcaster (`tests/invariants/jev-manipulacao-no-turno.test.ts`, 12 cases: real handler of `inbound_turn` and `runAgentPreview`, Postgres real, `fetch` stunt double of Jev). Measured sabotage (r3, `3 failed \| 9 passed`): without recording Jev in `LlmBudgetExceededError` fails "the spending ceiling…"; origin `jev` in error line fails "key refused: error line says the usual AI decided…"; removing BOTH preview guards (`!preview` and `job?.kind === 'inbound_turn'`) fails "the preview doesn't record". Taking out ONLY `!preview` doesn't fail anything: the preview runs with `job = null`, and `inbound_turn`'s guard already bars it — `!preview` remains as a redundant defense, with no case to isolate it. The layer guard was seen to fail the r2 check. The Executions line: `app/api/v1/ai/runs/route.test.ts`. Without e2e proof (the CI does not upload the agent-worker) |
| J32.18 | The third task: "Choose which agent answers" (wave 2, block 2.2), seen on the screen | with Jev linked when accepting each message, it appears on the card with the "New" seal, **observing alone** (R7) — in a company without an active intention router with 1 to 254 intentions, "Does not run" with the link to the routers, without comparison or "Let Jev decide", and outside the "Used in" key; in **Test classification** of the router, "Your AI chose … · Jev chose … (X%)" side by side, with the AGENT of each and the minimum trust applied to both; the "Agent who would answer" only becomes Jev when he decides and his AI responded (R2); the click does not record observation (R5), but its cost is `llm_calls` (R8) | **Spec written, NOT performed in this round** (`tests/e2e/jev-roteador.spec.ts`, on `SPECS_PARTE_5`: card with the three tasks + Test classification against the stunt double, with the choice of Jev forced by `DUBLE_JEV_RESPOSTAS`; the round rule prohibited `next build`). **PASS in unit/jsdom**: `app/app/ai/routers/[id]/_client.test.tsx` (side by side, R2 on screen), `app/api/v1/ai/routers/[id]/test/route.test.ts` (without observation, with cost; decides only with the AI responding), `CartaoDoJev.test.tsx` and `app/api/v1/ai/jev/route.test.ts` ("Does not run" without active router) |
| J32.19 | The Jev in shift routing | with active router and new message: Jev receives ONLY the last message (without the context of the previous 4 that the AI always reads), sent by `scrubMessage`, in a call of its own, with the router's intentions (1 to 254) + "none"; **observing, the turn does not wait for him** and the pair (his agent × usual AI agent, tied to `job_id` and `message_id`) is recorded when he responds — agreement = SAME END AGENT (two intentions of the same agent agree); deciding, his choice is valid with `min_confidence` on his probability, and the AI always covers him when he doesn't respond (the search for the key and the question to him have, together, a ceiling of 1.5 s — `decidirNoPonto`; the state reading goes through the turn bank, like his other queries); **without the usual AI, today's rule (sticky or reserve), never Jev (R2)** — and its output that is not a response (without JSON, invented intent) counts as without it; deciding, the usual AI coverage becomes a line at `llm_calls` with `reserva_do_jev` (the card counts); conversation with a lead in handoff or not eligible for AI does not go to Jev nor to the usual AI (the locks come before choosing the agent); retrying the same message does not count double | **PASS** on `test:db` via the shift path (`tests/invariants/jev-roteador-no-turno.test.ts`, 8 cases: `resolveConversationTurn` with Postgres real, router, members and agents published for real, the Jev in a `fetch` double and the usual AI in a `classifyIntent` double — the real one would go out to the network via the standard registry). Measured sabotage: the shift waiting Jev observing fails the "observing" case (timeout); removing the guard `verdict !== null` fails both cases of R2; compare by intention rather than agent fails 5 cases. The wiring from the handler (`deps.jev` reaches the router): `tests/unit/autonomia-routing-selection.test.ts`. The output is unreadable as a failure, the coverage line and the locks before the choice: **PASS only in unit** (`resolve-turn-agent.test.ts`, `roteador.test.ts`, `autonomia-routing-selection.test.ts` — the last one with measured sabotage: the handler from before fails 5 cases), with no case in `test:db`. Without e2e proof (the CI does not upload the agent-worker) |
| J32.20 | The customer's requests (wave 3, block 3.1): "Recognize request to speak to a person" and "…to stop receiving messages", seen on the screen | with Jev linked when accepting each message, both appear on the card with the "New" stamp, **observing alone** (R7), without "Letting Jev decide"; the message that arrives at WhatsApp only leads to Jev the question that today's rule did NOT accept ("STOP" never leads to stopping receiving; "I want to speak to an attendant" only leads to stopping receiving; "leave me alone", which in turn passes the conversation, leads to none), in a call separate from the weather call, and only where there is an automatic attendant on the air at that number, with no person in charge (the drain gate without the paused ones); the card counts **messages**, not requests (the worker asks before the shift window: two natural sentences in the same burst count two) — "In the last 30 days, Jev noticed 1 message asking to speak to a person in which today's rule did not recognize the request.", and with zero "...has not yet noticed any message..." —, with the link to the conversation, and the conversation continues without passage, silence or blocking; in a company without an automatic attendant on the air at any number (or with service on an outside system), both say "It doesn't work" with the reason; in Executions the call is called "Understand customer requests" and the reason is a question ("…if this message brings a request that today's rule did not see") | **PASS on screen** on first run (orchestrator, HEAD 2c0181eff, fresh bench: `jev-decisoes-rapidas jev-roteador jev-pedidos`, 3 passed); the new steps of fix 3 (the phrase per message, the zero, the warning to stop receiving) **written, not executed** — `tests/e2e/jev-pedidos.spec.ts`, in `SPECS_PARTE_5`, against the double with `DUBLE_JEV_RESPOSTAS` and `DUBLE_JEV_RESPOSTAS_POR_TRECHO`. **PASS in unit/jsdom**: `lib/ai/decisao/pedidos.test.ts` (cascade with truth rule, denominator, cut per order (person 0.9, stop 0.8), recording without text), `tests/unit/clima-da-conversa-no-worker.test.ts` (the worker: own call, shift facts, weather intact), `lib/ai/decisao/ponto.test.ts` (the key only comes out with ALL call tasks running), `CartaoDoJev.test.tsx` (none/one/several messages, "Does not run" without attendant, the phrase from before call by combination) and `app/api/v1/ai/jev/route.test.ts` (the reason `sem_atendente`). **`test:db`**: `tests/invariants/jev-pergunta-so-com-quem-nao-esta-pausado.test.ts` (the agent paused by the screen — the version is still published — does not count as the person who answers), `tests/invariants/jev-regra-da-rajada-le-o-que-o-turno-le.test.ts` (the rule looks at the unanswered messages that the shift reads, the burst included) and `tests/invariants/jev-nao-roda-sem-atendente.test.ts` (the "Does not run" on the card is exactly "no number responds yes to the worker's gate") |
| J32.21 | "Warn the team" (wave 3, block 3.2): the `decidindo` of the cascading tasks, seen on the screen | on the card, the order task offers **"Let the team know"** (never "Let Jev decide"); the dialogue says the effect before it is valid ("open a notice in the Central... never spend the conversation alone" / "...never block anyone"); deciding, the seal is "Notify the team" and "Return to just observing" undo; a new customer's natural phrase opens **ONE** notice in Central (`jev_pedido_de_humano`, `warn`, title and body in the organization's language, **without the customer's phrase**) with "Open the conversation" → `/app/inbox/<id>`; the conversation continues without owner, without silence and the contact without blocking, in the same state as the conversation only observed; after the click, the CARD continues "observing" (warning is not deciding); that of talking to a person closes when the conversation remains with a person in any way (assumed or past) or is closed; the one to stop receiving — which asks the team to take over AND ask for "STOP" — DOES NOT close when taking over: only with the contact blocked, the conversation closed or "Mark resolved"; the warning to stop receiving appears in the Center with the instruction ("…ask him to respond STOP…", "Jev never blocks anyone.") | **PASS on screen** on first run (orchestrator, HEAD 2c0181eff) for the talk to a person prompt; that of stopping receiving on the screen **written, not executed** (the new steps at `tests/e2e/jev-pedidos.spec.ts`, at `SPECS_PARTE_5`). **PASS in unit/jsdom**: `lib/ai/decisao/pedidos.test.ts` (one warning per conversation and request, language, cut, R3 for the operations that run, Central refusing), `tests/unit/clima-da-conversa-no-worker.test.ts` (for the worker, pt-BR and es), `CartaoDoJev.test.tsx`, `app/api/v1/ai/jev/route.test.ts`, `lib/ai/inbox-destino.test.ts`. **`test:db`**: `tests/invariants/jev-aviso-na-central.test.ts` (CHECK accepts both types; assume closes only the one to talk to a person and the one to stop receiving remains; close closes; only the warning of the right conversation; `ai_handling` does not close), `tests/invariants/jev-aviso-fecha-sozinho-e-e-unico.test.ts` (the change of shift, the weather and the manual pause closes the one of the person; blocking the contact closes the one to stop receiving; one warning per conversation and requested by the single index, with migration deduplication), `tests/invariants/jev-parar-de-receber-sobrevive-a-assumir.test.ts` (assume for `fn_conversation_assign` and the passage closes only the person; close closes both) and `tests/invariants/jev-pergunta-so-onde-o-dreno-atende.test.ts` (the worker and the drain respond the same about who answers; the words of passage of who can answer) |
| J32.22 | The sixth task: "Read the response to the follow-up" (wave 4.1), seen on the screen | with Jev linked when accepting each message, it appears on the card with the "New" stamp, **observing alone** (R7) and **without "Let Jev decide"**: the line says, in a layman's phrase, why it only observes in this version (the output moves the customer in the flow, and first the agreement with real answers is measured); the phrase "New" does not promise the button; the agreement is "…put the client's response in the same output stream in X of Y messages." (the same unit as "There are no measured messages yet"); with just her comparing, the phrase on the card (before and after calling) doesn't talk about letting Jev decide; in a company without follow-up PUBLISHED with the "Classify (IA)" step with two outputs or more AND without registration running in a version with it (deactivating follow-up does not end registrations, and the engine continues sending responses to Jev), "Does not run" with the reason and the link for Follow-ups, before and after calling; a one-way step does not go to Jev (correct agreement by construction); and out of the "Used in" key; the route refuses `decidindo` in it (422 `jev_tarefa_so_observa`, with the same phrase, in the language of the person asking) and an `decidindo` recorded by another version is worth noting; the "Read response to follow-up" point card says that Jev observes and the model decides; in Executions the call has the name of the point and the origin of observation | **PASS on screen** (26/09): `jev-followup.spec.ts` green against `pnpm e2e:build` on a fresh bench, alongside Jev and follow-up specs (`21 passed`); and **field test with real keys** (fresh installation, OpenAI and TypeSafe): Marina replied "It's not possible now, I'm traveling. Can you call me next week?" to a follow-up published by the builder API, the usual AI (gpt-5.6-terra, 1097 ms) and Jev (0.99, 335 ms) chose "asked to speak later", the flow followed the usual AI output, and the card showed "in 1 of 1 messages". The sending of the action was completed by the `complete-turn` seam (the bench does not have WAHA); From then on, everything ran along the production path. Unit/jsdom: `CartaoDoJev.test.tsx`, `route.test.ts`, `tarefas.test.ts`, `credenciais-aviso-so-decisao.test.tsx`. |
| J32.23 | The Jev in the "Classify (IA)" step of the follow-up | with the client's response to sending the flow and the task running: Jev receives ONLY what the client entered (passed by `scrubMessage`; without the history or previous message), in a call of its own, with the step outputs as options — without "none" — and the step tip in the instruction; **the flow ALWAYS follows the usual AI output**, even with Jev disagreeing, and no one waits for it; the pair (his output × her output) goes to `jev_observacoes` tied to `job_id` and the REAL `message_id` of the response (found by conversation, text and second), with the cost in `llm_calls` (`followup_classify`, `jev_observacao`) in the same command, without text from the client; the retry of the same job does not count double (the first response from Jev remains; the cost of the second is included); the usual AI that fails leaves the pair without it, and the retry completes it; task paused or Jev off ⇒ nothing comes out; no response (`awaiting_reply`) or transcribed audio response ⇒ Jev is not asked | **PASS** on `test:db` through the production path (`tests/invariants/jev-followup-no-turno.test.ts`, 10 cases: engine tick, `job_queue`, `claimJobs` and the real handler `createFollowupTurnHandler` with the bridge, Postgres real, the usual AI in the registry stunt and the Jev in a `fetch` stunt; plus the FK that the card embed names). Measured sabotage: without `scrubMessage` fails (a) and unitary; asking with the task turned off fails both (d); the output of Jev moving the flow fails (a)+(b) (`e_nao` in place of `e_quer`); record without `message_id` fails (c) (two observations); writing to `conversations` in the module fails fence R3. **PASS in unit**: `lib/ai/decisao/followup.test.ts` (the question, the supplier contract, reading the answer, writing) and `tests/unit/followup-classificar-sem-resposta.test.ts`. Without e2e proof (the CI does not upload the agent-worker) |

| J32.24 | Jev routes alone, with the usual AI in reserve (PR #2061, @vitorlacerdadigital) | Providers maintain the comparison and offer the on-demand mode **only where the company has the usual AI** (maintainer's decision B, doc 89): without it the option does not turn on, the card says why, the `PATCH` refuses with `jev_sem_ia_de_sempre` and the shift compares (R2); the editor saves window 0–16 of the usual AI (new default 8, legacy 4), and Jev continues receiving only the current message (his history waits for TypeSafe, DEC-012); Testing classification dispenses with the usual AI when Jev has reliable intent; Executions › Routing shows decisions, known cost, human review, and conversation access. | Unit/API and Postgres real (`tests/invariants/jev-roteador-no-turno.test.ts`): shift on demand with and without reservation, and without the usual AI the mode does not turn on. Screen: `tests/e2e/jev-roteador.spec.ts` covers configuration, independent preview, and persisted review with synthetic data. It does not measure savings or actual supplier accuracy. |

**Findings from field execution (2026-09-24), all fixed before PR:** CI spec
reloaded the page with the POST of the key in flight and the save died (status `-1` in the trace);
warning of Central closed without `resolved_at`; "Used in" disappeared after editing the key; "Name"
mandatory barred those who only pasted the key; ⌘K with the description of the selected result in
**1.20:1** contrast and cutting the word "Jev"; card squeezed and cost off the edge a
375px; warning "main AI is missing" inside the card with Jev working; no number of
VALUE on the card (entered "Perceived irritated customers"); "Close" in English in the dialogues.
Evidence (numbered captures, masked key) on the local session bench.

"WRITTEN, NOT EXECUTED" means exactly that: the spec exists and passes through fences
static (`e2e-cobertura-completa` and its sisters), but no one ran it against an app
built yet. This line changes when the first round of part 5 measures.

### Integration findings (each with its own commit)

1. **The secret writer never deleted any key** (`de7236805`). The standard of
   `redigirMensagemDoProvedor` had a byte of backspace where `\b` should have been, since
   2026-08-08: `sk-…`, `AIza…` and `Bearer …` reached the Executions screen in one piece.
   Appeared when writing the Jev key case.
2. **The atmosphere of the conversation didn't measure up with the key glued to the screen** (`3c3d4ccf5`). One
   gate only looked at `.env` variables; who skipped the key at `install.sh` and the
   He registered and was then left without access due to irritation, without any warning.
3. **Registering the Jev key already sent messages out** (`87332b348`), before
   for someone to call or accept. The guard went where every call goes.
4. **`scrubMessage` didn't erase the phone as it is written in Brazil** (`625f895a6`):
   `(11) 98765-4321` passed in full — for Sentry and for Jev's acceptance phrase,
   which promised the opposite.
5. **The warning "your main AI key is missing" was false** when the key was in the
   `.env` (`65b8078c6`).
6. **The `?provider=` Executions** filter was asserted in the route header and not
   existed (`4a38195fc`).

### Field test findings (2026-09-23, installation reset, real key Jev)

Directed by the screen as a layman; captures outside the repo (coordinator's bench). The
fixes are in this branch's own commits — search for the words below in
`git log main..HEAD`.

1. **The spec aborted the key registration** — the page reloaded immediately afterwards
   "Save and validate", and `POST` left with status -1. Now wait for the answer and the
   card change alone.
2. **Notice of Jev closed without `resolved_at`**, outside the Central convention.
3. **"Used in" disappeared after changing the key** until recharged: it came from a photo
   taken on the server with the new key still being tested. Today he leaves the list alive.
4. **The mandatory "Name" prevented those who only pasted the key.** Optional; empty becomes
   provider name.
5. **⌘K unreadable in highlighted item** (gray on green, 1.20:1) and description of
   Providers cut off before the "Jev". The "X" in the dialogues announced "Close".
6. **Card**: "main AI missing" warning repeated with Jev working, nothing
   saying that the key was checked, without a value number ("Irritated customers
   perceived"), a reserve zero that never changes without AI always, header and
   numbers squeezed to 375 px, link with 20 px target.
7. **Executions did not say whether Jev decided or observed**, and the reason for passing the
   Inbox only attributed it to Jev in the summary, not in the highlighted sentence.

## J4 — CRM and Pipelines `[P1]`

| # | Case | Expectation |
|---|------|-------------|
| J4.1 | Default pipeline exists for new org | Kanban opens with 8 columns |
| J4.2 | Create manual lead via dialog | card appears in the right column |
| J4.3 | Drag-and-drop between columns | position persists after reload |
| J4.4 | Gain lead (move to "Paid") | status won + `closed_at` |
| J4.5 | Losing leads requires a reason | no reason → clear validation |
| J4.6 | Filter by owner | coherent leads with filter |
| J4.7 | Bulk: move/tag 2+ leads | works; automations trigger per lead |
| J4.8 | Contact timeline shows lead activities | merge correct contact+leads |
| J4.9 | Customized vocabulary (Order/Paid/Canceled) | UI reflects throughout the kanban |
| J4.10 | Edit pipeline config as agent | 403 friendly |
| J4.11 | Evolution Dashboard → pipeline Gap CTA | leads to Settings › Funnels, not board (run 2026-07-27, manager) |
| J4.12 | Map agent step → step and save | persists on reload and `crm_stages.agent_stage_hint` (run 2026-07-27) |
| J4.13 | Step already used by another step | disappears from the other lists; returns to undo (run 2026-07-27) |
| J4.14 | «Gain»/«Lost» in a pipeline without closing stage | explains why, doesn't show empty list (run 2026-07-27) |
| J4.15 | List of user funnels in TWO organizations | only shows the active org — never homonymous funnels from another (run 2026-08-03; **fault found and fixed**) |
| J4.16 | Create pipeline through the Kanban screen | is born with New · In progress · Gained · Lost, and the table opens with the 4 columns (executed 2026-08-03) |
| J4.17 | Rename, reorder (↑↓) and choose pattern | persists; the previous pattern is released before the new one (run 2026-08-03) |
| J4.18 | Archive the DEFAULT pipeline | refusal explained: "mark ANOTHER pipeline as default before" (run 2026-08-03) |
| J4.19 | Archive LAST active pipeline | refusal explained: without pipeline there is no frame (executed 2026-08-03) |
| J4.20 | Archive pipeline that is form/automation target | refuse NAMING the source or rule (covered by unit; `webhook_sources` cascades) |
| J4.21 | List of funnels like `agent` | sees the list and opens the board, without any writing control (executed 2026-08-03) |
| J4.22 | **Message from unknown contact arrives via WAHA** webhook | card is born in the input pipeline (`is_default`), in the first open stage, with the NAME of the person who wrote it — never `@c.us`/`@lid` (executed 2026-08-06 · `conversa-vira-lead.spec.ts`) |
| J4.23 | Newborn Card Timeline | says **"Entered the pipeline"**, with the channel in the reason ("first message received on WhatsApp" / "on Instagram") — until 2026-10-03 it said "Entered via WhatsApp" for any channel — card that appears without explanation destroys confidence in automation (executed 2026-08-06) |
| J4.24 | Second message from the SAME contact | **doesn't** open a second card: a lead on demand, not one per message (executed 2026-08-06) |
| J4.31 | **Mark which funnels the assistant can touch** | appears CLOSED (the screen explains: "talk normally, but don't touch on business"); the marking survives when saving AND RELOADing — the defect of the field that "unselects itself" (`escopo-de-funil-do-agente.spec.ts`, 2026-08-07) |
| J4.32 | pipeline marked that the assistant does not know how to navigate | the translation gap appears NEXT to the marking, and only in the marked pipeline — outside the scope it costs nothing |
| J4.33 | INPUT pipeline not marked | warns that new conversations become business there and will accumulate without the assistant being able to organize them |
| J4.34 | Assistant tries to move hopper card that isn't his | does not move, and opens OWN notice in the Central ("I wanted to organize a business from a pipeline that is not his") — not the failure notice, because nothing failed |
| J4.35 | A person undoes an assistant's move | becomes an activity on the timeline with the step that the AI chose; aggregated by stage answers "where he makes the most mistakes" |
| J4.28 | **The AI listens to information in the conversation and proposes it** | the pending issue appears in the contact record WITH the excerpt that the person wrote; nothing is recorded until someone decides (`confirmar-dado-do-contato.spec.ts`, executed 2026-08-07) |
| J4.29 | Confirm the suggestion | the data enters the form, survives the reload, and the pending issue disappears — there is no button left for what has already been decided |
| J4.30 | Discard the suggestion | disappears from the screen **without recording**; the refusal is audited, because "I saw it and decided not to record" is a sign of where the AI is going wrong |
| J4.26 | **Save a contact's email from the screen** | is saved, appears on the record and survives the reload. It was **500** until 2026-08-06: the handler wrote to `email_normalized`, GENERATED column, and Postgres aborted the entire UPDATE (`contato-salva-email.spec.ts`) |
| J4.27 | Anonymize a contact (LGPD) | same cause as J4.26 on route `/api/v1/lgpd/anonymize` — **anonymization did not happen**. Fixed; saved by the invariant of generated columns, still **no screen proof** |
| J4.25 | ⚠️ The entry pipeline of a new org is **e-commerce** | `fn_seed_default_pipeline_for_org` sows "Requests" with *Abandoned cart · Paid · In separation…*. In a clinic or real estate agency, the lead is born in **"Abandoned cart"**. Found on 2026-08-06 when proving J4.22; repair is a product decision (spec 17 step 4) |
| J4.36 | **Edit pipeline fields via the conversation bar** | only customized ones (`settings.fields`) appear as inputs; title/value remain in the dossier. Save writes `custom_fields` to the same PATCH as the board and the relay section · `tests/unit/inbox-campos-lead.test.tsx` |
| J4.37 | **Marking as lost offers the reasons for the FUNIL** (#918) | the window lists `settings.lost_reasons` of the card's pipeline, rejects in "Other" the text that the trigger would deny (22023) and says where to register a new reason; confirm writes the reason with the operator text · `tests/e2e/motivos-de-perda-do-funil.spec.ts` (SPECS_PARTE_1) + `tests/unit/kanban-motivos-de-perda-do-funil.test.tsx` (9 cases). Evidence: `evidence/motivos-de-perda-do-funil/` |
| J4.40 | ✅ **"Extra loss reasons" for the ORGANIZATION has left the screen** | The field recorded `organizations.settings.lost_reasons_extra`, which no one read: `fn_validate_lost_reason_required` accepts canonical ∪ `crm_pipelines.settings.lost_reasons`, and the lose window reads the pipeline by `useMotivosDePerdaDoFunil`. Of the two outputs that this item recorded — the trigger unite organization ∪ pipeline, or the leave field —, the second was taken: maintaining two almost homonymous fields, one that is valid and one that is not, costs more than the reach per organization delivered, and the reason for loss is pipeline vocabulary (this is what the loss report groups). The data already recorded remains on the line, untouched, and becomes reachable again if the other output is chosen one day |
| J4.39 | **Batch tag offers tags that already exist** (#852, item 3) | The "Tag…" menu lists up to 10 tags for the board's leads and typing filters. ⚠️ Defect found IN SCREENING and measured in jsdom: the Radix menu typeahead stole focus from the field on the first key (typing "goo" left "g" in the field) and Enter applied the MENU tag to all selected · `tests/unit/tag-em-lote-mostra-existentes.test.tsx` (4 cases, one of them at the point of use). **Screen test missing**: open the board with ≥12 different tags, select 2 cards, type a new tag that starts like an existing one and check the entire text in the field |
| J4.38 | **Delete a card from the card menu itself, including on touch** (#910) | the actions button is visible without hover on a touch device (COMPUTED opacity, not the `className` string) and the menu has "Delete", which opens the `AlertDialog` of the destructive doctrine · `tests/e2e/lote-no-quadro-do-funil.spec.ts` (touch block) + `tests/unit/kanban-card-excluir.test.tsx` (5 cases). Evidence: `evidence/excluir-card-no-toque/` |
| J4.42 | **The archived pipeline has a back door** (#979) | The "Archived Funnels (N)" drawer appears CLOSED on the Funnels screen, opens with a click, and from there the pipeline returns to the live list (surviving the reload) or is deleted once and for all with the confirmation panel. The two assertions that prevent regression: the archived **does not** appear in the work list **nor in the import destination selector** (the leak that the PRs #941/#944 took from other screens), and whoever is `agent` does not see the drawer or the name of the archived pipeline. `tests/e2e/funil-arquivado-volta-pela-tela.spec.ts` (SPECS_PARTE_4) + `tests/unit/funil-arquivado-caminho-de-volta.test.ts` (4 cases, the route rule). The spec records measurements (`getBoundingClientRect`) and captures at `.superpowers/evidence/funil-arquivado-volta/`. ⚠️ **WRITTEN IN THIS DELIVERY AND NOT YET EXECUTED** — no job has invoked it so far, and local greenery doesn’t exist either; The first round of `e2e` decides. If she fails due to the environment, her place is `FORA_DO_CI` WITH the reason measured, never a preventive exclusion |
| J4.41 | **Drag the same card twice in a row** (#916, PR #919) | the second drag, done right after the first and with the frame refetch held (the slow network of a distant VPS), responds `200` and the card reaches the third stage, without the warning "modified by another user" and without reloading the page; the bank holds the final stage. `tests/e2e/kanban-owner-filter.spec.ts`, own hopper, dragging by `@hello-pangea/dnd` keyboard (executed 2026-09-16, `baseline.sql` cool environment). Evidence: `evidence/drag-two-times/01-depois-do-primeiro.png` (the card in the second stage, after the first drag) and `evidence/drag-two-times/02-depois-do-segundo.png` (in the third, after the second) |
| J4.43 | **Move steps through the card menu, on your cell phone** ("Move to…") | the spec snakes, at 390px: the "⋯" button hits 21px from the center (44px area, for `elementFromPoint`), each menu step is ≥44px, the card enters at the END of the entire step and the loss step opens the reason window before any `POST /move`; dragging to loss also opens the window, and the reopened business does not reuse the reason for the previous loss. Spec: `tests/e2e/qa-l12-funil.spec.ts` (touch block and #935 path 2), unit `tests/unit/mover-etapa-pelo-menu.test.tsx` |

## J5 — Team: invitations and attendant performance `[P0]` (invitation) / `[P1]` (routine)

| # | Case | Expectation |
|---|------|-------------|
| J5.1 | Admin invites attendant via UI (without Resend) | UI tells the truth + accept_url copiable |
| J5.2 | Guest opens link, creates session, accepts | become an agent member, go to inbox |
| J5.3 | Attendant sees ONLY the queue + your conversations | RLS scope in practice; media reading is also exercised via the real route at `tests/e2e/inbox-scope.spec.ts`, with synthetic resources. **Execution confirmed:** [CI 2026-10-26, part 1](https://github.com/melgarafael/DeskcommCRM/actions/runs/40415056701/job/121895249691), media case in 5.5s, no repeat. The route test with Storage stunt is at `tests/unit/midia-da-mensagem-isolamento.test.ts` |
| J5.4 | Attendant makes a claim during a conversation in the queue | claim ok; 2nd attendant taking friendly 409 |
| J5.5 | Transfer conversation to colleague | immediate, unread counter resets for new owner |
| J5.6 | Attendant tries to see billing/api-tokens | 403 friendly page |
| J5.7 | Revoke attendant | instantly loses access (next navigation) |
| J5.8 | Revoke last admin | blocked with explanation |
| J5.9 | Expired/tampered invite link | clear screen, no stack |
| J5.10 `[P0]` | Pending invitation appears in the **Members** tab | "Invitations" section lists email, role, interface, status (Pending/Accepted/Expired/Revoked), sending and expiration date, who invited · previously only existed in an ephemeral list within the "Invite members" modal · `lib/team/convite-status.test.ts` + `tests/e2e/invite-lifecycle.spec.ts` cases 13–16 |
| J5.11 `[P0]` | Invitation email **did not go out** (VPS without Resend) | the line shows "Not sent" + **Copy link** button right there (uses `team_invites.email_dispatched`, previously only readable on `api_audit_log`) — the admin doesn't think it sent |
| J5.12 | Admin **revokes** a pending invite | `POST /api/v1/team/invites/[id]/revoke` marks `revoked_at`; the acceptor starts to reject the token even within the validity period; audit `member.invite_revoked` |
| J5.13 | Admin **resends** an invite | `POST /api/v1/team/invites/[id]/resend` re-sign the same `invite_id`, renew 24 hours, audit `member.invited`; re-invite the same pending email via the invite screen RENEW the row (unique partial index) |
| J5.14 | Manager sees the list, but not the actions | reading is `team_invites_select` (manager+); resend/revoke are admin-only (403) |

### J5.15 `[P0]` — SMTP invitation on Docker with short hostname

Failure observed in release 1.48.0: SMTP connection and authentication passed, but six
invitations accepted by the server were classified as `filtered` by the router
HostGator `fightspamHG`. Nodemailer, without explicit `name` and with hostname Docker
short, used EHLO `[127.0.0.1]`. `email_dispatched=true` attests SMTP acceptance,
does not deliver to inbox.

Correction: `lib/email/smtp.ts` identifies sending and verification with the hostname of
`env.NEXT_PUBLIC_APP_URL`, already configured by the installer. The option is read from
runtime validated environment; does not require a new field or compose adjustment.
`tests/unit/smtp-identifica-a-instalacao.test.ts` uses real Nodemailer and receiver
Local TCP: measures EHLO, message sending, check without sending, URL with port/path,
literals IPv4/IPv6, local fallback, cache and no configuration.

**External evidence on 09/25/2026:** controlled test with FQDN received `success` in
provider tracking and confirmation of receipt by the recipient. After the
hostname equivalent workaround in installation container, four invites
resent by the official endpoint had `success` on the gateway. This validates the
mechanism; the code patch of this PR was exercised on the local receiver. **Not measured:**
delivery of these four invitations in the final boxes, all providers and a new
journey Playwright on fresh installation. No real address or token required
to replay the local test.

### J5.16 `[P0]` — Password, invitation and registration link resists Hotmail/Outlook scanner (#2183)

The Outlook/Hotmail link checker opens the email link before the person does and uses up the single-use token: anyone who clicks later receives an "expired link". The link now leads to the **Confirm access** (`/login/continuar`) screen, and only the **Continue** (POST) button spends the token. Prove it on screen, in a production build with `baseline.sql` (contributed by @fabianmartinelli-fm):

- `evidence/2026-10-03-link-survives-verification-bot/01-confirmar-acesso.png` — the screen that the link opens, after the verifier has already followed the link;
- `evidence/2026-10-03-link-survives-verification-bot/02-definir-nova-senha.png` — Continue leads to password definition with the token still valid;
- `evidence/2026-10-03-link-survives-verification-bot/03-confirmar-acesso-celular.png` — the same screen on the cell phone.

## J6 — Webhooks: receive, automate, prove `[P0]`

| # | Case | Expectation |
|---|------|-------------|
| J6.1 | Create data source via UI | Public URL + snippets displayed |
| J6.2 | "Send test lead" | success toast + lead visible in Kanban + feed updates |
| J6.3 | real external POST ("Zapier" curl) | lead enters; feed shows receipt; idempotence by external_id |
| J6.4 | HMAC: source with secret + wrong signature | 401; Invalid tag feed |
| J6.17 | **`[P0]` Turn on the font's signature on the screen, and it's really valid** | whoever administers generates the secret in Automations › Receive data, sees the value ONCE and copies it. With the value read from the screen itself: without secret → 200 (control), with secret and unsigned → 401, signature of another secret → 401, signed → 200. Reopening shows the state and no value; remove returns 200 · `tests/e2e/fonte-de-captacao-assina-os-envios.spec.ts` (SPECS_PARTE_6) + `tests/unit/fonte-de-webhook-assinatura-hmac.test.tsx` (12 cases). Evidence: `evidence/lead-capture-source-signature/1-assinatura-desligada.png`, `evidence/lead-capture-source-signature/2-segredo-uma-vez.png`, `evidence/lead-capture-source-signature/3-reaberto-sem-valor.png`, `evidence/lead-capture-source-signature/4-assinatura-removida.png`. **Finding from the execution itself:** the e2e rig did not write `nuvemshop_oauth_key` to `private.app_secrets` — the key that `install.sh` creates on every VPS —, so "Generate secret" responded 422 `encryption_unavailable` here and would work on the client. The rig measures a product that does not exist; fixed in `scripts/gerar-env-e2e.sh` |
| J6.5 | Create rule: lead with utm instagram → tag | rule is born slowly; activate by switch |
| J6.6 | Drain wheel → rule executes | applied tag; Activity tab shows run Success |
| J6.7 | Action call_webhook → local receiver REAL | payload arrives at the receiver; envelope without org_id/cpf |
| J6.8 | call_webhook with internal URL (SSRF) | blocked with clear error |
| J6.9 | Run failed → Resend button | new run; success after receiver returns |
| J6.10 | Automation WITHOUT cron configured | today: dies in silence — **product bug candidate** |
| J6.11 | **Automation with sending that FAILS** (WhatsApp offline) | Activity tab says **Failed**, with the phrase that explains what to check — never "Success". Report found on 2026-08-24: it said Success with the message at `failed` (`automacao-diz-a-verdade.spec.ts`) |
| J6.12 | Automation delayed by number submission window | Activity tab shows **Waiting for time** with the time of the new attempt — before it didn't record any lines and the screen was blank |
| J6.13 | Completed form enter | **Leads received** tab shows the line with who/contact/source/when/origin; the panel brings ALL fields, IP, page and UTM (`historico-de-captacao.spec.ts`) |
| J6.14 | **Form with fields that the mapping does not recognize** | the capture appears as **Did not enter**, with the reason in Portuguese and the fields raw — before the site received 400 and there was no trace left on the screen |
| J6.15 | `viewer` tries to open the history | redirected; `webhook_lead_captures` RLS requires `manager` (form is PII) |
| J6.16 | Action **"Message written by AI"** in THEN | asks for published agent + number + the context of what to do with the data; the agent knows it is a post-form approach |
| J6.17 | **Elementor Pro Form** ("Webhook" action, `fields[id][value]`) | the lead ENTERS with name, telephone number and email — previously the webhook responded with 400 "No mappable fields" and no lead was born (found on 2026-09-30, with actual sending). **Green Unit** (`lib/webhooks/elementor.test.ts`, with sabotage); **NOT proven by the screen or the bank route** — without Docker in the session you wrote |
| J6.18 | **JetFormBuilder**, REAL submission (published page) | the lead enters without `__refer`/`__form_id`/`__is_ajax` on the card. **Measured in real sending** that name/phone/email were already recognized; internal trash only disappears with change. In the editor's PREVIEW, JetFormBuilder sends only the internal fields and the capture appears "Not entered" — it's his behavior, not a CRM defect |
| J6.19 | Capture panel, field **already registered** in the pipeline | the line shows the hopper label, not the raw key. Unit with RTL (`CapturaDetail.test.tsx`); **real screen NOT executed** |
| J6.20 | Capture panel, **new** field → "Register as lead field" | records what already existed PLUS the field, based on the fresh reading of the pipeline; add the button to name the API would refuse. Unit with RTL; **real screen NOT executed** |
| J6.21 | `{{servico}}` in an automation message | resolves the lead field; `{{nome}}` and the long path remain the same. Unit (`template.test.ts`) |
| J6.22 | Action "Message written by AI" with registered field | the AI receives "Service you need: …" instead of `servico: …`. Unit with stunt bench (`dados-do-formulario.test.ts`) |

## J8 — The customer does not die due to lack of response `[P1]`

Code context: catalog package `reter` (IA 360 · wave 2). Demand cools,
agent marks the return by the capacity that the owner turned on the screen, the human sees it and can
uncheck, and the agent discovers that they unchecked. Spec: `tests/e2e/retorno-anti-morte.spec.ts`
(seed by REAL capacity — `scripts/seed-e2e-retorno.ts`, never INSERT by hand).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J8.1 | Business 5 days without movement with return scheduled by the agent | Radar shows **"In flight"** and "Assistant returns in 2d" — not "critical" | PASS |
| J8.2 | Business timeline after scheduling | entry `Retorno agendado — <motivo>`, with agent named | PASS |
| J8.3 | Follow-up queue shows promise | "Promise" line with status **Scheduled** and Cancel button | PASS |
| J8.4 | Human deselects from line | dialogue tells what happens; status becomes **Cancelled** (not "Completed") | PASS |
| J8.5 | Agent queries returns after cancellation | see `situacao: cancelado` **with the reason** — it's what stops you from rescheduling | PASS |
| J8.6 | Repeat the journey | seed resets the return; the test runs again without intervention | PASS |

Evidence: `.superpowers/evidence/w2-retorno-{no-radar,na-fila-agendada,dialogo-de-cancelamento,na-fila-cancelada}.png`.

**Sabotage that confirms that the case does not happen by chance:** returning `podeCancelar` to the
state before the wave (non-cancellable promise), J8.4 fails with timeout on click —
1 failed / 1 passed. Restored, 2 passed.
## J8 — Pass the service to one person, and receive it back `[P1]`

Code context: the agent opens a ticket (`agent_cases`) when he encounters a
blocking; the passage itself (`performHumanHandoff` / `triggerHandoff`) connects **three**
locks — `contacts.force_human`, `conversations.bot_silenced_until` and
`assignee_kind='user'`. The return is `POST /conversations/[id]/reactivate-bot`, today
behind the "Return to automatic" button in the conversation header.

Spec: `tests/e2e/escalacao-ciclo.spec.ts`. Seed: `scripts/seed-e2e-escalacao.ts`
(calls the REAL functions `openCase` and `performHumanHandoff` — a seed that would call
locks with `UPDATE` itself would prove the test against a copy of the rule).
Evidence: `.superpowers/evidence/ia-360-w3/`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J8.1 | The ticket opened by the agent appears in `/app/ai/cases` | line in queue with title and lock | PASS |
| J8.2 | The person chooses "I'm done" and writes what they agreed | the call closes (`resolved`) and the text is recorded | PASS |
| J8.3 | The conversation SAYS that the automatic is paused | warning visible in the header — conversation with the silent robot cannot have the appearance of a normal conversation | FAIL(BUG-04) → PASS |
| J8.4 | There is a way back through the screen | "Return to automatic" button | FAIL(BUG-04) → PASS |
| J8.5 | Returning releases the **three** latches | `force_human=false`, null silence, null owner, `assignee_kind='ai'` | FAIL(BUG-01) → PASS |
| J8.6 | The return appears on the business timeline | "Returned to automatic attendance" activity | FAIL(BUG-02) → PASS |
| J8.7 | The **going** appears on the timeline | activity "It became human" also via the harness/cases | FAIL(BUG-05) → PASS |
| J8.8 | The agent resumes **knowing** what the person did | the opening of the shift (`ritualBlocks`) mentions her decision, without erasing the previous accumulation | PASS |
| J8.9 | Escalated conversation status in Portuguese | the header showed `pending` raw | FAIL → PASS |
| J8.10 | **The customer is WARNED before the AI leaves the field** | message to the lead saying that someone will take over, BEFORE the silence | FAIL(BUG-06) → PASS |
| J8.11 | The notice respects the reason | whoever asked to STOP receives confirmation of the stop, not an offer from an attendant | FAIL(BUG-06) → PASS |
| J8.12 | Notice respects the real team | account without anyone configured does not receive contact promises | FAIL(BUG-06) → PASS |
| J8.13 | Going through SENTIMENTO opens an item in Central | `triggerHandoff` didn't open any — client with no response AND team with no signal | FAIL(BUG-07) → PASS |

Bugs for this journey are detailed in `HANDOFF-ia-360.md` (BUG-01 to BUG-05) and in
`HANDOFF-handoff-avisa-o-lead.md` (BUG-06, BUG-07).

### BUG-06 — the transition to human was MUTE (2026-08-26)

Found by the product owner, in two real conversations at the same time, and the measurement
on the production bench it showed that **there are two engines, not one**:

```
status  | bot_silenced_until | last_handoff_reason | force_human
open    | infinity           | requested_human     | t     <- performHumanHandoff (motor, pg)
pending | infinity           | low_sentiment       | f     <- triggerHandoff (CRM, supabase-js)
```

The worst case was not the explicit request: it was the feeling. At 14:50:32 the agent
ASKED for the customer's email; at 14:51:01 the sentiment worker fired the
handoff; at 14:51:27 the email arrived and the shift was skipped. He responded one
question from the AI itself into the void.

**The order is mandatory:** `performHumanHandoff` writes `force_human`, and gate 1
of the sending chain the relay with each attempt — warning later is warning no one.
Proven by sabotage at `evidence/handoff-advance-notice/sabotagem-ordem-invertida.txt`.

Guardas: `tests/invariants/handoff-avisa-o-lead.test.ts` (turno real contra
Postgres do baseline), `tests/unit/handoff-avisa-o-lead.test.ts` (varredura AST
of the two engines), `tests/unit/aviso-ao-lead.test.ts` (the text) and
`tests/unit/aviso-so-quando-a-ia-falou.test.ts` (the two guards on the CRM side:
without prior speech by the AI in the conversation, the warning does not come out — in a real installation, the
feeling triggered the passage in an organization without a published agent and the client
received "I've already activated the team" out of nowhere; the exception is the ticket requested by an agent
external via MCP, whose lines are recorded as `system` —, and at most one warning
per conversation every 24 hours, counted at the bank, not counting notice `failed`).

---

## J11 — Knowing who is in charge of the conversation `[P0]`

**Because P0:** is the reading that the attendant does BEFORE any action, throughout
conversation that opens. J5.5 covers transfer and J8 covers AI↔human passage; none
of both covered *read the status* — and that was exactly when the product owner
reported the four confusions.

**The cause was not screen.** Measured on HEAD 927dfa51: `lib/agent-engine/` never
reads `assignee_kind` nor `assigned_to_user_id` (`grep -rn` → rc=1) and
`fn_conversation_assign` never touched `bot_silenced_until`. An attendant would click
"Take over" and the automatic service continued to respond to the SAME customer — he
It was only silent for 5 sliding minutes when the person SENT (`extendBotSilence`).
No "you're in charge" stamp could be true as long as that was true.

Spec: `tests/e2e/inbox-quem-manda.spec.ts` (own seed, new conversation every
execution). Evidence: `.superpowers/evidence/inbox-quem-manda/`.
Rule on screen: `lib/inbox/comando-da-conversa.ts` (+ 17 unit cases).
Rule on the bench: `tests/invariants/comando-cala-o-automatico.test.ts` (6 cases).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J11.1 | Normal conversation says who's boss | command seal shows automatic — not the same face as a conversation left in the queue | PASS |
| J11.2 | Taking over changes the seal to PESSOA, with name | `OwnerBadge` with the attendant's initials and name | PASS |
| J11.3 | Take over for real automatic | `bot_silenced_until='infinity'` on the bench — the screen changing color does not prove that the engine has stopped | PASS |
| J11.4 | The seal says WHY, not just that it is paused | "someone took over" / "paused for this client" / "back in a moment" ask for different actions and had the same phrase | PASS |
| J11.5 | Is there a way to TURN OFF the screen | "Pause automatic" button — previously there was only one to turn on | PASS |
| J11.6 | The return exists and clears the silence | "Return to automatic" → `bot_silenced_until` null | PASS |
| J11.7 | The command exchange appears in the timeline | "Took over the conversation" with the NAME of whoever acted, not "You/team" | PASS |
| J11.8 | The caster DOES NOT shut off the automatic | `reason='routing'` don't touch the silence — otherwise an org in round_robin loses its entire AI | PASS (invariant) |
| J11.9 | Close returns the command | the silence is cleared when closing, otherwise it leaks into the next episode (the intake reuses the SAME conversation line) | PASS (invariant) |

| J11.10 | The conversation that the automatic ESCALATED appears in the Queue | `status='pending'` without an owner enters the tab and is counted by the badge | FAIL → PASS |
| J11.11 | Queue number is the SAME for customer and staff | `getQueuePosition` (the "you are the 5th" that the customer hears) and `getQueuePositions` (the "3rd" on the screen) count the same states | FAIL → PASS |

**The discovery this journey opened up, and how it grew.** The first round
registered here "the escalated conversation does not appear in any tab" as pending
Own PR. When measuring, the defect was larger and cheaper: the definition of "is in
queue" was copied in SIX places that **did not agree with each other** — the trigger
bank routing and the function that responds to the customer counted `open+pending`;
the tab, the badge, the manager panel and the position shown on the screen only counted
`open`. Hence the two consequences: the conversation that needs the most from a person was the
only invisible, and the queue number promised to the customer by WhatsApp did not match
with what the team saw.

Conserto: `CONVERSATION_QUEUE_STATUSES` (one definition, four consumers) +
separation between READING vocabulary (7 values, from the bank) and WRITING vocabulary
(5 — the engine writes `pending`, and a REST client cannot fake a
escalation). Guarded by `tests/unit/fila-tem-uma-definicao-so.test.ts`, who sweeps
the source of the four sites and compares the SET of the trigger with that of the constant.

---

## J31 — The clinic leaves scratch in follow-up without drawing a graph `[P0]`

Code context: the follow-up engine has been intact since 0054, and even then
a new installation has NO flow at all — having the first required opening the
builder and draw node, branch and deadline for free, in addition to writing the texts. It is
first impression (`[P0]`) for this reason: the empty screen promises "without depending on
someone remember to send a message" and doesn't deliver anything. `lib/followup/modelos/`
brings the four clinical days (consultation, examination, surgery, absence) and the
gallery installs one of them as a DRAFT, with the trigger already armed.

Spec: `tests/e2e/followup-modelos-de-clinica.spec.ts` — directs the screen; the graph
that appears in the constructor is that of the catalogue, recorded by the actual route
(`POST /api/v1/ai/followup-flows/from-model`), without `INSERT` at hand.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J31.1 | Empty Follow-ups screen | "Start from a template" appears BEFORE "New flow" | **NOT MEASURED ON SCREEN** — the e2e environment (stack Supabase local + credentials seed) was not raised in this session; covered by unit + route |
| J31.2 | Open the gallery | the 4 days, each with number of messages, horizon and what triggers | **NOT MEASURED ON SCREEN** |
| J31.3 | Install the missing model | creates the flow and opens the constructor with the drawn graph | **NOT MEASURED ON SCREEN** |
| J31.4 | The newly installed flow in the list | "Draft" badge — installation does not send a message to any patient | **NOT MEASURED ON SCREEN**; guaranteed by `from-model/route.test.ts` ("DRAFT is born") |
| J31.5 | Step model without chosen step | "Install" button stuck; the route refuses with `trigger_stage_missing` | **UNIT/ROUTE PASS**, screen **NOT MEASURE** |
| J31.6 | Install the same model twice | "Already installed" seal; route responds 409 naming existing flow | **UNIT/ROUTE PASS**, screen **NOT MEASURE** |
| J31.7 | Viewer on screen | can't see the gallery (`canWrite`) | **NOT MEASURED ON SCREEN** |
| J31.8 | Every model in the catalog is publishable | `validateFlowForPublish` approves all 4 without error | **PASS** — `lib/followup/modelos/modelos.test.ts` |

⚠️ **What the gallery DOES NOT do, and the screen says:** publish and set up the flow on the agent
they continue to be acts of people. Without a PUBLISHED agent with the pointer in
`followup.flow_pointer_ids`, automatic trigger does not enroll anyone
(`agent-followup-gate.ts`) — live-looking flow. The line is in the footer of the
dialog and is asserted in the spec.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J31.9 | Automatic flow published that no agent arms | the Center opens a notice naming the flow and when it would trigger | **PASS (unit)** — `app/api/v1/cron/followup-sem-agente/route.test.ts`; screen **NOT MEASURE** |
| J31.10 | The same flow after connecting to the agent | the warning is CLOSED by cron itself, without anyone touching it | **PASS (unit)** |
| J31.11 | Agentless manual or webhook flow | no warning — they work without an agent, and the alarm would be false | **PASS (unit)** |
| J31.12 | Cron round that didn't change anything | does not audit (CLAUDE.md §Audit log) | **PASS (unit)** |

---

## J58 — Connect official number with one click, without provider account `[P0]` (2026-10-20)

First impression of anyone purchasing from a reseller: the company does not have — and should not have —
access to the installation's partner provider account. With the key for this account in Dashboard ›
Configuration (`ZERNIO_PLATFORM_API_KEY`), Connections › Partner Provider shows «Connect my
WhatsApp»: provider registration page → returns via another website (Strict cookie does not come,
same-origin bridge) → the screen concludes. Spec: `tests/e2e/numero-oficial-um-clique.spec.ts`,
against an HTTP double of the provider (port 3996) that stores profiles, accounts and signatures. No
CI she declares herself skipped (without a stunt double), like J52.4.

Events from ALL one-click connections arrive via a SINGLE installation webhook
(`/api/v1/webhooks/canal-da-instalacao`), filtered to their profiles: the provider limits the
subscriptions per account. The spec connects the company via the screen with a SECOND company already
connected, and proves routing through the event account.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J58.1 | Installation with the key, company without connection | the one-click button, with the choice “already use the WhatsApp Business app” / “new number”; own key field only on request | **SCREEN PASS (location, 2026-10-21)** — `evidence/official-number-one-click/01-botao-de-um-clique.png` |
| J58.2 | Click, complete with the provider and return | «Connected» with the number; “automatically configured” webhook; the session points to the installation key (no copy of it); A subscription to the provider, at the entrance to the installation, filtered to the profiles of the two companies; the profile ends with the beginning of the organization's ID (and has the facility's brand at the front, when there is its own brand) | **PASS through screen (local, 2026-10-21)** — same spec; the second capture of the spec (the screen already connected) is re-recorded in the next local round |
| J58.3 | Message from each account, signed with the installation webhook secret | falls into HER organization and no other; nobody's account → 200 without recording; wrong secret → 401 | **PASS (local, 2026-10-21)** — same spec; **PASS (unit)** — `app/api/v1/webhooks/canal-da-instalacao/route.test.ts`, `lib/channels/entrada-da-instalacao.test.ts` |
| J58.4 | Delete the connection | disconnects the account number from the installation; the signature is NOT deleted — the filter remains only with the other company, which continues to receive | **PASS (local, 2026-10-21)** — same spec; **PASS (unit)** — `lib/channels/connect-credencial-e-webhook.test.ts` |
| J58.5 | Return forged, expired, from another organization, or account outside the profile | nothing is recorded | **PASS (unit)** — `lib/channels/conexao-um-clique.test.ts`, `tests/unit/parceiro-volta-da-conexao.test.ts` |
| J58.6 | Plan without number vacancy | refusal BEFORE opening the Meta page (the number is not included on the installation invoice for CRM to refuse at the end) | **PASS (unit)** — `lib/channels/conexao-um-clique.test.ts` |
| J58.7 | More than 50 companies connected by one click | the installation webhook is UNfiltered (the provider accepts a maximum of 50 profiles), instead of refusing the new connection; the input discards with 200 the event that is not from an active connection | **PASS (unit)** — `lib/channels/zernio/webhook-da-instalacao.test.ts` |
| J58.8 | The connected number SENDS but does not RECEIVE (the provider's probe shows `inboundWebhookSubscribed: false`) | the status follows `WORKING` (sending is not blocked); the card in Connections changes “Connected” to “Attention” and says “Meta informs you that this number does not receive messages”; the Center opens a critical warning with the name of the connection, in the organization's language, which closes itself when the probe comes back clean | **PASS (unit)** — `tests/unit/numero-de-pe-com-defeito.test.ts`, `tests/unit/vigia-grava-o-defeito-do-numero.test.ts` (the cron route), `components/connections/DefeitoDoNumero.test.tsx`. Probe that does not inform the field (`null`, key missing, body unreadable) does not open or close, defect. **NOT proven by screen** |
| J58.9 | The number with restricted sending by the platform (`messagingRestriction` 131042 payment, 131031 blocked account, 368 policy) | the same “Attention” stamp with the code; the warning tells you why and where to resolve it, and it closes by itself when a message is delivered again | **PASS (unit)** — same files. **NOT proven by screen** |
| J58.10 | The provider asks for calm sending (429 with `Retry-After`, or 131056 with `platformError.code`) | the message from the person or agent does not fail: it remains `queued`, it comes out again IN THE SAME bubble after the requested wait (30 s to 5 min), in the order of the conversation and only once; after 4 attempts, `failed` with the reason. The campaign or automation one follows `failed`, which is what her loop reads | **PASS (unit)** — `tests/unit/envio-desacelerado-sai-de-novo.test.ts`, `tests/unit/envio-desacelerado-nao-e-falha.test.ts`. **NOT proven by screen** |
| J58.11 | New message arriving via webhook (via connection or installation) | the route responds 200 `accepted` without waiting for ingestion (with ingestion taking 2 s, the response comes out in < 500 ms); the message comes in soon after, just once. Without the webhook file saved and marked, 503 + `Retry-After` — never 200 | **PASS (unit)** — `tests/unit/webhook-responde-antes-de-processar.test.ts`, `tests/unit/contrato-do-webhook-zernio.test.ts` |
| J58.12 | The server restarts between 200 and the end of ingestion | cron `webhook-replay` (behind the idle floor, whose signal sees the line accepted) reprocesses the line ONCE, for the same ingestion, without duplication, and resumes the effects of the recorded message that stopped in the middle (no second round or no further reading); bank error leaves the line pending; at the maximum number of attempts or after 6 hours, `dead` and ONE warning in the Central that tells you to check the provider's panel, with the request to leave recorded beforehand; after 6 hours with the message in the CRM and without the dispatch request, the effects run without waking up the AI and the unanswered message warning opens | **PASS (unit)** — `tests/unit/webhook-responde-antes-de-processar.test.ts`, `tests/unit/channel-ingest-zernio.test.ts`, `lib/cron/piso-ocioso.test.ts` |

Not proven by the screen: the real window of Meta (QR of coexistence, number code) — only
with a real number, and it is the manual test that completes this journey.

## J52 — Campaign via official number, with approved model `[P1]` (2026-10-15)

Contexto: issue #1330, slice 4. Official issue only accepts free text within
24 hours after the customer's last message, and the campaign speaks to those who didn't write —
the text campaign on an official number failed with each send. Now, in the number
official, the form offers the approved models of THAT number
(`GET /api/v1/campaigns/modelos`), the map from which each variable comes
(`lib/campanhas/modelo.ts`) and the preview (`components/channels/PreviaDoModelo.tsx`,
the same as in inbox). Migration 0710.

Spec: `tests/e2e/campanha-com-modelo-aprovado.spec.ts`, at `SPECS_PARTE_5`. The
cases 1, 2 and choosing fast shipping run on CI; test shipping and
quick round they need the provider's stunt double (`next start` environment) and skip
without it — the command is in the spec header.

Fast shipping (migration 0711, 2026-10-16): `campaigns.velocidade` (`gradual` |
`rapida`, only with model). In the quick, the cron round sends a burst
(`lib/campanhas/rajada.ts`: 6 starts per second, 4 in flight, up to 38 s per
round) instead of one message per round; the 429 from the provider and the 130429 from the
platform returns the person to the queue instead of skipping it.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J52.1 | Choose an official number in the new campaign | the text field disappears; the number template selector appears, the paused disabled, the header media already with the link saved, «It remains to choose the origin of» until everything has its origin, and the preview with «[First name of the contact]» and the fixed text | **PASS screen** — Evidence: `evidence/campaign-with-approved-template/01-modelo-escolhido-com-previa.png` |
| J52.2 | Tell the public with a contact whose name is only phone | 1 can receive; the other is left out with «There is missing data that the message uses» | **PASS through the screen** — `evidence/campaign-with-approved-template/02-publico-com-quem-fica-de-fora.png` |
| J52.3 | Save and prepare | the campaign records `message_mode = template` and the map; the recipient stores the values in `variables.modelo` and the filled text in `rendered_body` (what the agent reads) | **PASS screen + bank** — `evidence/campaign-with-approved-template/03-detalhe-do-rascunho.png`, `evidence/campaign-with-approved-template/04-lista-preparada.png` |
| J52.4 | Submit test (with provider double) | the provider receives name, language, `templateParams` in contract order and `headerMedia`; the conversation saves the model with the filled text | **PASS screen, location** — `evidence/campaign-with-approved-template/05-teste-enviado.png`; in CI jumps (without stunt double) |
| J52.5 | Platform failed to send | from the person (131050, 131049, 131026) moves on to the next with the reason in a sentence; of the entire shipment (132015, 131048, 131042…) pauses the campaign with the reason | **PASS (unit)** — `lib/channels/erro-da-plataforma.test.ts`; round **NOT MEASURE** across the screen |
| J52.6 | Delivery and reading by direct official | the ack trigger reads `delivered_at`/`read_at` and the recipient becomes delivered/read | **PASS (bank)** — from #2937: `tests/invariants/ack-da-api-oficial-alcanca-o-destinatario.test.ts` |
| J52.7 | Choose “Fast” at the pace of a campaign from the official number (migration 0711) | the campaign that already existed comes «Gradual»; «Quick» writes `velocidade = rapida`, adds the interval field, and the «Start sending» confirmation says «Quick send: everything comes out in about 1 min.» | **PASS screen + bank** (2026-10-16) — `evidence/campaign-with-approved-template/06-envio-rapido-escolhido.png` |
| J52.8 | Quick 3 person campaign, one round of cron (with provider stunt double) | the provider receives the 3 models, each with the person's first name; the 3 recipients are `sent`, the campaign `completed`, and the screen shows «Sent 3» | **SCREEN PASS, location** (2026-10-16) — `evidence/campaign-with-approved-template/07-rapida-lista-inteira-numa-rodada.png`; in CI jumps (without stunt double) |
| J52.9 | Choose “Broadcast” in a campaign from the official number whose provider broadcasts (migration 0712) | with `{{1}}` = first name, the option appears locked and says “uses data from each person ({{1}})”; with fixed text in the two variables it unlocks, the screen lists «friend» and «Electric Coffee Maker» as what goes out to everyone, and the range and campaign maximums are added (the window remains); the screen warns that the entire list must fit within the daily number ceiling | **SCREEN PASS** (2026-11-06) — `evidence/campaign-with-approved-template/08-broadcast-travado-com-nome.png`, `evidence/campaign-with-approved-template/09-broadcast-escolhido-texto-fixo.png`, `evidence/campaign-with-approved-template/09-broadcast-escolhido-375px.png` |
| J52.10 | 3-person broadcast campaign, two cron rounds (with the provider's double) | 1st round: the provider receives ONE broadcast with the model and values already written, the 3 telephone numbers and the shipping — no sending one by one; the campaign saves the id. 2nd round: the report takes the 3 to `delivered`, the campaign concludes and the screen shows «Delivered 3» | **PASS through the screen, with the stunt double** (2026-11-06) — `evidence/campaign-with-approved-template/10-broadcast-entregue-pelo-relatorio.png`; in CI jumps (without stunt double) |
| J52.11 | Pause a broadcast campaign with the telephone numbers already in the provider's draft; a person asks to leave; resume | the provider does not remove the recipient, so the draft is deleted (`DELETE`) and the next round creates another: the sending reaches only the 2 that remained, and the person follows `opted_out`. The same goes for the exclusion list, anonymization, 5xx on submission and reserved round drop. Nobody left: the draft is reused | **PASS through the screen, with the stuntman** (2026-11-06, fresh bench from baseline + bootstrap-owner, `next build`/`start`; 9/9 on spec) — `evidence/campaign-with-approved-template/11-broadcast-acima-do-teto.png`, `evidence/campaign-with-approved-template/12-broadcast-retomada-sem-quem-saiu.png`, `evidence/campaign-with-approved-template/13-broadcast-retomada-375px.png`; the other paths in `lib/campanhas/transmissao-freio.test.ts`. The list output enters through the `is_blocked` mark recorded directly in the contact, and real provider **NOT MEASURED**; in CI jumps (without stunt double) |

## J9 — See what the follow-up has already done, and intervene without killing him `[P1]`

Code context: the enrollment dossier (`/app/ai/followups/enrollments/[id]`,
wave FV-W1-FILA). `followup_enrollment_events` recorded every step of the engine from the start
0054 and **no screen read the table**; the only possible intervention was to cancel.
Spec: `tests/e2e/followup-dossie.spec.ts` — timeline events are REAL (the
setup publishes a flow, creates the enrollment via the API and calls cron
`followup-flow-worker`, the same production path; no `INSERT` on hand).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J9.1 | Click on the contact in the Queue | opens the dossier of that follow-up (own route, survives F5) | PASS |
| J9.2 | Read the story after two engine ticks | "Moved on" and "Began to wait"; **none** `node_advanced` nor `wait-1` on screen | PASS |
| J9.3 | Where are you now | "Let it cool (Wait — wait 4 hours)" + when you start walking again | PASS |
| J9.4 | Pause | status becomes "Paused by a person"; next step becomes "Stop until someone resumes" | PASS |
| J9.5 | Paused does not offer snooze/skip | button that only knows how to refuse does not appear | PASS |
| J9.6 | Resume | starts walking again for the time that was LEFT (does not fire immediately) | PASS |
| J9.7 | Postpone to a chosen date | the next shot becomes the date of the dialogue | PASS |
| J9.8 | Skip step | the follow-up moves to the next step; with more than one path, the screen ASKS where | PASS |
| J9.9 | The intervention appears on the BUSINESS timeline | the **four** lines on the card, with a named human author ("E2E Manager") and without collapsing despite having happened in the same minute | PASS |
| J9.10 | Viewer | reads the entire dossier, without the actions column; the 4 routes return 403 `forbidden_role` | PASS |
| J9.11 | The time that AI chose, with a REAL plan | "wait 12 hours" + "reached your limit" + **"the AI asked for 3 days"** + the reason and the configured range | PASS |
| J9.12 | The history of planning in Portuguese | "Agent decided how long to wait at each step" and "Asked agent to plan wait times" — no `timing_plan_decidido` on screen | FAIL → PASS |

Evidence (one per step, in journey order):
`evidence/followup-dossier/01-dossie-timeline.png` ·
`evidence/followup-dossier/02-pausado.png` ·
`evidence/followup-dossier/03-adiado.png` ·
`evidence/followup-dossier/04-pulado.png` ·
`evidence/followup-dossier/05-timeline-do-negocio.png` ·
`evidence/followup-dossier/06-viewer-so-leitura.png` ·
`evidence/followup-dossier/07-plano-de-tempo.png`.

**J9.11/J9.12 use REAL plan, not `INSERT` by hand:** the model "responds" for
seam `completeTurnForEnrollment` — the same function that the worker calls after the
called LLM —, then the clamp, recording and `proposto_ms` are those of
production. A handwritten jsonb would prove that the screen draws what I invented.

**J9.12 was born FAIL and that's why it exists:** opening the dossier, the
story showed `código: timing_plan_decidido` and announced the shift
planning as "writing the message". Neither unitary would take it — both
events are from the new engine, and the screen was the only instrument that saw them.

**What J9.9 measured and almost missed:** the four interventions take place
in the same minute and by the same actor, and the business timeline COLAPSA blocks like this
(`agrupaTimeline`, 60s window). Hidden behind a "+", the next
attendant would open the card and not see that a person held the flow — which is the
the only reason the line exists. The four guys entered `NUNCA_COLAPSA`
according to the criteria that was already written there: human decision does not collapse.

---

## J10 — Private brand: the reseller puts his face in the system `[P0]`

Code Context: The Private Label Epic (PR #248 and beyond). They are
**two layers** that never mix — that of INSTALLATION, which the server owner
defines and applies to everyone, including on the access screens of those who have not yet
entered; and that of the ORGANIZATION, which the tenant admin defines and is valid only within it.
Specs: `tests/e2e/marca-logo.spec.ts`; bank invariants in
`tests/invariants/marca-{logo,da-instalacao,da-organizacao}.test.ts`.

`[P0]` because it's a two-way first impression: it's what the dealer shows
to his client, and the access screen is the first thing any user sees.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J10.1 | The server owner uploads the installation logo | appears in his sidebar, and the preview shows it on a light AND dark background | **NOT EXECUTED** |
| J10.2 | Anyone who has NOT entered sees the owner's logo on the access screen | the 6 public screens show the installation brand, without session | **NOT EXECUTED** |
| J10.3 | The COMPANY logo changes its bar and does not leak | the organization layer does not reach the access screen, which is for the installation | **NOT EXECUTED** |
| J10.4 | SVG renamed with common image extension | rejected **by bytes**, not by extension, with the reason stated in Portuguese — SVG executes code when opened directly by address | **NOT EXECUTED** |
| J10.5 | Remove company logo | returns the one from the bottom layer (the installation), not "none" | **NOT EXECUTED** |
| J10.6 | The installer asks for the brand color | `APP_ACCENT_HEX` on `install.sh`, with validation — the reseller does not receive the green card for the product | PASS (`tests/shell/`) |
| J10.7 | Name with apostrophe (`Sant'Ana Odontologia`) | `.env` survives: 18/18 on the three compose consumers | PASS |
| J10.8 | Branded dark color does not break the contrast | the focus ring respects the 3:1 floor in both themes | PASS (unit) |
| J10.9 | Two logos, one per theme, with independent removal | frameless dark art in preview, menu and login; removing only the dark preserves the pattern with the previous protection | `tests/e2e/logo-moldura-no-tema-escuro.spec.ts`, case (7); see evidence of execution in PR |
| J10.10 | Administrator saves visual CSS from installation | CSS appears at login without session, in computed value; save empty remove; global leaf affects organizations | SPEC added at `tests/e2e/marca-logo.spec.ts`; pending execution |

**Product bug found when running (2026-08-14), which is what justifies this journey
exist.** The J10.1 case failed the CI, and not due to a test defect: whoever raises the
then it read `"Logo atualizado."` and **the screen did not change** for up to 30 seconds.

The cause was not one that anyone would guess. `lib/branding/instalacao.ts` is
instantiated **twice within the same process** — Turbopack issues a runtime
server for the 206 API routes and another for the 98 pages, each with the
module cache itself. The upload route invalidated a memo that **no screen
read**; the switch only appeared when the TTL expired on its own.

What completes the diagnosis is the control: the server action that changes name and color
calls the SAME function and it always worked, because it is compiled at the runtime of
pages. Same function, same process, opposite results — the variable was the
runtime.

This is exactly what the Visual QA doctrine exists to catch: no testing
unitary would see, because the logic is right; the defect lives in how the bundler
splits the server. It only appears when exercising the product on the screen.

> ⚠️ **The five `NÃO EXECUTADO` are honest, not forgotten issues.** The spec
> exists, has 6 cases and is in `SPECS_PARTE_2` of the CI — but has never run: Docker
> on the development machine has a corrupted VM disk, and `e2e` on the
> CI is her first execution in her life. A skeptical reviewer measured the spec at source
> do Playwright and found 3 defects that would fail it (tests without login, and the
> restoration done as `test` on a `describe` serial — which is precisely what
> does not run when a case fails). Fixed before first run; the
> real result goes here when the CI says so.

## J12 — The screen tells you what THIS installation can do `[P0]`

**Why P0:** is pure first impression. By kit, installation and update
generate the VAPID pair alone (`completar_par_vapid`, in
`hostgator-setup-kit/_common.sh`); the state tested here is that of whoever assembled the
server OUTSIDE the kit (such as the CI) or whose kit failed to generate the pair — and the screen
Notifications has a port in the navigation (check with
`grep -n settings/notifications lib/navigation/catalogo.ts`), then any
person arrives at it on the first day.

**The defect was on the screen, and the backend was correct all along.**
`GET /api/v1/notifications/push` already returned `enabled:false` without the keys, and the
`PUT` already refused with 503 «Web Push not configured in this installation». Who never
asked was `app/app/settings/notifications/page.tsx`, which stated «In-app
(toast) and Push (Chrome) already work for the five categories» so
unconditional. The sequence that the person lived:

1. the screen promises Push;
2. she flips the switch and the browser asks for permission — real nuisance, charged to her;
3. she concedes, and `syncPushSubscription()` does `return` in silence
   (`if (!cfg?.data?.enabled || !publicKey) return`);
4. the switch stays on promising what the installation doesn't deliver, and **nothing
   in the product** it says that two variables are missing from `.env`, nor how to get them.

Information that exists on the server and does not reach those who decide is the same as
missing information.

**The exaggerated repair, refused on purpose:** disable the switch without
VAPID. Without the keys, the warning on the tray **still works with the flap open** —
is `lib/notifications/emit.ts` (by the service worker, or `new Notification()`
without it), which does not require any registration. Disabling would trade overpromising for underdelivering, and
the second leaves no trace. **J12.5** exists to prevent this fix (it was
J12.3, at `e2e`, until the measurement showed that it was not observable there — see
below).

Spec: `tests/e2e/notificacoes-diz-o-que-falta.spec.ts` (state WITHOUT keys —
the one from `.env.e2e` and the one from the first deploy).
Evidence: `.superpowers/evidence/notificacoes-sem-chaves/`.
The TWO states: `tests/unit/notificacoes-tela-diz-o-que-falta.test.tsx` — the
server reads `vapidPronto()` once per process, then sample the state WITH the
keys across the screen would require a second `next start` just to swap two variables,
in a job that already takes half an hour.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J12.1 | Without VAPID, the screen is not muted | warning `push-status-faltando-chaves` visible, and the «ready» one absent | PASS |
| J12.2 | She tells you what to DO, not just what is missing | run the update (`update.sh` without `--force`: the pair is born even without a new version) and, outside the kit, the command `npx web-push generate-vapid-keys` and the two keys, nominally | PASS (e2e: manual command and keys; unit: update without `--force`; shell: `update-guard` §14) |
| J12.3 | The Push control doesn't disappear, and the screen says why it's stuck | visible switch + «browser blocked notifications» | PASS |
| J12.5 | Missing VAPID DOES NOT disable Push | with `granted` and without keys, he is born enabled | PASS (unit) |
| J12.4 | With VAPID, announces the closed tab | and stop generating the pair that already exists | PASS (unit) |
| J12.6 | The admin chooses what the warnings show outside the app (locked cell phone and computer), and the default is just the name | `tela-bloqueada-nome` marked; switch to «Hide all» records and survives reload (e2e `notificacoes-tela-bloqueada`) | waiting for IC |
| J12.7 | Anyone who is not an admin sees the choice and does not change | the three options disabled + «An administrator is the one who decides.» (e2e `notificacoes-tela-bloqueada`) | waiting for IC |
| J12.8 | The push goes out through the pipeline, and in hidden mode without body or icon | `lib/notifications/web_push.test.ts`, `tests/unit/push-sai-so-pelo-funil.test.ts` | PASS (unit) |
| J12.9 | Exit, turn off alerts and “Exit from all devices” end the push; «Exit» disconnects ALL devices (the `signOut()` of auth-js is `global`) and therefore erases the registrations of all of them — evidence found by the #3113 screen: only that of the device that left was deleted; with the message push turned off, the other pushes appear turned off and frozen, and the device does not re-subscribe | `lib/notifications/push_client.test.ts`, `app/app/settings/notifications/_client.test.tsx`, `hooks/auth/AuthProvider.signOut.test.tsx`, `app/actions/settings/signOutEverywhere.test.ts`, `app/actions/auth/signOut.test.ts`; without e2e (CI does not have VAPID, there is no registration) | PASS (unit) |
| J12.10 | Reload Settings › Notifications with browser permission granted leaves push switches usable; with it denied, the blocking warning appears without a hydration error — proof found on the #3113 screen: the server snapshot of the permission was the real value, and the six remained `disabled` forever (and #418 for each load with permission denied) | `app/app/settings/notifications/_client.hidratacao.test.tsx` (server HTML + `hydrateRoot`) | PASS (unit) |
| J12.11 | The update screen distinguishes recent portrait, old portrait and offline agent; a new version already announced remains available | `tests/e2e/system-update.spec.ts`, case “old portrait informs the last conference without anticipating the manual command”; real login and API, age prepared in fixture only, screenshots attached | PREPARED — actual execution pending in CI; [contract and limits](atualizacao-retrato-host.md) |

**Why J12.5 is not `e2e`, measured and not supposed.** It was born as an assertion
`toBeEnabled()` on spec, and couldn't live there. Measured on Chromium from Playwright,
against a local HTTP server:

    baseline headless -> denied
    grantPermissions(["notifications"]) no origin -> denied
    grant with explicit origin -> denied
    headless:false + grant -> granted

`Notification.permission` is **`denied` headless, always**, and the CI runs
headless. As `_client.tsx` disables `denied || unsupported`, the control
is stuck there for a reason that has nothing to do with VAPID — and no
Granted permission changes this. The assertion passed once just because it won the
race against hydration; closed the window (`useSyncExternalStore` no hook),
she would always fail, and with good reason.

**NOT COVERED, stated:** the notification arriving in the system tray with the
flap closed. Depends on browser push service (FCM), external network and
a real VAPID pair — it's not reproducible in a runner, and faking it with a mock would be worse
than the declared absence. What is proved is the contract between the SCREEN and the
SERVER. Remains open at issue #366.

## J13 — The Agenda as the product owner used it on the VPS `[P0]`

**Why P0:** is the first impression of a module that just came out (v1.7.0).
The owner installed it on his VPS, used it as a customer would, and found **six defects
in fifteen minutes**. A seventh appeared in the production log every five minutes and
no one had seen it; an eighth went out of sweep. Every new module has a window
where no one actually used it — this journey exists because it cost eight.

**What the suite couldn't see, and why.** Every spec so far runs with
user of ONE organization. The scope defect (D4) is invisible in this scenario
by construction: without two organizations, RLS and the explicit filter return
exactly the same set. `scripts/seed-e2e-duas-organizacoes.ts` mount the
missing scenario — the SAME user in two orgs, with a unique type in each
one, so that the assertion can be about the SET OF NAMES and not about the count.

| # | Case | Result |
|---|---|---|
| J13.1 | Member of two organizations opens the Agenda and sees only the types of the active org; changing organization changes the list | **PASS** — `agenda-escopo-da-organizacao.spec.ts`, against the real app. Evidence: `evidence/calendar/d4-agenda-escopo-org-b.png` |
| J13.2 | The notice "you haven't published your schedules yet" LEADS you to where it is published, and the Service tab announces itself as the place for the schedules | **PASS** — `agenda-caminho-ate-os-horarios.spec.ts`. Evidence: `evidence/calendar/d1-aba-atendimento.png` |
| J13.3 | Unknown tab address falls on the default tab, not on a screen without content | **PASS** — same spec |
| J13.4 | The type of appointment is BORN with the person responsible; whoever chooses "Set later" is warned and the warning OPENS the selector | **PASS** — `agenda-tipos-de-agendamento.spec.ts`. Evidence: `evidence/calendar/d6-tipo-com-responsavel.png` |
| J13.5 | The erased day says WHY, and the old generic label doesn't come back | **PASS** — `agenda-kit-visual.spec.ts` |
| J13.6 | The capacity ceiling refuses passage, explaining how many spaces are left | **PASS** — `capacidades-do-agente.spec.ts`, with the ceiling at 25 |
| J13.7 | Going to Google selects the pending ones (the old filter returned HTTP 400) | **PASS** — measured against the actual PostgREST of the e2e environment: old filter `400 / 22007`, new filter `200` with rows dangling |
| J13.8 | Synchronize removes the line from the queue, and edit replaces it (the loop between the two clocks) | **PASS** — measured in real Postgres: `true` → `false` with delta `00:00:00` → `true` |
| J13.9 | Google credential is not served by PostgREST | **PASS** — `anon` receives `42501 permission denied`; `service_role` receives 200 (positive control) |
| J13.10 | Register the Google credential through the admin screen | **PASS** (issue #370) — `admin-credencial-google.spec.ts`, against the real app. The CI writes the cipher master key to the e2e environment since `.github/workflows/e2e.yml` (which was missing when this line was written "NOT EXERCISED"). Proof: owner registers at `/admin/google`, `client_secret` DOES NOT return to the browser either by reloading or in the served HTML, the Agenda card stops asking for SSH and starts offering "Connect Google", and tenant admin is barred (`redirect` to `/admin/forbidden` before the page runs). Evidence: `evidence/admin-google-credential/1-nao-cadastrada.png`, `evidence/admin-google-credential/2-cadastrada-segredo-nao-volta.png`, `evidence/admin-google-credential/3-cartao-da-agenda-oferece-conectar.png` |
| J13.11 | Google commitment that starts before the drawn period appears in the grid, sliced at the edge | **NOT COVERED** — measured only per unit on customer double Supabase (`tests/unit/agenda-recorte-do-google-atravessa-o-limite.test.ts`); lack of proof on the screen in an environment with Google connected. ⚠️ The repair bites at the EDGE of the period that the screen draws (turn of the week in the Week view, of the month in the Month view, midnight in the Day view). Within the drawn period, the grid continues to assign the block only to the column of the day on which it STARTS (`components/calendar/GradeDaAgenda.tsx`, `isSameDay(comeca, dia)`) — this half is its own item |
| J13.12 | INTERNAL scheduling that crosses midnight appears in the next day's window | **NOT COVERED, and the defect is known** — `listaAgendamentos` cuts by beginning and not by intersection (`lib/agenda/consulta.ts`, `.gte("starts_at", de).lt("starts_at", ate)`), while `coletaOQueOcupa` in the same file already uses intersection: same screen↔engine discordance as #525, on the internal side. Not fixed together because `listaAgendamentos` also feeds the agent's MCP tool (`lib/mcp/tools/agendamento.ts`) — changing the cutout changes what the agent sees, and that is a contract decision
| J13.13 | ⚠️ **`viewer`/`agent` still don't see the occupation of COLLEAGUE's Google on the grid** | **NOT COVERED, and the defect is known** — the screen is read by the SESSION, with the embed `calendar_connections!inner` (`lib/agenda/ocupacao-externa.ts`), and the RLS `calendar_connections_dono_ou_manager_read` (`supabase/baseline.sql`) only releases `user_id = auth.uid()` or `fn_role_at_least(org,'manager')`. The engine (`fn_agenda_ocupacao_google_do_dono`, migration 0260) is `security definer` and delivers the occupation to EVERY member: for these two roles the screen freely draws all the colleague's appointments while the marking refuses. It's the half of #525 that #915 **doesn't** close — it closes the BORDER of the cutout, not the ROLE of the person looking (residue of #879). `tests/unit/agenda-recorte-do-google-atravessa-o-limite.test.ts`'s stunt double doesn't model paper or RLS, so the suite can't see this. Closing is a product decision about WHO sees it |

**Honest record of what was NOT exercised:** `pnpm test:db` did not run this
machine — the Docker daemon crashed after the disk was full, and the
invariants requires container. The two new invariants
(`agenda-ida-ao-google-termina`, `credencial-do-google-e-server-side`) are
written and their SUBSTANCE was measured by hand against the real Postgres of the
e2e environment; The harness pass is missing from the CI.

---

## J14 — Book an appointment, on the screen where the owner marked `[P0]`

**Why P0:** the two defects here prevent the central action of the module — choose
a time and get to it. The owner found both using v1.8.0 on the VPS.

**The criticism that gave rise to this journey, and it is fair:** there were 20 cases Playwright
on this screen (J13) and none of them stuck. Everyone asserts PRESENCE (`toBeVisible`,
`toHaveCount`), and **cut element is still present** — it is in the DOM, it has
size, and Playwright considers it visible. The edge that cuts it belongs to the FATHER.
Presence will never measure this; only geometry measures.

| # | Case | Result |
|---|---|---|
| J14.1 | The times column fits in the dashboard, and the dashboard in the Sheet that hosts it | **PASS** — `agenda-painel-cabe-na-tela.spec.ts`, by `boundingBox` in five widths. Before: 982px panel on a 768 Sheet, overflowing 239px |
| J14.2 | The timetable column is inside VIEWPORT | **PASS** — previously, only 42 of the 280px appeared, in 1280, 1440 and 1920 |
| J14.3 | You can CLICK on a schedule | **PASS** — geometry is the diagnosis; the action is the outcome. Evidence: `evidence/calendar/d1-painel-cabe-1280.png` |
| J14.4 | Below `lg` the times stack under the calendar | **PASS** — 900px case |
| J14.5 | The threshold of 1024px, where the 3 columns are valid with 44px of space | **PASS** — this is where a padding adjustment pops first |
| J14.6 | "See in calendar" takes you to the appointment, even in another week | **PASS** — `agenda-ver-na-agenda.spec.ts`. The button had no `onClick` on it. Evidence: `evidence/calendar/d2-ver-na-agenda.png` |
| J14.7 | In a wide and LOW window (1024×560, 1280×500) the form scrolls with the mouse wheel until Confirm, and the markup is saved; 390×700 is the stacked control | **NOT MEASURED on local screen** — new case at `agenda-painel-cabe-na-tela.spec.ts` (mouse wheel, full button in viewport, occlusion test, `POST /api/v1/agenda/agendamentos` 2xx and "Marked."); the proof is the CI's `e2e`. The shape is watched by `tests/unit/agenda-confirmar-alcancavel.test.ts`. Before: Sheet with `lg:overflow-hidden` and panel at `lg:flex-1 lg:min-h-0`, with the form above (link, types, guest, address, observation) taking up almost the entire height — the height calculation leaves the panel with a gap at 1024×560 and no space at 1280×500 |

**Two corrections to the initial diagnosis, both measured:**
1. The width defect **did not disappear on a large canvas** — in 1920 the overflow was
   identical, because the Sheet is fixed at 768px and anchored to the right.
2. The first version of the "column versus panel" media geometry assertion and
   turned red — but because it was measured in the middle of the `width` transition. In the state
   stable it PASSES. False red today is false green tomorrow; the spec became
   wait for the width to stabilize, and the right ruler is the panel against the Sheet.

**About a diagnosis that the measurement dropped:** when seeing 4 failures in a run of 5
specs together, I assigned it to the `AUTH_RATE_LIMIT_LOGIN_IP` that the CI defines and the test
local no. **I was wrong** — the next run went 30/30 without this variable, and the
next one too. The difference was time: 51s versus 11.2min, with a `next build`
competing for CPU. The difference in environment between testing and CI is real and worth knowing,
but it was not the cause of this failure.

## J15 — The Agenda grid as a real agenda `[P0]`

**Because P0:** is the screen that whoever answers the phone leaves open all day, and it was
**drawing**. Seven columns, time bands, cards — and no gesture: clicking on a
Empty space did nothing, dragging out an appointment did nothing. Mark
required leaving the grid, opening "New schedule" and re-choosing the mini-calendar
date that the person had just pointed to with their finger. No spec failed, because
no spec tried: the sisters enter via the button and the history, which are
paths that already existed.

**The wrong way to fix it, and what watches you.** Calculate the time from the
pixel clicked. The screen would now offer instants that availability
published does not have — 422 `agenda_disponibilidade_invalida` in the face of anyone
clicked, and the agenda disagreeing with the agent about what is free. The defense is
construction: the grid **asks** `GET /api/v1/agenda/horarios-livres` (the same
panel and agent route) and a block is only clickable when there is a time
published there. She has nowhere to take an instant that the rule didn't provide.

| # | Case | Result |
|---|---|---|
| J15.1 | Clicking on a free block opens the appointment **at that time** — the assertion is the displayed time, not that "something opened" | **PASS** — `agenda-grade-interativa.spec.ts`. Evidence: `evidence/calendar/grade-clique-abre-no-horario.png` |
| J15.2 | Block out of availability is not clickable **and says why** (`disabled` + reason for `aria-label` and `title`) | **PASS** — same spec. Evidence: `evidence/calendar/grade-bloco-recusado-diz-por-que.png` |
| J15.3 | Dragging a card reschedules, and the new time is checked **in the API after reload** — not just on the screen | **PASS** — same spec. Evidence: `evidence/calendar/grade-arraste-fantasma.png` and `evidence/calendar/grade-confirma-antes-de-remarcar.png` |
| J15.4 | Dragging out of availability is refused with reason, **no PATCH comes out**, and the card goes back into place (measured by `boundingBox`) | **PASS** — same spec. Evidence: `evidence/calendar/grade-arraste-recusado.png` |
| J15.5 | Geometry by tool: the top of the card marked against the top of the strip at that time, 2px tolerance | **PASS** — same spec |
| J15.6 | Redial using the **keyboard** (`Alt+↑/↓` jumps from space to space, `Enter` confirms, `Esc` undoes) using the same dragging mechanism | **PASS** — `tests/unit/agenda-grade-aceita-clique.test.tsx` (jsdom — pointer dragging needs real geometry and is at Playwright) |

**The assertions were proven red before**, and not just written after:

| Sabotage | Forecast | Measured |
|---|---|---|
| The empty block layer no longer exists (the grid from before) | 4 red | **4 red**, all in "no free blocks in the drawn week" |
| The refusal becomes a question **and** the valid destination reschedules without confirming | J15.3 and J15.4 red, J15.1 and J15.2 green | **exactly that** — "release rescheduled without asking" and `remarcacao-recusada` not found |

**Two defects that only appeared by running** (none would appear by reading the code):

1. The grid offered the availability of `tiposIniciais[0]` — the first type in
   **alphabetical order**, chosen by no one and without a selector outside the control panel
   marking. In an organization with four types and published journey in one, the
   entire grid was stuck with "I couldn't load the schedules" **while
   there was a vacancy**. The type gained surface on the screen.
2. Appointment card **canceled** covered the empty block and ate the click — and
   canceling is precisely what returns the time (`cancelled` is in
   `SITUACOES_QUE_LIBERAM`). In a clinic with a week of cancellations, every
   reopened hours would be unreachable by grid. The card lost its pointer and
   maintained presence: it is a record, not an action.

---

## J16 — Connect Google, and be able to see that you connected `[P0]`

**Why P0:** the owner installed v1.9.0 and reported four symptoms in one sentence
— "I connect, HE LOGS OUT OF MY ACCOUNT, then again he says he connected, but
nothing works and the Connect button is still there." Three independent defects, and the
What's more humiliating is that **the connection always worked**: no one could see it.

| # | Case | Result |
|---|---|---|
| J16.1 | Returning consent does not fall under `/login` | **PASS** — `agenda-google-volta-nao-desloga.spec.ts`. Without the fix, the logged in user stops at `/login?next=%2Fapp%2Fagenda%3Ferro%3D...`, measured in Chromium |
| J16.2 | The bank's CHECK prohibits the amount that three queries were looking for | **PASS** — invariant `agenda-conexao-do-google-e-encontrada`, against real Postgres |
| J16.3 | The connection that the callback writes to is found by the worker predicate | **PASS** — same invariant: 1 found with the right value, 0 with the old one |
| J16.4 | No query filters by value that the column prohibits | **PASS** — sweep `consulta-usa-o-vocabulario-do-banco`; I predicted 3 finds before shooting and all 3 came |
| J16.5 | The list of times scrolls, and the last time is clickable | **PASS** — `agenda-painel-cabe-na-tela.spec.ts`, viewport 1280×700. Evidence: `evidence/calendar/d4-lista-rola-1280x700.png` |
| J16.6 | Going to Google asks for the account SELECTOR, and only SUGGESTS the login | **PASS** — `agenda-google-connect-route.test.ts`, if "sends for the consent of Google…", on the real `Location` header: `accounts.google.com/o/oauth2/v2/auth`, `prompt` = {`consent`,`select_account`}, `login_hint` = the email of the person who clicked. The pure rule has the pair at `agenda-google-oauth.test.ts`, cases "request offline access…" (including the form on the wire, `prompt=consent+select_account`) and "let me choose ANOTHER account…" |
| J16.7 | The screen button takes you to the route that produces this trip | **PASS** — `agenda-cartao-conexao-google.test.tsx`, `href` from `conectar-google`. It was the only link in the screen→Google chain that no test held |

**Three corrections to the briefing, all measured:**
1. Cookie retention on the second hop was **deduction** marked NOT MEASURED. It was
   observed in browser: it's real, in Chromium. (Firefox was not measured.)
2. The proposed anti-regression ruler (`body.scrollHeight - innerHeight <= 1`) came
   with the note "it's over today". **Doesn't pass** — and the growth is identical with and
   without the fix (1566px in both), therefore pre-existing. The ruler became
   measure what you wanted to protect: that the Sheet remains `position: fixed`.
3. The list sufficiency precondition compared the content with the height of the list.
   WINDOW; the right ruler is the space below the top of the list. In the first way
   she failed a sufficient scenario.

**Debt declared, not fixed here:** with the panel open at 1280×700 the body
goes to 1566px against 700 of window. It predates this PR and mixing it would hide
both.

**Two debts from lot 12 (group G4, PRs #931/#933), declared and unpaid:**

1. **No one opened the Google screen with two accounts logged in.** J16.6 measures what the
   CRM SENDS, which is what we do; that Google DRAW the selector with both
   accounts is a deduction from his documentation, not observation. Proving requires
   Google test account with pre-approved consent — the same block as
   keeps case 2 of `agenda-conectar-google.spec.ts` in `test.skip`.
2. **Changing the account chosen by mistake has a way out, but the right account is created without
   destination agenda.** With the selector back, choosing the wrong account became a
   click. The output exists: "Disconnect" disappears with it, and the screen returns the button
   "Connect Google" because it only lists connection with `status` other than
   `disconnected` (`app/app/agenda/page.tsx`). But `fn_google_catalog` marks the
   primary calendar as destination only when the person has ONE row in
   `calendar_connections` — and the disconnected one keeps counting. Result: the
   next appointment is not booked in Google and writes "Choose a schedule
   destination in the settings." (that the manual choice there unlocked it was NOT
   measured). Measured in
   Postgres disposable with `baseline.sql` applied, calling the functions of the
   bank (`fn_google_catalog`, `fn_google_appointment`) — control: single account
   becomes destiny; wrong account disconnected + right account connected: the right one without
   destination and the recorded warning.
   Control of the measurement itself: once the two predictions were reversed, they were both
   red with the real values. Fixing is migration, outside this group.

   A "Connect another account" port (without disconnecting the wrong one) was written and
   undone in this same batch, and the reason is measured in the same round: with the wrong
   standing, the right one enters without destination, the appointment goes to the WRONG one's agenda,
and she just ends up knocking them both down.

---

## J22 — Register the Meta App via the screen, and paste the token worth `[P0]` into Meta

**Why P0:** is the first thing the owner does to receive the number
official. Until the `/admin/meta` screen existed, this required editing `.env` on the VPS
(issue #850); migration 0257 (PR #861) saved the credential in the bank, but
no screen recorded it.

| # | Case | Result |
|---|---|---|
| J22.1 | Admin Platform › Official API (Meta) appears in the menu and opens the screen | **SCREEN PROVE** (2026-09-15, `33ece762a`) — via the organization selector › Manage organizations › menu, without typing URL. Evidence: `evidence/triagem-15set-l8/861-02-menu-admin-api-oficial.png` |
| J22.2 | First save with the secret key shows the generated token, with Copy | **PROVEN ON SCREEN** — field empties, placeholder "(already registered)", Copying puts the token in the clipboard (read back). `evidence/triagem-15set-l8/861-04-token-gerado-copie-agora.png` |
| J22.3 | Reload the page: the token disappears, the screen says "Generated on …" | **PROVED ON SCREEN** — the token is not even in the served HTML. `evidence/triagem-15set-l8/861-07-recarregado-token-some.png` |
| J22.4 | Generate new token asks for confirmation with the effect, and shows the new | **PROVEN ON SCREEN** — canceling does not change `verify_token_created_at`; confirm shows different token. `evidence/triagem-15set-l8/861-08-confirmacao-novo-token.png`, `evidence/triagem-15set-l8/861-09-novo-token-diferente.png` |
| J22.5 | Handshake from Meta (`GET …/webhooks/meta/<token>?hub.verify_token=`) passes with the screen token and rejects the old one | **PROVED BY CURL** (diagnostic) — session `meta_cloud` inserted by SQL (connect requires real Graph): screen token `200 x`, previous `403`, inclusive 99 ms after rotation |
| J22.6 | Connections › Official API (Meta) does not show the `.env` token when the installation token is valid, and offers the screen link to the platform admin | **PROVED ON SCREEN** — owner sees "Already registered..." and the link (leads to `/admin/meta`); tenant admin sees the warning without the link. `evidence/triagem-15set-l8/861-13-400px-escuro-conexoes-token-na-instalacao.png`, `evidence/triagem-15set-l8/861-15-admin-de-tenant-conexoes-sem-link.png` |
| J22.7 | Installation without `.env` of Meta (real status of new VPS): no screen says "configure on server" | **PROVED ON SCREEN** — `/admin/meta` opens "Never configured here." no warning from `.env`; Connections to channel do not have "set on server" (count 0). `evidence/triagem-15set-l8/861-03-tela-nunca-configurada.png` |
| J22.8 | Organization admin that is not platform admin does not open `/admin/meta` | **SCREEN PROVE** — ends in `/admin/forbidden`, form doesn't render, selector doesn't offer "Manage Organizations". `evidence/triagem-15set-l8/861-14-admin-de-tenant-nao-abre-admin-meta.png` |
| J22.9 | 400px and dark theme | ** TESTED BY MEASURE ** — `scrollWidth` 400 = `clientWidth` 400 at rest, on confirmation and with the token; the 43 character token scrolls within the field (342px by 201px). `evidence/triagem-15set-l8/861-10-400px-escuro-repouso.png`, `evidence/triagem-15set-l8/861-11-400px-escuro-confirmacao.png`, `evidence/triagem-15set-l8/861-12-400px-escuro-token-gerado.png` |
| J22.10 | Installation without the encryption key at the bank | **Refusal with reason, nothing recorded** — the text is technical ("GUC app.nuvemshop_oauth_key absent"). `install.sh` always seeds the key; the e2e prelude does not. `evidence/triagem-15set-l8/861-extra-sem-chave-de-cifra-recusa-com-motivo.png` |

**Two defects found when turning on the screen, corrected beforehand:**
1. The first save without a secret key wrote a token ALONE and returned it to
   copy. The resolver serves the entire pair or drops to `.env`, so the token
   was never valid and Meta would receive 403. The action refuses with
   `app_secret_obrigatorio` (the rotation too).
2. `GET /api/v1/channels/official` read the `.env` token directly: with the App
   registered on the screen, Connections showed the wrong token (or "set in
   server"). He went on to ask the resolver.

---

## J67 — The vacancy that opens goes to those who requested a fit `[P1]` (2026-11-06)

Optional module (doc 208 = A, #3465). Without installing, nothing changes.

- [ ] Install in Modules; the Waitlist port appears; without the module, the port disappears and the route responds 404.
- [ ] Saving without the three deadlines is impossible; call after choosing.
- [ ] Register with consent marked; cancel an appointment; the offer goes out and the vacancy remains pending.
- [ ] Accepted confirms; If you refuse, call the next person, and the vacancy will not go back to the person who refused.
- [ ] Deadline passed, the vacancy moves forward; blocked or anonymized contact does not receive.
- [ ] Bank, two tenants and competition: `tests/invariants/lista-de-espera-encaixe.test.ts`.

## Batch 8 of screening — Agenda and Contacts shown on screen (2026-09-15)

Integration `integracao/triagem-15set-l8` in SHA `33ece762a`, bank
`baseline.sql` on pg17, owner of `bootstrap-owner.ts`, `next build` + `next start`,
no Google, no AI, no Resend. Evidence and ruler of each case in
`evidence/triagem-15set-l8/README.md`.

| # | Case | Result |
|---|---|---|
| L8.1 | #860 — Confirm in the "Awaiting confirmation" tab | **PROVED ON SCREEN** — the line leaves the tab (2→1), appears in Next, bank `confirmed`. "Requires approval" has no screen: linked by `PATCH /api/v1/agenda/tipos` with the owner's session. `evidence/triagem-15set-l8/860-03-linha-saiu-da-aba-aguardando.png` |
| L8.2 | #860 — Confirm time on the appointment panel | **PROVED ON SCREEN** — the pendant becomes "Scheduled" and the button disappears. `evidence/triagem-15set-l8/860-07-painel-confirmou-vira-agendado.png` |
| L8.3 | #858 — Person clocks 10:30 on a full time grid | **PROOF ON SCREEN** at the door delivered after QA (`triagem/lote-8-encaixe-na-tela`, SHA `0c71973d4`, own cool environment): New appointment › Monday › "Other time" › 10:30 › Confirm → `201`, bank `10:30-11:30` `user/ui`, and the card in the grid at the height of the 10:30 block. The grid and dragging only continue with the published time, on purpose. **Before:** FAILED ON SCREEN — the dashboard only listed full hours and the route was only reachable by calling the API with the session (`evidence/triagem-15set-l8/858-02-painel-oferece-so-hora-cheia.png`). `evidence/triagem-15set-l8-encaixe/03-outro-horario-1030-confirmando.png`, `evidence/triagem-15set-l8-encaixe/05-grade-mostra-o-encaixe-1030.png` |
| L8.3a | #858 — Snap on top of another snap | **PROVEN ON SCREEN** — 10:45 over 10:30: `422`, the route phrase above Confirm, open panel, field with 10:45, an appointment only on the bench. `evidence/triagem-15set-l8-encaixe/06-recusa-por-cima-do-encaixe.png` |
| L8.3b | #858 — Fit on a day without a published schedule, and reschedule outside the schedule | **PROVEN ON SCREEN** — Sunday opens directly on the field (`201`, `09:15`); Redialing opens the same panel (`PATCH` `200`, `11:15`). `evidence/triagem-15set-l8-encaixe/07-domingo-sem-grade-encaixe-0915.png`, `evidence/triagem-15set-l8-encaixe/09-grade-mostra-remarcado-1115.png` |
| L8.3c | #858 — "Another time" at 400px in the dark, and hidden from those who only read | **PROVEN ON SCREEN** — 400/400 with no off-screen element; role `viewer` does not see the option (count 0). `evidence/triagem-15set-l8-encaixe/10-400px-escuro-outro-horario.png`, `evidence/triagem-15set-l8-encaixe/12-somente-leitura-sem-outro-horario.png` |
| L8.4 | #858 — Book over existing appointment | **PROVEN ON SCREEN** — two tabs compete for 17:00; the second receives `422` and the warning "This time is already occupied in the attendant's calendar — due to another appointment or Google Calendar." `evidence/triagem-15set-l8/858-04-recusa-por-cima-de-compromisso-mensagem.png` |
| L8.5 | #858 — Event from Google Agenda occupying slot | **NOT MEASURED** — no real Google |
| L8.6 | #859 — Contact with previously used phone | **PROVED ON SCREEN** — `409 contact_exists`, warning "There is already a contact with this phone number.", open dialogue. `evidence/triagem-15set-l8/859-02-telefone-repetido-diz-o-motivo.png` |
| L8.7 | #859 — The same number without the ninth digit | **PROVEN ON SCREEN** — same `409` and same sentence; a line at the bank. `evidence/triagem-15set-l8/859-03-mesmo-numero-sem-nono-digito.png` |

**Found in fitting test, fixed:** the Confirm button on the marking panel
it was full out of the box at 1280×800 and 1366×768, and cropped at 1440×900 — the
panel is the height of the Sheet, which does not scroll, and `overflow-hidden` cuts without a bar.
It was valid for all markings, not just the fitting. The body of the panel started to roll from
from `lg`; measured later in six widths in
`evidence/triagem-15set-l8-encaixe/README.md`.

**Found outside the batch:** marking or confirming on the screen does not issue the trigger
Agenda automation — INSERT at `event_log` exits the session client and hits
at RLS (`new row violates row-level security policy`). All automation by
`appointment.created`/`appointment.confirmed` is mute to what the team does
through the screen. The section is the same as `main`. → Fixed in batch 9 (#877), proven below.

---

## Batch 9 of screening — Calendar automations, Central notices and demo seed (2026-09-15)

Integration `integracao/triagem-15set-l9` in SHA `cfdb43575`, bank
`baseline.sql` on pg17, owner of `bootstrap-owner.ts`, cipher key sown as the
`install.sh`, `next build` (exit 0) + `next start`, imitated cron calling
`/api/v1/cron/event-log-drain` with `INTERNAL_SECRET` 1×/min. No AI, no Resend,
without Google, without Meta. Evidence, ruler and what was SQL in
`evidence/triagem-15set-l9/README.md`.

| # | Case | Result |
|---|---|---|
| L9.1 | #877 — Rule "When a time is scheduled" → "Add tag" triggers when the owner makes the appointment via the Calendar | **PROVED ON SCREEN** — `201`, the cron drains on the next tick, Activity "Success · Add tag" and the label on the contact; zero "automation trigger was not issued" in the server log. `evidence/triagem-15set-l9/877-05-atividade-regra-executou-sucesso.png`, `evidence/triagem-15set-l9/877-06-contato-com-a-tag-da-regra.png` |
| L9.1a | #877 — Positive control at `main` (`b9bc24cf4`), same bank and same rule | **DID NOT EXECUTE** — `201` and "Marked.", but the server registers `new row violates row-level security policy for table "event_log"`, no event is created, the Activity remains with the previous execution and the contact is unlabeled. `evidence/triagem-15set-l9/877-controle-main-03-atividade-so-a-execucao-da-marina.png`, `evidence/triagem-15set-l9/877-controle-main-04-rui-sem-tag.png` |
| L9.2 | #871 — Event with handler that exhausts the 5 attempts in the cron drain opens warning | **PROVEN ON SCREEN** — media received via signed WAHA webhook, download to an offline WAHA, real backoff (≈30 min): "A processing stopped trying (media.persist_requested)", just "Mark resolved", without "reprocessing". Channel WAHA inserted by SQL. `evidence/triagem-15set-l9/871-01-central-aviso-generico-evento-morto.png` |
| L9.3 | #871/#872 — With the generic open, the dispatch of the dying AI also warns | **PROVEN ON SCREEN** — "The AI stopped responding to a customer message" next to the generic ("Open (2)"); three more deaths don't open another one; resolved, the next death reopens. Dispatches with non-existent contact prepared by SQL; the death is of the real worker. `evidence/triagem-15set-l9/871-02-central-aviso-da-ia-e-generico-coexistem.png`, `evidence/triagem-15set-l9/871-04-depois-de-resolvido-a-proxima-morte-reabre-o-aviso-da-ia.png` |
| L9.3a | #872 — `midia_nao_lida` when branch overflows by exception | **NOT MEASURED** — requires persisted media and AI provider call fails; no WAHA serving file and no AI, no path |
| L9.3b | #871/#872 — Body of notices legible for non-programmers (`d9a81523e`) | **PROVEN BY TEST, NOT ON SCREEN** — the body of `event_dead` (generic and AI) and `midia_nao_lida` of permanent failure starts with what happened and what to do; event, attempts and raw reason go at the end, after "Technical detail, for those who support:". The generic title still takes the name of the event (a frozen invariant counts warnings for it). `tests/unit/aviso-de-evento-morto-le-para-leigo.test.ts`, `tests/unit/media-derive-worker.test.ts` |
| L9.4 | #875 — Seed against non-local URL | **PROBE BY PROBE** — exit 2 and no request (`fetch`/`http`/`net`/`dns` probe in the process); with `--permitir-remoto` the same probe registers `GET` and `POST` for host `.invalid` |
| L9.5 | #875 — On-Screen Demo Rules and History | **PROVEN ON SCREEN** — three active rules; Success, Partial (`user_not_in_org`) and Failed (`TypeError: fetch failed`), each execution with the actions of the rule itself; the VIP rule opens in the editor with the condition in the selector. `evidence/triagem-15set-l9/875-02-seed-historico-sucesso-parcial-falha.png`, `evidence/triagem-15set-l9/875-03-seed-regra-vip-no-editor.png` |
| L9.6 | #875 — Demo follow-ups | **VISIBLE, INCOHERENT TRAIL** — active flow and the four entries in the Queue; the dossier says "Started 15/09" with steps 12/09 and 13/09, the steps come out as "code: enrolled"/"code: node_entered" (the latter no code is issued) and "Awaiting response" without a sending step. Measured in `cfdb43575`; fixed in L9.6a. `evidence/triagem-15set-l9/875-05-seed-followups-fila-com-as-inscricoes.png`, `evidence/triagem-15set-l9/875-06-seed-followup-dossie-com-trilha.png` |
| L9.6a | #875 — Trail of demonstration follow-ups after repair (`5a83d292a`) | **PROOF ON SCREEN** — same dossier, before (seed of `e0b68b70f`: "code: enrolled"/"code: node_entered", steps before the start) and after: "Started 13/09 22:28" and six engine steps in order until "Wait for response"; the other three dossiers read by the same probe. The track is reenacted with the real engine in `tests/unit/followups-de-demonstracao-sao-possiveis.test.ts`. `evidence/triagem-15set-l9/875-07-dossie-antes-trilha-impossivel.png`, `evidence/triagem-15set-l9/875-08-dossie-depois-trilha-do-motor.png` |
| L9.6b | #875 — Seed summary in a repeat round | **PROVED BY OUTPUT** — with 3 rules, 3 executions and 4 registrations in the bank, it says "3 executions in history (0 created in this round)", "4 registrations (0 created in this round)" and tells you to look at "Webhooks › Automations and Activity tabs". `evidence/triagem-15set-l9/875-09-seed-resumo-duas-rodadas.txt` |
| L9.7 | Batch 8 regression on combined tree | **PROVED ON SCREEN** — Calendar opens; "Other time" 10:45 comes to confirmation with Confirm within the panel (843–875 in 0–900); `/admin/meta` `200`. `evidence/triagem-15set-l9/l8-regressao-02-outro-horario-1045-confirmando.png`, `evidence/triagem-15set-l9/l8-regressao-03-admin-meta-carrega.png` |

**Reading caveat:** the two notices from the Center contain the technical name of the
event and the raw motive (`media_persist_v1: fetch failed`; the English FK phrase from
Postgres in the AI).

---

## Lot 10 of sorting — night off and the owner's Google seen by the Attendant (2026-09-15)

Integration `integracao/triagem-15set-l10` in SHA `ca13073ea`, control in `main`
`a0c88136a`; bank of `baseline.sql` in pg17, owner of `bootstrap-owner.ts`,
Attendant created by the screen (invitation › create account › email confirmation),
`next build` (exit 0 in both trees) + `next start`, no real Google, no AI,
without Resend. The owner's Google was seeded by SQL, versioned alongside the images.
Ruler and measurement for each case in `evidence/triagem-15set-l10/README.md`.

| # | Case | Result |
|---|---|---|
| L10.1 | #882 — day off (workday until 11:00 pm, São Paulo) does not offer panel time; the next day offers 21:00 | **PROVED ON SCREEN** — Thursday 5:00 pm, "Other hours" open (fitting by drawing); Friday 18:30 times with 21:00. **Does not discriminate:** `main` shows the same, because the panel asks for the month from now and the UTC date of `de` already reaches the exception. `evidence/triagem-15set-l10/882-02-quinta-17-folga-sem-horario.png`, `evidence/triagem-15set-l10/882-03-sexta-18-controle-oferece-21h.png` |
| L10.1a | #882 — the owner opens the panel at 9:05 pm on her day off (the case that discriminates) | **PROVED ON SCREEN** — `main`: 9:30 pm, 10:00 pm and 10:30 pm offered on a closed Thursday; batch: 0. Browser clock on 17/09 21:05 −03:00, GET with `de=2026-09-18T00:05Z`. `evidence/triagem-15set-l10/main-882-04-quinta-17-folga-aberto-as-2105.png`, `evidence/triagem-15set-l10/882-04-lote-quinta-17-folga-aberto-as-2105.png` |
| L10.2 | #883 — Attendant, on the owner's agenda with an Google event 10:00–11:00: 10:00 is not offered | **PROVEN ON SCREEN** — 10:00 and 10:30 off the list (count 0). At `main`, the Attendant saw both. `evidence/triagem-15set-l10/883-02-atendente-segunda-21-sem-10h.png`, `evidence/triagem-15set-l10/main-883-atendente-segunda-21-oferece-10h.png` |
| L10.2a | #883 — Attendant tries "Another time" at 10:15 | **PROVED ON SCREEN** — `422 agenda_horario_indisponivel`, legible phrase above Confirm, without the event title. At `main`: `201` and a commitment is born above the owner's Google. `evidence/triagem-15set-l10/883-02-atendente-encaixe-1015-recusado.png`, `evidence/triagem-15set-l10/main-883-atendente-encaixe-1015-marcado.png` |
| L10.2b | #883 — the owner receives the same response | **PROVEN ON SCREEN** — 10:00 out, fit 10:15 with the same `422`. `evidence/triagem-15set-l10/883-03-dona-encaixe-1015-recusado.png` |
| L10.3 | #892 — no owner's Google title appears on the Attendant's calendar screens | **PROVED ON SCREEN** (text and HTML, Week, Day and Month views). But her grid also doesn't draw "Busy" and explains the block stuck with "outside the times you published". **API diagnosis:** REST delivers the title to any member of the organization. `evidence/triagem-15set-l10/892-01-atendente-semana-20-26.png`, `evidence/triagem-15set-l10/892-03-atendente-grade-segunda-21-10h.png` |
| L10.4 | Regression — free fit as owner, and `/admin/meta` | **PROVED ON SCREEN** — 11:15 → `201`, `user/ui`; `/admin/meta` `200` without 5xx (opened by URL). `evidence/triagem-15set-l10/regr-01-dona-encaixe-1115-marcado.png`, `evidence/triagem-15set-l10/regr-02-admin-meta-carrega.png` |
| L10.5 | #883 — Google real (OAuth and sync), manager, AI agent | **NOT MEASURED** |

**Founds outside the lot, reported and not repaired:** (1) for paper `agent`,
`GET /api/v1/team` replies `403`: when opening the Agenda it says "You don't have
permission for this action." and the panel says the commitment is to "You" while
mark on the owner's calendar — same as `main`; (2) the Agenda seed and `GET
/api/v1/agenda/agendamentos` still read Google by embed
`calendar_connections!inner`, which RLS hides from the Attendant — the same cause of
#879 on readers that the batch didn't touch, and fixing it is deciding what she can see
(#892).

---

## J17 — Change organization, including the one that has not been configured `[P0]`

**Why P0:** the organization selector is at the top of every product screen and
is one of the most banal actions in the headline — and it could end in a dead end
exit. `app/app/layout.tsx:51` sends it to `/onboarding` every active organization
without `onboarded_at`; the layout of `/app` leaves the tree entirely and takes the
`TenantSwitcher` together. Who was invited to a new organization and changed
to see what it was **lost the way back**: in the wizard there were "Terms of
Usage", "Privacy Policy" and a disabled "Continue" — measured in
snapshot of a CI failure (run 33164258175), not deducted. The real way out was
clear website data.

**How the defect appeared, and why it was hidden:** it was not
reported by no one — came out of a red `main`. Two seeds
(`seed-e2e-funis` and `seed-e2e-duas-organizacoes`) inserted into `organizations`
with the same slug and different columns, and whoever ran first won. With the org
test arriving without `onboarded_at`, `agenda-escopo-da-organizacao` failed
with `element(s) not found` in the selector. The harness repair returned the IC to the
green; the product defect he exposed survives this repair, and that's what
This journey is captivating.

| # | Case | Result |
|---|---|---|
| J17.1 | Switching to an unconfigured organization leads to the wizard — the target is correct, the organization was not configured anyway | **PASS** — `troca-de-organizacao-tem-volta.spec.ts` |
| J17.2 | The organization selector **doesn't** survive redirect (which is why the wizard needs its own output) | **PASS** — same spec, `toHaveCount(0)` |
| J17.3 | The wizard offers the way back, and going back brings you to the BEFORE organization (checked by name, not by "left there") | **PASS** — same spec. Evidence: `evidence/onboarding/troca-de-org-tem-volta.png` |
| J17.4 | Without another organization, control does not exist — promising empty action is decorative control | **PASS** — `tests/unit/onboarding-tem-saida.test.tsx` |
| J17.5 | Swap **navigation**: `setActiveOrg` revalidates `/app`, not `/onboarding`, and without `replace` the click would appear to do nothing | **PASS** — same unit |
| J17.6 | Two seeds do not create the same organization (the class, not the instance) | **PASS** — `tests/unit/seeds-nao-disputam-organizacao.test.ts`, with positive control against blind regex |

**Assertions have been proven red before:**

| Sabotage | Forecast | Measured |
|---|---|---|
| The layout returns to not mounting the output (the state it was before) | J17.3 red, `agenda-escopo` green next | **exactly that** — the fence discriminates, does not react to any damage |
| The output never renders | 3 red units | **3** |
| Exchange without browsing | 1 red unit | **1** |
| Shared slug goes back to seed | the seed gate fails naming the two files | **failed**, with `e2e-segunda-org ← seed-e2e-duas-organizacoes.ts + seed-e2e-funis.ts` |
| Old seed restored (`git show HEAD~1`) and re-seeded | `agenda-escopo` fails as in CI | **failed** with `não terminou` + `element(s) not found`, literal |
## J18 — The follow-up is hosted without a scheduler `[P0]`

**Why P0:** for those who **don't have** VPS `scheduler` — hosting without cron
minute, or installation in which the service did not increase; It's the whole scenario
runbook [`relogio-http.md`](../runbooks/relogio-http.md) — the
External clock is not convenience: it is the **sole** driver of follow-up. And the failure
is silent: follow-ups don't go through, no one receives an error, and the installation
looks healthy.

**What existed measured TEXT.** `tests/unit/relogio-hobby-workflow.test.ts`
checks that `.yml` cites the tick path, the variable and `exit 1` — anchors the
file contract, does not prove that a hit does anything. No testing, in
nowhere, it ended up hitting the route. It was item 2 of issue #366.

**The sender is external on purpose.** `execFileSync("curl", …)` — other
process, without browser context, without cookie: it is literally the command that
`comandoCurlDoRelogio()` generates and the runbook tells you to paste it into cron-job.org.
`page.request` would share the test context and prove less, since the
route is at `PUBLIC_PATHS` precisely because whoever calls it does not have a session.

Spec: `tests/e2e/relogio-http-cron-externo.spec.ts` (`SPECS_PARTE_1`).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J18.1 | Wrong secret is refused | 403 **and** enrollment does not move | PASS |
| J18.2 | 1st beat executes `wait` | schedule waiting for the future, `steps_taken` rises | PASS |
| J18.3 | 2nd beat, deadline expired, move forward | `current_node_id` reaches the final node | PASS |

**Two beats, not one — measured.** The first version of the case expected progress
in a single beat, and the run returned `{claimed:1, advanced:0, scheduled:1}`: one
expired enrollment *stopped* on a node `wait` means "it's time to EXECUTE the
wait", and executing a wait is **scheduling** the wait. Advancement only comes on beat
after the deadline — which is exactly what an external cron does, beating every few
in a few minutes. The fixture clock is advanced between the two because the
`wait` minimum is 5 min per product rule (`graph-schema.ts` refuse
`duration_ms` below `300000`; with `1` the tick returns `failed: 1`).

**Sabotaged, with the prediction declared before running:**

    auth accepts any secret -> case 1 red, cases 2/3 green
    tick responds 200 and doesn't think
      what to move forward (empty claim) -> case 1 green, cases 2/3 red
    restored -> 2 of 2

**NOT COVERED, declared:** the `.github/workflows/relogio.yml` itself — it is born
turned off (`RELOGIO_LIGADO`) and the Actions of a fork would exercise it, not
this job. What has been proven is that **the beat has an effect**; that the scheduler
GitHub fires at GitHub's time.

---

## J20 — The AI only serves those with an eligible origin (gate opt-in per channel) `[P0]`

**Why P0:** found by the product owner in a number that is also WhatsApp
his personal/business — the AI automatically responded to current customer, owner
of developer, personal contact, supplier and old conversation. O
DeskcommCRM responds `allow by default` (posted agent to session → responds
all inbound); in a number shared with people, this is AI taking over the conversation
that wasn't hers.

**Code context:** OPT-IN gate per channel —
`channel_sessions.metadata.ai_gate = 'allowlist'` (absent / `'open'` =
today's behavior). With gate, the AI only responds when
`contacts.ai_authorized_at` is set (by an eligible source) and within the
window `AI_ALLOWLIST_TTL_DAYS`. The decision is `lib/ai/elegibilidade/gate.ts`
(pure), consulted by the drain (`lib/agent-engine/edge/crm/drain.ts`, decides
enqueue) and in turn (`lib/agent-engine/agent/inbound-turn.ts`, decide
rotate). Sources that authorize: Respondi webhook
(`app/api/v1/webhooks/in/[token]`), campaign match on ingestion
(`lib/channels/pos-entrada.ts` × `organizations.settings.campanhas_whatsapp`),
action `send_ai_message`, manual resume (`lib/escalacao/retomada.ts`).

| # | Case | Expectation | Coverage |
|---|---|---|---|
| J20.1 | Current customer says "good evening" (gate allowlist, unauthorized contact) | AI DOES NOT respond; conversation becomes human | **UNIT** — `gate.test.ts` "test 1/3/4/9", `drain.test.ts` "gate allowlist + contact NOT authorized" |
| J20.2 | Current customer with open conversation, unauthorized | AI DOES NOT respond (conversation status does not matter) | **UNIT** — `gate.test.ts` "test 2" |
| J20.3 | Personal contact send message | AI DOES NOT respond | **UNIT** — covered by J20.1 (same rule) |
| J20.4 | Supplier sends commercial proposal | AI DOES NOT respond automatically | **UNIT** — covered by J20.1 |
| J20.5 | 3 day old conversation; publish agent | publish DOES NOT trigger anything (`ai_agent.published` has no consumer) + the drain skips event surpassed by most recent inbound | **UNIT** — `drain.test.ts` "event surpassed by most recent inbound"; **CODE** — grep: zero consumer of `ai_agent.published` |
| J20.6 | New submission Responded → the contact is eligible | AI can respond to lead feedback | **UNIT** — arrow webhook `ai_authorized_reason='respondi:<form>:<sub>'`; **E2E** — `tests/e2e/j20-elegibilidade-respondi.spec.ts` (real submission at source URL → `ai_authorized_at` stamped → return via WhatsApp generates `job_queue` `inbound_turn`; CONTROL: number without Responded on the same channel → event `done` without job) |
| J20.7 | Second round of Respondi (days later, lively conversation) | AI continues to serve (keep-alive renews the stamp) | **UNIT** — `gate.test.ts` "test 6/7"; keep-alive at `inbound-turn.ts` |
| J20.8 | New campaign message with authorized identifier | AI can take over | **UNIT** — `campanha.test.ts` "test 8" |
| J20.9 | New generic "hi" message | AI DOES NOT respond | **UNIT** — `campanha.test.ts` "test 9" + `gate.test.ts` |
| J20.10 | Conversation tagged human_only (`force_human`) | AI never responds until explicit reactivation | **UNIT** — `gate.test.ts` "test 10", `drain.test.ts` "force_human" |
| J20.11 | Follow-up on eligible Respondi lead | works | **CODE** — silence-sweep only blocks what the gate blocks |
| J20.12 | Follow-up on current client (unauthorized, gate allowlist) | DO NOT curl | **CODE** — `silence-sweep.ts` `loadSilentContactIds` queries the shared rule and skips `!permitidoPeloGate`; **E2E** — `tests/e2e/j20-elegibilidade-followup.spec.ts` (silence stream published by API + real cron: silent authorized → born `followup_enrollments`; silent NOT authorized, same channel → no enrollment) |
| J20.13 | Worker restart with event backlog pending | zero triggers: each event whose inbound has already been overcome becomes `done` without a job | **UNIT** — `drain.test.ts` "event surpassed by most recent inbound" |
| J20.14 | Old submission (outside TTL) | DO NOT reactivate the AI alone | **UNIT** — `gate.test.ts` "old submission (outside window)", `drain.test.ts` "authorization EXPIRED" |
| J20.15 | Org NO published agent version (legacy path `ai-response-worker`), gate allowlist, unauthorized contact | IA does NOT respond in this way either | **UNIT** — `ai-response-worker-elegibilidade.test.ts` (skip `nao_elegivel_para_ia` before reading message; reading legacy candidates at `ai_agents` comes first — no candidate, exits with a query; fail-closed on read error) |
| J20.16 | FIXED TEXT follow-up drained inline (`enviarTextoFixoPendente`, no worker), unauthorized contact | DOES NOT send; job becomes `done` | **UNIT** — `enviar-texto-fixo.test.ts` "NOT eligible conversation" (+ fail-closed returns to `pending`) |
| J20.17 | Angry old client (gate allowlist, unauthorized) → sentiment worker fires `low_sentiment` | `triggerHandoff` DOES NOT trigger: without "a human will assist you", without changing the status of the conversation | **UNIT** — `handoff-orchestrator-elegibilidade.test.ts` (`bloqueioPorAllowlist` and `conversa_silenciada` bar; fail-closed on error) |
| J20.18 | I respond to the customer by hand via my WhatsApp in an authorized conversation | AI stops in that conversation for a TERM renewed with each new human speech — that of the COMPANY (`settings.routing.manual_reply_silence_minutes`, Settings › Service, 5 min to 24 h; standard `PRAZO_DO_SILENCIO_MS`, 60 min; diagnosis of @gaberaldo-svg on #2005: clinic that serves all day on the cell phone and never saw the AI return) —, WITHOUT deleting `ai_authorized_at`; returns alone when the deadline expires, or rather by "returning to automatic" | **UNIT** — `atendimento-manual.test.ts` (the two ends of the deadline measured by the real engine `decidirElegibilidade`, renewal, and what NEVER shortens: `'infinity'` of the formal handoff and longer window) + `waha-ingest-atendimento-manual.test.ts` (via `dispatchWahaEvent` real; echo of the sending itself DOES NOT pause) + source guard in Zernio + wiring in `handoff-fantasma-fiacao.test.ts` + the company deadline in `atendimento-manual.test.ts` (15 min recorded; error/exception when reading the setting yet pause with 60; `#off` nor query) and invalid values in `prazo-silencio-knob.test.ts` + the field in `app/app/settings/atendimento/_form.test.tsx`; **E2E** — `tests/e2e/j20-elegibilidade-atendimento-manual.spec.ts` (genuine `fromMe` webhook → `bot_silenced_until` finite and future, never `'infinity'`, + trace; `ai_authorized_at` intact; 2nd message RENEW the deadline; screen shows the seal; "return to automatic" releases the lock and authorization continues) |
| J20.19 | Stopped worker wakes up with backlog; two old inbound with the SAME `sent_at` | the "last inbound" is the most RECENT (by `created_at`), never the one with the highest uuid — the old event is skipped | **INVARIANT** — `tests/invariants/drain-recencia-inbound.test.ts` (Postgres real) + `drain.test.ts` saves the clause `coalesce(sent_at, created_at)` |

**Sabotage that confirms:** removing the veto `sem_autorizacao` from
`decidirElegibilidade`, `gate.test.ts` and `drain.test.ts` fail; restored,
green. For J20.19: `order by id desc` alone elects the OLD message — the
invariant itself proves this in the sanity assertion.

**Send path coverage (R1 — no shortcuts):** the gate
(`lib/ai/elegibilidade/gate.ts`, pure rule) is consulted by ALL producers
auto-response: drain + agent-engine shift (`consulta-pg.ts`),
`ai-response-worker` legacy, `enviarTextoFixoPendente`, `runAgent` legacy
(`lib/ai/runtime/agent.ts`), `triggerHandoff` and the sentiment worker
(`consulta-supabase.ts`). `send_ai_message` is eligible origin (authorize and then
send). All fail-closed: eligibility reading error → does not respond.

**E2E (fresh VPS style environment):** J20.6, J20.12 and J20.18 have their own spec
(`tests/e2e/j20-elegibilidade-*.spec.ts`), running in CI job `e2e`. Seed
shared `scripts/seed-e2e-elegibilidade.ts` (channel with `ai_gate='allowlist'`
+ validated credential + funding source); raw SQL helpers
`scripts/e2e-elegibilidade-helpers.ts` (runs 1 tick of the real `drainTick` — the suite
does not rise worker —, reads `job_queue`/`event_log`/`followup_enrollments`, sows the
two gate start states). Respondi's submission and WAHA's messages
enter via the app's REAL routes (`/api/v1/webhooks/in/:token`,
`/api/v1/webhooks/waha/:token`). The published agent is SETUP via helper because
`POST /api/v1/ai/agents` requires role `admin`/MFA and the agent is not the one under
test.

**Channel test mode (issue #573):** Connections › Configure AI access
now exhibits pre-go-live by phone list and opening to the public with
confirmation. New channels are born in testing with an empty list; the previous ones
preserve the gate. Pre-go-live does NOT accept origin-based authorizations such as
list substitutes. Contract in [pre-go-live-whatsapp](../specs/pre-go-live-whatsapp.md).

| # | Case | Expectation | Coverage |
|---|---|---|---|
| J20.20 | Register testers before first contact | Only the listed phone is eligible, even if another contact is authorized by origin | `tests/invariants/pre-go-live-canal.test.ts`, `gate.test.ts`, `consulta-supabase.test.ts`, `drain.test.ts` |
| J20.21 | Administrator saves, reloads, removes, opens and returns to the test | Persistent list by channel, empty list blocks all, opening requires confirmation | `tests/e2e/pre-go-live-whatsapp.spec.ts`, real auth and banking, desktop and mobile |
| J20.22 | Close the channel during response generation | Sink does not send automatically; human response remains permitted | `tests/unit/messages-handler-desfechos.test.ts` |
| J20.23 | Remove tester pending response | Watchdog rereads the list and fails the message without reaching the transport; reading error also does not send | `tests/invariants/agent-watchdog.test.ts` with real HTTP database and receiver; `session-reconciler.test.ts` |

**Remaining debt:** `campanhas_whatsapp` editor and allowlist activation
BY ORIGIN they continue by script/SQL (`scripts/ativar-gate-elegibilidade-ia.ts`).
The dashboard does not silently convert this legacy mode to test or open.

**Debt in `campanhas_whatsapp`:** field `agent_id` of a campaign is accepted
in the schema but **NOT routed** — the match only makes the contact eligible
(`ai_authorized_reason = campanha:<id>`); whoever takes the turn is always the
session published router/agent. Forwarding by campaign requires taking
`agent_id` in the payload of `ai_agent.dispatch_requested` and `resolve-turn-agent`
respect it. `label`/`segmento` are display-only (screen dependent).

---

## J7 — Exploration complete `[P2]`

Walk through ALL navigable routes logged in as admin and as agent: settings, contacts,
LGPD anonymize, /admin (platform), error pages (403/503/not-found), empty states.
Criteria: no screen breaks, no stack traces, no raw error text.

---

## Mapping findings (pre-run) — correction candidates

| ID | Found | Origin | Severity |
|----|--------|--------|-----------|
| M1 | `supabase/config.toml` crashes `major_version = 15`, but `baseline.sql` requires PG17 (`GRANT MAINTAIN`) — open-source contributor does not upload local environment | reproduced | Bullish (DX) |
| M2 | `docs/deploy-selfhost/README.md` manual trail does not configure drain cron → automations dead in silence | explorer webhooks | High |
| M3 | ~~README self-host points repo/image `deskcommcrm/*`; kit uses `melgarafael/*`~~ **FIXED 2026-08-13** — it was a `git clone` from an org that doesn't exist (404) in `docs/deploy-selfhost/README.md:26`. An external consultant read this string and concluded that compose pointed to an unlinked org; compose always pointed to `melgarafael`. | explorer webhooks | — |
| M4 | `INVITE_TOKEN_SECRET` missing → fallback `"dev-fallback"` → forgeable invite on misconfigured VPS | explorer CRM/time | High (security) |
| M5 | AI Gateway key missing → bot mute without ANY feedback in UI | explorer IA | Average |
| M6 | Knowledge sources: upload/configure buttons are "Coming soon" stubs | explorer IA | Average |
| M7 | Sending message with non-WORKING channel is `queued` silent | explorer WhatsApp | Average |
| M8 | Kanban: fractional index collision aborts drag without feedback | explorer CRM | Low |
| M9 | Toasts with raw codes (`db_error`, `invalid_input`) in onboarding | explorer onboarding | Low |
| M10 | Onboarding: skip WhatsApp redirected hardcoded to connect-nuvemshop (step hidden when Nuvemshop off) | J1.6 execution | High (wizard crashed) |
| M11 | Onboarding: invitation without Resend redirected silently, without giving the accept_url | execution J1.8 | High |
| M12 | MFA gate: revalidation of the Server Action dismantled the modal and the user never saw the recovery codes | execution J1.10 | Review |

## Execution order

1. **Phase A `[P0]` first impression:** J1 complete → J2.1-2.2/2.5-2.6 → J5.1-5.2 → J6.1-6.3.
2. **Phase B routine:** J4, J5.3-5.9, J6.4-6.9, J3.1-3.3.
3. **Phase C Live IA + WhatsApp real:** J3.4-3.9, J2.3-2.4 (with Rafael in QR).
4. **Phase D exploration:** J7 + edge cases remaining.

## Bugs fixed in this round of QA

| Bug | Archive | Correction |
|-----|---------|----------|
| M10 | `app/actions/onboarding/skipWhatsapp.ts` | `skipWhatsapp`/`markWhatsappConfigured` redirect to the router `/onboarding`, not to the fixed step |
| M11 | `app/actions/onboarding/sendOnboardingInvites.ts` + `invite-team/_form.tsx` | returns `undelivered[]` with accept_url; UI shows copyable links when email fails |
| M12 | `components/auth/MfaEnrollGate.tsx` + `app/app/layout.tsx` | gate latches the client-side decision; revalidation no longer displays the recovery codes screen |

---

# Session 2026-07-29/30 — installation from scratch on VPS + complete journey

Ambiente: VPS HostGator (143.95.209.17), domain `test-crm.vidagamificada.com.br`,
project Supabase **new and virgin** (0 tables / 0 users / 0 buckets before each
installation), Docker build cache cleared (the VPS actually compiles the worker),
image `ghcr.io/melgarafael/deskcommcrm:latest` — the same one the buyer receives.

Two complete installations from scratch: the first to find defects, the second
(after all corrections published on `main`) as proof. Among them, the bank
returned to virgin state — fix was not validated on top of patched installation.

Name of the organization in the final installation: **"Loja do João QA"** — on purpose with
space and accent, which was the trigger for the #6 defect.

## Defects found and fixed

| # | Where | Defect | How it was proven |
|---|---|---|---|
| 1 | `install.sh` | It died in **silence** (exit 2) with the wrong connection string: `psql` failed within `$( )` under `set -e`+`pipefail` and `2>/dev/null` swallowed the cause | reproduced by pasting the password without URL-encoding; log ended with a yellow warning and the prompt returned |
| 2 | `install.sh` | No URL validation/anon/service_role/connection string | new validators + `test-validators.sh` (19 cases, each rejection asserts the REASON) |
| 3 | `install.sh` | Impossible to correct a wrong answer | `voltar` on any question + conference screen editable by number |
| 4 | `install.sh` | `OPENAI_API_KEY` never asked → RAG and audio transcription turned off silent | `lib/env.ts:181` consumes the variable; the `.env` generated did not have it |
| 5 | `README` | No VPS installation commands; the only block was the dev Quickstart | reading the published README |
| 6 | `_common.sh` | Name with space broke **the 4 help scripts** (`.env` read with `source`) | `reset-mfa/reset-password/healthcheck/backup` died with `QA: command not found`; after the repair, exit 0 with the **same** `.env` |
| 7 | `install.sh` | `SENTRY_DSN` documented but never written in `.env`; telemetry without warning | grep on generated `.env` |
| 8 | onboarding WhatsApp | Expired QR = dead end pointing `http://localhost:3030` (non-existent on a VPS), no retry | session was `FAILED` ("QR refs attempts ended") and the screen only offered "Skip"/"Already configured" |
| 9 | `Stepper` | Frozen in step 1 on the 6 screens: read `x-pathname`, header that **nothing** in the project writes (there is no middleware) | after repair: `1 Boas-vindas → 2 WhatsApp → 4 IA → 5 Time → 6 Concluído` |
| 10 | 3 lead forms | `249.90` recorded **2,499,000 cents** (R$ 24,990.00), without warning | `value_cents` on the bench; single parser at `lib/money.ts` + screen echo |
| 11 | AI onboarding | Agent created **would never respond** (no published version) and the list said "Published" | the JOIN that both runtimes use returned 0 rows; today returns the agent |
| 12 | pipeline seed | "Separation" and "After-sales" stages without accents in the main frame | migration 0092 + baseline appendix |
| 13 | `update.sh` | Update stopped after `git pull` stuck the CRM in the old image **forever** ("already in the latest version") | local digest `273079c8` ≠ remote `bb402c13` with git up to date |
| 14 | API Tokens | Impossible to issue token that uses **MCP**: `mcp:read`/`mcp:write`/`role:manager` was missing from the screen catalog | every tool responded "Token missing required scope 'mcp:read'"; today token created by the screen calls the tools |
| 15 | `lib/mcp/audit.ts` | **No** actions via MCP were audited: tool name went to `resource_id` (uuid) and token id to `actor_user_id` (FK) | container log + `select count(*) where action='mcp.tool_called'` = 0; today records |
| 16 | `lib/audit/index.ts` | Audit failure only made `console.error` — that's what kept #15 invisible | doctrine demands alert at Sentry |
| 17 | follow-up/snooze crons | **95% of the audit log** was empty cron hit (1,175 of 1,236 lines in ~9h stops) in an append-only table with 5 year retention | count by `action` |

## J35 — Find where each optional feature connects `[P1]` (2026-09-28)

**Origin:** request from the maintainer (doc 73; drawing in doc 80) — "so far no
I understand where the places to activate/deactivate are." The modules were connected to a
screen called "Behavior", company keys on at least nine screens, and
server-dependent resources on no screen.

| Case | Spec | Status |
|---|---|---|
| Company Admin goes to Settings › Optional features via the hub, sees the list and the **Adjustment** of "The conversation stays with the person who answered" takes you to Service distribution | `tests/e2e/recursos-opcionais.spec.ts` | IC (e2e) |
| Server owner finds **Optional features** in the Admin menu; the screen has Modules, Behavior and Depends on server (read only, "configured"/"not configured") | ditto | IC (e2e) |
| New module/port not on the fail list | `tests/unit/recursos-opcionais-catalogo.test.ts` | unit |
| **Turn on the module via the screen, the screen tells you the way, the door appears in the CRM HUB ("See everything in CRM"), turns it off and it leaves** | `tests/e2e/recursos-opcionais.spec.ts` | IC (e2e) |
| Every module line answers "where it appears": either it has a port in the menu, or it declares where it is | `tests/unit/porta-do-modulo-ligado.test.tsx` | unit |
| Module connected lights up the door even in the "simplified" preset; choose item-by-item from the company continues to send | ditto | unit |
| Turning on/off revalidates the layout of `/app`, not just `/admin/sistema` | `app/actions/settings/updateModuloDaInstalacao.test.ts` | unit |

> The column said `PARTE_2` and the spec is at `SPECS_PARTE_6` — partition number
> ages alone with each rebalancing of `e2e.yml`. Who needs the number
> reads the source: `grep -n recursos-opcionais .github/workflows/e2e.yml`.

**Not covered by screen:** manager seeing the list without admin screen buttons
(rule no `page.tsx`, no spec); SIP telephony is "you can't see it from here" —
she lives in the containers, out of reach of the app.

### Findings of 2026-10-08 — "I called and it doesn't appear in the CRM": TWO measured, one preventive, and the real cause found later

Maintainer's report: *"the modules that are activated here, they do not appear in the
CRM. In addition to being in an area of optional resources, different from 'modules'
even though they have the same objective."* The module gate was never the problem — it
always released the door as soon as the module entered the list. The symptom came from
other places — TWO measured and one preventive:

| # | Found | How it was measured | Repair |
|---|---|---|---|
| 20 | 🟠 **The switch screen did not say where the module would appear.** The data existed (`portaDoModuloNaEmpresa`, read from the menu) and had ONE consumer: `/app/settings/recursos`, the COMPANY screen. The CALLER screen did not receive it | `grep -rn portaDoModuloNaEmpresa` returns 1 consumer, and he is not `/admin/sistema` | `lib/navigation/onde-o-modulo-aparece.ts` + the phrase on each line, before and after calling |
| 20b | 🟠 **Two of the six modules per switch do not create any port in the CRM** (`cobranca`, `login_codex`) — calling and searching in the menu was looking for what doesn't exist | zero occurrences of them as `modulo:` in `lib/navigation/catalogo.ts` | each one declares `foraDoMenu` and the screen says it in all letters; invariant fails new module unresponsive |
| 21 | 🟡 **PREVENTIVE, not measured.** `updateModuloDaInstalacao` only revalidated `/admin/sistema`, and the sister who also works on the menu (`atualizarInterfaceDaEmpresa`) already did `revalidatePath("/app", "layout")` with the reason written. The line entered by ANALOGY | ⚠️ **what was NOT measured:** the e2e step uses `page.goto` (full navigation) and states in the hub `/app/crm`, which reads `modulosLigados()` for each request — it would be green with or without the line. Real measurement requires navigation by the CLIENT, with the router's cache at stake | the same line as the sister; the defect remains **not demonstrated** |
| 22 | 🟠 **Company in the "simplified" preset never via module port.** `destinosDaInterface` treated the two origins of `chosen` the same, and `SIMPLIFICADA` is the PRODUCT list, written before there was an optional module | ⚠️ **the first measurement was in RAW form** `{ preset: "simplificada" }`, which production never delivers: `combinarInterfaces` (the path of `lib/auth/server.ts`) converts any choice into `{preset:"completa", destinos:[…]}`. The repair was DEAD CODE and the 5 red ones measured an entry that doesn't exist. The measurement that counts is `combinarInterfaces` | preset survives combination when neither side wrote list; a person's explicit list keeps sending |

### THE REAL CAUSE of the report, only found in the review (2026-10-08, owner's decision in doc 124)

The above findings are real (two measured, one preventive) and **none of them were what the maintainer stumbled upon**. The cause is more
simple, and a skeptic found it by reading the catalogue:

| # | Found | How it was measured | Repair |
|---|---|---|---|
| 23 | 🔴 **The module screens are not in the side menu.** Every port with `modulo:`/`capacidade:` has `sidebar` ABSENT, and in the type this is explicit: `NavMetadata.sidebar` = "Absent = only in the hub". The filter for `sidebarGroups` is `d.sidebar \|\| (!group.hub && settings?.destinos)` — so they only appear in "See all in CRM". And the text I had written said "CRM › Companies", **telling me to look in the daily menu** | the number changes, so count in the source: `grep -cE '^\s+(modulo|capacidade): "' lib/navigation/catalogo.ts` (9 in `a2da47c5f`, 10 in the main of 09/Oct, which won `financeiro`), and none of them declare `sidebar`; the comment in the catalog itself says "NO sidebar… this trio lives in the hub so as not to reopen the pixel race" | the text starts to say the path WITH the hub step ("CRM › See all in CRM › Companies"), derived from the catalog |
| 23b | 🟠 **I reproduced the same defect in prose.** `login_codex`'s text said "AI Agent › Credentials", and `/app/ai/credentials` is ALSO just-in-hub — the real path has "See All in AI". No guard read that field | the skeptic measured the `sidebar` of that screen; I confirmed before fixing | the path became DERIVATIVE (`caminhoDaPorta`), and a guard prohibits `›` in free text from `foraDoMenu` |

**Why the door did NOT go up to the side menu:** the menu was measured at 15 items with clearance 0 to
1280×900, and `crm_b2b` alone adds 3. I took three exits to the owner with the cost of each one and he
chose to keep it in the hub and fix the text (**option B**, recorded in
`~/DeskcommDecisoes/Decisão PRs - rafael/124 — …`). The option to go up to the menu (or just go up to the first
port of each module) remains available if expectations change.

**What the investigation measured and did NOT fix** — it’s a product decision, not
defeito: the four surfaces where something is "installed" remain separate —
`/admin/sistema` (Modules block, 6 switches), `/admin/modulos` (ADR-0002,
module with its own table; the catalog has 1), `/admin/extensoes` (read only the
installation catalog) and `/app/extensions` (the declarative extension, e.g.
company). The second half of the maintainer's report is about this fragmentation.

## J36 — Ask the collection without leaving the conversation `[P1]` (2026-09-28)

**Origin:** #1869 (F1+F2), contributed by @webtecnica on #1877. The attendant
consult the company's material through the "Collection" box in the conversation panel, with the
same search that AI uses; the question becomes a line at `knowledge_searches` with
`author_kind='human'`, and Evolution shows it in its own graph.

| Case | Spec | Status |
|---|---|---|
| Attendant opens the conversation, asks in the "Collection" box and receives the diagnosis (empty collection, or 409 missing key), never the generic error | `tests/e2e/busca-na-conversa.spec.ts` | CI (PARTE_3) |
| 429 per person/organization, question > 1000 characters, agentId non-uuid, 409 no key | `app/api/v1/ai/knowledge/busca/route.test.ts` | unit |
| Search for the team outside the agent's gaps and in a series of its own | `lib/ai/evolution/aggregate.test.ts` | unit |

**Not covered:** the search with indexed material and real embedding key (none
e2e of the CI has a key); the graphic "Team queries to the collection" on screen.

## J37 — Suspending a company shuts down the AI and its submissions `[P0]` (2026-09-29)

**Origin:** PR 1 of reseller charge
(`docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md`, §1.3, §4 and §9).
Before, snoozing only took the person off the screen: the AI, the follow-up, the automations,
the API token and MCP continued to work, and anyone who had read-only access to the
panel suspended and reactivated companies.

| Case | Spec | Status |
|---|---|---|
| Those who are read only click on Suspend: the response is 403 `forbidden_scope`, the screen shows the error, and the company remains active | `tests/e2e/suspensao-administrativa.spec.ts` | CI (PARTE_6) |
| The owner suspends it through the screen; the scheduled shift and the response in the queue become `failed`; the gate (by real PostgREST) starts denying | ditto | CI (PARTE_6) |
| Status, queue and event change in a single transaction (`fn_suspender_organizacao`): within it the event already exists, and the rollback undoes the status, event and the scheduled shift together. The screen only checks the result after | `tests/invariants/org-suspensa.test.ts` | test:db |
| The admin of the suspended company lands in the hub: request from LGPD opening in the hub itself; clicking on "Return to" the company that operates takes you to its inbox | `tests/e2e/suspensao-administrativa.spec.ts` | CI (PARTE_6) |
| `/app/inbox` returns to the hub; company token `dsk_` responds 403 `org_suspended` | ditto | CI (PARTE_6) |
| Capture by `webhooks/in/[token]` is recorded during suspension; neither `llm_calls` nor outgoing message is born | ditto | CI (PARTE_6) |
| The attendant at the suspended company reads "Notify your company administrator", without LGPD; "Exit" ends the session and sends `/app` to login | ditto | CI (PARTE_6) |
| The owner reactivates: nothing comes out in a burst, and the Central shows the warning that leads to the Inbox | ditto | CI (PARTE_6) |
| The reactivation notice only counts conversations that are not part of a group, it just says the fact, and the guidance says to look in the Queue and Automatic tabs (in a company with AI, the conversation without an owner is in Automatic) | `tests/invariants/org-suspensa.test.ts`, `lib/ai/inbox-destino.ts` | test:db |
| Hub: operating company returns to `/app`, invalid request drops on the list, failed reading launches | `app/account-suspended/page.test.tsx` | unit |
| The reactivation notice only goes to the Inbox for those who respond, and never by reference | `lib/ai/inbox-destino.test.ts` | unit |
| The scheduler skips the follow-up of the stopped company, in the real Postgres | `tests/invariants/cron-org-parada.test.ts` | test:db |
| The calendar reminder does not go out or open a conversation for the stopped company | `tests/unit/lembrete-pula-org-parada.test.ts` | unit |
| Suspension in the middle of sending does not pause prospecting or remove the recipient from the campaign | `tests/unit/prospecting-worker.test.ts`, `tests/unit/suspensao-nao-dispara-campanha.test.ts` | unit |
| Anyone who has read-only access to the panel and is a regular member of a company does not delete its data | `tests/unit/zona-de-perigo-apaga-so-a-propria-org.test.ts` | unit |

**Not covered by the screen:** suspension for non-payment and the
payment at the hub (PR 3a); silent AI with a real published agent (the
spec does not publish an agent — the one who proves the veto is `lib/ai/elegibilidade/gate.test.ts`,
`tests/invariants/org-suspensa.test.ts` and gate control in the spec itself);
APPROVE a request from LGPD via the hub (the spec opens the request, does not approve it).

**Evidence:** `evidence/suspensao-administrativa/leitura-recusada.png`,
`evidence/suspensao-administrativa/hub-admin.png`,
`evidence/suspensao-administrativa/hub-pedido-lgpd.png`,
`evidence/suspensao-administrativa/hub-atendente.png`,
`evidence/suspensao-administrativa/central-apos-reativar.png`.

## J41 — The owner creates plans and the limits of people, numbers and AI are truly valid `[P1]` (2026-09-30)

**Origin:** PR 2 from dealer charge
(`docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md`, §2.2, §2.3, §5, §7(g)(h), §9).
The `MODULO_COBRANCA` key cannot yet be turned on via the screen (it remains in
`MODULOS_AINDA_NAO_LIGAVEIS` until PR 3a), then the cases with the key on
they record `platform_config.MODULO_COBRANCA='ligado'` directly into the bank via the fixture.

| Case | Spec | Status |
|---|---|---|
| The owner finds the Billing door, creates a plan (1 person, 1 number, 5 days) and assigns it to company B using the tenant's card | `tests/e2e/cobranca-suspensao-e-limites.spec.ts` | CI (PARTE_6) |
| B's admin sees the free trial track; the invitation with a full plan is declined before the email, with the plan message | ditto | CI (PARTE_6) |
| Reactivate member above ceiling via session API: `PT402` goes through real PostgREST and becomes 409 `plan_limit_reached` | ditto | CI (PARTE_6) |
| Billing Shows Free Trial and Usage 1 of 1 | ditto | CI (PARTE_6) |
| B suspended due to charges: the owner sets a deadline for the card and B returns; suspended again, turning off the switch in /admin/sistema releases it and the port disappears | ditto | CI (PARTE_6) |
| Without the key: new tenant form, tenant panel, /admin/system, Billing and menu as before; no track; Optional features at no charge | `tests/e2e/cobranca-desligada.spec.ts` | CI (PARTE_6) |
| The two tables: form, vocabulary, grants, dead columns outside | `tests/invariants/cobranca-tabelas.test.ts` | test:db |
| Isolation: admin of A reads only A; `agent` does not read; the session does not write; `cobranca_planos` invisible | `tests/invariants/cobranca-isolamento.test.ts` | test:db |
| The plan limit: null with the key off, exempt or without a ceiling; resource out of vocabulary = 22023 | `tests/invariants/cobranca-limite-do-plano.test.ts` | test:db |
| Seats: ceiling 2 → 3rd member `PT402` with the message that the app reads; competing entries → one pass; provisional by session → `42501` | `tests/invariants/cobranca-assentos.test.ts` | test:db |
| Channels: same with unarchiving, changing organization, reconnecting the already active number and `wacalls` outside the account | `tests/invariants/cobranca-canais.test.ts` | test:db |
| Free trial upon creation: key on + registration plan → `trial`; created by platform admin → nothing; key off → `settings.plan` as before | `tests/invariants/cobranca-trial-na-criacao.test.ts` | test:db |
| Suspension due to charges saves the person exempt; reactivating resets the warning; turning off only releases charging charges | `tests/invariants/cobranca-suspensao-e-liberacao.test.ts` | test:db |
| AI ceiling of the plan at Postgres real; org budget does not reflect plan warning | `tests/invariants/teto-do-plano.test.ts` | test:db |
| Notice of the plan and notice of the budget coexist without retracting each other | `tests/invariants/cobranca-aviso-do-plano-e-do-orcamento.test.ts` | test:db |
| AI ceiling of the plan: own key never blocks; exempt purpose follows; `AI_BUDGET_ENFORCEMENT=off` hang up | `lib/agent-engine/edge/llm/orcamento.test.ts` | unit |
| The living map mirrors neighboring maps and no piece is an island | `tests/unit/mapas-de-arquitetura.test.ts` | unit |

**Evidence** (generated by PARTE_6 e2e in CI and versioned from the artifact
`evidencia-parte-6`): `evidence/billing-plans-and-limits/admin-cobranca-planos.png`,
`evidence/billing-plans-and-limits/tenant-card-cobranca.png`,
`evidence/billing-plans-and-limits/convite-recusado-pelo-plano.png`,
`evidence/billing-plans-and-limits/billing-teste-gratis.png`,
`evidence/billing-plans-and-limits/sistema-desligar-libera.png`,
`evidence/billing-plans-and-limits/desligada-novo-tenant.png`,
`evidence/billing-plans-and-limits/desligada-billing.png`,
`evidence/billing-plans-and-limits/desligada-recursos-opcionais.png`.

**Not covered by the screen:** turn on the key via the screen (PR 3a, when it comes out of
`MODULOS_AINDA_NAO_LIGAVEIS`); payment, warning rule and suspension
automatic for non-payment (PR 3a); the acceptance of an invitation refused by the
limit (proved at `tests/invariants/cobranca-assentos.test.ts` and at
`lib/auth/aplicar-convite.test.ts`, not through the screen); the plan's AI ceiling
blocking a conversation with a published agent (proven in unit and Postgres
real, not on the screen).

## J43 — The first charge: the owner connects to Stripe, the customer signs, delays, is suspended and returns alone when paying `[P0]` (2026-09-30)

**Origin:** PR 3a of reseller charge
(`docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md`, §3.2, §6.1, §7(a)–(f), §8, §9, §12).
It is P0 because it is the first impression of those who install it to sell: if the first charge does not close the cycle, there is no product to resell. It covers what J41 (PR 2) left for this PR: calling via the screen, payment, ruler and automatic suspension.

| Case | Spec | Status |
|---|---|---|
| The owner turns on "Billing for your customers" in /admin/sistema and finds the Billing | `tests/e2e/cobranca-revendedor.spec.ts` | CI |
| Connects to Stripe under test: TEST MODE seal, only the last 4 of the key on the screen, encrypted key and outside the audit; webhook without `invoice.created`; portal without changing plans | ditto | CI |
| Adjust the tolerance in the Ruler tab; create two plans and choose the one from registration | ditto | CI |
| The customer registers and receives a free trial; the track leads to the plane; Subscribe opens hosted checkout; the return shows "1st scheduled charge" | ditto | CI |
| The notices arrive signed and are just a pointer (`{id,type}`, null org, without headers); wrong signature → 401 | ditto | CI |
| The 1st charge paid becomes "On time" and marks the checklist; the email step is open, pointing to /admin/email | ditto | CI |
| Changing plans after the test: "valid from DD/MM", without prorating, and the plan only changes when paid | ditto | CI |
| Delay: notice in the Center and banner with the payment link; final notice; suspension only 48 hours after it | ditto | CI |
| In the hub, "I've already paid" without paying does not reactivate; pay the reactive invoice alone, without a burst, with a review item | ditto | CI |
| The double and the adapter speak the same language (headers, idempotence, basil forms, warning signature) | `tests/unit/cobranca-duble-fala-a-lingua-do-adaptador.test.ts` | unit |
| The test base is only valid in loopback and with the app in loopback | `lib/cobranca/provedores/base-de-teste.test.ts` | unit |
| The living map has the money path from end to end | `tests/unit/mapas-de-arquitetura.test.ts` | unit |

**Not covered by the screen:** publication (exchange of test key for production key, D-7); "Become exempt" with a live signature at the provider; the warning of 80% of the AI cap; the email for notifications (fresco does not have sending configured, and the checklist shows this); the cancellation of redacted org. Where they are proven: in the unit tests of the routes and the ruler (`lib/cobranca/regua.test.ts`, `lib/cobranca/estado.test.ts`) and in the invariants of PR 3a. The suspension uses indented dates in the bank, not fake clock: cron and ruler run with the real `now()`.

**Note (2026-10-14):** the "Subscribe" for this journey and the "Generate payment link" for the owner (J45) go through the same core (`lib/cobranca/checkout.ts`); the "Subscribe" contract is proofed by his `route.test.ts`, kept unedited in extraction.

**Evidence** (PNG at `evidence/billing-reseller/`):
- `evidence/billing-reseller/billing-cobranca-agendada.png`
- `evidence/billing-reseller/billing-em-dia.png`
- `evidence/billing-reseller/billing-troca-agendada.png`
- `evidence/billing-reseller/central-aviso-final.png`
- `evidence/billing-reseller/central-aviso-venceu.png`
- `evidence/billing-reseller/checkout-do-duble.png`
- `evidence/billing-reseller/conexao-modo-de-teste.png`
- `evidence/billing-reseller/faixa-em-atraso.png`
- `evidence/billing-reseller/hub-pagar-agora.png`
- `evidence/billing-reseller/reativada-sem-rajada.png`
- `evidence/billing-reseller/sistema-cobranca-ligada.png`
- `evidence/billing-reseller/visao-geral-checklist.png`

## J53 — Playing the shell controls on your cell phone `[P1]` (2026-10-23)

ADR-0006, phase F4. The primitives that the entire app uses (`Switch`, menu items, and
selection, `TabsList`, `AlertDialog`) and the shell ("More" drawer, search, warning
proposal, dropped connection strip) now have a finger target with a thick pointer
(`pointer-coarse:`) or by window width: below `md` (proposal notice,
connection strip, magnifying glass label) and below `lg` (the row of tabs, which grow
also with mouse). They are also valid on a wide computer: the “Clear” button in the search, which
came out with the right tip under the X, and the confirmation window, which becomes
roll inside. The `Switch` wins `pointer-coarse:my-3`, for the `::before` of
one does not invade his neighbor's in a dense pile. Spec:
`tests/e2e/celular-toque-nos-controles.spec.ts` (part 7), 390×844 with touch
emulated, login `admin`, nothing seeded. Class turnstile in
`tests/unit/toque-nos-primitivos.test.tsx`. Evidence:
`evidence/celular-f4-casca/` (recorded by CI).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J53.1 | Switch «Lead won via in_app» in Settings › Notifications | `elementFromPoint` 21 px below center falls on switch; at 24 px it does not fall (control: this area does not exceed 24 px; it may fall on the neighbor) | class given (unit); geometry to measure (CI) |
| J53.1b | Dense Stack: Two clones of the real switch in the group list geometry (one every 28 px without the margin) | step ≥ 44 px; the touch 21 px below the center of the top one falls on the top one, not the bottom one. Deviation declared in the spec: the real group list requires a channel with groups | class given (unit); geometry to measure (CI) |
| J53.2 | User Menu | all `[role=menuitem]` ≥ 44 px high | class given (unit); geometry to measure (CI) |
| J53.3 | «More» drawer | all link and group header ≥ 44 px | to measure (CI) |
| J53.4 | “Service” tab in Team | ≥ 44 px, and the touch 2 px inside the top and bottom border falls into the tab (before the queue `h-9` cut 4 px on each side) | class given (unit); geometry to measure (CI) |
| J53.5 | Search: type «x» and touch the center of «Clear» | the field empties and the search remains open | to measure (CI) |
| J53.6 | Control at 1280 px, mouse, no touch | the «Exit» menu item remains below 44 px | to measure (CI) |

## J44 — Reseller charges for Asaas: Pix and recurring bill, with CPF/CNPJ at checkout `[P0]` (2026-10-06)

**Source:** Dealer Charge PR 3b (`docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md`, §6.2, §7(a), §7(b), §7(f), §13, §15 risks 5 and 11).

It is P0 because it is the first charge from those who sell to Brazilian customers: without recurring Pix, which Stripe in Brazil does not do, the reseller does not close the first sale. It only covers what changes with Asaas. Ruler, suspension, hub and checklist are those of the J43.

| Case | Spec | Status |
|---|---|---|
| The owner chooses Asaas in Connection (the screen says what each provider is for) and connects the sandbox key. The screen shows the TEST MODE seal and only the last 4 characters. Key and token are encrypted, and the webhook is created by the API, with the token never on the screen | `tests/e2e/cobranca-asaas.spec.ts` | CI |
| The screen asks for the CPF/CNPJ of the person paying, filled in with the CNPJ from the registration. With the wrong digit, Sign is turned off and nothing reaches Asaas. The document is unmasked and does not remain in the signature or in the audit | ditto | CI |
| The Asaas invoice opens in a new tab and the system remains in the original, with the message to return. "Already paid" without paying shows "1st scheduled charge", the subscription remains on a free trial, and the Asaas subscription reference is already saved | ditto | CI |
| A notice with the RIGHT token and a body that swears "paid" (leaked token) triggers a reread, and the signature remains under test | ditto | CI |
| Pix paid: the notice arrives with the token and only wakes up reading (body `{id,type}`, null org, no headers, no signature, token out of line). No valid notice is left without a company (Subscribe's `SUBSCRIPTION_CREATED` finds the customer). Wrong token gets 401. Screen says "Up to date" | ditto | CI |
| Cancel shows "You maintain access until DD/MM", the end of the paid period, read with `includeDeleted` | ditto | CI |
| The /v3 dialect of the double and the adapter speak the same language: civil dates at the end of the day in SP, `existe` only with confirmed payment, future pendings generated after a payment in the double (the sandbox generates 1 at creation, measured; the background cadence was not measured), `nextDueDate` ≠ end of payment, storage of `trocarPlano` and the future pending with the new value, `includeDeleted`, automatic and manual webhook, key only in header, own User-Agent, production key that never leaves for the double | `tests/unit/cobranca-duble-fala-a-lingua-do-asaas.test.ts` | unit |
| The traps in §6.2, one per case: leaked token, charge generated 40 days before, removed without `includeDeleted`, exchange with future pending, change of day in SP | `lib/cobranca/provedores/asaas.test.ts` | unit |
| The live map has Asaas in the same slot | `tests/unit/mapas-de-arquitetura.test.ts` | unit |
| The real sandbox: the two bases, the User-Agent, the API webhook (or the manual) and the reconnection with the same URL, `includeDeleted`, the dates, the `nextDueDate` in addition to all the charges generated, how many are born straight away, the notifications from Asaas and the alphanumeric CNPJ | `scripts/smoke-asaas.ts` | outside the CI (owner's key); blocks the merge |

**Not covered by screen:**
- **The manual step-by-step webhook** (when Asaas's account doesn't allow it to be created via the API), with the token shown once. Proven in `app/api/v1/admin/cobranca/conexao/route.test.ts` (case "⭐ Asaas without warnings API"), `tests/unit/admin-cobranca-abas.test.tsx` (case "⭐ Asaas without warnings API") and in the contract above.
- **The bill.** The stuntman pays with Pix and card; the compensated bill is the same `RECEIVED` as Pix.
- **Delay, final warning and suspension by Asaas.** The rule is the same as J43; `emAtraso`/`vencidaDesde` from Asaas is in the unit.
- **The plan change for Asaas.** He's in the unit, with the guard.
- **The publication with production key of Asaas (D-7).**

**Evidence** (PNG at `evidence/billing-asaas/`):
- `evidence/billing-asaas/conexao-asaas-modo-de-teste.png`
- `evidence/billing-asaas/checkout-asaas-documento.png`
- `evidence/billing-asaas/fatura-do-asaas.png`
- `evidence/billing-asaas/billing-asaas-aguardando.png`
- `evidence/billing-asaas/billing-asaas-em-dia.png`
- `evidence/billing-asaas/billing-asaas-cancelada.png`
- `evidence/billing-asaas/smoke-asaas.txt`

## J54 — Track numbers on your cell phone `[P1]` (2026-10-23)

ADR-0006, phase F4. The manager opens Performance (`/app/metrics`) and Activities
(`/app/activities`) on your cell phone. The tables "Performance per attendant" and "Per
channel" and the "By tag" tab become one card per line, only with classes
`max-md:`, and each number takes the name of the column in `data-rotulo`. The frame
Prediction rolls within itself.
Spec: `tests/e2e/celular-cabe-na-tela.spec.ts` (part 6), 360 and 390px with touch
emulated, admin login. The spec seeds by service role:
- an open deal with value and date in the following month, at a stage with a chance of
  closure created for this;
- an admin gain;
- a conversation assigned to the admin in a channel, for "By channel" to exist.

`afterAll` deletes everything, children before parents, and throws an error if someone is deleted
fail. The overflow ruler now also measures `<main>`, which has
`overflow-auto`: `body` alone was zero with the screen blown.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J54.1 | The ruler measures `<main>` | `Math.max(body − janela, main.scrollWidth − main.clientWidth) ≤ 1` on the five surfaces (Inbox, Funnels, Calendar, Performance, Activities), at 360 and 390px | to measure (CI) |
| J54.2 | Forecasting with data | the Forecast months table does not extend `<main>` (scrolls within the table itself) | to measure (CI) |
| J54.3 | Performance per attendant and per card channel | at 390px the header of the two frames (both seeded, presence charged) has `display:none`, and the box for no Performance or Activities table scrolls to the side | class and labels checked (unit `graficos-do-desempenho`, in pt and es; `relatorio-por-etiqueta-tela`); geometry to measure (CI) |
| J54.4 | "Save" next to "Count as lost in silence after" ≥ 44px | with the field changed, no Performance control is below 44px in height at 360px | to measure (CI) |
| J54.5 | Visible day number | each day in the "When" Activities box, write the amount below the bar, hidden only where there is hover | class checked (unit `serie-diaria-mostra-o-numero`); geometry to measure (CI) |
| J54.6 | Activity Timeline | the business link has `max-md:min-h-11` and the motif breaks a long word (`max-md:wrap-anywhere`) | class checked (unit `serie-diaria-mostra-o-numero`); geometry to measure (CI) — spec's 44px case skips `<a>` transparent background and doesn't measure this link |

**NOT COVERED, declared:** "By label" on card by screen (flap needs
of labeled conversations, which the IC does not sow here; the contract is in the unit);
the real height of the business link in Activities (only the class, in the unit); to
breakdown of the reason for loss in Performance (`PerdasPanel`, without unit); real device.

## J45 — The owner generates the payment link for the company and sends it via WhatsApp `[P0]` (2026-10-14)

**Source:** payment link by owner (`docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md`, D-15, §7(b), §7(g), §9).

It's P0 because it's the first payment made by someone who sells to a customer who doesn't enter the system: the reseller closes the sale on WhatsApp and needs the link right away. Without this, the owner had to log in as the company or go to the provider panel. Only cover what belongs to the owner. The company signature, ruler and suspension are those of J43 and J44.

| Case | Spec | Status |
|---|---|---|
| The owner connects Asaas, assigns the plan to the tenant's Billing card and sees the field "CPF or CNPJ of the person paying" empty (without CNPJ in the register). Empty or with the wrong digit, "Generate payment link" is turned off and nothing reaches Asaas | `tests/e2e/cobranca-link-pelo-dono.spec.ts` | **PASS no CI** (run 38745261432, `d2007b561`) |
| With the CPF masked, the link appears read-only, with "Copy payment link", and the screen fits in width. Asaas receives the CPF without a mask and the email address of the **company admin**, never that of the owner (D-15), with two admins older than him seeded in the company: the owner, active and not provisional (the creator prior to 0237), and a provisional link that is not the owner. Each one only falls through one of the two filters. The CPF is not in the signature or in the audit, and the audit says it was the owner (`acting_as_platform_admin`, `bypassed_rls`) | ditto | **PASS on CI only with adminB** (run 38745261432, `d2007b561`); with the two oldest admins, to be measured in the next head |
| Generating again returns the SAME link: before the provider's warning, via the live link; then, with the checkout cleared, via the open invoice (the 409 `pagamento_em_andamento` from the nucleus becomes 200 for the owner). One client, one signature, one audit | ditto | **PASS no CI** (run 38745261432, `d2007b561`) |
| The company enters and sees the same link under "Pay now", without "Subscribe"; her "Subscribe", called direct, returns 409 with the same link and no 2nd subscription. The owner's org does not gain customers or subscriptions | ditto | **PASS no CI** (run 38745261432, `d2007b561`) |
| The org comes from the path (every filter with the tenant; `organization_id` in the body → 400); email of the admin, not the owner; owner's audit; open invoice → 200; exempt → 404 with the owner's phrase; module off and invalid id → 404 `not_found` ("Not found", without the phrase); `empresa_sem_email` only when the client is going to be created | `app/api/v1/admin/tenants/[id]/assinatura/checkout/route.test.ts` | unit |
| The company's "Subscribe" did not change the contract with the core extraction | `app/api/v1/cobranca/assinatura/checkout/route.test.ts` (no edit) | unit |
| The oldest admin in the company is chosen; no admin with email → null; reading that fails launches | `lib/cobranca/emails.test.ts` | unit |

**Not covered by screen:**
- **Stripe.** The link is the Checkout session (valid for 24 hours) and whoever pays returns to the login (D-15). Tested on the route unit.
- **`empresa_sem_email` and `sem_link_de_pagamento`.** They require status that the screen does not produce cheaply (company without any admin; subscription paused without invoice). Tested on the route unit.
- **The payment itself via the link.** It is the same as J44 (Pix paid in the stunt → "Up to date").

**Evidence:** not yet versioned. The spec saves the two photos (the card with the generated link and the company panel with the same link) in the `evidence/cobranca-link-pelo-dono/` folder when it runs; they come here, mentioned, after the first green round of `e2e`.

## J55 — Taking care of the team via cell phone `[P1]` (2026-10-23)

ADR-0006, phase F4. The manager takes care of the team via cell phone: Team (members and
invitations), the Service tab (duty and schedules), requests from LGPD and
Tags. Below `md` the tables become cards with only classes `max-md:`; in
Tags, `Card` with `overflow-hidden` cut Rename, Merge and Delete.
Spec: `tests/e2e/equipe-no-celular.spec.ts` (part 7), 390×844 with touch
emulated, login `admin`. The Availability switch touch area is
fora: depends on the `Switch` of another F4 PR.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J55.1 | Members at 390px | `<main>` does not roll to the side; header `display:none`; the table shell does not roll; the agent's ⋯ ≥ 44px and between 0 and 390px | class conferred (unit) `TeamMembersClient.test.tsx`; geometry to measure (CI) |
| J55.2 | Invitations at 390px | header `display:none`; non-scrolling casing; «Copy link» and ⋯ ≥ 44px and within the screen | geometry to measure (CI) |
| J55.3 | Service at 390px | header `display:none`; non-scrolling casing; the «Availability of...» switch within the screen; «Edit timetable for …» ≥ 44px | geometry to measure (CI) |
| J55.4 | An attendant's schedule | the line `janela` does not scroll to the side (`scrollWidth`) and «Remove window» does not go beyond its edge; Cancel closes without saving. **Not measured:** if the time appears entire within the field — the `scrollWidth` of a `input[type="time"]` is equal to the `clientWidth` even if cut (Chrome 155, 2026-10-23) | class conferred (unit) `editor-da-jornada-copia-e-resumo.test.tsx`; geometry to measure (CI) |
| J55.5 | Requests from LGPD to 390px | header `display:none`; non-scrolling casing; «View» ≥ 44×44px and within the screen | class checked (unit) `RequestsTable.test.tsx`; geometry to measure (CI) |
| J55.6 `[P1]` | Tags at 390px | Color, Rename, Merge and Delete with `right ≤ 390` and 44px height; at 1280px the Leads and Rules columns return. The page loses the `p-6` below `md` (estimated gap from ~14px to ~62px) | class conferred (unit) `tags-acoes-alcancaveis.test.tsx`; geometry to measure (CI) |
| J55.7 | Security and Member Interface | selector, «Customize visible areas», each markable area, «Minimum level» and «Grace days» with 44px below `md` | conferred class (unit) `InterfaceEditor.test.tsx` and `settings/security/_client.test.tsx`; unmeasured geometry (no spec opens these screens) |

## J46 — The ad that brought the person appears in the conversation and on the panel `[P1]` (2026-10-12)

Contexto: request for a real operation (store with several products advertised). O
contact already saved the first touch announcement (`source_metadata.ad_*`), and only
the contact sheet showed it; the message born from the click did not keep which
announcement came. The intake of the three transports now records `metadata.anuncio`
(title, text, id, link and thumbnail — never click or raw), the bubble of this
message takes the ad card (image, title, text, «See ad») and the
panel on the side gains «Origin ad», with the most recent ad when the
person returned for another (`components/inbox/AnuncioCard.tsx`,
`components/inbox/AnuncioDoContato.tsx`,
`app/api/v1/contacts/[id]/crm-summary/route.ts`).

Spec: `tests/e2e/inbox-anuncio-de-origem.spec.ts`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J46.1 | Open the conversation of those who came from one ad and returned for another | each click bubble has YOUR ad card, with the uploaded image (`naturalWidth > 0`) and the link; the panel shows the original ad and «Returned by another ad» with the second; cards fit in column (`boundingBox`) | **PASS screen** — Evidence: `evidence/inbox-source-ad/01-anuncio-na-bolha-e-no-painel.png` |
| J46.2 | Message received with one click, in the three transports (intermediate, direct official, QR) | `metadata.anuncio` with title, text, id, link and thumbnail; no `ctwa_clid` nor raw payload; without an ad, the key doesn't even appear; the first touch of contact remains stamped as before | **PASS (unit)** — `tests/unit/mensagem-guarda-o-seu-anuncio.test.ts` |
| J46.3 | Ad address that is not `https:` (`javascript:`, `data:`, `http:`) | does not reach `href` nor `src` | **PASS (unit)** — `tests/unit/anuncio-visivel-na-inbox.test.tsx` |

## J56 — Follow AI on your cell phone `[P1]` (2026-10-23)

ADR-0006, phase F4. The manager pauses an agent, opens the Notice Center notice, and
tracks executions, “What the agent knows”, the queue and the workflow editor
Follow-ups with cell phone in hand. Spec: `tests/e2e/ia-no-celular.spec.ts` (part 7),
390×844 with emulated touch, login `admin` from your own organization seeded by
service role (executions go in `llm_calls`, which is what the tab reads). The handles of
editor's call were left out (see the comment at `app/globals.css`).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J56.1 | List of agents | the ⋯ of the card is ≥ 44×44px and is inside the screen; `<main>` does not roll to the side | class checked (unit) `app/app/ai/agents/_components/AgentRowMenu.test.tsx`; geometry to measure (CI) |
| J56.2 | Agent screen, «Agent Operation» | the box does not roll to the side; the selector is ≥ 44px and fits; «Automatic pause» fits and the ringtone pauses (becomes «Automatic resume») | to measure (CI) |
| J56.3 | “Executions” tab | header `display:none`; the table box without side scrolling; «Details» within the screen; Cost and Latency labeled on the card; `<main>` doesn't work | to measure (CI) |
| J56.4 | Notice center | target link is ≥ 44px tall and fits; `<main>` doesn't work | class checked (unit) `tests/unit/central-avisos-destino.test.tsx`; geometry to measure (CI) |
| J56.5 | «What the agent knows», with material | «Prepare everything again» and «Add material» between 15px and the right edge; `<main>` doesn't work | to measure (CI) |
| J56.6 | Follow-ups, “Queue” tab | header `display:none`; the table box without side scrolling; the card and “Cancel” on the screen | to measure (CI) |
| J56.7 | Follow-up flow editor | zoom +, zoom − and snap with ≥ 44×44px and free center; Tapping a step opens the panel with the bottom above the top of the tab bar | class checked (unit) `tests/unit/followup-canvas-controles.test.ts`, `tests/unit/painel-do-no-acima-da-barra.test.ts`; geometry to measure (CI) |
| J56.8 | «See conversation» of a case | `::before` measures ≥ 44px in height; the touch at 21px above and below the center falls into the link, and at 24px it does not (control) | class checked (unit) `tests/unit/case-detail.test.tsx`; geometry to measure (CI) |
| J56.9 | Automation Editor (`CanvasDaAutomacao`) | the same rule as `globals.css` applies to all `.react-flow`: zoom +, zoom − and snap to 44px with your finger | class conferred (unit) `tests/unit/followup-canvas-controles.test.ts`; **unmeasured** geometry (no spec opens this editor on mobile). The bottom panel of this editor (`fixed bottom-0`) goes behind the tab bar: outside of F4 |

## J47 — Read selected conversation in dark theme `[P1]` (2026-10-12)

Contexto: reported by a real operation, with the capture — in dark theme, the line
selected from the Inbox list would turn almost white and the contact name would disappear. A
causa: `bg-accent-50`, a step on the brand's ramp, which has the SAME hex on both
themes; the name is `text-text`, light in the dark. Pass to `bg-accent-soft`, the token
the theme changes (`components/inbox/ConversationListItem.tsx`).

Spec: `tests/e2e/inbox-selecionada-no-escuro.spec.ts`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J47.1 | Dark theme, open conversation by list | contact name in selected line has contrast ≥ 4.5 against EFFECTIVE background (computed color, composite translucent layers) | **PASS screen** — Evidence: `evidence/inbox-selection-in-dark-mode/01-selecionada-no-escuro.png` |
| J47.2 | The class of the selected | `bg-accent-soft`, no fixed steps `bg-accent-50…950`; the one not selected does not win the fund | **PASS (unit)** — `tests/unit/selecionada-legivel-no-escuro.test.tsx` |
| J47.3 | Dark theme, open conversation AND marked in batch, with mouse or keyboard focus | the line remains in a single tone (the button does not paint over the background of the line), the focus appears as a ring, and the name and preview continue with contrast ≥ 4.5 against the effective background | **PASS screen** — Evidence: `evidence/inbox-selection-in-dark-mode/02-aberta-e-marcada-com-foco.png` |

## J51 — View contacts on cell phone `[P1]` (2026-10-21)

ADR-0006, phase F3. Below `md` the Contacts table becomes one card per line,
only with classes `max-md:` (the DOM is the same as the computer). Spec:
`tests/e2e/contatos-em-cartao-no-celular.spec.ts` (part 6), 390×844 with touch
emulated, login `agent`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J51.1 | List at 390px, select and open | neither the page nor the table box scrolls to the side; header `display:none`; cards between 15 and 375px; name, conversation, edit and delete ≥ 44px; the box picks up the touch 20px from the center; «Select all visible contacts» marks the lines and opens the batch bar; the name opens the form; at 1280px returns the table without the button | to measure (CI) + UNIT `app/app/contacts/_client.test.tsx` |

## J48 — Install the app on your cell phone and be notified `[P0]` (2026-10-20)

Contexto: ADR-0006, phase F1 ("Install and notify"). The attendant app on your cell phone is
the PWA of the same Next: manifest with `id`, colors and icon `maskable`; icon and title
from iPhone; a handwritten service worker that shows EVERY push and responds
neutral page when navigation drops without network; and the **Settings › Your
account › App on cell phone** (`app/app/settings/aplicativo/`), which guides installation
per device. Why P0: is the first thing the attendant does on the cell phone, and the
owner's decision (c) tells the screen to tell the truth at `http://IP` instead of
offer button that doesn't work.

Spec: `tests/e2e/app-no-celular.spec.ts` (part 6). Device, order
Android installation, insecure context and "open by icon" are EMULATED, and the
spec declares this in the header. The screen per device rule is in
`lib/pwa/estado-da-instalacao.test.ts`; the SW, at `tests/unit/notify-sw.test.ts`.
Evidence: `evidence/app-no-celular-20261020/` (recorded by the CI).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J48.1 | Manifest and icons before login | `id: /app`, `standalone`, colors, third icon `maskable`; PNG of 192, 512, maskable and 180 with the side measured in the header; `/login` declares `apple-touch-icon` → `/app-icon/180` | E2E (CI) + UNIT `branding-app-manifest`, `branding-icone-do-app`, `metadata-do-iphone` |
| J48.2 | SW is born throughout /app without warnings allowed | `navigator.serviceWorker.ready` with `notify-sw.js`, with `Notification.permission` ≠ `granted` | E2E (CI) + UNIT `sw-registrado-em-todo-app` |
| J48.3 | Net-Free Browsing | 503 with “No connection”, nothing from the app shell; «Try again» returns the app with the network back | E2E (CI) + UNIT `notify-sw` (503, `no-store`, 3xx/5xx intact, POST and non-navigation go straight through) |
| J48.4 `[P0]` | The screen tells the truth in an address without https | `app-sem-https`, «This installation does not have an app on your cell phone.» and no install button | E2E (CI, emulated) + UNIT |
| J48.5 | Android without browser request | step by step through the menu (⋮) | E2E (CI, emulated) |
| J48.6 | Android with browser request | «Install app» button ≥ 44 px, the finger in the center hits the button, the click opens the dialog once | E2E (CI, synthetic event) + UNIT `pedido-de-instalacao` |
| J48.7 | iPhone | step by step via Share, with “enter again” and the iOS 16.4 warning | E2E (CI, emulated) |
| J48.8 | Opened by icon | «You are already using the app.» | E2E (CI, emulated) |
| J48.9 | Browser from within another app, https that refuses SW, Chrome in computer mode | open it in Safari/Chrome; runs out of app; account as cell phone | UNIT `estado-da-instalacao` |
| J48.10 | Push with the app in sight | STILL becomes a silent notification (the page has already played the sound); outside the app or type without local warning, with sound | UNIT `notify-sw` |
| J48.11 | The door | the link «Receive on cell phone: install the app» in Notifications takes you to the | E2E (CI) |
| J48.12 | Tap on task reminder (F3) | opens `/app/tasks?assigned_to=me`: only the person's tasks, «All» brings the others; at 390px, controls ≥ 44 px, finish box reachable at 20 px from the center, pencil visible without hover, without side scrolling or `<main>`, tapping completes on the bench; new task created in «My» comes from the person; calendar chosen on the tablet does not hold the cell phone | E2E `minhas-tarefas-no-celular` (navigates by push constant) (CI, part 3) + UNIT `TarefasClient.test`, `tarefas-rota-nao-tem-porta-dos-fundos` |

**NOT COVERED, declared:** actual device. Install using the guided path on a
Android and a real iPhone, on a fresh HTTPS installation; the icon with
installation mark on the home screen; the warning arriving with the app closed and the
screen blocked following decision (a); the tap on the warning dropping into the conversation. It is
F1 ready criterion in ADR, and the CI does not reach it — it goes to
`evidence/<data>-f1/`.

## J49 — Answer by cell phone `[P0]` (2026-10-21)

Contexto: ADR-0006, phase F2 ("Answer by cell phone"), first PR. The attendant
(paper `agent`), on the phone and with one hand, opens a conversation from the list: it
occupies the entire screen (layer `fixed` below `md`, at `colunasDoCelular`),
covers the top and tab bars, respects the WhatsApp disconnected range
(`components/shell/FaixasDeCima.tsx` publishes `--faixas-de-cima`) and pastes it in the area
visible when the keyboard opens (`lib/ui/altura-visivel.ts`, `data-teclado-aberto`).
Rewinding the screen undoes the step (`navegarNoInbox`) instead of stacking. Why
P0: is the cell phone attendant's working path, and the first impression of
who installed the F1 PWA.

Spec: `tests/e2e/atender-pelo-celular.spec.ts` (part 6), 390×844 with
`isMobile` + `hasTouch`, login `agent`, conversation seeded by the file itself.
The file fails if the browser does not match `(pointer: coarse)`. Evidence:
`evidence/serve-through-mobile-20261021/` (recorded by CI).

Resultado: **PENDING** on all lines up to the first green of part 6 in
CI — the column below says WHO measures, not WHAT was measured.

| # | Case | Expectation | Who measures |
|---|------|-------------|-----------|
| J49.1 (A-1) | Full screen | column `fixed` with top = `--faixas-de-cima` and base = 844 (±1); `elementFromPoint` about TopBar and about the tab bar falls WITHIN the conversation; `body.scrollWidth ≤ 390` and, as the layer is `fixed` and does not enlarge the document, `scrollWidth − clientWidth` of the column itself ≤ 1 and the right edge of the composer row ≤ 390; wire ≥ 300px (the actual value goes as a test annotation); list search and message field with font ≥ 16px; the focus is not on an element in the hidden list | E2E (CI) + UNIT `citada-apagada-e-tela-em-branco` (layer classes, only `max-md:`) |
| J49.2 (A-2) | Touchable targets | «‹ Conversations» and «Ficha» ≥ 44×44; every button in the action row ≥ 44 in height; «Take over» within the screen and with the smallest `left` in the row | E2E (CI) + UNIT `inbox-header-nao-trava` |
| J49.3 (A-3) | Return to the screen, then return to the browser | the list appears without `id=`; browser back goes to the PREVIOUS entry in the list (`?filter=mine`), does not reopen the conversation | E2E (CI) + UNIT `voltar-do-inbox-no-celular` |
| J49.4 (A-4) | Direct link (click on the notice) and return | the list appears and `history.length` does not change | E2E (CI) + UNIT |
| J49.5 (A-5) | System back gesture | returns the list, without `id=` | E2E (CI) |
| J49.6 (A-6) `[P0]` | WhatsApp disconnected | with the banner on the screen the document does not scroll (`scrollY` ≤ 1 after `scrollTo` at the end); open the conversation, top of the layer = base of the tracks (±1), the track continues on top (`elementFromPoint`), the composer ends ≤ 844 and the back bar is below the track; back to the list and with the page scrolled (3000px spacer at `<main>`), the top of the `<header>` sticky = base of the tracks (±1) and `elementFromPoint` at the top of it falls into the header | E2E (CI, connection `FAILED` seeded and deleted on `finally`, with removal checked) + UNIT `faixas-de-cima` |
| J49.7 (A-7) | Open keyboard, Android model | 500px window: `data-teclado-aberto`, action row hidden, last balloon inside the thread and composer ≤ 500 | E2E (CI) + UNIT `altura-visivel` |
| J49.8 (A-8) | The contact form on the cell phone | opened by the «Ficha» (sheet): «Contact tags», «New Lead», «View contact», the «New tag…» field ≥ 44 in height; «Add tag» ≥ 44×44 (the color trigger, just `manager+`, is not measured: the spec enters as `agent`) — the chip overwrote the 44px of the primitive with `h-7` (28px); above `lg` the mouse density is (`lg:h-7`) | E2E (CI); evidence `evidence/serve-through-mobile-20261021/a8-ficha-alvos-de-toque.png` |

**NOT MEASURED — only the device proves:** the iOS keyboard (which DOES NOT shrink the
janela: there, `visualViewport.offsetTop` is the one measuring, and the layer formula with
`--vv-topo` has never ridden in a real Safari); the app edge gesture
installed, conversation and list, and tap the warning with the app closed followed by
from «‹ Conversations»; the actual safe area (composer does not touch the security indicator
home, `env(safe-area-inset-*)` is 0 in Chromium); re-anchoring the wire with the
real Android keyboard, not just the model's shrunken window; the zoom
Safari (keyboard detection compares `height × scale` and reads rotation in
`documentElement.clientWidth`, tested only in units); the rolling elastic
at the end of the wire passing movement to `visualViewport` (the layer may shake;
candidato: `overscroll-y-contain` on the `ChatThread` roller, only if the probe
at iPhone show the tremor); the clearance `pr-8` of the scrollable action row in a
Old safari; the return of installed Android cold open by the warning, which
exit the app directly from the conversation (it was already like this before this delivery).

**Accepted limit (accessibility):** with the conversation open on the cell phone, the
`TopBar` and the tab bar are covered by the layer but remain in the tree.
accessibility and in order of focus — VoiceOver and TalkBack reach
controls hidden behind the conversation. The list is `invisible` (outside the
tree); not the shell bars, because they are at `AppShell` and removing them requires
a sign of the shell that this surrender did not create.

**Code map findings, fixed in this delivery:** the document measured the
screen PLUS the dropped channel strip (the composer was born below the edge just with the
WhatsApp disconnected); «‹ Conversations» stacked the list and returned the system
reopened the conversation; the list search overwrote `text-base` of `Input` with
`text-sm` (zoom of iPhone when tapped); back bar buttons were 36px; the
loading skeleton drew two columns at 390px. Side effect
declarado: the billing strip became fixed at the top, stacked with the
others.

**Review findings, fixed:** `TopBar` and `Sidebar` stuck together
`top-0` and went under the tracks when rolling (now they stick to
`--faixas-de-cima`, and `Sidebar` discounts the height range); the field of
message was 14px (zoom from iPhone in focus) and the zoom reset the ruler to zero.
keyboard; the search could remain focused on the hidden list; direct link X
followed by switching to Y and leaving X for the system to reopen.

### J49 — ringtone and audio composer at iPhone (second PR of F2)

The same attendant writes, attaches and listens. On touch (`pointer: coarse`, read on
keydown) the return key on the virtual keyboard breaks the line and the person sending it is the
button; Ctrl/Cmd+Enter always sends. Every field in the conversation uses 16px below the
`md`, the composer targets are 44px and the emoji button disappears (the composer keyboard
system already has). Voice note recorded on iPhone (`audio/mp4`) goes up with the
real extension is marked `nota_de_voz=1`, and the server reencodes it in opus — the
single voice note format from official channels. Audio that the device does not play
(`canPlayType` empty, or `<audio>` error) is converted on demand into
`GET /api/v1/messages/{id}/media?formato=aac` and played by `blob:` in memory:
nothing in Storage, nothing on the device (D4).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J49.8 (B-1) | Fountain of the fields | with the search in messages OPEN, all `input`/`textarea`/`select` visible INSIDE the conversation layer with `fontSize` ≥ 16px; scan must include “Message” and “Search loaded messages” | E2E (CI) + UNIT `Composer.test` (classes) |
| J49.9 (B-2) | Return line break | «line 1», Enter, «line 2»: value has `\n`, no new balloon in 1s; «Send» ≥ 44×44 sends and the balloon appears | E2E (CI) + UNIT `Composer.test` (coarse, Ctrl/Cmd+Enter, thin pointer) |
| J49.10 (B-3) | Composer targets | «Attach», «Record audio», «Send» ≥ 44×44; «Reply» and «Internal note» ≥ 44 in height; ✕ citation ≥ 44×44; the little arrow “Message options” (the Reply port, 20px drawn) hits `elementFromPoint` at 20px from the center in all four directions; the center of «Send» is the button itself (nothing floats above it); Hidden «Emoji» | E2E (CI) |
| J49.11 (B-4) | Attach image | the preview fits in 390 (`x ≥ 0`, `x + largura ≤ 390`) and the sending becomes a balloon with `<img>` | E2E (CI) |
| J49.12 (B-5) `[P0]` | Audio that the device does not play | `canPlayType` forced to `""` for ogg; the ringtone asks for `?formato=aac`: 200, `audio/mp4`, `no-store`, box `ftyp` in bytes, and the `play()` is called with an `blob:`; the test notes the executor's AAC `canPlayType` and the outcome (touching or unavailable), and demands "touching" when the executor declares AAC. The ogg is generated by the executor's ffmpeg (step `e2e.yml` installs and fails without the encoders `aac`/`libopus`) | E2E (CI) + UNIT `midia-formato-aac`, `inbox-media-audio`, `voice-transcode` |
| J49.13 (B-6) | Open keyboard | 500px window: «Agent assistance» hidden | E2E (CI) |

**NOT MEASURED — only the owner's iPhone (and Android) proves:**
`new Audio().canPlayType('audio/ogg; codecs=opus')` (decide whether the conversion
fire); `MediaRecorder.isTypeSupported` of webm and mp4 (decide the path of the
upload); a voice note recorded at iPhone arrives as a voice note WITH wave,
in a conversation WAHA and in an official channel; an audio received SOA, and with 1
tap or 2 (`play()` is called within the gesture to unlock the
element in WebKit, but only the device confirms); the microphone request
repeated in the installed app; the ffmpeg of the image published with `libopus` (without it
the voice note returns to its previous behavior, and so does the official channel). O
Chromium from the test does not record (without microphone) and may not even decode AAC: for
That's why the B-5 probes the path to the `play()`, not the speaker. The audio note
internal (own route, without `?formato`) continues without conversion.

## Days exercised (final installation, virgin)

| Journey | Result |
|---|---|
| Installation `install.sh` from scratch, 3 intentional errors + `voltar` + screen correction | PASS — each error blocked with reason and recipe |
| Clean install from scratch (right answers) | PASS — ~6 min, exit 0, 7 containers, 94 tables, 8 AI models, valid SSL |
| Kit scripts with accented names and spaces | PASS |
| Login + onboarding 6 steps + MFA (TOTP) | PASS — zero console/HTTP errors for entire journey |
| Scan of 33 authenticated screens | PASS — all with content, without 4xx/5xx or JS error |
| Create a lead on the screen, see it on the board and in the bank | PASS |
| Webhook capture → lead + contact + `event_log` drained by cron | PASS |
| Create follow-up flow and try to publish incomplete | PASS — publication **refused** with unreachable nodes highlighted |
| MCP: `tools/list` (16 tools), reading, writing, RBAC per paper | PASS |
| Audit of actions MCP | PASS (after #15/#16) |
| `update.sh` with delayed image | PASS (after #13) |
| **Connect WhatsApp by QR code** | **PENDING** — depends on scanning with the owner's cell phone |

## Open for owner's decision

- `channel_session.status_changed` is issued by trigger and **has no consumer**
  (`CLAUDE.md` anti-pattern nº 3): lines stay `pending` forever. Ou
  someone starts listening, or the trigger goes out. I didn't invent consumers.
- Connection Screen says "1 number connected" even though the number is **dropped** (account
  sessions, not connected).
- ~~The authenticator registers the fixed name "DeskcommCRM", ignoring the `APP_NAME` that the
  installer sells as a brand of the entire interface.~~ **SOLVED on 2026-08-14** — became the
  case `M4` of the private label journey (at the end of this file). And the justification that was
  here it was **false in two halves**: the problem was not "the fixed name appears on the person's cell phone
  user", because `friendlyName` **does not enter the URI `otpauth://`** (measured against GoTrue
  v2.188.1, and no product screen renders `friendly_name`). The field that actually writes to the
  device is `issuer`, which simply **was not passed**. This item was here for weeks
  describing the right defect by the wrong mechanism — and meanwhile the same thing was
  as phase 4 debt in trademark custody. The same defect with two biographies is like one
  correction ends up fixing the half that doesn't matter.
- `CLAUDE.md` documents bearer `tok_...`; the real token is born with the prefix `dsk_`.

## Security — found after connecting the real WhatsApp (2026-07-30)

| # | Defect | How it was proven | Correction |
|---|---|---|---|
| 18 | 🔴 **Webhook from WAHA accepted anyone.** `POST /api/v1/webhooks/waha` without signature and with HMAC of zeros → `200 {"accepted":true}`, message recorded at the bank, contact created and **the agent responded to the number chosen by the attacker** | `curl` outside, and `select` on the bench showing `external_id` "false"/"false2" | fail-closed on `lib/waha/webhook-auth.ts` (both routes) + Caddy stops publishing the global route |
| 18b | 🔴 Cause: **fail-open by construction** — `hmacSkipped = true` when the secret could not be obtained. And the two routes that create session write `webhook_secret_encrypted: Buffer.from([0])`, so it was the **permanent** state of the entire installation | reading of both routes + `WAHA_HMAC_SECRET` absent from `lib/env.ts` | secret declared in env; no secret to check, present signature is rejected |
| 18c | 🟠 **The log lied about the verification itself**: `valid_signature: validSignature \|\| hmacSkipped` recorded "valid signature" in an event without any signature | all real events in the bank with `valid_signature = t` and `signature_header` null | records the truth; today `f` with null header |
| 18d | 🟡 Rejection audit used `nuvemshop.webhook_invalid_signature` for WAHA event | code reading | uses `webhook.hmac_invalid`, which already existed |
| 19 | 🟠 **The blocking rule in Caddy was not valid**: outside of a `route` block, Caddy reorders and `respond` comes after `reverse_proxy` — catch-all answered first | after deployment, POST without signature still responded 200 | `route { }` to enforce the written order |
| 20 | 🔴 **Changes in Caddyfile never reached those who already installed it.** Bind mount of a file is stuck to the inode; `git pull` creates a new inode and the container continues reading the old one | inode 3283869 on host x 3271833 in container, with old content, after a `update.sh` that said "complete" | `update.sh` recreates the proxy container |

**Method Note:** I measured what WAHA actually sends **before** writing the fix. The real events arrived **without signature** — at the time I read this as "2026.7.2 CORE does not sign", but the measurement of 2026-10-04 showed the real cause: compose delivered `WHATSAPP_HOOK_HMAC`, a name that does not exist in the WAHA doc (the correct one is `WHATSAPP_HOOK_HMAC_KEY`), so it ignored it and never signed. The only event with a header in the log was my own injection. Starting to require signature by default would bring down everyone's message ingestion: that's why the default defense is network, and the signature requirement is behind `WAHA_WEBHOOK_REQUIRE_SIGNATURE` for those who have WAHA signing.

**Side effect in the real world, recorded:** when connecting the owner's WhatsApp **personal**, the agent started responding to real contacts (4 automatic responses for 2 people) signing "store virtual assistant". The agent was unpublished. Recommendation: test the agent with a disposable number, and evaluate a "watch-only" mode for the first connection.

## IA with WhatsApp real connected (2026-07-30)

**What has been proven to work:** real message arrives → conversation and contact created → agent responds on WhatsApp. Seven real conversations ingested; the agent responded to two people with contextual and coherent text. Ingestion and the respond-no-WhatsApp cycle **work**.

| # | Found | Status |
|---|---|---|
| 21 | 🔴 **Tenant RAG does not exist in practice.** The "Configure" button for the 4 sources is stub `disabled` with a "Coming soon" toast which, as it is disabled, never appears. Creating the source via the API (which works, 201), the "Re-index" produces nothing: the handler of `knowledge_source.updated` is a declared stub (S-06.05/06/07); only `nuvemshop.product_synced` actually indexes — and Nuvemshop is turned off in the kit | screen starts to tell the truth; **indexing not implemented on purpose** (multi-source requires architectural decision: the agent searches for ONE active version) |
| 22 | 🟠 **Paused agent continues spending.** Unpublishing does not stop the engine from queuing and executing shifts: it calls the LLM, later discovers that there is no published agent and fails, retrying. Measured: **90 calls to LLM and 65 failed shifts** | **corrected** (finding 24) — the cause was not the pause — the model is resolved at several points in the turn and a guess on the path that spends money is worse than the defect |
| 23 | 🟡 `ai_agent_runs` and `ai_invocations` **empty** despite real answers coming out — the AI Usage and Evolution screens have not been able to show | open |

**Test correction recorded:** the "LLM model not defined" failures at 17:03 were **a consequence of my pause**, not a product defect — the model fallback chain depends on the published agent (`inbound-turn.ts:686`). I almost reported it as P0 for new installation; reading the code disproved it. What is truly left is find 22, which is another and smaller.

**Side effect in the real world:** the agent responded to the owner's personal contacts by signing "store virtual assistant". Testing agent on personal number needs an explicit warning in the product, or in a "watch only" mode on the first connection.

## Course corrections from this session (recorded on purpose)

| What I stated | What was true |
|---|---|
| "Shift failures are a consequence of my agent pausing" | **Wrong.** With the published agent, the shift failed the same. The cause was different: router without members → generic path → `organizations.settings.llm.default_model` that no one fills in (finding 24) |
| "Nothing on the interface warned that the agent stopped" | **Wrong.** The AI Inbox showed **16 critical alerts** "Job discarded after running out of attempts" — the anti-death mechanism worked. What was missing was for the alert to say the REASON, which he discarded (finding 25) |

| # | Found | Status |
|---|---|---|
| 24 | 🔴 **Memberless Intent Router dropped ALL responses.** The screen allows you to create; the shift falls on the generic path (product decision: "it is not silence") and the generic has no model, because `settings.llm.default_model` is not filled in by anyone and has no screen. Measured: 80 classifier calls in retry, zero responses | fixed — migration 0096 seeds the model throughout the entire org, new and existing. Tested with the SAME job that failed: it completed and delivered the answer |
| 25 | 🟠 The dead job alert only had `kind=...; attempts=5` and **discarded the error** that caused it | corrected — the reason is in the body of the alert |
| 26 | 🟡 AI cost: the screen read `ai_invocations` (legacy workers) and the runtime records `llm_calls` — it showed R$0.00 with money coming out | corrected |
| 27 | 🟠 The budget trigger only existed at `ai_invocations`: 80% alarm and 100% pause would never go off | fixed — migration 0095 |

## Jorns completed in this autonomous round

| Journey | Result |
|---|---|
| **AI→human handoff** (via MCP) | PASS — conversation goes to `pending`, **bot muted**, reason recorded, queue with position, `ai.handoff_triggered` in audit E in event_log (consumed) |
| **Follow-up: create, assemble graph and publish** | PASS — and the validation **refused** the invalid graph with the right business rule: *"node accumulates ≥24h wait and needs fallback_template_id"* (WhatsApp 24h policy). With the template turned on, it published: flow `active` with active version |
| **Contacts and Templates (create from the screen)** | PASS — persist and appear without reloading |
| **Team, LGPD, Radar, Performance, Cases, Memory, Skills** | PASS — render with content, without 4xx/5xx or JS error |
| **Full agent shift** | PASS after find 24 — the 6 pipeline steps run (`intent_router`, `agent_turn`, `stage_classifier`, `jailbreak_detect`, `promise_semantic`, `checkpoint`) and the response is delivered |
| **Audio transcript** | **PENDING** — requires someone to send an audio to the number; is the only thing I can't produce alone |

| # | Found | Status |
|---|---|---|
| 28 | 🟠 **CI red due to slowness, not due to default.** The test that opens child process (`npx tsx`) takes ~5s and the default timeout for vitest is 5s — it dropped `main` in a PR that only touched documentation | fixed — explicit timeout of 60s; 3 green rounds in a row. The positive control continues testing the apparatus |

**Environment Note:** VPS's `.env` was set to `ghcr.io/...:latest` during QA, because the new release flow fixes the image to a tag (`1.1.0`) and this session's fixes are ahead of it. To return to the release behavior, simply replace `APP_IMAGE` with the desired tag.

## Collection of knowledge — the collection belongs to the organization (2026-08-26)

> **What CI DOES NOT prove here.** `tests/e2e/acervo-de-conhecimento.spec.ts` has 6
> cases, and **4 of them jump to CI** due to lack of `OPENAI_API_KEY_E2E` — paid key,
> which does not go to public repository secret. Measured, not supposed: part 2
> do `e2e` was `73 passed / 0 skipped` in main without the spec and became `75 passed /
> 4 skipped` with her. The IC proves that the screen SAYS that the key is missing and that the material
> without key waits; **that the material becomes a searchable section — the product — only
> is proven by running the spec with the key**, and this run is in
> `evidence/knowledge-collection/`. Same format as the warning that the doctrine already gives
> about `vps-fresh-onboarding`: a silent `skip` is indistinguishable from a `pass`
> on the aggregate score.

**The 2026-07-30 statement below ("implemented and proven") was true for
A false path to the product.** What was proven was: FAQ pasted, at least
default agent, in an organization with the key at `.env`. Other than that, measured now:

| # | Found | What the person saw |
|---|---|---|
| 1 | 🔴 **The indexer resolved the agent by ORGANIZATION** (`resolveAgent(organizationId)` → `is_default desc, created_at asc, limit 1`) and ignored the `agent_id` that the three issuers sent in the payload | With two assistants, the second's material never became excerpts. No error, no state, nothing on screen |
| 2 | 🔴 **The knowledge screen was attached to `is_default = true`** — and every agent created by the interface is born `is_default: false` | any assistant's collection you created was unobtainable |
| 3 | 🔴 **Registering the OpenAI key on the screen didn't enable anything.** `lib/ai/embed.ts` only read `process.env`, while `lib/ai/pontos/provedores.ts` promises on the screen that OpenAI is "necessary to index your material" | the person registered the key in AI › Credentials and the material remained frozen |
| 4 | 🔴 **Without a key, the event was consumed forever.** The worker returned `skipped`, and `drain.ts` counts `skipped` as success | registering the key later did not recover what was left behind |
| 5 | 🔴 **File upload extracted the text and DISCARDED** (`ingestPolicyFile` returned `{ chunkCount }` without persisting), and the route had no caller on the interface | the PDF would go up and the agent never knew what was in it |
| 6 | 🔴 **Preparing one material overturned the other**: ingesting conversations and FAQs competed for the agent's only `active_kb_version_id` | whoever indexed last deleted the other's collection |
| 7 | 🔴 **Debounce without timeout blocked the event FOREVER.** With Redis configured and unreachable — VPS with the container down —, `redis.set()` did not return; `drainEventLog` marks `processing` BEFORE the handler and **nothing returned the line** (`job_queue` has a reaper, `event_log` didn't) | material registered, nothing happens, and even trying again doesn't solve the problem |
| 8 | 🟠 **Archiving didn't free up space** — no line in the repo ever wrote `is_active = false` | it was not possible to create another material of the same type, ever again |
| 9 | 🟠 **The code threshold (0.72) beat the calibrated threshold (0.40)** in three places | discarded paraphrase: "can I exchange it if it doesn't fit?" I didn't think the answer was written |
| 10 | 🟠 **Duplicate assistant lost `pipeline_ids`**, and three INSERTs accepted `operator_*`/`pipeline_ids` into the body and discarded them | the copy was born without scope, with 201 saying it worked |
| 11 | 🔴 **Security**: the 4 tables in the collection accepted writing from `viewer` by PostgREST | any member deleted the organization's knowledge base |
| 12 | 🟠 **The registration dialog did not fit on the screen** — the "Add to collection" button was outside the viewport at 720px | the form existed and was not sent (found by screen test) |

**Proof**: `tests/e2e/acervo-de-conhecimento.spec.ts` (6 cases, entire day
across the screen) + `tests/invariants/rag-acervo-da-organizacao.test.ts` (cropping of the
search, legacy versions, scope immutability, RBAC of the 4 tables) +
`tests/unit/dreno-nao-perde-evento.test.ts`.

**NOT MEASURED**: behavior with a large collection (thousands of excerpts). The index
vector `ivfflat` exists and the planner does not choose it with the tenant cutout — the
search is exact and linear, correct and with no recall ceiling. It becomes an issue.

---

## Tenant RAG — implemented and proven (2026-07-30)

Authorized by the owner, the RAG left the stub. **Five chained defects**: each
repair revealed the next one, and none appeared without actually running.

| # | Defect | How it appeared |
|---|---|---|
| 29 | `knowledge_source.updated` handler was declared stub | only `nuvemshop.product_synced` indexed — and Nuvemshop is turned off |
| 30 | `ON CONFLICT` pointed to **non-existent** constraint | *"there is no unique or exclusion constraint matching"* — EVERY chunk failed. **The same wrong target was in the product path**: RAG never wrote a chunk, to any source |
| 31 | `token_count` is NOT NULL and no one filled it in | *"null value in column token_count"* |
| 32 | 🔴 **Empty** version was marked `ready` and **activated** | in an installation with a working base, a faulty indexing would exchange the good base for an empty one — the agent would silently lose the RAG |
| 33 | Font type `policy` was created **empty**, content discarded | the route only handled `source_type === "faq"`; policy sent with markdown returned 201 with the content in the trash |
| 34 | 🔴 Default threshold **0.72** discarded all paraphrasing | measured: relevant 0.49–0.85, irrelevant 0.27. Only the **literal** question passed — the RAG seemed broken and worked well |

**Architectural decision made** (the one left to unlock): reindexing
**rebuilds ONE version with ALL sources**, instead of one version per source —
the search receives a single `kb_version_id` and the agent points to a single version
active; a per-source version would make the FAQ disable the catalog and vice versa.

**Final test, measured:** FAQ (4 items) + Policy (2 items) → version 5 with 6
chunks, active. Search through the two sources:

| Question | Hit | Similarity |
|---|---|---|
| "How long does it take to get to BH?" | FAQ — BH deadline | 0.653 |
| "What if I want to return the product?" | Policy — returns | 0.649 |
| "Is there a guarantee?" | Policy — guarantee | 0.690 |
| "do you accept pix?" | FAQ — payment | 0.490 |

And the screen gained the missing registration: the "Configure" button was stub `disabled`
with a toast that never appeared.

## Audio from WhatsApp

| # | Defect | Status |
|---|---|---|
| 35 | 🔴 **The transcription sent the key from Anthropic to OpenAI.** Whisper is from OpenAI, but received `llm.apiKey` (org's chat provider) → `transcription_401` in every attempt, with the right `OPENAI_API_KEY` at `.env` | fixed — environment fallback for OpenAI, symmetrical to what Anthropic already had |
| 36 | 🟠 **Agent responds BEFORE media is derived** — dispatched at 20:24:22, derivation requested at 20:25:03 | **open**: it's pipeline ordering, not one-off fixes |

Prova: actual audio received (`type: audio`), agent responded *"I can't hear you"*.
With 35 corrected, the transcription starts running; 36 makes the FIRST answer
still leave before her.

## Audio: chain closed (2026-07-31)

| # | Defect | Proof |
|---|---|---|
| 35 | The transcription sent the **key from Anthropic to OpenAI** (`transcription_401`) | same audio: before *"I can't hear you"*; then transcribed (`"Oi!"`) and the agent responded to the content |
| 36 | The shift was dispatched **before** the media became text | live log: `drain: mídia ainda sendo transcrita — turno adiado (tipo: audio, esperando_ha_ms: 708)` |
| 37 | 🔴 **My regression**: the dead job alert referenced `last_error` in a CTE that did not return it — and as this reap runs in BOOT, **the worker stopped going up** | worker in restart loop; corrected and validated by executing the ENTIRE query against the bank (in a rollback transaction) |
| 38 | Standard timeout of 5s per test failed healthy test on loaded machine | 3 local false reds in different tests + 1 red CI in a documentation PR; with 15s, 1473 green tests under the same load |

**Recorded method error (#37):** I validated the new SQL expression against rows
real, but **isolated** — not within the CTE where she was going to live. I tested the part, no
assembly, and the part passed. Change within SQL string now proves
executing the entire query.

## Agent paused who continued to spend (2026-07-31)

**Finding #39 — money going down the drain with the agent disconnected.** Pause the agent
on the screen took away the lead's answer, but **didn't** take away the expense: the drain
lined up the shift just like that, the worker resolved credentials, called the LLM and just
then I discovered that there was no one posted to help. The user saw
"paused" and continued paying by token.

**The guard.** `lib/agent-engine/edge/crm/drain.ts` now ask the bank, **before
queuing up** (so before any expense), if there is someone who can
attend that session: agent with version `published` linked to the session, **or**
active router with fallback/members. If there is neither, the turn is
skipped with explicit logging (`nenhum agente publicado para a sessão — turno pulado
(sem gasto)`) and the event closes as processed — it is not recycled in the queue.

**Measured on VPS, with LLM call counter (`llm_calls`).** First
attempt was **confused test**: it fell into the conversation that I myself had put in
human service, and the log said "shift skipped — lead in human handoff", which is
another guard. I redid it with a synthetic contact (`QA Sintetico`, non-existent number,
for the sending to fail without bothering anyone):

| Agent status | `llm_calls` before → after | Response to lead |
|---|---|---|
| paused | 221 → **221** | none |
| republished | 221 → **227** | responded |

Same message, same contact, just the agent's state changing — the difference is in the
effect, not the setting.

**Coverage.** `drain.test.ts` gained 3 capacity cases (neither →
jump; published agent → dispatch; router with member → dispatch). sabotaged by
guard, they turn red.

**Collateral cost, and the lesson.** The guard turned the invariant red
`agent-dispatch-single-consumer`: his fixture never had an agent published,
then the drain started to jump — correctly. The IC took it, which is his job. O
fixture went on to create the published agent: the premise "is there someone who can
attend" was always implicit there, and the guard only made it observable. A
invariant editing is frozen by hook; I used the valve
`DESKCOMM_GOV_INVARIANTS_EDIT=1` **declaring usage in commit** (`685d6e7`) instead
to go around in silence. Green CI at `2c045c4` (invariants, verify, e2e,
build-and-size, build-and-push).

---

## Does the update reach the worker? (2026-08-13)

**New journey, and it was born from a defect that no existing journey covered.** All
map journeys exercise the product AFTER installed; none asked if a correction
Delivered in a new version, it even reaches each VPS piece.

Service `worker` — the AI agent runtime — did not have `image:` in `docker-compose.prod.yml`,
just `build:`. This made him invisible to `docker compose pull` ("Skipped — No image to be
pulled") and immune to `up -d` without `--build`. It was built on the VPS on the day of installation and
**no `update.sh` ever rebuilt it**. Agent corrections did not reach the installation
none, and nothing on the screen or in the log said that.

The dossier for this suite had already recorded the symptom without drawing a conclusion: line 295 notes,
from the actual installation QA, *"Docker's build cache cleared (the VPS actually compiles the
worker)"*. The fact was measured; the question is what was missing.

**Cases from this journey** (`[P0]` = first impression / park installed):

| # | Case | Status |
|---|---|---|
| U1 `[P0]` | New installation is created based on a VERSION, not on a mobile channel | covered — `hostgator-setup-kit/test-validators.sh` runs `install.sh` against a remote tagged location and charges `.env` |
| U2 `[P0]` | `update.sh` records THREE images in the same version | covered — `tests/shell/update-guard.test.sh` §4b |
| U3 `[P0]` | No production services are `build:`-only | covered — `tests/unit/packaging-artefato-do-cliente.test.ts` |
| U4 | The scheduler crontab does not lose route when changing files | covered — `tests/shell/scheduler-entrypoint.test.sh` + `tests/unit/cron-routes-scheduled.test.ts` |
| U5 | `/api/v1/health` responds to the real version of the image | covered — measured in real app: with `APP_VERSION=9.9.9-teste` responds `9.9.9-teste`; without her, `desconhecido` |
| U6 `[P0]` | **Update test on a real VPS, from a previous version to the new one, and the worker starts running the new code** | **RUN 2026-08-13** (U6-b, U6-c and **applied in production**) — legacy state reproduced from commit `ee520110`, worker migrated to published image, nothing lost. **With caveat:** the 1st execution of `update.sh` does not fix it while the channel `stable` does not exist; the 2nd fixes it. Evidence and limits in [`../runbooks/remediar-worker-congelado.md`](../runbooks/remediar-worker-congelado.md) §6 |

U6 stopped being a hole on 2026-08-13, and the test paid its own cost: it revealed that the
first run of `update.sh` does not fix the worker while channel `stable` does not
exist — something that no CI test could show, because that's not what the scripts
do, but rather about the ORDER in which the park finds the pieces.

What remains out: the app versus a real Supabase (the trial used containerized Postgres),
a real paired WhatsApp session (it was a bookmark in the volume), and the `install.sh`
complete version of the season (requires project Supabase). The `vps-fresh-onboarding` rule remains valid:
CI proves that scripts do what they say, not that someone's machine changed state.

---

## Does the reseller's customer see the brand of those who serve them? (2026-08-14)

**New journey, and it covers the persona that no other covers: the RESELLER.** All
The journeys above look at the installation through the eyes of those who use it. This looks through the eyes of those who
**sells** — the agency that installs it on a VPS, puts its own brand and charges for it, which is the
declared monetization model of the product (`docs/white-label.md`).

It was born from a false sentence in a public document. `white-label.md` promised, in a text
sale, that "colors, fonts and theme are not configurable" and that "branding is by installation, not
by organization" — both things stopped being true in the private label epic, and the
document continued selling the old limit. The opposite also appeared: the authenticator recorded
the fixed name of our product, and this was on a list of "open for decision by the owner" for
weeks, without owner.

**Why is almost every ruler here `[P0]`:** a tag leak doesn't look like a bug to
whoever commits it — the screen works, the email arrives, the test passes. It only exists in the eyes of one
third party (the reseller's customer) who discovers, in the middle of a sales conversation, the name of a
software he didn't hire. There is no average gravity in this.

**Where the code lives:** `lib/branding/` (resolver, ramp, contrast, output without DOM),
`app/admin/(protected)/marca/` and `app/app/settings/marca/` (both screens),
`hostgator-setup-kit/marca-emails.sh` (access emails) and the map
[`../architecture/marca-propria.architecture.json`](../architecture/marca-propria.architecture.json).

| # | Case | Status |
|---|---|---|
| `M1` `[P0]` | Installation with the dealer's brand: the **tab** shows the dealer's name and the **icon** loads **logged out** | **PASS by behavior** (2026-08-13, production build): with `app_name='Vendas Turbo'` and `accent_hex='#f2c94c'` engraved, the icon became **V over `#6e5c28`** — the DERIVED accent, not the raw seed — and the title changed. Spec `tests/e2e/icone-da-marca.spec.ts` on disk **and subscribed** to `SPECS_PARTE_1` (`.github/workflows/e2e.yml:106`). **NOT measured: her first run at CI** |
| `M2` `[P0]` | The **account confirmation email** arrives with the reseller's brand — or, without `SUPABASE_ACCESS_TOKEN`, the manual step is printed and the installation continues | **PARTIAL.** The mechanism was measured against the real API in a throwaway project: `PATCH /v1/projects/{ref}/config/auth` with `mailer_templates_*` **is accepted and PERSISTS without custom SMTP** (reread by `GET`, state restored). Rig finding: **paused project responds 400 "Project is paused."** — failure mode that a script relying on 2xx would report as success, and therefore `marca-emails.sh` rereads what it recorded. **NOT measured: an email actually delivered to an inbox** |
| `M3` `[P0]` | **Team invitation**: subject and body with the brand; without `RESEND_*`, the screen shows `accept_url` instead of failing silently | **COVERED BY TESTING, NOT PROVEN ON SCREEN.** `tests/unit/email-marca-e-remetente.test.ts` and `tests/unit/branding-saida.test.ts` store the resolution and sender; Empty `RESEND_FROM_EMAIL` now means `not_configured`, which falls into the path that already existed (`accept_url` on the screen, `pending_review` on LGPD's worker). It remains to run the browser in a cool environment **sem** `RESEND_API_KEY` |
| `M4` `[P1]` | **MFA registration**: the authenticator app registers the installation brand | **DELIVERED, PROOF AGAINST REAL GoTrue NOT LOCATED.** `app/actions/auth/enrollMfa.ts:59` passes `issuer: marca.nome` — the field that actually writes to the cell phone (`friendlyName` **does not** go into URI `otpauth://`, measured against GoTrue v2.188.1). The plan required repeating the actual enroll rig before closing; I found no record of this execution. **Only valid for those who do it later: changing the `issuer` does not rewrite the already registered factor** |
| `M5` `[P1]` | **Export from LGPD**: PDF names **controller** (`legal_name`) and DPO — **never** reseller brand | **COVERED BY TESTING.** The test isolates the footer and requires that the text between `Controlador:` and `· Relatório LGPD` is **exactly** the `legal_name` (the first version only checked `/deskcomm/i` and would have missed a reseller's mark). Also monitored in the architecture map, which disapproves anyone who links the PDF to the brand resolver. **Living trap:** `legal_name` is born the same as the fantasy name — the bad case is the plausible and wrong value, and the solver is the screen `/app/settings/tenant` |
| `M6` `[P1]` | **Brand by organization**: the org's color paints `/app` and **doesn't** leak into `/login` | **PASS on screen** (2026-08-13), with PURE tenant admin — precondition failed first and was the predicted trap (`e2e-admin` **was** `platform_admin`; measured `count=1`, revoked, reasserted `count=0`, only then tested). `#b3261e` in light, `#f16051` in dark, persisted on reload, and **absent** in `/login` without session. Evidence: `evidence/org-1-tela.png`, `evidence/org-2-digitado.png`, `evidence/org-3-salvo.png`, `evidence/org-4-recarregado.png`, `evidence/org-5-login.png` |
| `M7` `[P2]` | Invalid color: drops to default, the status is saved and the screen **shows** why | **SCREEN PASS** for refusal (invalid hex → **Save disabled**, evidence `evidence/marca-3-invalido.png`). `fallback_at`/`fallback_reason` are written by `registrarEstadoDaMarca()` and read by `/admin/marca`. **Corrected on 2026-08-14 (`214f47f0`) what this cell said:** it stated that the state "only appears for those who edit the bank by hand or come from a clone with a legacy value" — and neither is possible, because CHECK `^#[0-9a-f]{6}$` entered `create table` of migration 0155 and the column never existed without it. The path that **exists** is `.env`: `lib/env.ts:201` does not validate format (`z.string().optional().default("")`, and the docblock explains why), so `APP_ACCENT_HEX=verde` lights up `semente_invalida`. Covered by `tests/unit/branding-fallback-alcancavel.test.ts`. **NOT measured by screen:** forcing this path in the browser would require raising the stack with hostile `.env` — the test runs the actual resolution code, not the render |
| `M8` `[P0]` | The reseller **discovers** that you can change the brand | **Structural PASS.** `/app/settings/marca` is declared in `lib/navigation/registry.ts` (Settings group, `sidebar:false` — one-time task, hub and ⌘K guarantee discovery), and `tests/unit/navegacao-completude.test.ts` fails screen without port. `/admin/marca` is from platform admin and is excluded from this scan by construction |
| `M9` `[P0]` | **Logo per file**: the server owner uploads a PNG and it appears in the sidebar AND in `/login` **logged out**; the company raises its profile and the facade does NOT change; Renamed SVG is refused with reason; remove returns the logo from the bottom layer | **WRITTEN SPEC, PENDING EXECUTION BY INFRA.** `tests/e2e/marca-logo.spec.ts` on disk and entered at `SPECS_PARTE_2` (`.github/workflows/e2e.yml:148`, as LAST on the list — if its restoration fails, the contamination range is zero spec), with the 6 cases and measurements per tool (`src` + `naturalWidth`). ⚠️ **The ruler of this line was once wrong:** it said `getBoundingClientRect().height`, "because `src` right with height 0 is the symptom of private bucket". It's false — the branded `<img>` have height fixed by CSS (`h-7`, `h-10`), and the one measured in chromium is `boa={"nat":1,"altura":28}` against `quebrada={"nat":0,"altura":28}`: the height passes through both. The person who proves the download is `naturalWidth`. **NOT MEASURED: no spec execution.** The Docker daemon is down in this window (`docker info` hangs >60s), and without it there is no local Supabase, no `pnpm test:db`, no Playwright against a fresh bench. Proof pending below **is not proof given**. What IS measured is the unit side (`tests/unit/branding-logo-arquivo.test.ts`, 19 cases, with 3 expected count sabotages) and the bank structure (`tests/invariants/marca-logo.test.ts`, written and **not executed**) |

**What this journey DOESN'T cover yet, and that's where I would bet the next flaw:** the installation
fresh end-to-end reseller branding — `install.sh` on a VPS, responding
`APP_NAME` with a real name, and checking the **five** resulting artifacts (tab,
icon, access email, invitation, support address). It's the same gap as
`vps-fresh-onboarding`: Testing proves that each part does what it says, not that the journey of
whoever buys it works in full. The most expensive brand defects live right there,
because they are seen first by a third party. **The recipe to close it is in J10, below.**

## J63 — The follow-up wait only ends during business hours `[P1]` (2026-11-03)

Measured in a real installation: the “welcome → 24 h → reminder → 48 h → last touch” flow
sent the reminder at the same time as the form (2 am for those who registered at 2 am). A
number window would also hold the welcome, which needs to leave on time, and the agent banner
valid for the entire registration. The Wait box (fixed time) won "Only end the wait in
business hours" (`wait.ate_o_horario`, rule at `lib/followup/espera-no-horario.ts`, about the
same calendar functions as agent opening hours). Spec:
`tests/e2e/followup-builder.spec.ts` ("wait only ends during business hours" block).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J63.1 | Turn on the time on the waiting panel | start, end and days appear (default Mon–Fri 09–18); the card says "only during business hours" | spec above — to be measured (CI) |
| J63.2 | Save and Reload | the panel returns with the recorded time, not the default | spec above — to be measured (CI) |
| J63.3 | Change duration with time on | the draft saves the new duration AND the entire time (proof via API) | spec above — to be measured (CI); the form fix also in `WaitForm.test.tsx` |
| J63.4 | The wait ends at night or on the weekend | the engine records the next opening, in the organization spindle; when leaving after hours, wait again | **PASS (unit)** — `lib/followup/espera-no-horario.test.ts` |
| J63.5 | Customer responds in the middle of the night | the answer cuts the wait on time (the time holds the proactive touch, not the answer) | **PASS (unit)** |
| J63.6 | Crooked time (end before start, no day) | the draft accepts; publish refuses with `horario_da_espera_invalido` | **PASS (unit)** |

Screen evidence: no versioned screenshots in this PR — screen evidence is the e2e spec of
follow-up editor, which runs in CI.

Not proven: a real send going through the night on a worker (the engine clock is measured in
unit and in the engine test with a stunt seat).

## J57 — Sales and money on your cell phone `[P1]` (2026-10-23)

ADR-0006, phase F4. Manager screens that, at 390px, left action off-screen or
small finger target: Connections, Webhooks, Radar, Proposals, Billing and
Meta Ads. Fix only for classes `max-md:`/`sm:` (the DOM is the same as the
computer). Spec: `tests/e2e/comercial-no-celular.spec.ts` (part 7), 390×844
with emulated touch, login `admin` (Connections are admin only). Without WAHA: Connections measures
only what appears without a truly connected channel.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J57.1 | Connections at 390px | `<main>` does not roll to the side; «Connect new WhatsApp» and «Schedule break» between 15 and 375px; «Configure responsible by number» ≥ 44px | to measure (CI) |
| J57.2 | Webhooks at 390px | the 4 tabs between 15 and 375px, the queue does not scroll inside, and the top edge of each tab (3px) receives the touch, with control: 1px above the tab does not hit it | to measure (CI) |
| J57.3 | Radar at 390px | «Assume» within the screen; the item title with ≥ 150px; the list link «no next step» ≥ 44px | to measure (CI) |
| J57.4 | List of proposals at 390px | header `display:none`; the table box does not scroll to the side; first title link box ≥ 44px (the entire rectangle would add up to the broken title lines and pass without fixing) | to measure (CI) |
| J57.5 | Proposal sent to 390px | «Mark as accepted», «Mark as rejected» and «Review this proposal» between 15 and 375px | to measure (CI) |
| J57.6 | Meta Ads without account at 390px | the `<main>` does not roll to the side (the `-m-6` follows the `p-4` of the `<main>`) | to measure (CI) |
| J57.7 | Billing at 390px and 1280px | the launch line becomes a card; «Pay» and «×» with ≥ 44×44px, within the screen, without one covering the other; at 1280px the line returns to `table-row` and «Pay» returns to text | class checked (unit) `tests/unit/pagar-e-remover-sao-alvos-separados.test.tsx`; geometry to measure (CI) |
| J57.8 | Campaign name in Meta Ads | the 1st column and the name within it stop at 9rem below `md` and return to 22rem above | class checked (unit) `tests/unit/meta-ads-connect-rate-na-tela.test.tsx`; geometry to be measured (CI) — today's spec doesn't make it to the table: without account Meta in the CI it doesn't appear |

## J62 — Choose the model who writes the follow-up `[P2]` (2026-11-03)

In AI Agent › Providers, group "Serve the customer", the point **"Write follow-up"**
(`followup_turn`) shows the model of the published version of the agent while no one chose another, and
accepts its own model (with tools). Chosen, only the follow-ups (AI steps of the flow
silence and returns combined by the agent) start to use it; customer response continues
agent model. The one who chooses the point in the engine is the `kind` of the job, in `executarTurnoDoAgente`; to
proof that the follow-up comes out as `followup_turn` and the response as `agent_turn`, read in
`llm_calls`, is `tests/invariants/follow-up-usa-o-proprio-ponto.test.ts`.

| # | Case | Expected | Status |
|---|---|---|---|
| J62.1 | Open Providers and the "Customer Service" group | the point appears with the name, tooling requirement and failure symptom | spec `prova-painel-provedores.spec.ts` ("the follow-up has its own model..."); evidence at `evidence/modelo-do-follow-up/` when running |
| J62.2 | Choose another model on the spot, save and reload | the choice returns from the bank with origin "Chosen by you"; `agent_turn` does not change origin | same spec |

## J10 — Fresh install with dealer brand `[P0]` (manual recipe)

**Because this is a written recipe and not a spec.** The natural place for these cases would be
`tests/e2e/vps-fresh-onboarding.spec.ts`. The argument written here was that no one
invoked, then a new `expect()` there would be an assertion that never executes — appearance of
coverage, worse than absence. **This argument is dead:** PR #983 put the spec in
`SPECS_PARTE_4` and it runs on the CI (check `.github/workflows/e2e.yml`, or with
`grep -A4 'FORA_DO_CI:'` in the same file, where it is no longer there).

What's left, and this is the reason the recipe continues to exist, is something else: the CI **doesn't** make the
installation that these cases measure. It applies `baseline.sql` and runs the
`scripts/bootstrap-owner.ts`, e nenhum job executa o `install.sh` respondendo `APP_NAME`
with the name of a dealer. The five brand artifacts that come out of there (tab, icon, email
access, invitation, support address) cannot be observed in a round of the
`e2e`. As long as this holds true, the honest artifact is the procedure — with the exact commands,
so that the execution is repeatable by someone else and the result is comparable.

**Status:** `NÃO EXECUTADA`. Whoever executes it, change it to `PASS`/`FAIL` with date, SHA and the
evidence, and move the findings to the defects table.

**Precondition:** Clean VPS with SSH access, a domain pointed to it, a project
Supabase new (or `SUPABASE_ACCESS_TOKEN` exported, for `install.sh` to create), and a key
from Anthropic. **Deliberately WITHOUT `RESEND_API_KEY`** — this is the state of the first deploy, and it is
where the worst first impression defects live (`lib/email/resend.ts:94-108` returns
`{ok:false,"not_configured"}` **in silence**).

```bash
# 1. Na VPS, com o kit na pasta corrente
bash install.sh
#    Responda com uma marca que NÃO seja a nossa — é o ponto do teste:
#      APP_NAME        → Vendas Turbo
#      APP_ACCENT_HEX  → #f2c94c   (o instalador valida a forma: # + 6 dígitos)
#      SUPPORT_EMAIL   → suporte@vendasturbo.exemplo
#      RESEND_API_KEY  → (Enter, pule)
#    ⚠️ Até `c8fc877d` o instalador NÃO perguntava a cor (`grep -c APP_ACCENT_HEX
#       install.sh` → 0), e todo revendedor recebia o verde do produto nos e-mails
#       de acesso. Se a pergunta não aparecer na sua execução, é regressão — o
#       caso da VPS limpa em `test-validators.sh` a vigia.

# 2. Confira que `/` responde 200 (página inicial pública) e `/app` responde 307
#    (redirect para o login), não 404
curl -s -o /dev/null -w '%{http_code}\n' https://<DOMAIN>/
curl -s -o /dev/null -w '%{http_code}\n' https://<DOMAIN>/app

# 3. Logue como o admin criado pelo install, abra /admin/marca e grave a cor
#    (`#f2c94c` serve). Depois SAIA da sessão.
```

| # | Case | What to check out | How |
|---|---|---|---|
| `J10.1` | **Tab** — whoever opens the domain sees the reseller's name | `<title>` contains `Vendas Turbo` and **does not** contain `Deskcomm` | `curl -s https://<DOMAIN>/login \| grep -o '<title>[^<]*</title>'` |
| `J10.2` | **Icon** — the favicon loads **logged out**, in the dealer's color | `/icon` responds 200 and the SVG has the DERIVED accent (not the raw seed) | `curl -s -o /dev/null -w '%{http_code}\n' https://<DOMAIN>/icon` and open the browser tab |
| `J10.3` | **Access email** — GoTrue's "confirm your account" arrives with the brand | Run `bash marca-emails.sh` and check the real box. **Without `SUPABASE_ACCESS_TOKEN`, the script prints the manual step and the installation follows** — this branch is also PASS, and is the path for most | real inbox, not log |
| `J10.4` | **Invitation** — without `RESEND_API_KEY`, the screen shows `accept_url` instead of failing silently | `/app/team/invite` → invite → the screen displays the link | by screen |
| `J10.5` | **Support Address** — Reseller Customer Never Sees Ours | `SUPPORT_EMAIL` (resolved in `lib/branding/saida.ts:238`) appears in `/app/settings/billing` and `/account-suspended`; without it, the paragraph disappears instead of showing our address | through the screen, on both routes |

**Known pitfall (measured before completing):** the block that writes `.env` is
truncating (`} > .env`) and rewrites the file from a **closed list of `envq`**.
Key that the kit does not know is preserved at the end of the file (`PRESERVADAS`, `install.sh:1251`);
key that the interview **question and the list of `envq` doesn't have** is answered and lost, without
error. That's why asking without recording is worse than not asking at all. Before giving `FAIL` in
any case above, run `source .env && echo "$APP_NAME|$SUPPORT_EMAIL"` and confirm that the
what you typed is in the file — the symptom of a missing tag is usually this, not the
resolver.

---

## Why a published AI is unresponsive — six causes measured in a real VPS (2026-08-18/19)

Screen-directed investigation in a EasyPanel installation with real WhatsApp,
agent posted and owner reporting "AI is unresponsive." None of the six causes
appeared as an error for whoever operated: the conversation showed **"AI answering"** the
all the time. It's the `J3`/`J8` journey up close, and the pattern is always the same —
**a place that swallows the answer and returns success**.

| # | Where | Defect | How it was proven | Correction |
|---|---|---|---|---|
| 1 | `edge/crm/session-watchdog.ts` | Hold `go_live` (new number) sent **all `inbound_turn`** to `run_after='infinity'` — not just the proactive fire. The only sign was an item from Central `info` talking about "outbound" | open item in Central + zero `llm_calls` for the conversation | hold reason-aware: `go_live` only holds `followup_turn` |
| 2 | `resolve-turn-agent.ts` | Router **active with zero members and no fallback** dropped the entire session on the generic agent, which dropped to `settings.llm` without credentials → `LlmNotConfiguredError` → 5 attempts → job dead | `GET /api/v1/ai/routers` (`member_count: 0`) + warning `Job descartado após esgotar tentativas` | no fallback, serves the session's published agent |
| 3 | `agent/inbound-turn.ts` | Outside the **anti-ban window** (7am–10pm) the `pacingGate` veto became a teaching error for the model: shift ended `ok`, without sending and without rescheduling | run `agent_turn` `ok` at 22:56 and **zero outbound** in the conversation | reschedules the job for opening (doctrine `restricao-de-canal.md` §2) |
| 4 | `agent/agent-config.ts` | **Opening hours** of the published version (08:00–18:00 Mon–Fri) were not read by anyone alive — only by the legacy dispatcher, currently NO-OP | agent responding 9:55 pm on a Tuesday | window read in shift; outside of it, postpone |
| 5 | `followup/node-handlers.ts` | Enrollment died with `action_turn_never_completed` in ~25 min waiting for the window to open | enrollment `dead` on opening node with live worker | backoff + ~11h budget |
| 6 | `ai/log-invocation.ts` + agent card | Two screens lying: `erro_legado` in place of `limite_ou_saldo` (key without balance), and the card announcing the model of the **creation** (`claude-sonnet-5`) while the engine ran that of the **published version** (`nvidia/nemotron-…:free`) | `/app/ai/runs` + `GET /versions` | `normalizarErro` in legacy path; card reads the published version |

**Lesson for the map:** none of these cases fail with a red screen. Everyone fails
with **green status and missing message**. A case of a journey that only checks "the
screen gave no error" passes all six tests — the test must always be *a
message arrived at WhatsApp of the lead*.
## Does the system fit on a 390px phone? (2026-08-20)

Source: issue #203 — at 390px the shell reserved the desktop sidebar strip
(`ml-60`/`ml-16`) and the header leaked out, measured `scrollWidth=462` against
`clientWidth=390`. The lay user opens the CRM on their cell phone; horizontal bar on
first screen is the first impression.

| case | priority | status |
|---|---|---|
| At 390×844, the desktop sidebar leaves the accessible tree and the navigation becomes a drawer | `[P1]` | **PASS**, measured by tool in `tests/e2e/navegacao.spec.ts` (block `mobile`): `documentElement.scrollWidth <= clientWidth + 1` after login, with the drawer open, and after browsing through it. Evidence in `.superpowers/evidence/nav-mobile-390-drawer-aberta.png` — capture is support, whoever affirms is the measure |
| `/admin` at 390px | — | **NOT COVERED.** `components/admin/AdminSidebar.tsx:58` is `w-60` without responsive prefix: same defect as #203, unfixed instance. Public is just platform admin, that's why it was considered an issue and not a block |
| Burst INSIDE `<main>` | — | **NOT COVERED.** `AppShell.tsx` gives `overflow-auto` to `<main>`, which is its own scrolling container: wide content scrolls inside without increasing `documentElement.scrollWidth`. The probe is faithful to the #203 symptom and does not prove that dense screens (Kanban, Inbox) are usable at 390px. **The Inbox at 390px has J49 written** (2026-10-21: full screen, overflow inside the layer, targets, return, dropped channel strip and keyboard, measured by tool) — becomes PASS only in the first green of the CI; Kanban remains NOT COVERED |

**Trap that cost two green tests:** `loginComoAdmin` waits for the turn of the
TOTP window between consecutive logins (server refuses repeated code), and
this wait alone blows `playwright.config.ts`'s global 30 s ceiling.
Every spec that uses the helper raises the ceiling (240 s in four of them, 90 s in one) —
this is not written anywhere, and whoever adopts the helper without raising the roof sees
two other tests fail without locator call log. If you are going to adopt the
helper in a new spec: `test.describe.configure({ timeout: 120_000 })`.

## Does the entire menu fit in the fold of a notebook? (2026-09-04)

Source: PR #546 put the **Tasks** screen in the CRM group and the menu started to scroll.
Measured by screen, 1280×900, logged in as admin: `nav.scrollHeight` **776** against
**763** usable height — **13px** excess, 19 links, 5 groups. No title
of group fell outside the fold; what broke was `rola`.

The answer was NOT to shave density: `components/shell/Sidebar.tsx`'s comment
already said, since the time Produtos broke the fold for a line, that "when
the fifth CRM destination appears, it is a hub that is created, no longer 4px that is scraped".
Chores was fifth. `/app/crm` was created — the same mechanism (`group.hub`) as the
IA group already used it.

| case | priority | status |
|---|---|---|
| At 1280×900 the entire menu fits without scrolling | `[P1]` | **PASS**, measured by tool at `tests/e2e/navegacao.spec.ts`: `scrollHeight` **763** = height **763**, excess **0**, 18 links. The actual gap — the distance between the end of the last group and the end of the `<nav>` content box, which the stapled `scrollHeight` DOES NOT reveal — is **7px** since the fixed footer gained the Help link (see below) |
| pipeline stages still reachable via CRM, not Settings | `[P1]` | **PASS**, and the entire path is covered: sidebar → "See all in CRM" → `/app/crm` → card → `settings/tenant/pipelines`. Evidence in `.superpowers/evidence/nav-hub-crm.png` |
| Products, which were removed from the menu, continue to have a door (DoD 14) | `[P1]` | **PASS**, proper case in the same spec: the link does not exist in the sidebar (`toHaveCount(0)`) and exists in the hub |
| The 19px gap is real | — | **PROVEN BY SABOTAGE.** A sixth CRM destination with `sidebar: true` returns the excess to exactly **+13px** and fails the same case — predicted before running, and beaten |
| 19px is less than one line (28px + 4px range = 32px) | — | **ACCEPT, with exit declared.** The next sidebar item pops again. However, CRM, IA and Organization have a hub: a new screen in any of the three no longer presses the menu. Those still pushing are the SEM hub group — Service (4), Channels (3), Analysis (3) —, and for them the written response is the same: the hub is created |

**What the `scrollHeight` measurement DOES NOT answer:** when the content fits, it is
stapled to `clientHeight`, so "excess 0" and "excess 200px" give the SAME number.
Anyone who wants to know how much slack is left must measure the `bottom` of the last child
against `<nav>`'s content box — that's how the 19px came out.

### Fixed footer also eats height (2026-10-30)

The **Help** link was included in the fixed footer, and the footer does not have a hub: each line of it is
height subtracted from `<nav>`. The nav content has not changed (**744px**, 18 links), but
the visible box fell from **763** to **731** — the **32px** of the new line (28px of
item + `mb-1`) — and `navegacao.spec.ts:238` disapproved by **13px**.

The return came from the frame, not the item: 4px at the top/footer of the nav (`p-2` →
`px-2 py-1`), 4px in the fixed footer (`p-2` → `px-2 py-1`) and 2px between the two links
fixed (`mb-1` → `mb-0.5`) = **16px**. Result: content **736px** against box
**743px**, gap **7px**, `py-1`/`text-sm` of each target intact. The hub rule
still applies — no menu destinations appeared here; It was the baseboard that weighed the most.

## The menu counters: Cases and the Queue (2026-09-27)

Source: in a store that sells through WhatsApp, the AI opened a case and spent two
conversations for the team one morning, and the owner only found out by opening each screen and
looking for. «Cases» goes up to the AI menu with the number of cases in
`awaiting_human`, and «Inbox» gets the Queue tab number. For the menu follow
fitting in 1280×900 — the gap measured above is 19px, less than one line —,
“Routers” leaves the menu in the same step and remains in the “See everything in AI” hub.

| case | priority | status |
|---|---|---|
| The number of Cases is that of the Cases list (items “Waiting for you”), it goes up with a new case and goes down when it closes | `[P1]` | **PASS** (2026-09-27), `tests/e2e/contadores-do-menu.spec.ts` — sows the case itself. Measured: 1 → 2 with the case, back to 1 when closing. Evidence: `evidence/counters-in-menu/01-casos-com-contador.png`, `evidence/counters-in-menu/02-casos-depois-de-fechar.png` and `evidence/counters-in-menu/medidas-casos.json` |
| The Inbox number is that of the Queue tab and goes down when the conversation leaves it | `[P1]` | **PASS** (2026-09-27), same spec: 3 in the tab and menu, 2 later. Evidence: `evidence/counters-in-menu/03-inbox-com-contador-da-fila.png`, `evidence/counters-in-menu/04-inbox-depois-de-sair-da-fila.png` and `evidence/counters-in-menu/medidas-fila.json` |
| Zero doesn't draw anything | `[P1]` | `tests/unit/contador-de-casos.test.tsx` and `tests/unit/contador-da-fila.test.tsx`; in spec, when the organization has no pending issues |
| The seal lives inside the item and does not break the thread | `[P1]` | **PASS**, measured by `getBoundingClientRect` in the spec: stamp contained in the item, item height **28px** = that of the neighbor without a stamp |
| The menu continues to fit at 900px with Cases instead of Routers | `[P1]` | **PASS**, `tests/e2e/navegacao.spec.ts` (the fold case); the gap measured by the new spec remains **19px**, without scrolling |
| Routers continue to have ports (DoD 14) | `[P1]` | `tests/unit/navegacao-completude.test.ts` and the “See everything in AI” hub |

## Inbox in real time — the defect that came from outside (2026-08-24)

**Symptom reported by the owner:** *"We received a message and it only reflects in the inbox (in the
UI) if we refresh the page."*

**Root cause, measured on the socket — it wasn't on any of our lines.** The cookie
session is httpOnly, so the browser's supabase-js does not see the session. In this
if the `accessToken` DEFAULT callback of `SupabaseClient` ends in
`?? this.supabaseKey`: **the Realtime socket signed with the anon key**. Channel
anonymous responds `SUBSCRIBED`, RLS filters on the other side, and it never delivers
nothing—in silence, with every available sign saying "healthy."

The repo already fixed this by calling `supabase.realtime.setAuth(token)`. **That
stopped working in a dependency bump**, without a line of ours changing: the
From realtime-js 2.112.x the callback overrides the manual token, which itself
library documents at `setAuth` — *"the callback is the source of truth (…)
even after a bootstrap/override `setAuth(token)` call"*.

**How it was measured** (connecting realtime-js `logger` and instrumenting
`setAuth`, with two channels on the same socket — which is what the inbox does, list +
open conversation):

| Probe | What signed | Deliveries |
|---|---|---|
| control table alone, policy `using(true)` | 1 channel | **delivered** |
| `conversations` alone | 1 channel | **delivered** |
| control **+** `conversations` on the same socket | 2 channels | 1st delivered, **2nd zero** |

The `phx_join` of the 1st one took `{"iss":"…/auth/v1"}` (user JWT); the 2nd one took
`{"iss":"supabase-demo","role":"anon"}`. Instrumenting `setAuth`: the token of
user lasted ~2ms before `_setAuthSafely` switched it, and the heartbeat (~30s)
I would redo the swap forever.

**What the control table proved, and why it matters.** Without it, "zero
deliveries" would be indistinguishable from a broken instrument — which returns zero from the
same way. It is the positive control that validates the probe.

**Fix:** SINGLE token source, in the `realtime.accessToken` callback of
`lib/supabase/browser.ts`. She's better than `setAuth` for a reason
independent of the bug: the socket calls it again every heartbeat and every reconnection,
so the 1h token is no longer a time bomb for those who keep the inbox
open. Leave `useRealtimeChannel` the whole auth dance — keeping it would be keeping
two sources, which was the defect.

**Add-on measured in Task2 (2026-09-05):** in SDK 2.112.4, the first
subscribe can issue join before resolving the callback. The hook now waits
bootstrap the SAME source and setAuth before creating the channel; the callback follows
renewing. Epoch/cancellation prevents late response from previous context.
The multi-tab support journey requires all authenticated joins and
actual postgres_changes event before accepting update B. None EXECUTE
was awarded to anon.

**Second finding, from the same pull:** the inbox was **the only live screen without a network
security**. Board (`useBoard`) and timeline (`useLeadTimeline`) already used
`useRefetchDeSeguranca`; the inbox only had `refetchOnWindowFocus`, which requires
CHANGE TAP. And the inbox is the screen where you stop looking: with the channel
dead and the tab in focus, the list was frozen indefinitely in a past that
seems present. Now both ends (list and conversation) have the network.

**Why the tests were green all the time** — the lesson that applies beyond this
bug: they exercised `authenticateRealtime` against a FAKE client
(`{ realtime: { setAuth: vi.fn() } }`) and stated that `setAuth` had been CALLED. O
What broke it was the EFFECT of calling it. **Test that stores the call instead of the
behavior does not redden when behavior dies.**

| # | Case | Proof |
|---|------|-------|
| JR.1 | Message arrives in the OPEN conversation, without reload | `tests/e2e/inbox-tempo-real.spec.ts` (directs the screen; none `reload()` after opening the inbox) |
| JR.2 | LIST reacts to the same message | same spec — it is the 2nd channel of the socket, which would be anonymous |
| JR.3 | The callback is the source of the token, never the anon key | `tests/unit/realtime-token-do-socket.test.ts` |
| JR.4 | Hook does not authenticate on its own (single source) | ditto |
| JR.5 | Token close to expiry is renewed; valid token comes from cache | ditto |
| JR.6 | Both ends of the inbox have a safety net | `tests/unit/realtime-reconecta.test.ts` |

**Sabotages that confirm that the tests are monitoring** (runs on 2026-08-24, with the
fix already committed):

| Sabotage | Rejections |
|---|---|
| remove `browser.ts` callback | 6 of 7 |
| the callback returns the anon key (what STANDARD did) | 3, including *"returns the session token — NEVER the anon key"* |
| remove safety net from chat list | 1, pointing list |

**The evidence that closes the case — the same test on both sides** (2026-08-24, build
production against the local Supabase, database seeded by the repo scripts):

| Code under test | Result |
|---|---|
| with the repair | `1 passed` — the message appeared on the screen without reloading |
| revertido ao da `main` (`git checkout main -- lib/supabase/browser.ts hooks/realtime/useRealtimeChannel.ts`) | `1 failed` — *element(s) not found*, 25 s |

Reverting **only the source**, keeping the test, is what separates "the watchdog test" from "the
test passes". A green alone does not distinguish the two things.

⚠️ **Environment finding, not repo:** the build died with
`'node_modules/node_modules' is a symlink causes that causes an infinite loop!` —
a self-referencing symlink from 2026-08-13, previous session residue (none
repo script creates it). And the first build seemed to have passed because
`pnpm e2e:build 2>&1 | tail -20` returns the exit of `tail`, not the build
([[feedback-pipe-tail-mascara-exit]]). Check `.next/BUILD_ID`, never the exit code from
a pipe.

### Are you going to write a spec that depends on real time? Read this first

**In CI, Realtime goes up BEFORE the tables enter publication.** `e2e.yml` does
`supabase start` (which raises Realtime) and only then applies `baseline.sql`, which is who
adds `messages`, `conversations`, `crm_leads` and others to the publication
`supabase_realtime`. Realtime already uploaded them without them and doesn't recognize them afterwards: **sign,
responds `SUBSCRIBED` and never delivers**.

It took three rounds of 15-minute CI to find, because the symptom is identical to the channel
anonymous — they both respond `SUBSCRIBED` and remain silent. What separated the two was crossing the log
script (`[e2e-chega-mensagem] entregue em 6f5fd1f2…`) with the page snapshot in the same
instant (`"Nenhuma mensagem nesta conversa."`): recorded on the bench, never delivered to the screen.

There is a step in `e2e.yml` that restarts Realtime after the baseline and resolves this. **He
It's been around since PR #327 — check it's still there before blaming your code:**

```bash
grep -c "Reiniciar o Realtime" .github/workflows/e2e.yml   # 1 = está lá
```

On VPS the problem does not exist: `install.sh` applies the baseline and only then does compose raise the
services. It is the IC that reverses the order.

⚠️ **A spec that navigates with `page.goto()` before each assertion DOES NOT exercise the channel** —
it redoes the fetch and it would pass even with the real time dead. `inbox-quem-manda.spec.ts` it's like this
(measured: `goto` in lines 174 and 272, assertions later), and therefore it was not affected by
above defect. If your spec exists to prove realtime, it cannot reload after
open the screen — and it's worth stating `data-realtime-status="subscribed"` **before** triggering the
event, otherwise a channel that goes up late goes through the same.

**`degradacao-silenciosa.spec.ts` is probably silently disapproving today — and it's
a PREDICTION, not a measurement.** QA finding in this review, verified by me at source:

- It kills the socket on purpose (`routeWebSocket`, line 113) and has a **precondition**
before the assertion that matters (lines 156-164): `expect(engolidos).toBeGreaterThan(0)`,
whose written reason is "if no data frames were swallowed, the delivery was not killed and the
test did not measure any degradation."
- But she is `test.fail()`, and the file itself warns (lines 89-92) that this **hides WHICH
assertion failed**: "a fence that fails the PRECONDITION looks identical to one that fails the
right point". The escape is `CERCA_CRUA=1`.

Combine the two with the publication defect: if the channel no longer delivers anything, there is no
delivery to swallow → `engolidos` becomes 0 → the precondition fails → and `test.fail()` says
"failed as expected". **The fence would be broken without a sign.**

**The mechanism was CLOSED by reading (QA, 2026-08-25) — each link is a line, none are
inference.** Verified at source by me:

```
ehEntrega()                        → só true se q[3] === "postgres_changes"
if (ehEntrega(...)) { engolidos++ }  ← é o ÚNICO lugar que incrementa
expect(engolidos).toBeGreaterThan(0) ← a pré-condição, antes da asserção que interessa
```

⚠️ **No line number, on purpose.** The first version of this block cited `:105`, `:149`
and `:159` — and it was right in the branch where it was written and wrong in `main`, because the branch itself
header documenting this pushed the file 31 lines. The registry changed the object it
describes. Find it by `grep -n "function ehEntrega" tests/e2e/degradacao-silenciosa.spec.ts`.

With publication without tables, the server **never emits** frame `postgres_changes` — emits
`join`, `phx_reply` and `heartbeat`, which are precisely the ones that the proxy lets through on purpose.
Therefore `ehEntrega` never returns true, `engolidos` is 0, the precondition fails, and the
`test.fail()` shows "failed as expected".

**And the consequence is more interesting than the bug** (QA formulation): if the prediction
confirm, that fence has been broken since the publication defect exists, and no one
could see — not because of carelessness, but because **the mechanism that protects it from becoming theater (the
`test.fail()`) is the same one who hid that she turned **. It is a fence whose security design
created his own blind spot.

How to confirm (no one has measured it yet): run `CERCA_CRUA=1 pnpm exec playwright test
degradacao-silenciosa.spec.ts` on the CI before and after the restart step. If before it fails
precondition and then at the right point, the prediction is confirmed — and the IC repair will have removed
this spec from a state in which it proved nothing.

**What is still missing from it, and is not the same as the precondition:** there is no control
strictly positive — no case with a LIVE channel asserting that the screen **doesn't** show the warning.
The precondition guarantees that the sabotage worked; it does not guarantee that the warning is a consequence
of sabotage. If the warning were unconditional, the spec would pass identically. QA estimated five
lines to close this, and the debt is his in writing — it was not done here because the spec did not
It's from this PR.

**Debt record, pointed out by QA in the review of this delivery:** while the step of
restart is only in the #327 branch and not in `main`, every new real-time spec is born
broken in the IC for the above reason — and whoever writes it will lose the same hours.

**Visual evidence:** `evidence/inbox-realtime/mensagem-sem-reload.png` — a
open conversation with round messages, each delivered without reloading.

## The missing CHANGELOG gate — combined design (2026-08-25)

**Nothing in the repo demands that behavior changes be entered into the CHANGELOG.** Forgetting is a
grace, and it happened twice in one day: PR #326 entered `main` without any line (the
normalization of Respondi changes customer data silently — phone without DDI becomes
Brazilian), and the real time repair of the inbox just didn't come through the same hole because the owner
mandou reconciliar com o time.

QA (`Assistente e Testes`) will write the gate. Design combined in a cross review, with
the traps already measured — you're here because the conversation hit Space's anti-loop ceiling before
of the last point being delivered.

**The trap that killed the first drawing:** a test on `tests/unit` that does
`git diff origin/main...HEAD` **born blind**. `actions/checkout` of `ci.yml` does not have
`fetch-depth`, so the clone brings ONE commit and there is no `origin/main` to compare it against — the
gate would pass empty, always green. *A gate that is born blind is worse than an absent gate, because
no one looks for what is already around.*

**Agreed form:**

| piece | what |
|---|---|
| `scripts/gate-changelog.ts` | logic; receives the list of played files as an argument |
| `pnpm gate:changelog` | local use, powered by `git diff --name-only origin/main...HEAD` (local HAS history) |
| step in the workflow | powered by `github.event.pull_request.base.sha`, which Actions gives away for free |
| what charges | **entry at `[Não lançado]`**, never "the file was touched" — one charges the effect, the other the gesture |
| allowlist | **named and locked by `toEqual([...])`**, like `tests/unit/branding.test.ts` — locking by counting lets you exchange one debt for another silently |

**The point that remained unanswered, and the proposal:** how to separate "changed behavior" from
"pure refactor" without becoming imposed. The idea of charging only those who play `app/api` or `app/app`
**failure in the first real case** — measured: the PR #327 does not touch either of the two (it touches `lib/`,
`hooks/inbox`, `components/inbox`) and is the most visible change to the user that day. False
silent negative.

Alternative proposal: **reverse the burden instead of guessing**. Every PR that touches code
product requires input; whoever thinks they don't need it **declares** (a line in the body of the PR or in the
commit, with the reason) and the gate reads the declaration. Three Wins: No Silent False Negative
(not having entry now requires a conscious act); the decision is **written and auditable**; and not
becomes a tax, because a declaration line costs less than an empty changelog line —
which is the real risk, as it pollutes the operator's product screen. It is not a new convention: the
`tests/unit/navegacao-completude.test.ts` already accepts exception **with written justification**.

## J19 — Whoever installs in Spanish uses the system in Spanish? `[P0]` (2026-08-27)

First impression of those who install outside Brazil, which is the public
espanhol: the person chooses the language during installation and opens the product. If the screen
comes in Portuguese, she concludes that the option doesn't work — and she would be right,
because until this pass the organization selector was engraved on the bank and **was not
read by no one**.

**As proven.** Supabase location pg17 with `baseline.sql` (what the
`install.sh` applies, not the migration chain, which does not go up from scratch), `next
build` + `next start`, login with real test account, five screens
scrolled through by the browser. Spec: `tests/e2e/i18n-espanhol-na-tela.spec.ts`.
Evidence: `evidence/i18n-es/01-inbox-em-espanhol.png` and
`evidence/i18n-es/02-inbox-de-volta-em-portugues.png`.

**Founds, all repaired in this same pass:**

1. **The exchange was undone by itself on the first navigation.** `revalidatePath`
   invalidates the server cache; the client's Router Cache stores the layout of
   `/app`, which is who sets up the language provider. Right after clicking the screen
   it showed the new language, when browsing it returned to the old one, and just a reload
   got it right. `router.refresh()` improves and does not resolve — measured: the first
   navigation was still old, only the second one was correct.
2. **Friction Index labels** (`lib/metrics/atrito.ts`) arrived on the screen
   without going through `t()`. They are assembled using pure logic, and the static guard does not
   reaches them because `{par.titulo}` is expression, not literal.
3. ** "Attendant" and "pipeline" raw** at `/app/metrics` — the static guard does not
   saw why his ruler is orthographic (ç, ã, õ, lh/nh) and neither of the two
   words have an accent. It's his assumed false negative, and it's the reason the
   two guards exist: the static one reaches every file, the e2e reaches what
the static ruler does not distinguish.

**The date, which the first version of this journey declared as not covered,
is now measured here.** There is `lib/i18n/datas.ts`, and the spec fails if
find the month or day of the week in Portuguese with the interface in Spanish.

⚠️ This assertion was born VACUUM, and the record of why is worth more than it: the
screens viewed did not print the date in full on that bank, so the ruler
I had nothing to find — I sabotaged the language layer and the test passed GREEN.
Today she has **positive control** (requires finding the date in Portuguese on the portrait
initial, otherwise it fails saying that the problem is the test) and a **fixture** that
guarantees the data: `ContactsTable` only writes the date in full when it is today
or yesterday, and otherwise it prints `dd/MM/yyyy` — identical in both languages.

**What follows:** email and PDF from LGPD, with the reason written in
`tests/unit/i18n-a-data-segue-o-idioma.test.ts`.

## The migration to Tailwind 4 changed 252 classes that no one knew were dead (2026-08-26)

Source: upgrading `tailwindcss` from 3.4 to 4, with the configuration moving out of the
`tailwind.config.ts` (deleted) to a `@theme inline` in `app/globals.css`.

**The finding that the migration uncovered.** In v3, an opacity modifier on
color declared as `var(--…)` without the marker `<alpha-value>` made Tailwind
**do not issue the rule** — the class simply did not exist in CSS, silently.
Every token in this product is `var(--color-*)`, so **62 distinct classes out of 252
uses** were dead letters: `bg-destructive/10` in an error warning did not paint the background
none, `border-destructive/30` fell into the neutral color of the global edge rule,
`text-muted-foreground/60` inherited its father's color. v4 resolves opacity by
`color-mix()`, which works with any color — so **the 252 started painting
what whoever wrote it wanted from the beginning**.

Measured with the actual v3, not deducted: a discard `tailwindcss@3.4.19`,
fed with 7 classes, issued **4** — none of the 3 with bar.

| case | priority | status |
|---|---|---|
| Tokens resolve in light and dark after `@theme inline` | `[P0]` | **PASS**, measured by `getComputedStyle` in `tests/sonda-tailwind-4.ts`: `--color-bg` = `#faf9f6` light / `#161510` dark, and `body` accompanies |
| The `@theme inline` (`--color-bg: var(--color-bg)`) self-reference does not beat the authorial `:root` | `[P0]` | **PASS.** The theory is cascade (no layer beats layer); the measurement is the line above. Frozen in `tests/unit/tailwind-tokens.test.ts`, which disapproves if someone wraps `:root` in a `@layer` |
| `class="border"` no color remains in the product border color, not `currentColor` | `[P0]` | **PASS**: `rgb(231,227,218)` (light) and `rgb(51,49,42)` (dark) — both are the `--color-border` of the theme |
| Revived opacity classes really paint | `[P1]` | **Partial PASS**: `bg-muted/40` measured in real onboarding element, with alpha `0.4` in both themes. The before/after confirms 25 edges and 8 backgrounds that went from solid/transparent color to alpha color. The rest are in the constructed CSS, but **they were not measured one by one on the screen** |
| Complete onboarding (6 steps) in light and dark, fresh installation | `[P0]` | **PASS**, 0 console error. Captures at `evidence/tailwind-4/` |
| **BEFORE/AFTER**: the two versions against the SAME bank, compared element by element | `[P0]` | **PASS**. `tests/sonda-tailwind-4-antes-depois.ts` goes up v3 in `:3002` and v4 in `:3001`, matches each element by the **structural path in the DOM** (not by `className`, which the migration renamed) and reports all computed style that diverged, plus the pixel diff. Pairs in `evidence/tailwind-4/{antes,depois}/`, numbers in `antes-depois.json` |
| Internal screens (`/app`, kanban, inbox, contacts) | — | **NOT COVERED.** On a fresh installation they all redirect to `/onboarding/welcome`; Reaching them requires completing onboarding, which requires WAHA and an AI key. Probe records redirection instead of faking coverage |
| The visual effect of the 252 revives was *reviewed by a designer* | — | **NOT MEASURED.** The migration proved that they started painting; he didn't prove that each one paints what the canvas needs. Where the original intent was wrong, the error is now visible |

### What the "NOT COVERED" line above cost: `text-accent-fg` (2026-09-10)

The table above states, as of 2026-08-26, that `/app` internal screens are not
have been measured — because in a fresh installation they redirect to the
onboarding, and reaching them asks for WAHA and AI key. **A defect occurred exactly
there for two weeks, and the person who found it was a clinic in production.**

The class `text-accent-fg` **never existed**. The `@theme inline` bridges the gap with the
name `--color-accent-foreground`; `--color-accent-fg` is the token for `:root`, and
`:root` token does not become a utility on its own. Writing `text-accent-fg` is not
error — is NOTHING: the rule is not issued, the element does not receive `color`, and the text
inherits the page color. As the same `className` brought `bg-accent`, which exists, the
The result was the brand's background with the page's font.

Measured in the CSS that the dev server served: `bg-accent` 24 times, `text-accent-fg`
**zero**. In an installation with a dark brand (`#062b46`, real customer) this resulted in
dark on dark in 9 places in 6 files — history tab, today in
grid, day and time chosen when booking. With the standard Sage palette the defect
It was the same, just less obvious, and that's why no one saw it.

| case | priority | status |
|---|---|---|
| Every color class used in a component corresponds to the key `@theme inline` | `[P0]` | **PASS**, frozen at `tests/unit/tailwind-tokens.test.ts`. The guard derives the prohibited list from the CSS itself (`:root` token without a bridge), not from a typed list — at birth the set was exactly one: `accent-fg`. Sabotage proven in both directions |
| The lyrics about `bg-accent` contrast, in both themes, with the client's brand | `[P0]` | **PASS** by token measurement: `#062b46` gives 14.57 in light and 6.97 in dark; the brand's full audit gave **0 failures** in 18 + 26 pairs |
| The `/app` internal screens measured on the screen, in branded installation | `[P0]` | **CONTINUES NOT COVERED.** This defect was found by reading CSS and by user print, not by probe. The gap that produced it remains open |

### The defect that only the before/after found: the label pasted on the field

`space-*` has reversed the margin side — and this is not cosmetic:

```
v3:  .space-y-2 > :not([hidden]) ~ :not([hidden])   { margin-top }      ← filho SEGUINTE
v4:  :where(.space-y-2 > :not(:last-child))         { margin-block-end } ← filho ANTERIOR
```

In a group `<Label>` + field, the previous child is the **label**. And `<label>` is born
`display: inline`, which **ignores vertical margin** — the group margin evaporated.
Measured: every form group lost exactly one `--space-N`, and the
welcome was 24px shorter, with a label pasted in the field. Zero error, zero
red test, in the middle of 91 changed files.

Fix in `components/ui/label.tsx`: `inline-block` in the base class. It is not
`block` because I measured both — `inline-block` preserves the shrink-to-fit width that
`inline` yielded and is **4px** of what v3 yielded, versus 10px for `block`.

| case | priority | status |
|---|---|---|
| The breath between label and field survives migration | `[P0]` | **PASS**, measured: 8px on both sides |
| Inline label does not return | `[P0]` | **PASS**, `tests/unit/tailwind-tokens.test.ts` — and proven by sabotage: reversing the class, the test fails |
| The `<label>` CRU has the same defect, and the repaired component does not reach it | `[P0]` | **PASS.** The probe found 1 on the screen; static scan found **10** in 3 files (`app/app/audit`, `webhooks/CapturasTab`, `onboarding/funil`), all first child of `space-y-*`. Corrected, and the scan became a test — also proven to be sabotage. Confirmed later on the screen: **zero** inline children in container `space-*` on the 7 screens tested |
| Residual difference of 4px per group | — | **KNOWN and not closed.** It's the `leading-none` of the label's own class finally taking effect — while it was `inline`, the parent's strut was in charge of the line height. Closing requires removing `leading-none`: design decision, not migration |
| `<option>` of native `<select>` loses 2px of `padding-left` and the white background of the popup | — | **MEASURED, visual impact NOT PROVEN.** The v4 preflight resets `padding` to `*` (the v3 did not reset). There are 10 `<select>` in the product; the popup is designed by the OS, so Playwright doesn't capture it |
| `outline-none` → `outline-hidden` changes `outlineStyle` from `solid` to `none` in 2 fields | — | **EXPECTED, it's not a regression.** The v3 ALWAYS put a transparent outline; the v4 only under `forced-colors`. The visible focus indicator has always been the `ring`, and the `forced-colors` of the `globals.css` rule covers the rest |
| Default palette (amber, emerald) changes from sRGB to oklch | — | **NOT MEASURE** if the deviation is noticeable. There are ~20 elements, all warning/status |
| Internal screens (`/app`, kanban, inbox, contacts) | — | **NOT COVERED**, same reason as before: fresh install redirects to onboarding |

### The risk that the project owner named before the migration, measured

In issue #239 the maintainer left a specific warning: a scan of "tokens
without consumer" would point out `duration-fast/base/slow` as dead, and delete the
`transitionDuration` block **would delete the transition of every button, input, textarea
and product badge** — silently, with `typecheck`, `lint`, `test:unit`,
`invariants` and `build-and-size` green, because `grep -rn toHaveScreenshot tests/`
returns zero.

In Tailwind 4 the risk is greater than in 3, and for a new reason: **there is no space
theme `--duration-*`**. A `@theme inline` has nowhere to declare them, and the
naive translation of the config would lose them without any error. Here they turned
`@utility` explicit in `app/globals.css`.

| case | priority | status |
|---|---|---|
| Button and field maintain transition duration | `[P0]` | **PASS**, measured in real element in both versions at the same time: `transitionDuration` = `0.12s` in `<button type="submit">` and `<input type="email">` of the login, identical in v3 and v4 |
| `duration-base` / `duration-slow` do not appear in the constructed CSS | — | **EXPECTED, it's not regression.** No file uses them, and Tailwind only emits used classes — in v3 it was the same. The `--duration-slow` that `.card-pulse` consumes is the **variable**, not the class, and continues into the `:root` |

### Versioned tests

Only the four pairs that support a claim — the rest of the captures are artifacts
execution and does not enter the repository (the rule is
`tests/unit/evidencia-citada.test.ts`, and she failed this delivery before I
prune). To regenerate them all: upload both versions and run
`tests/sonda-tailwind-4-antes-depois.ts`.

| pair | what does it prove |
|---|---|
| `tailwind-4/antes/02-onboarding-welcome-claro.png` → `tailwind-4/depois/02-onboarding-welcome-claro.png` | The breather between label and field. This is where the `<label>` inline defect appeared: the entire page 24px shorter, three groups pasted together |
| `tailwind-4/antes/02-onboarding-welcome-escuro.png` → `tailwind-4/depois/02-onboarding-welcome-escuro.png` | Dark theme survives `@theme inline` switch — same screen, dark tokens resolving |
| `tailwind-4/antes/05-onboarding-ia-escuro.png` → `tailwind-4/depois/05-onboarding-ia-escuro.png` | The amber warning card, which contains the revived opacity classes and the default palette that became oklch |
| `tailwind-4/antes/01-login-claro.png` → `tailwind-4/depois/01-login-claro.png` | The simplest screen in the product, with border, focus and ring — the control: if something basic had broken, it would break here |

**Trap that cost two false measurements.** Probe that injects `<div
class="p-7">` by JavaScript does not measure anything: the class was never in the source, the
scanner never saw it, and the measured zero is an artifact of the probe. For the same reason, the
first element with `class="border"` on the login screen is `<input>`
autofocused — it matches `focus-visible:border-accent-500` and returns the color of the
focus. The probe only measures real element, and skips element in focus and element that already
bring own color class.

---

## The field I offered today and the server refused (2026-09-03)

Adversarial scan finding against PR #496, in SHA `f700f3e1`. Same screen
from #496 — **Connections › Send Protection** —, field next to the one he just finished
to repair, and the same outcome for those who operate: the entire record stops working.
save.

`<input type="date">` speaks of a LOCAL day; `AntiBanSheet` fits the chosen day
at 12:00 UTC (midnight would turn the day before west); and schema custody
I compared this fit with `Date.now()` — a DAY against a CLOCK.

| ruler | refusal begins | refusal to | who feels |
|---|---|---|---|
| day the screen shows (`America/Sao_Paulo`, UTC−3) | 03:00 UTC | 12:00 UTC | 00:00 to 09:00 on the operator's clock |
| day UTC (what the `max` of the field offered, coming from `toISOString()`) | 00:00 UTC | 12:00 UTC | the first 12 UTC hours of the day |

Measured by sweeping the 48 half-hours of the day with a fake clock, calling the schema
actual with the exact load that the screen mounts — not by the screen: **NOT MEASURED** by
browser in a cool VPS-style environment. What the hour sweep proves is the
border; What it doesn't prove is what the operator sees when it fires.

**The lesson, and it is not about time zones.** The product offers the day in a field and the
refusal on the server: the same class as the decorative control, in reverse — it is not
the control that does nothing, is the limit of the field that promises what the other end
denies. Every date validation deserves the question *"both ends talk about the same
day, or does one of them speak of an instant?"*.

**Where else does this question fit** (surveyed, **not measured**, and outside the scope of the
fix): `lib/kanban/filters.ts` and `lib/automation/throttle.ts` derive from "today"
from `toISOString().slice(0, 10)`, which is the UTC day. If any of them compare with day
local, it is the same class.
## J21 — A store in Mexico chooses its currency `[P0]` (2026-09-04)

Migration 0208 gives `organizations` a column `currency`; the rest of the front
(selector, inheritance in the catalog, formatting) was worth nothing without proving it on the screen
that the choice survives and that the price comes out just right — the same trap
that the profile language selector already had before this feature: field that
accepts click and doesn't change anything.

Database: `supabase/baseline.sql` reapplied to local Supabase (idempotent —
`add column if not exists`, confirmed without data loss in the single organization
that already existed). `pnpm e2e:build && pnpm test:e2e -- moeda-da-organizacao`,
Real Chromium, real MFA login.

| Case | Priority | Result |
|---|---|---|
| Switch to Mexican Peso in Settings › Organization and RELOAD the page | `[P0]` | **PASS.** `#currency` shows `MXN` after `page.reload()` — not just after saving. Evidence: `evidence/organization-currency/moeda-01-antes.png`, `evidence/organization-currency/moeda-02-mxn-salvo.png`, `evidence/organization-currency/moeda-03-mxn-apos-reload.png` |
| Product registered with the organization in MXN shows the price at the Mexican convention | `[P0]` | **PASS.** `$249.90` — decimal point, dollar sign in front. **No** `MXN 249,90`, which was what `comoMoeda()` (removed in this PR) showed: the assertion explicitly denies this text, because a spec that only checked "the price appeared" would have passed green with the old defect. Evidence: `evidence/organization-currency/moeda-04-produto-mxn.png` |

**Infrastructure finding, not this feature:** `pnpm e2e:build` failed
first try with `Cannot find module '@tailwindcss/postcss'` — the merge of
`upstream/main` brought the migration to Tailwind 4 (`package.json` already
declared the dependency), but `pnpm install` had not run afterwards. `pnpm
install` + `pnpm build` (exit 0) resolved before trying e2e again.

**Finding of doctrine, not of this feature:** the floor of Postgres changed pg17
to pg15 in the same merge (PR #422, `tests/unit/baseline-no-piso-do-postgres.test.ts`
new). Checked: migration 0208 does not use anything exclusive to pg17 (only `ADD
COLUMN`, `UPDATE`, `ALTER COLUMN`, um bloco `DO` com `pg_constraint`), and
`scripts/test-db.sh` already goes up `pgvector/pgvector:pg15` — the `pnpm test:db`
previous sessions of this session were already running against the right floor, even before this
found.

### [P0] Organizations: create, invite and switch (360 community)

- Port: `TenantSwitcher` → **Manage organizations**, including with a membership, platform admin only.
- `organizacoes-criacao-convite-e-cache.spec.ts`: organization A only → form creates B and creator link → copyable link and validity without Resend → inbox A→B→A with distinguishable contacts and new document → person responsible accepts invitation and reaches B. Local exclusive seeds; no real person receives message.
- Fix round 1: browser in green production; verified contacts within `[data-conversation-id]` (the channel banner is not valid as proof of the list). Additional evidence of the switch failure recorded in the Task1 local report.
- Recovery after lost response: three real post-commit responses aborted, new click preserves key, ID and link; forged legacy receipt is ignored by the handler. Network failure in the exchange releases the custody and maintains cookie, organization and inbox. Receipt protection (INSERT/UPDATE/DELETE/TRUNCATE and namespaces LGPD/MCP) covered in `organizacoes-recibo-confiavel.test.ts`.
- Accept preserves `invited_by`; replay does not rewrite active role and previous/legacy invitation does not undo revocation. Test at the bank at `organizacoes-criacao-e-convite.test.ts`; old answer in flight and user switching covered in `organizacoes-cache-por-contexto.test.tsx`.
- Recovery: delivery failure maintains link; Expired invitation can be reissued in Team. Refused exchange shows error and maintains previous organization. Onboarding conserves output to another organization (existing spec).
- Local execution in production passed commit `815f59ea`: creation, real copy of the link, accept and A→B→A. Transition guard measured with `getBoundingClientRect`/`getComputedStyle`; sentry confirms new document. Screenshots at `.superpowers/evidence/comunidade-360/` (`criacao-convite`, `transicao-para-A/B`, `inbox-volta-a`, `aceite-na-org-b`); commands and limits in `.superpowers/sdd/comunidade-360/task-1-report.md`.


## Administrative monitoring per session (Task2, 2026-09-05)

- [P0] Administration → organization B → full monitoring → data B → edit contact → real actor audit → exit → A without old cache.
- [P0] Read only B, including physical administrator B: inbox navigates without marking read/send; Common API and administration refuse writing.
- [P0] Expiration/revocation: no silent return to A; exit remains available after losing platform.
- Two tabs of the same session track start/end and B/A data; distinct session by the same person does not receive grant/context from the observer.
- [P0] B with incomplete onboarding opens shell with banner/exit in both modes; direct access to the wizard returns to the app, without completing setup.
- Receiver HTTP of the configured transport confirms full reconnection (stop/create/start), readonly without reception and another session operating A. It is not proof of sending the WhatsApp message.
- Source of evidence: `tests/e2e/suporte-temporario.spec.ts`, local production: extended journey passed in local production (21.2 s), including spontaneous zero403, measured banner and screenshot without residual toast.
- Visual finding: automatic auxiliary query required agent and generated toast403 for viewer; hook now respects effective permission and keeps unknown data, without expanding RBAC.
- DB: `tests/invariants/suporte-temporario.test.ts` proves grant,TTL,MFA,DML/RPC restrictions and callbacks; not to be confused with the frontend journey.


## Interface by member and invitation — community 360

- [P0] Invitation issued by the screen with interface selected before acceptance; Without an email service, the link allows you to access the calculated home page. Replay of the invitation preserves later adjustment by the administrator.
- [P1] Two members with the same role see different presentations. Another admin edits for the Team; Realtime event updates navigation without logout or loss of open form.
- [P1] Hub-only target selection keeps port on desktop/mobile and results useful on ⌘K; hidden bell does not mount query. Hidden authorized URL remains accessible; privileged endpoint remains 403.
- Spec: `tests/e2e/interface-por-vinculo.spec.ts`; local images/trace at `.superpowers/evidence/comunidade-360/`. Executed result and limitations are in the Task3 report.


## Comunidade 360 — closure and memory (Task4)

Spec: `tests/e2e/encerramento-atendimento.spec.ts`. Bank Supabase applied by baseline, production frontend and local HTTP receiver. Final run FIX3-r1: **2 cases passed in 20.7s**, with traces persisted at `.superpowers/evidence/comunidade-360/task4-browser-fix3-r1/` and uploaded screenshots inspected.

| Case | Priority | Proof |
|---|---|---|
| Closing conversation preserves demand and another channel | P0 | UI Close, status query and screenshot loaded |
| Record outcome explicitly | P0 | Form in current panel, CAS review |
| New inbound returns to the queue with new demand | P0 | Persisted ingest, queue, take over and respond by composer |
| Memory keeps facts and labels history | P1 | Durable notes on the panel; checkpoint/old messages outside the current context in DB test |
| Old job doesn't send after close/reopen | P0 | Tool and canonical sink against real HTTP receiver; positive transport control |
| Competition and tenant | P0 | DB invariants: simultaneous inbound, CAS, two tenants and merge with two connections |

Operational limit: revalidation takes place immediately before the effect. A transport that has already accepted the message is not undone by later termination.


Task4 fix1 — `encerramento-atendimento.spec.ts` extends the proof: form preserves selection during refetch; history of ES outcome; response to old case records notice and reference preserved in the Center, without raw link and with zero extra sending (authorized navigation projection belongs to Task5); silence uses message persisted by PostgREST (legacy/reopening does not authorize, new current entry does). Final execution passed; logs/evidence in the Task4 report. The real race close/refetch → null conversation → form loss was fixed by preserving draft and CAS captured in the panel. Real exchange of contact/conversation rules out the draft; conflict requires Cancel/reopen. Browser waits for effective assignment (Attendant/Release, without Responsible) before responding and also tries manual reopening/closing.

Selected captures: `evidence/comunidade-360/task4-conversa-fechada-demanda-aberta.png`, `evidence/comunidade-360/task4-reaberto-respondido.png`, `evidence/comunidade-360/task4-caso-obsoleto-aviso.png` and `evidence/comunidade-360/task4-historico-es.png`.

### Comunidade 360 — Notice center with context (Task 5)

[P1] `tests/e2e/central-avisos-destino.spec.ts`: conversation warning → real context → F5 → Back still open → resolve → Resolved → reopen; contact and reference removed; links under RLS at `own`/`own_and_unassigned`, another person responsible and another tenant; manager/admin/viewer and bearer without session; authorized destination even hidden in the menu; desktop/mobile with measurements and screenshot uploaded. Run on 2026-09-06: four scenarios passed the isolated QA production build, including click that opens the deal dossier in the right pipeline and mobile in Spanish. Selected tests: `evidence/comunidade-360/task5-desktop.png` and `evidence/comunidade-360/task5-mobile.png`, with JSON measurements alongside. Commands, logs and limits in `.superpowers/sdd/comunidade-360/task-5-report.md`.

The link comes from the authenticated projection `lib/ai/inbox-destino.ts`; does not change the status of the warning. Channel templates open the Connections/Partner template area, and screenless technical references receive guidance. Radar's human cutout starts using the lead/conversation RLS in Task6, as per the contract in `docs/architecture/ponte-agendamento-followup.md`.

## Comunidade 360 — Agenda, presence and recovery (Task6)

Executed on 2026-09-06 in isolated QA, production build of product `bfa2ab2f`, fresh baseline preserved and migrations until0224: **7 cases passed in 1.2min**, one worker and no retry, in spec `tests/e2e/agenda-presenca-recuperacao.spec.ts` (basename registered in CI). Originals and seven traces remain at `.superpowers/evidence/comunidade-360/task6-browser-r3/`; the previous two rounds were not overwritten.

| Journey | Priority | Test performed |
|---|---|---|
| Inbox → appointment → Center → old detail | P0 | Contact/conversation linked via the screen; cron opens warning; snooze and human presence with persisted message/actor |
| PT/ES dates in English/Honolulu browser | P1 | GET brings São Paulo; interval29/08 23:30→30/08 00:30 contrasts with29/08 16:30→17:30 of the browser; real selector changes language without changing instants/authorship/review |
| Management sets deadlines and recoverable shortages | P0 | Persisted configuration; Missed → event pending → cron drain → done/recibo started → UI; replay preserves subscription and inbound interrupts |
| Lack of configuration and other active flow | P0 | Readable terminal impediment, without starting late recovery when vacancy opens |
| Receiver with inline/daemon and interruption in preparation | P0 | In both directions, a reception and an advance by intention even after an unavailable callback; old acquisition does not send; 1001 pending items before the protector do not hide protection; PG/Supabase agree and no new submissions occur |
| Radar with real RLS | P0 | Lead outside the cold pool, demand without lead with visible conversation, own/own_and_unassigned and management/support; counts respect access |
| Two sessions and old draft | P0 | Another session reschedules; polling blocks cancellation until discard/review; current confirmation cancels; cleanup ends without error |

Visual finding from the first round: detail PT used browser language/zone. FIX4 uses the appointment's existing canonical language and time zone, including end day; three draft/CAS controls remain. The final six uploaded captures were opened by the author/controller, and the controller confirmed the absence of a new defect in the clipping. Desktop panel:384px within viewport1280, scrollWidth=clientWidth=383; mobile:292.5px within390, scrollWidth=clientWidth=292; visibility=visible in all.

Selected evidence, copied without editing from the originals:

- Presence: `evidence/comunidade-360/task6-presenca-desktop.png` and `evidence/comunidade-360/task6-presenca-mobile.png`.
- Dates in Portuguese: `evidence/comunidade-360/task6-datas-pt-BR-desktop.png` and `evidence/comunidade-360/task6-datas-pt-BR-mobile.png`.
- Dates in Spanish: `evidence/comunidade-360/task6-datas-es-desktop.png` and `evidence/comunidade-360/task6-datas-es-mobile.png`.
- Measurements, origin and SHA256 of the six captures: `evidence/comunidade-360/task6-medidas.json`.

Full DB proof preserved: 166 files/1310 cases passed, plus 1expected fail/1skip, with INSTALL/UPDATE PG15 and teardown. Covers outcome/CAS/private receipt, out-of-order inbound, pre-commit transaction, old loop/callback, hold, lease/retry/notice, and isolation/ACL. No SQL has changed in FIX4. HTTP Receiver is real and local; does not prove actual WhatsApp pairing/delivery, Google consent, or delivered invitation. Logs and reconciliation at `.superpowers/sdd/comunidade-360/task-6-report.md`.

## Comunidade 360 — Agenda selection and reconciliation Google (Task7)

**Journey executed: 2 PASS cases in 25.0s, exit0**, local output `task7-browser-r2`, production build6726941e and Supabase55431/55432. `tests/e2e/agenda-google-sync.spec.ts` is registered with the CI. Uses real product session and controlled HTTP receiver, without external Google account. The controller opened the final nine captures and measured them, with no new visual findings; Validation completed, awaiting re-review FIX4/Task7 approval.

| Journey | Priority | Observed result |
|---|---|---|
| Select sources and destination across accounts | P0 | PASS — saves the screen and waits PATCH200/refetch; a destination on the second account, reader without writing. Card/10h blocked and12h available → source unchecked → card disappears,10h opens confirmation and12h/cache remains; desktop/mobile measured |
| Retry publication unavailable | P0 | PASS — detail button → authenticated RPC → same cron candidate query against PostgREST, after 50 anonymized links → executor with HTTP receiver → visible success |
| Divergent schedules | P0 | PASS — local intent uses slot offered by the canonical route; remote change generates comparison → choice on the screen applies time Google and preserves title and original tuple, despite the change of destination; without additional remote PATCH |

Versioned captures, unedited and identical to the originals:

- Busy source: `evidence/comunidade-360/task7-fonte-ocupada-grade.png` and `evidence/comunidade-360/task7-fonte-ocupada-horarios.png` —12h framed in the panel.
- Saved selection: `evidence/comunidade-360/task7-selecao.png` and `evidence/comunidade-360/task7-selecao-mobile.png`.
- Source removed: `evidence/comunidade-360/task7-fonte-retirada-grade.png` and `evidence/comunidade-360/task7-fonte-retirada-horarios.png` —10h selected and 12h preserved.
- Publication and decision: `evidence/comunidade-360/task7-publicado.png`, `evidence/comunidade-360/task7-conflito.png` and `evidence/comunidade-360/task7-resolvido-mobile.png`.

`evidence/comunidade-360/task7-medidas.json` records origin, SHA256 and measurements of the nine captures, without horizontal overflow. The 12h control has height44 and intersects integrally with the viewport in both panels. r1 and its two fixture/standby diagnostics were preserved, with reconciliation at `.superpowers/sdd/comunidade-360/task-7-report.md`; no assertions or product rules were relaxed to close r2.

Preserved product gates: integral unit706files/7622PASS+1expected failure; Full DB169files/1348PASS+1expected fail+1skip, INSTALL/UPDATE PG15; typecheck/lint/cercas/build verde. Claims, late callbacks, writing accepted without response, concurrent local editing, RSVP/412, cursor and writing are exercised against bank and receiver. FIX4 passed typecheck/lint from the spec and browser in the same build. AfterAll and probe0|0 confirmed cleanliness; closed ephemeral app/receiver.0224/0225 applied and immutable in QA. Local receiver proves transportation/states; does not prove actual Google consent, WhatsApp pairing, or delivered invitation.

## Comunidade 360 — Google Meet and transactional delivery (Task8)

Browser r3 spent **2 journeys/30.0s**, appproduction3013, real session and PostgREST on QA55431/55432, with local HTTP receivers. Product8539a815 and spec b73cc573. Root opened and approved the nine catches and their measurements; The Central destination and phone query defects found in r2 have been fixed and given regressions. No account is claimed to be real Google, OAuth, external invitation or delivery to the WhatsApp network.

| Path | Priority | Current test |
| --- | --- | --- |
| Link pending, ready, copy/open and fail/retry | P0 | UI creates per offered slot, shows pending without URL, receives ready from executor, exposes valid href and copies to real clipboard; failure/retry arrives via Central and preserves identity Google |
| Delivery authorization with visible destination | P0 | UI shows Maria Meet before click; real consumer delivers to chat and fixture session, revision/request observed checked. SQL proves negative owner/ator/org/suporte/MFA, without expanding the browser |
| Channel unavailable and replay | P0 | Real consumer/gates/ledger/handler/adapter with SQL and local HTTP receiver; queued does not mean sent; previous acceptance reconciles even after AI authorization expires/removes, without new HTTP, while no acceptance remains blocked |
| Service closes/reopens | P0 | UI closes; canonical inbound reopens SAME UUID; new click creates another intention/job and second POST. Old ledger accepted real and job done remain byte-equivalent in their snapshots; original border preserves no-op |
| Link requested by human in conversation under human control | P0 | UI authorizes and HTTP arrives with assignee user, silence, force_human and allowlist preserved. Two payloads measure text, recipient and session. Automatic booking blocked and other negatives are still measured in DB |
| Old acquisition/cancellation/competing newsroom | P0 | Reclaim and cancel before sink stops POST; writing during POST accepted prevents callback rehydrate link/preview |
| Request Google uncertain | P0 | POST accepted without response preserves requestId; GET recognizes receipt without recognizing markdown not yet sent |
| Access LGPD to new data | P0 | Collector paginated with validated tenant/holder/reference; tests render real PDF, extract deliveries/warnings on multiple pages and preserve controller/DPO, without payload/claim/mark |

| Inspected catch | Evidence |
| --- | --- |
| Pending desktop | `evidence/comunidade-360/task8-pending-desktop.png` |
| Pending mobile | `evidence/comunidade-360/task8-pending-mobile.png` |
| Ready/copy desktop | `evidence/comunidade-360/task8-ready-desktop.png` |
| Mobile ready | `evidence/comunidade-360/task8-ready-mobile.png` |
| Shipping completed | `evidence/comunidade-360/task8-sent-desktop.png` |
| New authorization after reopening | `evidence/comunidade-360/task8-reopened-mobile.png` |
| Desktop crash | `evidence/comunidade-360/task8-failure-desktop.png` |
| Mobile failure | `evidence/comunidade-360/task8-failure-mobile.png` |
| Retry completed mobile | `evidence/comunidade-360/task8-retry-ready-mobile.png` |
| PDF Preview LGPD | `evidence/comunidade-360/task8-lgpd-export-preview.png` |

`evidence/comunidade-360/task8-medidas.json` contains origin, hashes and real measurements. Meet section with 335px on desktop1440 and 243.5px on mobile390; no horizontal overflow, controls in the viewport. The acquisition of the job in the browser is manual SQL restricted to the fixture: proof consumer/ledger/HTTP, not the complete scheduler. Uncertainty, opt-out, revocation, old claim, cancellation and redaction during HTTP remain in the DB/receiver tests; are not assigned to the two UI journeys.

Testes: `tests/e2e/agenda-google-meet.spec.ts`, `tests/invariants/agenda-meet.test.ts`, `tests/invariants/agenda-meet-export.test.ts`, `tests/unit/agenda-meet*.test.ts*` and `tests/unit/lgpd-pdf-meet.test.ts`. Unit integral710files/7671PASS+1expectedfail; Full DB171files/1386PASS+1expectedfail+1skip, INSTALL/UPDATE PG15. After runtime repair, 75cases focused/type/lint and new build/browser passed; no DB repeat without delta SQL.0226 applied/immutable in QA, along with0224/0225. Cleaned up 0organizations/0users meet-ui, app/receivers/pools closed and demo namespace preserved. Full history and limits at `.superpowers/sdd/comunidade-360/task-8-report.md`.

### Autonomy and review of responses (Task9)

- [P0] Agent without publication: save version, test scenario and see candidate/proposals without operational message. Same opening, compacting and closing ritual; controlled provider must be identified as such.
- [P0] Legacy agent recovery: choose channel/model/credential explicitly; preserve prompt/RAG and any existing human version. Lack of configuration shows repair, never “on air”.
- [P1] Assisted: inbound generates suggestion; edit/approve/reject in the conversation. Approval authorizes text only and preserves autonomy/assignment/silence; context changes make the suggestion obsolete.
- [P1] Pause and resume: published pointer remains; manual assistance continues. In-flight mode switching prevents stale automatic effects.
- Task9 tests in preparation: `tests/invariants/autonomia-replies.test.ts`, `lib/agent-engine/agent/preview.test.ts`. Browser evidence will be recorded after review and application of migration0227 in QA.

## J25 — Install and use a declarative extension published after build `[P0]`

Specs: `tests/e2e/extensoes-declarativas.spec.ts` and `tests/e2e/extensoes-recuperacao.spec.ts`.
Estado: **both passed in full on 09/16/2026**, on the build `mpuyz81eEv5s9QLf96iqr` generated from
commit `2bce4b7ec` — the branch already integrated with `main` —, the main one in 39.1 s and the recovery one in
16.6 s, running alone after two dead attempts per environment (the fixture received
`Processing this request timed out` with the machine at load 53; then the test server was killed
with 0.06 GB free). The first time they passed in full was on 09/15, about the build
`ALAqeLI0VQJi4bpWWFbUL` from commit `5a19ce8fa`. There were seven
rounds until then: four defects in the test itself (wait for URL that the tab already had, selector
`data-slot` that the repository Card does not have, click on the header scrolled out of view, deadline
of 5 s in assertions that depend on two visits to the server) and a product defect that only she found
(the original tab would not reload after another tab reconciled the receipt). Between `5a19ce8fa` and the
HEAD, `git diff --stat b4b186219..HEAD -- app lib components` only shows voice files coming from the
`main`, a comment and the voice phrases in the dictionary — nothing in the way of extensions. The fixture
refuses credentials outside dedicated local ports, creates unique users and organizations,
publishes two packages via the CLI after finding `.next/BUILD_ID` and starts the actual HTTP catalog at
`127.0.0.1:56331`, with SQLite and own PID.

| Case | Priority | Expected test |
|---|---|---|
| Admit revised file and install via UI | P0 | Catalog exported by CLI; origin, revision, SHA-256, instant and bytes checked in SQLite, in HTTP and in the CRM database |
| Installation response lost after commit | P0 | `route.fetch()` completes the actual route and only the response to the browser is aborted; local receipt reconciles a single persisted installation |
| Package changed after exporting catalog | P0 | SQLite swaps a byte after export and before admission by the UI, preserving size; HTTP delivers SHA that differs from the admitted file, the receipt saves `extension_digest_mismatch` and no installation is created |
| Storage unavailable before ordering | P0 | Failure restricted to the receipts namespace blocks the UI before any POST or new operation; after restoring Storage and reloading, the installation is available again |
| Lost answer reconciled in another tab | P0 | The UUID appears in the actor+organization namespace before the fetch; another tab reads the completion and removes the same receipt, with a single POST and an install |
| Cancel during actual download | P0 | The second tab sees the receipt `preparing` and cancels it while half the body remains open; late delivery ends as `cancelled` and does not publish installation |
| Socket stopped | P0 | The receiver delivers part of the published bytes and closes the socket; the UI shows failure and next attempt, the receipt saves `extension_download_failed` and no installation is born |
| Configure and activate only in organization A | P0 | Compact density and hidden description persist; B does not receive a link, card or direct access to the guide |
| Competitor switching between tabs | P0 | A loaded tab in A sends the expected organization; after another tab switches the session to B, the save receives 409, reloads the context and does not create a link in B or change A |
| Use the guide to the core | P0 | CRM hub card opens the guide; Entering the revalidated button opens Tasks; task created and completed by the UI belongs only to A |
| Deactivate, revalidate old tab and reactivate | P0 | URL and action already opened will be rejected; reactivation preserves the previous configuration |
| Change A/B using the selector and turn off the catalog | P0 | `tenant-switcher-item-<id>` changes the context; installed content continues to come from the local bank with the catalog unavailable |
| Unmanaged roles | P0 | `agent` and `viewer` see the screen without mutation controls; Direct POST/PUT respond 403 without creating operation |
| Desktop, Mobile and Keyboard | P1 | Captures at `.superpowers/evidence/extensoes-integracao/e2e/`, 390 px mobile viewport, without horizontal overflow or console errors; trace on |
| Dark and Spanish Theme | P1 | Real controls change theme and language; screen in Spanish maintains the explicit warning when a text in the package uses Portuguese fallback, without overflow; complementary captures are at `e2e/recuperacao/` |
| Visible audit | P0 | Bank identifies actor and organization in actions `extension.*`; `/admin/audit` filters by canonical controls and shows `extension.configured` |

Declared Limit: This journey proves declarative profile and essay local catalogue. Does not prove
public marketplace, cryptographic authoring, nor package code execution. Update, undo,
remove and reinstall are J26, below. Direct SQL writing under RLS belongs to the
bank invariants of this integration.


## J26 — Update, undo the last switch, remove and reinstall an extension `[P0]`

Spec: `tests/e2e/extensoes-versao.spec.ts`. Fixture: `criarCatalogoDeVersoes` in
`tests/e2e/fixtures/catalogo-extensoes.ts`, which publishes the SAME identity in 1.0.0 and 1.1.0 after
to find `.next/BUILD_ID`, it serves the real HTTP process at `127.0.0.1:56331` and knows to disconnect and
reconnect the catalog in the middle of the journey. Evidence: `evidence/extensions/versao/` (eight captures and the
catalog for that round).

Estado: **completely passed on 09/16/2026**, in 28.3 s, on build `mpuyz81eEv5s9QLf96iqr` (from
commit `2bce4b7ec`, the branch already integrated with `main`), in the same round as the two J25 specs. The
Captures below are from this round. Before it: six rounds until the entire first turn (about the build
`FL9GZvWqPoj8aE9XSY2E_`, commit `213dee0d4`), whose defects in the proof itself are listed below,
and two dead repetitions per environment — one in the fixture with the machine at load 53, another with the server
test dead due to lack of memory.

| Case | Priority | Proof |
|---|---|---|
| Admit the catalog with both versions and install 1.0.0 | P0 | The catalog offers "Install revised version" for 1.0.0 and "Upgrade to 1.1.0" for the same identity, never a second installation; bank with revision 1 and no previous |
| Activate on A; B with nothing | P0 | A-bond active, revision 1; B no link; the "Across all organizations" block says "1 organization has this extension active." |
| Update to 1.1.0 | P0 | The dialog says "1 organization has this extension active and continues to have it active" (`evidence/extensions/versao/1-confirmar-atualizacao.png`); bank in 1.1.0, revision 2, with previous; A's link remains active and with the same review; A's guide shows the new card from 1.1.0 and the stable card (`evidence/extensions/versao/2-guia-na-1.1.0.png`) |
| Undo with catalog turned off | P0 | The catalog process ends early; the dialog names the target version and count; bank returns to 1.0.0, revision 3, without any downloads |
| Old flap refused | P0 | Another session opened before the undo still shows "go back to 1.0.0"; when confirming, you receive "The extension changed in another session" and reload to "go back to 1.1.0" (`evidence/extensions/versao/3-aba-antiga-recusada.png`); the bank continues in review 3 |
| Remove | P0 | The dialogue says "1 organization with it active stops seeing the guides now" (`evidence/extensions/versao/4-confirmar-remocao.png`); bank with `removed_at`, A link disconnected with removal mark; A's open guide says "removed this extension from all organizations", without "disabled in this organization" and without "Try again" (`evidence/extensions/versao/5-guia-removido.png`); the management of the show "Removed"; A's audit has exactly one `extension.deactivated_by_removal` with `reason = installation_removed`, visible at `/app/audit` (`evidence/extensions/versao/6-auditoria-da-organizacao.png`) |
| Reconnect the catalog, reinstall and reactivate in A | P0 | The catalog offers "Reinstall version 1.0.0"; the dialogue says "1 organization used her and won't see her alone again"; seat without removal and without previous, revision 5, in the SAME installation; A's card says "It was active until removed… Activate again" (`evidence/extensions/versao/7-reinstalada-por-ativar.png`); activating erases the mark |
| Update failing to download | P0 | With the catalog turned off, the receipt for this identity reads "Update · Failed" with the reason (`evidence/extensions/versao/8-atualizacao-falhou.png`); bench with `extension_download_failed` and installation intact; a `dispatched` from the core updater is then accepted and closed immediately |

Defects in the test itself, measured before moving:

- background page does not animate in windowless Chromium: after opening the guide on another page
  from the same context, the management click expected "stable" forever;
- recording the trace of a long journey happened after the body and exceeded the global 30 s: the
  context of the old tab now closes at its own pace, and the file has its own deadline;
- with the machine at load 100, the 4 s warning went out before Playwright looked: the warnings are
  registered when entering the page and checked by the text;
- a Recent activity lists receipts from previous rounds, and an old "Update · Failed"
  satisfied the filter before this round's failure existed: filters require identity;
- with the overloaded synthetic Supabase (authentication at 504, role at 500), management fell into the
  "Try again" state and the test expected a tab that only returns with this click: it now
  clicks like a person would, records each new attempt as a note and gives up after three.

Declared limit: proves the declarative profile and the local test catalogue, with a single person responsible
by installation. Does not prove two people managing the installation at the same time (request from another
responsible, cross cancellation); This is in the management unit tests and in the invariant of
bank `tests/invariants/extensoes-declarativas.test.ts`.



## Comunidade 360 — integrated acceptance of 2026-09-06

Product `7f1d0f3e`, integrated into main `ca895850`: the ten specs of organizations, support, link interface, closure, Central, presence/recovery, Calendar, Meet, assisted autonomy and routing passed together: **22 cases in 3.7 minutes**. Execution uses production build `F0cVqvOg8JuwVlWss4ijk`, local QA database and controlled HTTP receivers; does not prove external OAuth, paired WhatsApp or external model quality.

Local evidence preserved in `.superpowers/evidence/comunidade-360/final-qa-targeted-r4/` and log `.superpowers/sdd/comunidade-360/final-qa-targeted-r4.log`. The round includes concurrent interface update without losing form, obsolete suggestion without old confirmation of success and termination of support with return to the original context.

Full validation of the same product: 733 unit files / 7,911 approved cases + 1 expected failure; 184 database files / 1,466 approved cases + 1 expected failure and 1 ignored, with INSTALL and UPDATE; types, lint (0 errors, 344 warnings) and build approved. `lint:channels`, shell validators and release conference also passed. Remote checks continue to be a condition of the merge by PR reviewer #613.

## J23 — Customers by appointment: the administrator calls, and whoever has an appointment becomes a customer `[P1]` (2026-09-15)

Contribution by @423313 (PR #867), with the owner's decision: the rule is born
**off** in every organization, and only an administrator turns it on, in
Settings › Schedule types (migration 0262). The secondary port is the
footer of the Funis screen, which tells you where to call while it is offline.

Spec: `tests/e2e/cliente-pela-agenda.spec.ts` (own organization and admin,
created and deleted by the spec — turn on the rule in the shared CI organization
would label the contacts of the other specs). Bank: `tests/invariants/cliente-nasce-do-agendamento.test.ts`.

| Case | Priority | Result |
|---|---|---|
| J23.1 Set an appointment for a contact BY THE AGENDA with the rule turned off: the Contacts list does not show a "Customer" stamp, the Tags cell of the line does not have "customer" and the record does not have the chip or "Customer since" | `[P1]` | **PASS** — `evidence/customer-from-appointment/1-contatos-regra-desligada.png` |
| J23.2 Settings › Schedule types (via hub) shows "Off: …"; turning on opens the confirmation that says that reconnecting removes the tag from those who have lost their time and that turning off does not remove the tag | `[P1]` | **PASS** — `evidence/customer-from-appointment/2-regra-desligada.png`, `evidence/customer-from-appointment/3-confirmacao.png` |
| J23.3 Confirm: "1 contact has the “customer” tag."; the switch is `aria-checked=true`, enabled and with opacity 1 (measured by `getComputedStyle`) | `[P1]` | **PASS** — `evidence/customer-from-appointment/4-regra-ligada.png` |
| J23.4 On: "Customer" stamp in the list, filter "customer" finds the contact, file shows "Customer since" with the date of the first appointment that counts — the day on which the appointment was made, or the day of service when it is older —, never a future date, Funis offers "Customer pipeline" | `[P1]` | **PASS** — `evidence/customer-from-appointment/5-contatos-filtro-cliente.png`, `evidence/customer-from-appointment/6-ficha-cliente-desde.png` |
| J23.5 Mark customer pipeline, REFILL: "Customers" badge and "Leave customer pipeline" button remain | `[P1]` | **PASS** — `evidence/customer-from-appointment/7-funis-com-funil-de-clientes.png` |

Execution (2026-09-15): production build (`pnpm e2e:build`) of the tree
`f1fa08a19` + a spec, Supabase own location with `baseline.sql` applied
(`ON_ERROR_STOP=1`, 0 errors), real Chromium, `next start`. 1 pass.

**Spec control:** with the trigger sabotaged to bypass the switch (not
test bench, later restored), the spec fails — in J23.3, not J23.1
as I predicted: the list seal is hidden by the disabled rule itself
(`ActiveOrg.cliente_pela_agenda`), then the improperly tagged contact only
appears when you call and says "No contact has an appointment yet".

**Finding from the spec itself, not from the product:** the first version checked the button
of Funis with `toContainText`, which does not require visibility — passed with the screen
still in the `loading.tsx` skeleton (the content arrives in a `<div hidden>` of the
streaming), and the captured evidence was the skeleton. Now the spec waits
`toBeVisible` before the text. A round dropped by 504 from the GoTrue spot under load
machine (`AuthRetryableFetchError`, load average 24); the next one passed without
no 504.

What the screen DOES NOT prove, and where it is proven: canceled and missing do not count,
label taken by hand does not return, the `contact.tag_added` in the app format, the
classification of the history only of the organization that calls and without an event, and who can
call (admin, MFA, support) — all in the above invariant, against real Postgres.

**Round 2 (2026-09-15), on review findings.** Execution: build of
tree production `88461bda5`, Supabase own location (project `fx867-e2e`,
556xx ports) with `baseline.sql` applied (`ON_ERROR_STOP=1`, 0 errors),
Real Chromium, `next start` on 3867. 1 passed (23s). Evidence 6 now shows
"Created on 09/15/2026 · Customer since 09/15/2026" — round 1 showed
"Customer since 09/21/2026", the day of the appointment, which had not yet arrived.

Controls, each with the prediction written before:

- **E2E-S1** (trigger ignores switch, on test bench, reset
  after): fails in **J23.1**, in cell Tags (`toHaveCount(0)`, received 1).
  In round 1, this step did not fail, because I only looked at the seal that the screen
  hide by `ActiveOrg`.
- **E2E-S2** (`/app/kanban` without `is_client_pipeline` in select, build
  redone): fails in **J23.5**, after reload ("Customer pipeline" where
  should be "Stop being a customer pipeline"). Without the reload, it passed.

Two rounds fell short of green per machine charge (average 25–42, other
sessions): a 502 from Kong at `fn_support_context` (`recv() failed (104:
Connection reset by peer)` from PostgREST), which the pipeline route returns as 503
`upstream_unavailable`, and 504 from GoTrue into `/auth/v1/user`. Neither of the two
failures touched this feature's code; the third round, with the charge at 12, passed.

**Round 3 (2026-09-15), on the findings of the second review.** Three defects
found by running, none of them achievable by the current spec — and that's what
makes it interesting to record here:

- **The phrase on the screen about the agenda that can only be canceled.** Organization whose
only contact HAS an appointment, all canceled: the RPC body was
`{ganharam: 0, perderam: 0, clientes: 0}` — three numbers identical to those in a
empty calendar — and the screen said "No contacts have an appointment yet."
In a clinic with cancellations, it is the first sentence after calling. Proven and
stored in `components/calendar/ClientePelaAgenda.test.tsx` (the body now has
a fourth number) and in the invariant I38. **The spec does not reach**: it mounts a
organization with a schedule that COUNTS, and create a cancellation-only agenda
it would be an entire second organization across the screen.
- **The label that the team replaces by hand.** The system removed it upon cancellation
next, because the owner was only reconciled when the date changed. Invariant
I34 (and I34b, the pair). **Spec does not reach**: there are four label editions
through the Contacts screen, with a cancellation in the middle.
- **The three columns recorded per session.** One `viewer` from the organization itself
recorded `first_service_at = '2019-01-01'` with `UPDATE 1`. Invariant I36 (and
I37, the pair). **The spec does not reach**: no screen offers this writing — the
path is the API/PostgREST, and what closes it is a trigger.

There was no new round of Playwright in this round 3: none of the three changes of
behavior is achievable by the spec journey, and the only TEXT change in the
screen (the new phrase and the automation phrase) is measured by the component test. What
round 2 proved the screen is still valid — the tree changed the body of the PRC,
not the path that the spec takes.

## Lot 11 of the screening, in a cool VPS-style environment (2026-09-15)

Visual QA of `integracao/triagem-15set-l11` integration into SHA `d82366250`: the PRs
**#867** ("clients by calendar", @423313) and **#897** (the title of the appointment
folks from Google get out of reach of their colleague, @webtecnica — issue #892). Evidence and
complete environment recipe at `evidence/triagem-15set-l11/README.md`.

Ambiente: Supabase local pg **17.6** own (`qa-l11`, ports 6132x) mounted **only
by `supabase/baseline.sql`** (`ON_ERROR_STOP=1`, exit 0), seeded cipher key
as the kit does, owner by `scripts/bootstrap-owner.ts`, **onboarding completed by
screen**, `pnpm e2e:build` exit 0 (399 s) + `next start`, and **optional envs
missing** — no Resend, no Google, no AI key, no Redis. Real Chromium on
`America/Sao_Paulo`/`pt-BR`.

This round is complementary to J23 above, which exercises the spec `cliente-pela-agenda`
in its own organization: here the bank is that of a **newly built installation**, and the
What is measured is what the spec does not achieve — the navigation path, the cycle
complete automation with real cron drain, the role `agent`, 400 px and
dark theme, and #897 privacy with two different logins.

| Case | Priority | Result |
|---|---|---|
| L11.1 The database recently installed by the baseline already has the three columns of 0262, the four triggers, the three functions, the view **sem** `title` and `has_column_privilege(authenticated, …, title, SELECT) = false` | `[P0]` | **PASS** — table in README |
| L11.2 `organizations.settings` from a new organization **does not have** `crm.cliente_pela_agenda`: the rule is born disconnected | `[P0]` | **PASS** |
| L11.3 With the rule turned off, scheduling an appointment through the Calendar for a contact does not give a label, does not give "Customer since" and does not write `first_service_at` | `[P1]` | **PASS** — `evidence/triagem-15set-l11/867-01-marcado-com-a-regra-desligada.png`, `evidence/triagem-15set-l11/867-02-ficha-sem-etiqueta-regra-desligada.png` |
| L11.4 Get to the switch **via navigation**: sidebar › Settings › YOUR COMPANY › Schedule types | `[P1]` | **PASS** — `evidence/triagem-15set-l11/867-04-hub-de-configuracoes-tipos-de-agendamento.png`, `evidence/triagem-15set-l11/867-05-interruptor-nasce-desligado.png` |
| L11.5 Call as admin: confirmation before, "2 contacts got the tag"; whoever had hours that counts gets a tag and "Customer since"; **those who only had a canceled time do not win** | `[P1]` | **PASS** — `evidence/triagem-15set-l11/867-06-confirmacao-antes-de-ligar.png`, `evidence/triagem-15set-l11/867-07-ligado-com-o-resultado.png`, `evidence/triagem-15set-l11/867-08-ficha-marina-cliente-desde.png`, `evidence/triagem-15set-l11/867-09-ficha-bruno-so-cancelado-sem-etiqueta.png` |
| L11.6 The team removes the tag by hand and sets **another** time: the tag does not return (`client_tag_by_system` goes to `null` and stays) | `[P1]` | **PASS** — `evidence/triagem-15set-l11/867-21-tirando-a-etiqueta-a-mao.png`, `evidence/triagem-15set-l11/867-22-helena-sem-a-etiqueta.png`, `evidence/triagem-15set-l11/867-23-a-etiqueta-nao-volta.png` |
| L11.7 Automation created **through the screen** ("when a contact gains the tag `cliente`, add `recepcao-de-cliente`"), first time of a new contact, **draining through the cron endpoint with the secret** (`scanned 7, done 7`): the automation runs, appears in the history and the effect reaches the form | `[P1]` | **PASS** — `evidence/triagem-15set-l11/867-14-automacao-quando-ganhar-a-etiqueta.png`, `evidence/triagem-15set-l11/867-16-automacao-ligada.png`, `evidence/triagem-15set-l11/867-19-historico-da-automacao.png`, `evidence/triagem-15set-l11/867-18-diego-com-a-etiqueta-da-automacao.png` |
| L11.8 Hanging up does not remove anyone's label (identical before/after table, without dialogue); reconnecting does not replace what the team took | `[P1]` | **PASS** — `evidence/triagem-15set-l11/867-27-desligado-ninguem-perde-a-etiqueta.png`, `evidence/triagem-15set-l11/867-28-religado-a-etiqueta-tirada-a-mao-nao-volta.png` |
| L11.9 `agent` sees the section but the switch is **disabled**, with "Only an administrator can change this rule."; forced click does not change the bank | `[P1]` | **PASS** — `evidence/triagem-15set-l11/867-25-atendente-nao-liga-o-interruptor.png` |
| L11.10 The switch screen at **400 px, dark theme**: `scrollWidth` 400 = `clientWidth` 400, 0 off-screen elements | `[P2]` | **PASS** — `evidence/triagem-15set-l11/867-26-interruptor-400px-tema-escuro.png` |
| L11.11 **#897** Attendant created 100% via screen (invitation › copyable link without Resend › create account › confirmation in local box › Inbox) | `[P0]` | **PASS** — `evidence/triagem-15set-l11/897-02-link-do-convite-na-tela.png`, `evidence/triagem-15set-l11/897-06-atendente-dentro-do-sistema.png` |
| L11.12 **#897** No Attendant screen shows the title of the owner's personal appointment — scanned in `innerText` **and** in the entire `outerHTML`, in the Week, Day, Month views, in the event week and in the schedule panel | `[P0]` | **PASS** — `evidence/triagem-15set-l11/897-07-atendente-agenda-semana.png`, `evidence/triagem-15set-l11/897-08-atendente-semana-do-evento.png`, `evidence/triagem-15set-l11/897-09-atendente-segunda-21-sem-as-10h.png` |
| L11.13 **#897** By REST with the Attendant's session token: `title` in the table → `42501`; `title` in view → `42703`; `select=*` in the view → the untitled line. **Positive Control**: Service Key Reads Title | `[P0]` | **PASS** — table in README |
| L11.14 **#897** Nothing broke for the owner: 1 "Busy" block in the week, GET with `titulo: "Ocupado"`, panel without 10:00/10:30 — and she also doesn't reach `title` | `[P1]` | **PASS** — `evidence/triagem-15set-l11/897-11-dona-semana-do-evento.png`, `evidence/triagem-15set-l11/897-12-dona-segunda-21-sem-as-10h.png` |
| L11.15 Regression of batch 10: the Attendant does not receive 10:00/10:30 and the 10:15 slot is rejected with `422 agenda_horario_indisponivel`, without mentioning the title | `[P1]` | **PASS** — `evidence/triagem-15set-l11/897-10-atendente-encaixe-1015-recusado.png` |
| L11.16 Regression: "Other time" in a free slot (`201`, "Marked.") and `/admin/meta` opens (`200`) | `[P2]` | **PASS** — `evidence/triagem-15set-l11/regr-01-encaixe-1515-marcado.png`, `evidence/triagem-15set-l11/regr-02-admin-meta-carrega.png` |

**No defect in the batch code.** Two finds prior to it, with detail
and the measurements in the README:

1. The contact created from within the dial panel takes a few seconds to
   appears in "Who will be served", and in this interval the screen displays
   "Personal commitment, no client" **no loading indication** — a
   legitimate business choice, shown as if it were the chosen one. Measured: ~4 s
   with the machine loaded, less than 1.5 s with it healthy, and **I couldn't
   produce a clientless appointment** when the environment was healthy. What
   is measured is the DISPLAYed state, not an erroneous outcome.
   `components/calendar/VinculoDaMarcacao.tsx`, untouched by batch.
2. Every schedule issues `crm.activity_write_failed` with
   `origem: "agenda (sem negócio aberto para ancorar)"` — contact created directly in
   Calendar has no business anchoring timeline activity. It also appears with
   the rule is turned off, so it is independent of #867.

**Two environmental traps**, for those who repeat: `supabase start` drops the
entire stack (exit **137**, which reads as OOM and is not) when a container fails the
healthcheck, taking `psql` from the baseline along with it — the CLI log says
`container is not ready: unhealthy`; and an unhealthy Realtime sweeping WAL took the
Postgres to `57014 statement timeout` and GoTrue to `504`. **Realtime was not
exercised in this round.**

---

## J24 — The organization's etiquette vocabulary `[P1]` (2026-09-15)

New Settings screen › Tags (PR #955, issue #852 slice S4): the list of
labels with the weight of each one and the three operations — rename, join, delete.

**The three actions are irreversible in practice** (there is no undoing) and one of them is
destructive. Registered here because the screen went to the lot **without anyone having
clicked on the buttons once**: the author states in the PR "the screen was not opened in
browser nor covered by Playwright", and acceptance of the issue #852 itself asked
Playwright.

Rule on the bench: `tests/invariants/tags-vocabulario.test.ts` (`pnpm test:db`).
Route contract, without bank: `tests/unit/tags-vocabulario-rota.test.ts`.

| # | Case | Result |
|---|---|---|
| J24.1 | Renaming a tag that is in an automation rule with TWO action types leaves the rule with both | **PASS by invariant** (`renomear preserva TODAS as ações da regra`). It was the BLOCKER defect found in the screening: `group by (regra, tipo)` truncated the rule to the subset of a type, in every organization, even in a rule that never mentioned the label. Measured in a real Postgres before repair: rule with `add_tag` + `assign_owner` was 1 action |
| J24.2 | Joining two different key labels does not leave the label repeated in the array | **PASS by invariant** (`juntar duas etiquetas de chaves DIFERENTES…`). Measured before repair: `{VIP, obra}` adding `obra` to `VIP` returned `{VIP, VIP}` — and the reading counts OCCURRENCES, so the record now weighs 2 on the screen that should fix it |
| J24.3 | The list loads with the counts, on the screen | **NOT COVERED** — missing Playwright and visual evidence |
| J24.4 | Delete shows warning how many rules keep writing tag | **NOT COVERED by the screen** — the rule is in the invariant (`excluir … NÃO apaga a regra`), the WARNING was not seen by anyone |
| J24.5 | Who is `viewer`/`agent` doesn't make it to the screen | **PASS by code reading + invariant** (`viewer é recusado antes de qualquer escrita`). The platform admin shortcut left the page and the route in the screening: `fn_role_at_least` doesn't know platform admin, so the screen offered three buttons that all returned 403 |
| J24.6 | The panel in Spanish | **FIXED in screening, without screen proof** — six `t()` calls received a literal template with interpolation, which `traduzir()` never matches: the entire dialogue and the two toasts were sent out in Portuguese for those who chose Spanish, and the i18n guard doesn't see `TemplateExpression` |
## Lot 12 · G2 — Inbox: contact panel and recent leads (PRs #909, #944, #946)

**PENDING BY EXECUTION — no lines from this section have been proven on screen.** It
exists because the gap is due to TOOL, not carelessness: the group's repairs
are measured in jsdom and bench double, and one of them jsdom and double are
structurally incapable of achieving.

| Case | Priority | Status |
|---|---|---|
| L12.G2.1 `GET /api/v1/contact-tags` responds **200** (not a 400 from PostgREST parse) in an organization with at least one contact WITHOUT tag and one WITH tag. Open the Inbox panel › "Tag" and check the response via DevTools; attach to `evidence/` | `[P1]` | **NOT MEASURED** |
| L12.G2.2 The "New Lead" label fits in the row of panel buttons (`flex flex-wrap gap-2`, `components/inbox/CRMSidePanel.tsx`) without breaking the row or disappearing, at 400 px and in the dark theme | `[P2]` | **PARTIAL** — the PRESENCE of the button is registered in `tests/e2e/encerramento-atendimento.spec.ts` (`SPECS_PARTE_3`), which the CI runs at each PR; the FITTING at 400 px remains unmeasured |
| L12.G2.3 The "pipeline · Step" line with a long pipeline name: measure `getBoundingClientRect().width` against `scrollWidth` of `div.line-clamp-2`, and the same on mobile, where there is no hover for `title` | `[P2]` | **NOT MEASURED** |

**Why L12.G2.1 has no unitary substitute.** `app/api/v1/contact-tags/route.ts`
filters with `.neq("tags", "{}")` on a column `text[]`, and who decides whether this
syntax is accepted is PostgREST — not Postgres, much less the double of
`tests/unit/tags-do-contato-rota.test.ts`, which treats `"{}"` as a special case
handwritten. A stuntman cannot disapprove a syntax that he defines himself. It's the
SINGLE `.neq()` over array column in repository; to check instead of
believe this line (the number ages, the command doesn't):

```bash
grep -rn '\.neq(' app lib workers --include='*.ts' --include='*.tsx' \
  | grep -v '\.test\.' | grep -v ': *//' | sed 's/.*\.neq(/.neq(/'
```

The repository has already paid the price for a double of `.neq()` that no-opava: it's
written, with the outcome in production, in the comment of `upsertConversation`, in `lib/channels/zernio/ingest.ts`.

In favor of the syntax being right, and it's what supports `[P1]` instead of `[P0]`: o
schema does not leave NULL in column (`supabase/baseline.sql:1343`, table
`contacts` — `"tags" "text"[] DEFAULT '{}'::"text"[] NOT NULL`), then there is no
third value that made zernio's `<>` return unknown. And the outcome of
failure is contained: the route feeds the tag SUGGESTION, and the editor continues recording the
that is typed.

---

## Lot 12 · Visual QA on screen — 16/Sep/2026 `[P0]` (pipeline) / `[P1]` (rest)

Screen test of sixteen PRs, in the SHA `778d1dcb2` of
`integracao/triagem-15set-l12`, on a bench set up **only by `supabase/baseline.sql`**
on its own Supabase pg17, with **WhatsApp, IA, Resend, Google and Redis absent** —
the status of a first deployment. Evidence, measurements and environmental caveats in
`evidence/triagem-16set-l12/README.md`; the specs for this session are
`tests/e2e/qa-l12-*.spec.ts`.

**What this section is NOT.** No specs here are in `SPECS_PARTE_*` of
`e2e.yml`: they are the instrument of ONE QA session, not a gate. What watches each
fixing each PR continues to be the unit/invariant test that the
grupo trouxe.

| # | Case | Result |
|---|---|---|
| L12.QA.1 | **#938** · the lose window offers the pipeline reasons and records the chosen one | **PASS through the screen** — the `value` of the radios are `["Sem orçamento","Fora do perfil","other"]` in a pipeline that registered the first two; "Payment failure" has count 0; `POST /lose` = 200 and the bank writes `lost_reason="Sem orçamento"`. Evidence: `evidence/triagem-16set-l12/938-01-menu-motivos-do-funil.png`, `evidence/triagem-16set-l12/938-02-menu-card-perdido.png` |
| L12.QA.2 | **#938** · "Other" with and without detail | **PASS through the screen** — with text outside the list, `role="alert"` and `Confirmar` disabled BEFORE the click; no detail, `Confirmar` enabled, `POST` = 200 and `lost_reason="other"`. Evidence: `evidence/triagem-16set-l12/938-03-outro-texto-recusado.png`, `evidence/triagem-16set-l12/938-04-outro-vazio-gravado.png` |
| L12.QA.3 | **#935** · the THREE paths to the loss stage | **PASS through the screen** — menu saves; **drag** (keyboard from `@hello-pangea/dnd`, even `onDragEnd` from the mouse) responds **422 `lost_reason_required`**, the card returns and the bank remains intact; **batch** responds 422 **naming the two cards** at `details.lead_ids`. Evidence: `evidence/triagem-16set-l12/935-05-arrasto-recusado-com-aviso.png`, `evidence/triagem-16set-l12/935-06-lote-dois-selecionados.png`, `evidence/triagem-16set-l12/935-07-lote-recusado.png` |
| L12.QA.4 | ⚠️ **#935** · refusal tells you WHAT TO DO? | **FAILED** — the screen only shows *"Enter the reason for the loss."* (+ `ID: <requestId>`). The fragment `.changes/etapa-de-perda-exige-motivo.md` promises the refusal *"with what to do"* and names the path ("use 'Mark as lost' in the card's own menu"); **this add-on is not on screen**. **Fixed in integration** (`fix(leads): a recusa do arrasto para a perda diz a saída`): rejecting drag and batch now names “Mark as lost” in the card menu, the route `/lose` (the menu itself) keeps the text short, and a test attaches the phrase to the actual menu label. The screenshot of the fix is this same spec, `qa-l12-funil.spec.ts`, which now asserts the output and runs on `e2e` of the CI |
| J4.41 | **#919** · drag the same card twice in a row | **PASS through the screen, re-executed here** — `tests/e2e/kanban-owner-filter.spec.ts`, with the frame refetch held at 15 s (without this the test is green even with the fix reversed) |
| J4.38 | **#911** · delete via the card menu, including on tap | **PASS through the screen** — the menu says "Delete", `AlertDialog` names the card and says it cannot be undone, `POST` is `{"action":"delete",…}` = 200 and the bank returns `[]`. At 390×844 with `hasTouch` and **no hover**, the COMPUTED opacity of the button is `1`. Evidence: `911-11`…`911-15` |
| J4.39 | **#948** · batch tag offers tags that already exist | **PASS through the screen — the missing case** — frame with **13 different tags**, menu offers **10** (the ceiling), and typing `verão` with `vip` in the list leaves the field with the entire **`"verão"`**; `Enter` sends `params.add=["verão"]` and the MENU tag doesn't go to anyone. Evidence: `948-08`…`948-10` |
| L12.QA.5 | **#936** · take the business to another pipeline | **PASS in EFFECTS** — there is no button (the fragment itself states "for now via the API"). `POST /clone` = **201** from the logged in browser; the clone arrives at the destination with `custom_fields` in full (read by `value` of the `<input>`, not by `innerText`), its timeline says "Came from another pipeline · Came from pipeline X" and the origin is `lost` with the activity that names the destination. Evidence: `936-01`…`936-04` |
| L12.QA.6 | ⚠️ **#936** · border refusal talks to developer | **REPORTED with reservations** — `"Move cross-pipeline não é permitido. Use POST /api/v1/leads/[id]/clone…"` in a field that `ApiErrorToast` shows raw. `main` already had the jargon; batch added the HTTP verb and route. **I couldn't reach the screen**: the board only draws the steps of ONE pipeline. It becomes a screen defect when the next slice button arrives |
| J4.25 | **#941** · radar no pipeline leads archived | **PASS through the screen** — two funnels (active and archived) with open and cold leads in the same contact: the active one appears, the archived one does not. Evidence: `evidence/triagem-16set-l12/941-10-radar-sem-funil-arquivado.png` |
| L12.G2.1 | **#946** · `GET /api/v1/contact-tags` replies 200 | **PASS — was UNMEASURED** — 200 with body, in an organization with contact WITHOUT tag and contacts WITH tag; the route is requested when the editor mounts it, when clicking on "Tag". `.neq("tags","{}")` over `text[]` is accepted by PostgREST |
| L12.G2.2 | **#909/#944** · panel fits 400 px, dark theme | **PASS** — `documentElement.scrollWidth` 400 × `clientWidth` 400. Evidence: `evidence/triagem-16set-l12/g2-06-inbox-400px-escuro.png` |
| L12.G2.3 | **#944** · the "pipeline · Step" line with long name | **PASS** — `scrollWidth` 245 × `clientWidth` 245 in `div.line-clamp-2`, with 40+ character pipeline name |
| L12.QA.7 | **#909** · the button has the name of the dialog it opens | **PASS through the screen** — "New Lead" button, dialog title "New Lead". Evidence: `evidence/triagem-16set-l12/909-01-painel-com-botao-novo-lead.png`, `evidence/triagem-16set-l12/909-02-dialogo-mesmo-nome.png` |
| L12.QA.8 | **#944** · "Recent leads" says Funil · Stage and Gain/Lost | **PASS through the screen** — two leads with the same title appear distinct through the stage; the outcome reads **"Won"** and "Paid" has a count of 0, **despite** the `crm_pipelines.vocabulary` of that pipeline saying `{"won":"Pago"}` in the bank at the same moment; the archived pipeline lead does not appear. Evidence: `evidence/triagem-16set-l12/944-03-leads-recentes-funil-e-etapa.png` |
| L12.QA.9 | **#946** · suggested tags with mixed case and duplicates | **PASS through the screen** — `"VIP"`, `"vip "` and `"vip"` on different contacts collapse into a single chip, in lowercase; `+ vip` is **not** offered because the contact already has it (and the route knows `vip`, which separates "does not offer" from "does not exist"); clicking writes the normalized shape. Evidence: `evidence/triagem-16set-l12/946-04-sugestao-de-tags.png`, `evidence/triagem-16set-l12/946-05-tag-gravada-normalizada.png` |
| J24.3 | **#955** · the list loads with the counts, on the screen | **PASS — was NOT COVERED** — the port is at `/app/settings` (link to `/app/settings/tags`), and the label line has 2 contacts and 1 agent rule, with the three buttons. Evidence: `evidence/triagem-16set-l12/955-01-porta-em-configuracoes.png`, `evidence/triagem-16set-l12/955-02-lista-com-contagens.png` |
| J24.1 | **#955** · renaming preserves rule actions | **PASS through the screen** — 200, contacts renamed **and** the automation rule rewritten in the same operation, with all actions. Evidence: `evidence/triagem-16set-l12/955-03-renomear-formulario.png`, `evidence/triagem-16set-l12/955-04-renomeada-na-tela.png` |
| J24.2 | **#955** · joining does not duplicate the tag | **PASS through the screen** — the contact that had both gets the target one **once**. Evidence: `evidence/triagem-16set-l12/955-05-juntar-formulario.png`, `evidence/triagem-16set-l12/955-06-juntadas.png` |
| J24.4 | **#955** · delete warns how many rules keep writing | **PASS — was NOT COVERED by the screen** — the warning read by the tool says "Attention: 1 agent rule(s) continue to write this label…", and after 200 the rule **continues in the database**. Evidence: `evidence/triagem-16set-l12/955-07-excluir-aviso-de-regras.png`, `evidence/triagem-16set-l12/955-08-excluida.png` |
| J24.5 | **#955** · viewer and agent do not reach the screen | **PASS through the screen** — they both stop at `/403`, and the door at `/app/settings` has count **0** for both. Evidence: `evidence/triagem-16set-l12/955-09-viewer-recusado.png`, `evidence/triagem-16set-l12/955-09-agent-recusado.png` |
| J24.6 | **#955** · the panel in Spanish | **NOT MEASURED in this session** — remains in prison for `tests/unit/tags-vocabulario-painel-em-espanhol.test.tsx` |
| L12.QA.10 | **#955** · ceiling warning with ≥500 tags | **NOT MEASURE** — seeding 500 tags measures the `limit 500` of the function, not the batch fix |
| J16.8 | **#931/#933** · installation WITHOUT Google | **PASS screen** — no "Connect Google" button (count 0) and return address printed to log to console. Evidence: `evidence/triagem-16set-l12/931-01-agenda-sem-google.png` |
| J16.6 | **#933** · the URL with `prompt=consent select_account` | **NOT MEASURED in this session** — requires `GOOGLE_CALENDAR_CLIENT_ID`/`SECRET`, and seeding them measures setup, not fixing. The real `Location` is still arrested by `tests/unit/agenda-google-connect-route.test.ts`. The number 1 debt of the G4 group (no one opened the Google screen with two accounts) **still stands** |
| L12.QA.11 | **#915** · the commitment that crosses midnight | **PASS through screen** — the block appears as **"Busy"** and the sensitive title does not reach the screen or the route. ⚠️ **CUTTING was not exercised**: the screen opens in Week view (`de=13/09 03:00Z` `ate=20/09 03:00Z`) and the entire event falls inside. Measuring the cutout requires **Day** vision. Evidence: `evidence/triagem-16set-l12/915-04-agenda-com-bloco-ocupado.png` |
| L12.QA.12 | **#907** · the edited name wins over WhatsApp | **PASS through the screen** — after editing in "Edit contact", the Inbox (list, header and panel) only shows the chosen name, the radar ditto, and `GET /api/v1/conversations` — the SAME line from which the notification takes its title — brings both columns, with `name` first in precedence. Evidence: `907-05`…`907-07` |
| L12.QA.13 | ⚠️ `Display name` in English in the contact form | **REPORTED, prior to the batch** — the card shows "NAME" and "DISPLAY NAME" side by side, the second raw, without `t()`, in a product that serves pt-BR and es (`app/app/contacts/[id]/_client.tsx:148`). It's the same as `main` |
| L12.QA.14 | **#942** · the tool that checks and marks | **PARTIAL** — the CONFIGURATION is shown on the screen: the "Sell and move the pipeline" package appears, the ability "See if the time is free and book now" lives behind "Choose one by one (advanced mode)", appears **off** and, like `admin`, the click turns it on. **BEHAVIOR is UNMEASURED: missing AI key** (`AI_GATEWAY_API_KEY`/`ANTHROPIC_API_KEY`/`OPENROUTER_API_KEY`) — without it the engine skips every response with `reason='ai_gateway_key_missing'`. Evidence: `evidence/triagem-16set-l12/942-00-pacotes-do-agente.png`, `evidence/triagem-16set-l12/942-01-capacidade-na-tela-do-agente.png`, `evidence/triagem-16set-l12/942-02-capacidade-ligada.png` |
| L12.QA.15 | ⚠️ The role that the agent's screen requires to WRITE | **measured, not defect** — the door is `minRole: "manager"`, but `app/app/ai/agents/[id]/page.tsx:68` does `readOnly = ROLE_RANK[role] < ROLE_RANK.admin`: like `manager` the box appears **disabled** with `0 de 25` of the ceiling used. Recorded because it was what made the first measurement of #942 appear to be a batch defect |

**The "Lot 12 · G2" section above is no longer PENDING BY EXECUTION**: the three
Her cases (L12.G2.1, G2.2 and G2.3) are proven in the lines above.

---

## J27 — Flow builder tells the truth about rule `[P1]` (2026-09-17)

Source: a screenshot from the product owner of the open builder, with the phrase "Correja
please." What the card showed and what the engine did were things
different — and nothing on the screen showed the difference.

Code context: `app/app/ai/followups/[id]/_components/` (card, form
of the condition, canvas), `lib/followup/vocabulario.ts` (the rule phrase),
`lib/followup/node-handlers.ts` (the evaluation) and
`lib/followup/validate-publish.ts` (the publish gate). The pipeline stage is
compared by `stage_id`; the card shows the name, resolved in ONE font
(`EtapasDoFluxo`) that the entire canvas reads.

Spec: `tests/e2e/followup-cartoes.spec.ts` (part 3 of `e2e`). This environment
session: Supabase location pg15 with `baseline.sql` reapplied, `next build` +
`next start` on port 3111, no AI key, no Resend, no WAHA — the state of
a first deployment. Cron drained by the endpoint, as in production.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J27.1 | The step rule is chosen from a list, grouped by pipeline | write `stage_id`; the card output reads «The lead is in the “Stage · pipeline”» | PASS |
| J27.2 | Card does not show internal identifier | no uuid in card text | PASS |
| J27.3 | No cut text on the card | `scrollWidth ≤ clientWidth` and `scrollHeight ≤ clientHeight` in every subtitle and every output | PASS — measured, not looked at |
| J27.4 | The classification step speaks Portuguese | "2 classes · wait 15 min"; outputs "Interested", "Not interested", "No response", "Other cases"; no card with the word "grace" | PASS |
| J27.5 | The escape output of a branch node | "Other cases", never "Always" (which promised what the engine doesn't do) | PASS |
| J27.6 | The line between two steps is visible in the light theme | `stroke` comes out of the theme token, not the gray `#b1b1b7` of the library | PASS |
| J27.7 | Publish with no value rule | refused, with the notice anchored in the node saying WHICH rule | PASS |
| J27.8 | **The consequence**: two leads, two exits | the lead IN the chosen step leaves through the exit of that rule; the one from another stage comes out as "None of them" | PASS — before the repair, both ended in the same node |
| J27.9 | Reading steps that fail (500) | the builder says it couldn't be loaded; DOES NOT accuse the rule of pointing to a non-existent step | PASS — proven in unit (`EtapasDoFluxo.test.tsx`, `NodeCard.test.tsx`); seen on screen by chance when administrative session RPC failed under load |
| J27.10 | A loose knot does not accuse itself before publishing | — | **NOT FIXED** — separate item: warning exists, but only after clicking Publish |
| J27.11 | The 422 of the publish shows internal id and jargon inside the card | `Nó "ai_classify-2" não tem edge class_match…` | **NOT FIXED** — prior to this work; it's worth its own item, because it's the card speaking the bank's language |

Evidence: `evidence/followup-cards/cartoes-01-regra-de-etapa-pelo-nome.png` ·
`evidence/followup-cards/cartoes-02-regra-sem-valor-nao-publica.png` ·
`evidence/followup-cards/cartoes-03-dois-leads-duas-saidas.png`.

**Environment caveat, measured:** with the machine at load 60+ (other sessions), the
RPC `fn_support_context` failed and dropped `/api/v1/pipelines` with 500 — and was
as soon as the status "I was unable to load the steps" appeared on the screen without being
provoked. The function exists and has `EXECUTE` to `authenticated` in the local bank;
the failure was one of loading, not permission.

### Connection by pairing code — 2026-09-15

[P0] Connections → Connect new WhatsApp → Connect by code → phone with country
and DDD → Generate code → confirmation on cell phone → polling WORKING. Even
component in onboarding. QR remains available for return.

Automated coverage: `lib/channels/pairing-code.test.ts`,
`app/api/v1/channel-sessions/[id]/pairing-code/route.test.ts`,
`components/connections/PairingOptions.test.tsx`: transport contract,
query isolation, RBAC/MFA, archived, non-pairable states, rate limit,
timeout, sanitization, form, explicit generation and return to QR.
Component/contract testing does not prove actual cell phone pairing.

Test on 09/15/2026: 853 files / 8,791 tests approved + 1 expected failure;
typecheck and build local/amd64 approved; error-free lint (pre-existing warnings).
Image `1.24.0-saraiva-pairing.edae079` healthy on VPS. By the real screen,
Connect new WhatsApp opened QR/code, short phone disabled sending,
Malformed phone displayed server validation and reverting to QR worked.
Actual API returned 401 no login, 400 for invalid phone, 404 for session
absent, 409 for already connected session and 429 for repeat. Empty QA session
removed by the deletion flow, after checking zero history/links; channel
original remained WORKING. Code generated by transport is covered by testing
contract; Actual pairing by code still requires confirmation on the cell phone.

## Native social networks — 2026-09-15

- [P0] Connections → Social networks: credentials/profile, accounts and connection without exposing key.
- [P0] Instagram/Facebook: enable receipt, AI paused, open existing Inbox.
- [P0] Webhook from another account/network, invalid subscription and repeated event produce no response.
- [P1] Account without DMs implemented reports the limitation; does not offer dummy activation.
- [P1] Webhook signature failure is visible and retries with URL reconciliation.
- Automated evidence: `social/parser.test.ts`, `social/client.test.ts`, social route,
  `RedesSociaisClient.test.tsx`, bank invariant `social-native.test.ts`.
- Local QA with Supabase and test provider: signed input, manual response, deduplication, invalid signature, bad account, and record concurrency passed.
- QA local visual and self-host installation complete; healthy app/worker `788b0fe` and provider webhook tests passed. Actual DM and confirmed cellphone pairing remain pending.

## Native prospecting — 2026-09-15

[P0] Validated in the browser, with Next in production mode and Supabase local: seeded commercial results → choose published agent, connection, pipeline and two stages → define offer, criteria and rhythm → start → see contact, deal and conversation created → pause the queue. Bank query confirmed `paused/queued`, the three links and zero messages. Paid search and delivery to real people were not performed in this QA. Prospecting has a direct entry in the CRM section of the side menu for administrators.

### Prospecting context in Inbox

The `LeadEnrichment` block of `CRMSidePanel` receives the normalized commercial fields
by `GET /api/v1/contacts/[id]/crm-summary` and allows you to consult website/networks/Maps
without leaving the service. The route first authorizes contact via RLS; the reading
candidate administration restricts organization and contact, projecting only
public fields. Without a candidate, it shows absence; query error shows attempt
again without blocking the other sections. Anonymized contact does not show context.

Living System Checklist: input = prospecting_candidates; output = attendant and
HTTP(S) external sources; surface/port = existing conversation in Inbox; configuration
= search for existing prospecting; continuity = AI context available to humans.
Pure reading: does not issue mutation/audit, does not schedule action or change the agent.
Error return = explicit state and new reading. Map: native prospecting.
Cobertura: inbox-enrichment-route.test.ts and inbox-demandas-abertas.test.tsx.

### Queued site audit (spec 24) `[P1]`

Candidates with `data.site` display verdict, X-ray, strategy and score in the Prospecting queue and on the Inbox panel; the queue orders by score; reanalysis and preview per candidate. Coverage: `tests/e2e/prospeccao-auditoria-do-site.spec.ts` (exact values: verdict, reason, average KPI, reordering) + classification/strategy/score unit with sabotage. Reanalysis (real fetch) and preview (LLM) outside of e2e on purpose. Evidence: `evidence/prospeccao-auditoria-do-site/fila-com-auditoria.png`.

### Prospecting from the spreadsheet itself (spec 30) `[P1]`

In the "1. Find companies" card, the "Use my spreadsheet" tab receives a `.csv` or `.xlsx` (first tab, up to 500 companies, required columns: company name and phone number), asks for the name of the campaign, the audience and "Where did this list come from?" and creates a draft campaign, without paid search and without provider key. The screen shows the summary ("N lines · The campaign appears in "Your Campaigns" with the label "Spreadsheet." Anyone who is already a CRM contact is not approached, and resending the same file does not duplicate it. Coverage: `tests/e2e/prospeccao-por-planilha.spec.ts` (5 lines: 3 enter, 1 without telephone, 1 repeated), reading/route unit and isolation and suppression invariant (`tests/invariants/prospeccao-planilha-isolamento-e-supressao.test.ts`). Evidence: the Playwright report on the PR CI. Map: native prospecting.
## J28 — A person takes over a conversation that the AI passed `[P0]` (2026-09-18)

**Why P0:** is the journey in which the customer most feels the difference between a CRM with AI and
a robot that abandons the conversation. Every passage to human ends with a person reading
something and typing the first sentence — and that's the sentence the customer receives.

### What the wave delivered, and what it DIDN'T prove

The MOTOR wave made the thirteen passages record the context, corrected the truth of the
"customer has already been notified", changed the dedup of the warning to an addendum and made the warning resolve itself
alone when someone takes over. **The next wave brought the card, the route, the conductor and the
return loop** — and yet the journey ON SCREEN does not yet exist: nothing here has been
directed by a browser, and to say that it passed would be to state what was not measured.

| case | status |
|---|---|
| J28.1 · the passage becomes a line in BOTH engines, with declared origin | **PASS per unit** — `tests/unit/passagem-registro-e-dedup.test.ts`, with fake pool (engine A) and fake client (engine B) |
| J28.2 · the second passage of the same conversation becomes ADDENDUM, do not discard | **PASS per unit** — same file, on both engines |
| J28.3 · "the customer HAS ALREADY BEEN notified" only when the message was sent out | **PASS per unit** — `tests/unit/passagem-verdade-do-aviso.test.ts`, on both transmitters |
| J28.4 · taking over the conversation closes the passage and resolves the warning | **PENDING BY EXECUTION** — `tests/invariants/passagem-se-reconhece-sozinha.test.ts` exists and needs `pnpm test:db` |
| J28.5 · **on the SCREEN**, whoever takes over reads why, what the AI tried and what the customer says | **PASS through the screen** — closed by J30 (`tests/e2e/passagem-com-contexto.spec.ts`), rotated against the bench; evidence in `evidence/live-cases/passagem/` |
| J28.6 · **on the SCREEN**, the Central warning leads to "Open conversation" and disappears when assumed | **PASS through the screen** — closed by J30, on the same spec |
| J28.7 · the card decides the SEVEN states (new, recognized, returned, collected, without summary, opt-out, anonymized) | **PASS per unit** — `tests/unit/cartao-da-passagem.test.ts` (25 cases), over the pure function that JSX consumes |
| J28.8 · passage route reads with the SESSION client, not with the admin | **PASS per unit** — `tests/unit/passagens-da-conversa-rota.test.ts`; the RLS itself is from `test:db` |
| J28.9 · the passage that no one took asks for again, and stops at the third warning | **PASS per unit** — `tests/unit/cobrador-de-passagem-nao-reconhecida.test.ts` (10 cases) |
| J28.10 · the feedback loop: did the customer repeat after the pass? | **PENDING BY EXECUTION** — `tests/invariants/atrito-repeticao-pos-passagem.test.ts` exists and needs `pnpm test:db` |

### What the CARD wave delivered — and the line that remains NOT COVERED

The card exists, within the thread of the conversation, and the decision of the seven states is proven by
unit. **J28.5 and J28.6 remain UNCOVERED**, and the distinction matters: what has been proven
is that the function decides correctly and that the route delivers the reading to the client that has RLS. That the
SCREEN renders that, that the "Assume and Reply" button changes the state of the card and that the
notice leaves the open list and is on screen — DoD 12 — and is from wave 12. Declare PASS
Here it would be inventing a measurement.

**Why does the card live on the wire, and not in the header:** `ConversationHeader.tsx` carries a
11-line comment saying that it has already locked the width of the entire screen at 707px and
pushed the 311px CRM dashboard out of the viewport by 1280px. A six-line card
there it reintroduces the defect that `flex-wrap` just fixed. The thread already intersperses
messages and notes by timestamp and auto-scroll brings the end to the viewport — and how the
passage SHUTS the AI, it is almost always the last event when the person arrives.

**Found from this wave, and not from the product:** `docs/architecture/escalacao-ciclo-humano.architecture.json`
was on `main` of the branch **with committed merge conflict markers** (`<<<<<<< HEAD`
on lines 422 and 910, from merge `f7523adc5`). The file was not valid JSON and
`tests/unit/mapas-de-arquitetura.test.ts` was **red in 5 cases** since then.
Resolved by the UNION on both sides, with the edges on the `feat/casos-vivos` side renumbered
(`e75`–`e83` → `e81`–`e89`) because the ids collided. 121/121 later.

### The finding that changed the drawing, and that the screen would not have found

**`queued` counted as a "notified customer", on both engines.** `sendMessageHandler` no
launches on channel failure: test mode, archived channel, contact without telephone and refusal of the
transport becomes `status='failed'` in the message line, and the off-air channel becomes `queued`.
The two transmitters only read the absence of exception. The result is the Central stating "The
customer HAS ALREADY BEEN notified that someone will take over" for those who did not receive anything — and the
attendant opening the conversation responding to someone who didn't know he was coming.

It's not a screen find: on the screen the text is there and it looks right. It is found reading what the
function returns.

### The chat screen evidence of the case, and what it doesn't prove (2026-09-18)

Three images of the case screen were versioned **without any document citing them**
— `tests/unit/evidencia-citada.test.ts` disapproved the branch for this, and the second side of the
The rule exists precisely to prevent images from entering before the document that justifies them.
They are quoted here, with what I saw when I opened them (I looked at all three, one by one):

| image | what it shows |
|---|---|
| `evidence/live-cases/chat/01-entrou.png` | the **blank login screen**, before entering. The name says "entered"; the image says otherwise |
| `evidence/live-cases/chat/02-lista-de-casos.png` | **the only one that proves what the name says**: `/app/ai/cases` with the "Open (1)" tab and the "Discount above handle… · Waiting for you" case, plus the empty panel on the right ("Select a case on the left") |
| `evidence/live-cases/chat/03-detalhe-do-caso.png` | the **Contacts** screen in a skeleton state (gray blocks loading). Not the details of any case |

**What do these three images prove, and what did the journey prove.** Two of the three do not show the
step that their name promises, and the third proves only that the LIST renders. They stay
here as a record of what the first attempt achieved—not as proof of the journey.

The proof of the journey came later, in another capture: `evidence/live-cases/README.md`, with the
open case and the AI response on the screen. **It's that README that answers "the case chat
does it work?”**, not these three images; This table exists so that no one takes it for granted.
proof by finding them loose in the directory.

---

## Wave 12 — THE ON-SCREEN EVIDENCE of live cases `[P0]` (2026-09-18)

Three features of the epic "living cases" now have a journey directed by **browser**,
with measurement by tool (`getBoundingClientRect` / `getComputedStyle` / `count()`), in a
VPS style fresh bank (`supabase/baseline.sql` + `bootstrap-owner` + seeds), build
production and **no AI key** — the stunt `INTERNAL_AGENT_RUN_STUB`, which is how the CI runs.

The captures and what each one shows are in
[`evidence/live-cases/README.md`](../../evidence/live-cases/README.md). Here is the state
of each case.

### J28 — Talk to the AI that opened the case `[P0]`

Spec: `tests/e2e/conversa-do-caso.spec.ts` → `SPECS_PARTE_2`.

| case | what is measured | status |
|---|---|---|
| J28.1 | "Chat about the case" panel exists ONCE in the case detail | PASS |
| J28.2 | persona notice says **who** responds when not the case officer | PASS |
| J28.3 | the ready question FILLS the field and **doesn't** send (bubble count doesn't change) | PASS |
| J28.4 | question and answer appear with **author and time**, and the answer is prose (not the JSON from the other branches of the double) | PASS |
| J28.5 | **persistence**: F5 and the two bubbles are still there | PASS |
| J28.6 | **sharing**: another person on the team opens the same case and sees the question of who arrived first | PASS |
| J28.7 | **visibility**: in `visibility_mode='own'`, `agent` who is not the owner does not see the case **neither in the queue nor via the direct link** | PASS |
| J28.8 | the neighboring decision panel remains reachable (a single "Submit" button; the first `textarea` is his) | PASS |
| J28.9 | layout by tool: reachable button, product font and color, zero horizontal scrolling at 1440px **and** at 390px | PASS |
| J28.10 | no jargon (`case_chat`, `purpose`, `llm_call`, `undefined`, `null`, `error_code`) | PASS |
| J28.11 | contact **anonymized**: the field disappears and the screen says the reason | PASS |
| J28.12 | the state **without AI key** | **NOT COVERED on screen** — the stuntman injects the key, so `ia_configurada` is always true under him. Saved by `tests/unit/` |

### J29 — The case notice on WhatsApp from the `[P0]` team

Two specs, and the split is a measured constraint, not laziness:
`tests/e2e/aviso-de-caso-no-whatsapp.spec.ts` (`SPECS_PARTE_2`) and
`tests/e2e/aviso-de-caso-chega-no-whatsapp.spec.ts` (`FORA_DO_CI`, with the reason written on the
workflow).

| case | what is measured | status |
|---|---|---|
| J29.1 | the screen belongs to whoever **administers** — a `manager` falls in 403 | PASS (CI) |
| J29.2 | `admin` enters with two-step verification | PASS (CI) |
| J29.3 | the **effective state** comes BEFORE the form in the DOM thread, and the installation without a public address reads "This system does not yet have an internet address" | PASS (CI) |
| J29.4 | the switch is **locked**, and the owner's decision ("the warning comes out immediately, even after hours") is written on the screen | PASS (CI) |
| J29.5 | half-finished phone is refused, and the selector talks about **capacity**, never about provider | PASS (CI) |
| J29.6 | the price of the test ("send a real message and count towards the daily limit") comes before the click | PASS (CI) |
| J29.7 | the test **refuses saying what's missing**, not "it didn't work" | PASS (CI) |
| J29.8 | **the refusal is honest end to end**: open case + drain → delivery `falhou / sem_endereco_publico`, and the screen explains | PASS (CI) |
| J29.9 | layout per tool and absence of jargon (including `waha` and `http://`) | PASS (CI) |
| J29.10 | with a public address the switch **unlocks** and the test warning **arrives** on a real HTTP receiver | PASS (location, `FORA_DO_CI`) |
| J29.11 | the open case triggers **a** warning, whose text has a subject, first name and link, and **does not** have a last name, customer telephone number or excerpt of conversation | PASS (local) |
| J29.12 | drain again **doesn't** send it again (idempotency) | PASS (local) |
| J29.13 | the delivery appears as **sent** on the screen, and the case timeline says "We have notified support at WhatsApp" | PASS (local) |
| J29.14 | the internal number that responds **does not become a contact or conversation** | **NOT COVERED on screen** — the webhook requires the channel's token and HMAC, and the scenario of this workbench is created with a placeholder secret. Saved by `tests/unit/numero-interno-de-aviso.test.ts` |
| J29.15 | delivery failure becomes a warning at Central **after the maximum number of attempts** | **NOT COVERED in canvas** — ceiling requires crossing the claim window (2 min per round); measured per unit |

**Why J29.10–13 doesn't run on CI.** `lib/escalacao/aviso-de-teste.ts` and
`lib/escalacao/aviso-ao-suporte.ts` refuse to send a notice whose link would not open on the cell phone
from someone else, and `scripts/gerar-env-e2e.sh` writes `NEXT_PUBLIC_APP_URL=http://localhost:$E2E_PORT`
— which is the address to which the server under test actually responds, and from which three specs of
email flow depend. The address is read once at boot, so there is no way to use it just
for a spec. What runs on CI **does not skip the subject**: J29.8 charges the entire refusal.

### J30 — Transition to human arrives with context `[P0]`

Spec: `tests/e2e/passagem-com-contexto.spec.ts` → `SPECS_PARTE_3`. **This closes J28.5 and
J28.6**, which were declared NOT COVERED in the card wave.

| case | what is measured | status |
|---|---|---|
| J30.1 (= J28.5) | the card "Why AI passed it on to you" is on the thread, with the motif in Portuguese, "The client wants", "AI has already tried" and the client's literal speech in quotation marks | PASS |
| J30.2 | bank vocabulary does not reach the screen (`requested_human`, `suspected_optout`, `ferramenta_do_modelo`, `motivo_codigo`) | PASS |
| J30.3 | the invitation **"Assume and respond" is inside the window** when the person arrives | FAIL → PASS (see finding below) |
| J30.4 (= J28.6) | the Center shows "The assistant passed a service to a human" with **"Open conversation"** pointing to that conversation, and the body of the notice **does not** repeat the customer's speech | PASS |
| J30.5 | clicking "Assume and respond" changes the card to **acknowledged** and it says who assumed | PASS |
| J30.6 | and the warning leaves the Central offices **alone**, by trigger | PASS |
| J30.7 | layout at 390px: the card fits and the conversation doesn't slide to the side | PASS |
| J30.8 | the path of the model **tool** and the passage through `suspected_optout` | **NOT COVERED on screen** — saved by `tests/unit/cartao-da-passagem.test.ts` |

### The three defects that the test on screen found, and the repair of each one

1. **The invitation to take over was born below the fold** (J30.3). Measured: button at **y=1008 in one
   720px window** — mounted, clickable by program and invisible to those who arrived.
   `ChatThread` decided "the opening has already ended" by the query page counter
   MESSAGES, and the card arrives after the first painting; in a conversation
   no messages (normal right after a pass) the guard "the user is reading the history"
   it took effect over someone who hadn't happened anything. Fixed in
   `components/inbox/ChatThread.tsx`; the ratchet is the measurement of the button against the window.
2. **The case queue was empty without saying why.** `GET /api/v1/ai/cases` (and the detail)
   they had `catch` NU: the 500 became `data === undefined` in the React Query and the screen showed
   "No open cases" — indistinguishable from "no cases" — with the server log muted.
   Whoever diagnosed had the right bank, the wrong screen and nothing in between. Now the cause
   is registered; the phrase for those reading the screen has not changed.
3. **The warning screen turned into a dead end at the first choke.** `useAvisoDeCaso` used
   `retry: false` (written reason: "403 does not change if repeated"), and with that ANY failure
   passenger changed the form to "Unable to open this screen now. Update the
   page", without automatic return. Measured with the bank saturated (504 and `canceling statement due
   to statement timeout`): happened in 2 of 3 openings. Now repeat what is temporary and
   never what is `4xx`. **Tight server is no lab exception** — it's the small VPS
   which runs bank, application and WhatsApp on the same disk.

A fourth find, a TOOL and not a product: `playwright.config.ts` calculated the door
before publishing `.env.e2e` in the process, then the process that climbs the server and the worker
that runs the browser resolved `E2E_PORT` to **different** values — server on a port,
`page.goto` in another, and `ERR_CONNECTION_REFUSED` with a healthy server on air. The IC never
stepped on it because the generator doesn't write `E2E_PORT`; those who set up a bench on their own door,
yes. Fixed by order: publish first, decide port later.


## Ad conversions — reprocessing

[P1] `tests/e2e/conversoes-reprocessamento.spec.ts`: administrator opens Conversions without optional credentials, sees what's missing, identifies the source of a pending sale and schedules reprocessing via the screen. The spec checks the exclusive event and captures a screenshot; integrates the IC. Testing does not prove acceptance/attribution by actual ad accounts.

### Step rules for Meta without direct connection (06/10/2026)

- [P1] `tests/e2e/conversoes-reprocessamento.spec.ts`: organization WITHOUT direct connection to Meta. With the "Send sales via conversation channel" switch turned off, the section "What each stage of the pipeline tells Meta" does not appear; On, it appears with the pipeline steps to edit. Evidence: `evidence/regras-meta-pelo-canal/01-regras-visiveis-sem-conexao-direta.png`. It does not prove sending to the provider (covered by `tests/unit/conversao-pelo-canal.test.ts`).

### Conversions Google: capture and qualification

- [P1] `tests/e2e/conversoes-reprocessamento.spec.ts`: save capture Google on the screen, reload configuration, open address with wbraid and check the created reference. Destination WhatsApp intercepted; does not send a message or prove external attribution.
- Components: `tests/unit/conversoes-formularios.test.tsx` covers step/action choice, blocking of the same purchase action and capture form.
- Database: `tests/invariants/conversoes-qualificacao-isolada.test.ts` covers identifiers, step isolation, snapshot, and event-based reprocessing.
- Real pilot still required: announcement → message → step → platform receipt and diagnostics.

- Website script: `tests/unit/script-do-site.test.ts` runs distributed JS, covers navigation, filters, locked storage, dynamic links, and deletion. `tests/e2e/conversoes-reprocessamento.spec.ts` installs the snippet copied from the screen on a test page, navigates without query and continues to the real capture, with WhatsApp intercepted.

## J33 — A service script collects data and the form shows `[P1]` (2026-09-24)

Port from #1130 (@vgamkt), PR 3 of 4. Spec: `tests/e2e/fluxo-de-atendimento.spec.ts` (job e2e, part 5).

| Case | Expected |
|---|---|
| J33.1 | The server owner turns on “Service Flows” in /admin/system and the key is saved in the installation |
| J33.2 | The manager creates the roadmap using AI › Service flows; the palette has ONLY Start, Question, Skill and End (measured in DOM) |
| J33.3 | Trigger word at the beginning, a CPF question and a list question; publish writes the trigger to the active version |
| J33.4 | Three messages via the WAHA webhook; the sheet shows the script «Completed» with CPF and model (box measured by `boundingBox` and computed style) |

**NOT covered by this spec:** the agent's turn runs with the worker and the real model — in CI there is neither, and the spec calls the same engine functions (`prepararRoteiroDoTurno`, `garantirPerguntaDoRoteiro`) with the validator returning `indefinido`. The question sent to the client by WhatsApp and read by the model validator are for the PR 4 test.

## Notices that ask for people — the stage that notifies the Central `[P1]` (2026-09-27)

Migration 0440. Spec: `tests/e2e/etapa-avisa-na-central.spec.ts` (job e2e, part 2). Organization, administrator, pipeline and business created by the service role in Supabase location; the movement of the card along the frame route with the user session; the `event_log` drain called by the cron route.

| Case | Expected |
|---|---|
| AV.1 | In Settings › Funnels, each step shows «Notify the team in Central when a deal comes in here», turned off |
| AV.2 | Turning on the key in a stage only records it: reloading the screen shows the same thing, and the neighboring stage remains turned off |
| AV.3 | The business that enters the marked stage opens in the Central «Business entered at «<etapa>»», without the customer's name |
| AV.4 | The business that enters a stage WITHOUT the brand does not open a notice |
| AV.5 | «Open business» leads to business within the pipeline (`/app/pipelines/<funil>?lead=<id>`) |

**NOT covered by this spec:** movement by the AI assistant (the same event `lead.stage_changed`, issued by `agent-stage-sync.ts`) and dragging the card with the mouse — both have their own spec and arrive at the same handler.

Evidence: `evidence/stage-notifies-notification-center/01-chave-ligada-na-etapa.png` (the key turned on in the step), `evidence/stage-notifies-notification-center/02-aviso-na-central.png` (the notice in the Central, without the customer's name) and `evidence/stage-notifies-notification-center/03-abrir-negocio.png` (the deal opened by the button).

### The sounds of warnings `[P1]` (2026-09-27)

Migration 0441. Spec: `tests/e2e/sons-dos-avisos.spec.ts` (job e2e, part 1). The sound is measured by swapping, before the page loads, `HTMLMediaElement.prototype.play` and `AudioContext.prototype.createOscillator` with versions that note the call — the decision to play, what sound and when are from the product.

| Case | Expected |
|---|---|
| AV.6 | The manager sees “Warning sounds” in Settings › Notifications, with “Step that warns” and “Needs a person” in the system sound |
| AV.7 | A text file with name `.mp3` is rejected ("The sound must be MP3, OGG or WAV.") and nothing changes in the database |
| AV.8 | A WAV comes in: the screen says «Custom sound», the path is `settings.sons_de_aviso` under the organization folder and the file is in the bucket `org-sounds` |
| AV.9 | «Use system» removes the key and deletes the file |
| AV.10 | The viewer sees the valid sound and the «Listen» button, but does not see «Change sound» or «Use system» |
| AV.11 | With the website open, the old warning does not play; the NEW pass touches the organization's file (signed URL); the step that warns NEW, no file, the product beep sounds |

**NOT covered by this spec:** the sound coming from a real speaker, and the browser that refuses audio before the person interacts (the hook drops to the beep and, if not, the warning remains visible).

Evidence: `evidence/sons-dos-avisos/01-som-personalizado.png` (the manager with the sound chosen for “Need a person”) and `evidence/sons-dos-avisos/02-visualizadora.png` (the viewer, without the change button).

### The push of notices on your cell phone `[P1]` (2026-09-27)

Migration 0442. **No screen spec, and it is stated:** what changes is what arrives on a cell phone with the CRM closed, and the CI does not have a device or browser push service. The rule (which warnings, text in the organization's language, without customer data, Central destination) is at `tests/unit/push-dos-avisos.test.ts`; the announcement of the warning on the bus, against Postgres, at `tests/invariants/aviso-da-central-no-barramento.test.ts`.

**NOT COVERED:** the notification appearing on a real cell phone (Android/iPhone), with the VAPID pair configured.

### Continued Conversions: Named Links (09/27/2026)

- [P1] Settings → Conversions → Trackable links: create, reload, edit/deactivate, copy link/script and verify installation.
- Unit: `tests/unit/links-rastreaveis.test.ts`, `tests/unit/links-rastreaveis-action.test.ts`, `tests/unit/script-do-site.test.ts` cover capture, fallback, tenant, MFA and compatibility.
- Bank: `tests/invariants/links-rastreaveis-isolados.test.ts` covers ACL and composite FK; local execution pending due to absence of Docker.
- Visual proof in cool environment and actual shipping to Google/Meta still pending; Units do not replace these acceptances.

## J34 — Find a message within the open conversation `[P1]` (2026-09-27)

Search through already loaded messages (#1795, extracted from #1793 by @gustavorodcruz96).
Spec: `tests/e2e/busca-na-conversa.spec.ts` (e2e job, part 3; own seed: one
channel and two conversations, B also contains the term for the "does not leak" not to go through
lack of anything to mark). Evidence: `evidence/busca-na-conversa/` (generated in the job;
CI only publishes artifact on failure). Measured in run 36309605444, part 3, head
`5ece7265f`: `✓ busca-na-conversa.spec.ts (8.8s)`, part `90 passed`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J34.1 | The magnifying glass doesn't make the stock bar break | `aria-expanded="false"`; rows of the bar with the magnifying glass = without it (1280px, `getBoundingClientRect`, children without box outside the account) | PASS — the magnifying glass does not add a row: 2 with it and 2 without it (counterfactual `display:none`); the bar was already breaking at 2 in this state (Archive goes down) |
| J34.2 | Clicking opens the field with focus | `searchbox` "Search loaded messages" focused | PASS |
| J34.3 | Term in 2 of 4 messages (one in capital letters) | counter "Results in loaded messages: 2"; the 2 bubbles with the ring in the COMPUTED `box-shadow` (`0 0 0 4px`, color ≠ background), one sent and one received; the other 2 without rings | PASS — ring `rgb(28, 26, 22) 0 0 0 4px` over received `rgb(245, 243, 238)` and sent `rgb(80, 109, 72)`; without ring on others |
| J34.4 | Esc closes | field, counter and marks disappear; the focus returns to the magnifying glass | PASS |
| J34.5 | Switch conversations through the list, without reloading | conversation B (which has the term) opens without a field, without a counter and without a mark; opening the search on it starts empty | PASS |

## J38 — Send and rate response: customer has the entire deadline `[P1]` (2026-09-26)

The builder's most natural flow: a message and then the step
"Sort response" with a wait time. The screen promises that the customer has
this deadline to respond; only after that does the flow continue with "No response".

**Origin finding (measured at `main` 610142d21):** the sorting shift ran
seconds after sending it, I didn't see a response and concluded `no_reply` alone — the
flow came out as "No response" without the deadline running. Fixed in
`lib/agent-engine/agent/followup-turn.ts`; the skeptical check of the repair
found three sister defects, fixed in the same branch:

1. **The outcome disappeared.** With the "unanswered" exit happening just due to lack
   won (engine tick), the event was `node_advanced` classless, and the
   condition "Outcome of previous step" (#527) read `null` — the same graph and the
   same lead went to `e_sim` at `main` and to `e_nao` after the 1st repair.
   Now forward writes `class: "no_reply"` and `ultimoDesfechoDe` reads it.
2. **The response disappeared when the agent responded first.** The candidate was "the
   last inbound after the last outbound from ANYONE". In an organization
   with an active agent, the agent responds immediately and the classification job exits immediately.
   next tick: no candidate, grace period starting over, exit with "No
   response" with the customer having responded. Now it’s the lead’s response to
   FLOW SENDING (the last outbound to `action_sent`), by position in the
   historical.
3. **The wait seemed to be stuck.** The dossier showed "Asked the agent to
   interpret the answer" and nothing else for up to the entire deadline. Now the turn
   waiting writes `classify_waiting`, read as "Waiting for response from
   client — if he doesn't respond by <hora>, the flow continues without a response"; and the
   Output due to deadline is read as "The customer did not respond within the deadline".

| # | Case | Expected | Result |
|---|------|----------|-----------|
| J38.1 | No response, the 1st job runs | the enrollment continues in the classification, at `waiting_reply`, for the entire term; job `done` in 1 attempt; a line "Waiting for customer response" in the dossier | PASS at `test:db` (`followup-classificar-espera-a-resposta.test.ts`, turnstile; `followup-classificar-ciclo-completo.test.ts`, case D) |
| J38.2 | The response arrives AFTER the empty job | reactivity (REAL line of `event_log`) wakes up the node, the tick queues the 2nd job without forcing clock, and it sorts by class | PASS no `test:db` (complete cycle, case A) |
| J38.3 | The lead responds and the AGENT responds before the job | the lead's response to sending the flow is classified; agent text does not go to model | PASS in `test:db` (case C) and in unit (`tests/unit/followup-classificar-sem-resposta.test.ts`) |
| J38.4 | The response arrives between submission and the 1st entry in the classify | the 1st job already ranks | PASS no `test:db` (case E) |
| J38.5 | No one responds until the deadline passes | the engine exits with "No response" without calling the model and records the outcome `no_reply` | PASS in `test:db` (case B; control 2 of sibling file) |
| J38.6 | "Outcome of previous step" condition after "No response" | `last_outcome = no_reply`; with the "don't want" class, the same condition goes to the other branch | PASS in `test:db` (complete cycle, `describe` of #527) and in unit (`followup-desfecho-do-passo-anterior.test.ts`) |
| J38.7 | The enrollment dossier by TELA | the two new lines appear in Portuguese | **PASS** on screen — the two green specs against `pnpm e2e:build` on a fresh bench with the CI seeds (26/09, `5 passed`; captures `evidence/followup-dossier/08-classificar-sem-resposta.png` and `e2e-artifacts/followup-8.3-035-dossie-esperando-resposta.png`): "Waiting for customer response" in journey (`followup-journey.spec.ts`, step 6 — `awaiting_reply` injected by seam `complete-turn`, dossier opened by queue) and the two sentences in `followup-dossie.spec.ts` (classify no response → grace period expired by cron). Until it runs, the test is the same `descreveEvento` that the screen calls, on the REAL bank line (case D/B), and `lib/followup/eventos-legiveis.test.ts` |
| J38.8 | Two submissions and two classification: no response to the 2nd offer | the 2nd sort waits — the response to the 1st offer is NOT sorted again; with an answer to the 2nd, it is read | PASS on `test:db` (`followup-classificar-le-o-envio-mais-recente.test.ts`); sabotaged `max` → `min` in `envioDoFluxoFechadoEm`, unanswered case fails (`e_nao`) |

Measured sabotages (each repair undone, the test turns red, restored with
`cp -p` and checked with `cmp`): without the class in the advance, B and the outcome fail
(`e_nao` instead of `e_sim`); `ultimoDesfechoDe` reading only `ai_classified`, the
outcome fails; the old candidate, C fails (and 3 cases in unit); the window by
time instead of position, the case of the same second fails; without the trace, D
disapprove; the node without requeuing on awakening, A and C fail.

**It is declared:** without sending the flow before classifying (classify
right after activation), the old rule applies — the inbound that no one
replied; if the flow message left the history window (`historyLimit`),
worth the time, in the second. An inbound without text wakes up the node, doesn't it?
classified, and the lack resumes from this awakening (previous behavior of the
engine, not changed here).

## J39 — The flow of silence waits before starting again for those who have already gone through it `[P1]` (2026-09-27)

Code context: in a flow of silence with `cancel_on_reply`, each response from the
customer would unsubscribe and the next scan would enroll him again,
first step, after the threshold (measured in a real installation: a new offer to
every "thank you"; two contacts in loop of ~95 reinscriptions). The cooldown of
scan does not handle this case: it counts the threshold from the end of the attempt, and the
The answer that ends the registration is the same one that begins the silence. The break
(`trigger_config.params.reentry_pause_minutes`, rule in
`lib/followup/pausa-de-reentrada.ts`) is only valid if the SCREEN records and preserves it — the
trigger form reassembles the `params` from the fields.

Spec: `tests/e2e/pausa-de-reentrada.spec.ts`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J39.1 | Enter 48 hours in the “Pause before restarting (hours)” field and save | the bank holds `reentry_pause_minutes: 2880`; the button says “48 h break” | **PASS screen** — Evidence: `evidence/triagem-16set-l12/pausa-01-campo-preenchido.png`, `evidence/triagem-16set-l12/pausa-02-rotulo-com-pausa.png` |
| J39.2 | Edit OTHER trigger field | the break survives | **PASS through the screen** |
| J39.3 | Reset pause | the key comes out of the trigger (behavior from before) | **PASS through the screen** |
| J39.4 | Those who completed a registration less than the pause ago / those who never passed / talk to the person in charge / without pause (just the cooldown) | jumps / enters / skips (save `handoff_policy='allow'`) / enters threshold again | **PASS (invariant)** — `tests/invariants/followup-silence-sweep.test.ts` |
| J39.5 | Ceiling of silence: 5 with a minimum of 10 is refused; 60 is recorded and the button shows «10–60 min»; in scanning, whoever has been silent for 20 minutes enters and is left out for 3 hours | screen + invariant | **PASS screen** — Evidence: `evidence/triagem-16set-l12/silencio-01-teto-de-60.png`; invariant in the same J39.4 file |
| J39.6 | Pause of 24 hours from the last sending (the option only appears with pause > 0) | the bank holds `reentry_pause_basis: "ultimo_envio"`; the button says “maximum 1× every 24 h”; turning off takes away the key; in the scan, whoever finished it 25 hours ago and wrote 20 minutes ago enters (by default, it stays on pause) | **PASS screen** — Evidence: `evidence/triagem-16set-l12/pausa-03-base-do-ultimo-envio.png`; invariant in the same J39.4 file |

## J40 — Location pin arrives with approximate street and city `[P1]` (2026-09-28)

Contexto: measured in a store, 10 of the month's 10 pins arrived with just coordinates —
the agent would read a link and ask for the city again. With the Geocoding API key
(AI Agent › Providers, card «Maps (Google)»; table
`map_provider_credentials`, migration 0504; rule at `lib/mapas/`), the pin wins
the approximate address on the body (what the agent reads) and on the PIN card
conversation. Names are in the organization's language (`organizations.locale`, at least
language registration).

Spec: `tests/e2e/mapas-em-provedores.spec.ts`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J40.1 | Admin pastes the key and saves | the bank keeps the ENCRYPTED key and the last 4; the screen shows «Saved key ···XXXX», clears the field, and the key does not appear in the HTML | **PASS screen** — Evidence: `evidence/triagem-16set-l12/mapas-01-chave-colada.png` |
| J40.2 | «Test» with key refused by Google | the screen explains the refusal (API not enabled × key refused are different messages), it never «Worked» | **PASS screen** — Evidence: `evidence/triagem-16set-l12/mapas-02-teste-explica-a-recusa.png` |
| J40.3 | Remove the key | the line leaves the bank and the card returns to «No key» | **PASS through the screen** |
| J40.4 | Pin received with key / without key / Google out | body with «… (approx.)» / body identical to the one before and no call to Google / body from before | **PASS (unit)** — `tests/unit/mapas-pino-com-endereco.test.ts` |
| J40.5 | The table is not served by PostgREST | `anon`/`authenticated` no privilege, `permission denied`, RLS on no policy | **PASS (invariant)** — `tests/invariants/credencial-de-mapas-e-server-side.test.ts` |
| J40.6 | What Google says × the address noted on 8 confirmed orders (28/09/2026, in a real installation) | municipality 8/8, region 8/8, locality 7/8 (in the rural area it became a village), street 3/5, neighborhood 1/8, interpolated number → the city is the MUNICIPALITY; neighborhood and number do not come out | **MEASURED in production** (outside this repository); rule in `tests/unit/mapas-pino-com-endereco.test.ts` |
| J40.7 | The pin with the approximate address, opened in the conversation by the team | the pin card shows «Street, City, State (approx.)», with the entire text in `title` (the card cuts with …) and tapping opens the COORDINATES on the map | **PASS screen** — Evidence: `evidence/triagem-16set-l12/mapas-03-pino-na-conversa.png` |
| J40.8 | The intermediated channel event arrives WITHOUT `metadata.location` (the case of 09/24/2026; measured 09/29/2026: the API search gave a timeout within the request) | the message enters with the marker, without any call to the provider within the webhook request, and requests a new search (`message.location_retry_requested`); 5 s later — before the agent's shift —, and every 2 min up to 15, search the API and write type `location` + link (+ approximate address with key); never demotes a pin that already has coordinates; gives up without becoming an incident | **PASS (unit)** — `tests/unit/pino-reintento.test.ts`, `tests/unit/channel-ingest-zernio.test.ts` |
| J40.9 | The brokered channel event brings `metadata.location` (measured 10/27/2026: 50 of 50 pins in 30 days; 29 of 129 pin deliveries had exceeded the provider's 5s while the fetch was being done on the request) | records type `location`, link and name/address directly from the webhook, without asking the provider; only the approximate address of Google (with key) runs in the request | **PASS (unit)** — `tests/unit/channel-webhook-zernio.test.ts`, `tests/unit/channel-ingest-zernio.test.ts`, `tests/unit/mapas-pino-com-endereco.test.ts` |

### External data — what the assistant can see

| Priority | Case | Proof |
|---|---|---|
| [P0] | New connection is born with nothing released and the panel leads the person to choose | `tests/e2e/integracao-dados-fontes-liberadas.spec.ts` steps 2 and 3 (simulated catalog on the network; the real catalog against PostgreSQL is for testing on the VPS) |
| [P0] | Mark, describe and save; the list persists | same spec, steps 3 and 4 |
| [P1] | Customer column locked; "everything" mode with strong warning | same spec, steps 3 and 5 |
| [P1] | Those who only read see the list and do not edit | same spec, step 6 |
| [P2] | Font that disappeared from the bank, catalog down | component test only (`PainelDeFontes.test.tsx` 6 and 9) |

## J42 — Tenant management by platform admin `[P1]` (2026-09-29, cut from 2026-10-05)

Correct a member's login email, edit registration and delete a tenant via
`/admin/tenants/<id>` screen — PR #1967 (@Draven9), cropped: the suspension is that of
`main` (J37/`suspensao-administrativa.spec.ts`) and left this journey. Spec:
`tests/e2e/admin-gestao-de-tenants.spec.ts` (e2e job, part 5; creates your own tenant
and the login itself and gets rid of them), in installation without configured email sending.

**Measurement status: the cases below have NOT yet run in cropped form.** The spec has been
rewritten without running locally (owner's request: machine without memory for `next build` +
`next start`); the first measurement is that of job `e2e` of this PR. Versioned photos
`evidence/admin-tenant-management/01-ativo.png`,
`evidence/admin-tenant-management/02-email-corrigido.png`,
`evidence/admin-tenant-management/04-dados-editados.png`,
`evidence/admin-tenant-management/06-confirmacao-da-exclusao.png` and
`evidence/admin-tenant-management/07-lista-depois.png` are from the 29/09 version of the PR
(renamed for the new number) and are re-recorded in the first round; those of the Central
and refusal due to collection only exist after it. The deletion transaction has proof
itself in `tests/invariants/gestao-de-tenants.test.ts` and
`tests/invariants/exclusao-recusa-cobranca.test.ts`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J42.1 | Active Tenant | header with name; the list member's login email; without "Delete tenant", with the instruction "suspend it first" | to measure (CI) |
| J42.2 | Correct the access email | the list shows the new; login with NOVO enters `/app`; the OLD is refused; the exchange continues without configured email sending | to measure (CI) |
| J42.3 | The company finds out | the tenant Central (`/app/ai/inbox`), seen by the member, shows ONE notice with the person's name, without any `@`, and the "Open team" button | to measure (CI) |
| J42.4 | Edit data | the new name appears in the header and is engraved on the database | to measure (CI) |
| J42.5 | Suspended due to charges | without "Delete tenant", with explanation; `POST …/delete` → `409 exclusao_com_cobranca_pendente`; the organization remains at the bank | to measure (CI) |
| J42.6 | Administrative suspension due to the screen, and deleted | button stuck with wrong identifier; with the correct option, the organization disappears from the bank, the tombstone `organization.deleted` remains and the login that only belonged to it is removed | to measure (CI) |

Not proven by the screen: the external shutdown of exclusion (WhatsApp, voice, store), which
now only happens after commit — the test tenant has no channel connected; the order
is measured per unit in `lib/tenants/exclusao.test.ts`. Email to the old address,
which does not go out without configured shipping: measured per unit on the route. The notice in EVERY company in
that the login has active access (not just the path) and the 404 for revoked link — with the
"Change email" button stuck for those with the "Access revoked" badge: measured by
unit on the route (`…/members/[userId]/email/route.test.ts`). Deletion stopped after
of the commit (response lost, process restarted) and resumed for the second attempt
starting from the tombstone, with the 500 that does not say "nothing was erased": measured per unit in
`lib/tenants/exclusao.test.ts` and `…/delete/route.test.ts`, and the tombstone inventory in
`tests/invariants/gestao-de-tenants.test.ts`.

## J60 — The message that came out by model says which one and shows the options `[P1]` (2026-11-03)

Contexto: with the 24-hour window closed, only the approved model will be released. The conversation
showed the body like any text - whoever read it didn't know it had come out
model or which buttons the customer received, and his response (“I want to change
something») was left loose. The sending starts to record the button texts, read from the
mirror of the definition, at `messages.metadata.template_buttons`
(`app/api/v1/messages/_handler.ts`, `lib/messaging/botoes-do-modelo.ts`), and the
message route now returns `template_name`/`template_language`.

Spec: `tests/e2e/inbox-mensagem-por-modelo.spec.ts`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J60.1 | Open a conversation with a template message and a text message | the model bubble has the stamp «Model of WhatsApp · <nome>» and the list «Options sent to customer» with the buttons in order; the text one, neither; the options fit in the balloon (`boundingBox`) | **Spec written, not run locally** — proof on the screen remains with the CI (`SPECS_PARTE_7`); the capture comes out in `evidence/inbox-mensagem-por-modelo/` |
| J60.2 | Send model with buttons / mirrorless / plain text with forged buttons at `metadata` | records the definition buttons, in the order / does not record anything and sends / does not record anything (the input `metadata` does not speak for the buttons) | **PASS (unit)** — `tests/unit/messages-handler-canal-intermediado.test.ts` |
| J60.3 | Template message sent before this version (no engraved buttons) | just the seal, no list | **PASS (unit)** — `components/inbox/MessageBubble.test.tsx` |

## J50 — Resend a failed message `[P0]` (2026-10-21)

Contexto: ADR-0006, phase F2 ("Answer by cell phone"), PR C. Before, the bubble that
failed, it only showed “Failed”, with the reason being a Tooltip that the finger does not open, and
there was a way to send it again without retyping (and risking sending it twice). Now the bubble
says the reason in a sentence on the screen and, when the rule allows it, offers “Try again”.
Why P0: the attendant on the cell phone, with one hand, has no other way out; and send in
Doubling down on the customer is the worst mistake the screen can induce.

Single rule in `lib/messaging/reenvio.ts` (read by route and bubble): `seguro`
when nothing came out, `confirmar` when it could have come out (the unknown falls here),
`nenhum` in flight, already departing, AI/automation, or when resending does not resolve the issue. The route
`POST /api/v1/messages/{id}/retry` resends on the SAME line, blocked by
`updated_at` read (two taps = one send), and audit `message.retried`.

Spec: `tests/e2e/reenvio-pelo-celular.spec.ts` (part 5), 390x844 with touch, login
`agent`. Evidence: `evidence/reenvio-pelo-celular-20261021/` (recorded by the CI).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J50.1 `[P0]` | The bubble that failed says why | failure caused by sending the composer to a deactivated channel; «This number is deactivated. Reactivate in Connections to send.» in plain view, without channel code or address; «Try again» ≥ 44×44 and within 390px; the options arrow takes the finger 10px beyond the drawing | to measure (CI) + UNIT `MessageBubble.test` |
| J50.2 `[P0]` | Trying again changes the SAME bubble | channel reactivated at `STARTING`; the touch takes the bubble to «Not sent — no connection» (never «Waiting for connection»: no one resends the attendant's message alone), without «Failed», with the button still there; bubble count does not change; as nothing came out, the bubble is before the message that the client sent after the failure (only the accepted sending goes to the end of the thread) | to measure (CI) + UNIT `mensagem-retry-rota` |
| J50.3 | It may have arrived: requests confirmation | `sending` set by hand with 10 min, `failed/send_timeout` recorded by cron `recover-stuck-messages`; the touch opens the warning «Check the customer's WhatsApp...» inside the screen; «Cancel» keeps «Failed»; “Send again” resends | to measure (CI) + UNIT |
| J50.4 | Message from the failed AI | reason in sight, no button (the AI engine has people trying again) | to measure (CI) + UNIT `reenvio.test` |
| J50.5 | Two rings at the same time | the lock at `updated_at` only allows one to pass (409 `reenvio_em_curso` in the other) | UNIT `mensagem-retry-rota` |
| J50.6 | Refusal before shipping (contact blocked, personal) | the line returns to the read state and the error appears on the screen | UNIT `mensagem-retry-rota` |
| J50.7 | Same text after network error | the composer reuses the idempotence key for up to 2 minutes after the error; the server returns the receipt instead of sending it again. Later, or with the first one still in flight, the same text is a new message | UNIT `use-send-message-idempotencia` |

**Loopback (live system):** failing again returns the bubble to «Failed» with the
new motif; each attempt is in audit (`message.retried`, with the status, the
previous code and time and whether there was confirmation).

**NOT COVERED, declared:** that the channel actually delivers the forwarding (the CI does not have
WhatsApp; the path ends in «Not sent — no connection»); touch a iPhone and a
Real Android; resending media via the screen (covered only by rule and route).

## Integrated Corrections Conference — 10/26/2026

[Batch record #3462](lote-3462-2026-10-26.md): eight contributions proven in a
compiled application, with fresh database, browser, Storage, Realtime, authorization and
Real signed webhook. The registry delimits each PASS, authorship and external services
that were not measured; captures and traces contain only synthetic data.

## Top controls — accessible name `[P1]` (2026-10-26, PR #3409)

The person's language selector and menu include their visible texts (PT/ES and
initials) in the accessible name, without changing the appearance. Ax 4.14 found the absence
in rule `label-content-name-mismatch`, in both cases of `rbac-roles.spec.ts`:
admin with MFA in API Tokens/billing and attendant in Inbox/Funis.

**PASS through the screen:** the same two cases, without excluding the Ax rule, in bank
fresh from `baseline.sql` with `ON_ERROR_STOP=1`, `bootstrap-owner.ts`, bills
synthetic and production build, on candidate `bfca6673f` on base `bb7b6cb33`.
Captures from both cases and traces were inspected; local evidence in
`.superpowers/evidence/pr3409-01a178b3/`. The unitary
`tests/unit/controles-do-topo-nome-acessivel.test.tsx` covers names in PT/ES and
initials with full name, a name and fallback by email: 8 red ones before,
8 greens later. **Not measured:** voice recognition on a real device and the
entire stream in Spanish (Spanish coverage here is from the component).


## Optional email cadences (PR1738/decision75B) `[P1]`

Estado: **PASS through the screen and real SMTP** (round r7, head `2d44615877`, vps-test, `baseline.sql` fresh bank, production build, Mailpit) in everything the table marks like this. The unsubscribe and the 375 px cosmetic item changed after this round, and are **PENDING to be redone on the screen** in the PR head.

| Gesture | Required result | Evidence |
|---|---|---|
| Clone/apply baseline without installing | None of the three cadence tables exist; menu/routes/worker no effect | **PASS** r7: 0 tables, API 404, worker ineffective, menu 0; invariant `cadencias-provisionadora` |
| Owner installs in /admin/modules; company admin calls | Protected tables and port in the menu; another company remains closed | **PASS** r7 |
| Manager creates and activates sequence; registers business without screening authorization | Real email in test transport, unsubscribe link and no pixels | **PASS** r7 |
| Register another contact with authorization | Pixel adds only with linked consent and company; event appears in activity | **PASS** r7 |
| Pause/shut down with queue expired | No new submissions; preserved data | **PASS** r7 |
| Recipient completed sequence and clicks unsubscribe with disconnected company | Persistent suppression; re-enrollment refused; idempotent repetition | **PASS** r7 via the old GET; **PENDING** redo with the confirm button |
| Email filter opens the link (GET and HEAD, without session) | Registration remains active; the page only asks for confirmation | r7 failed: they both stopped the registration, with no turning back. Fix with `route.test.ts`; **PENDING** redo on screen |
| Email provider makes one-click POST, without cookies | Email has `List-Unsubscribe` and `List-Unsubscribe-Post`; POST unsubscribes | `lib/email/cabecalhos-do-envio.test.ts` and `worker-envio.test.ts`; **PENDING** check the headers in Mailpit |
| Opens the builder at 375 px | Name of the active cadence without cutting; insert step button with 44x44 | r7 measured 51 px wide and 24x24; **PENDING** measure again |
| Exports and anonymizes the holder | Exported registrations/events; queue closed; revoked pixel; preserved neighbor | **PASS** r7: real collector and cascade; invariant LGPD |
| Transport accepted but progress fails | Queue does not resend; registration shows uncertain result for review | **PASS** r7 |
| Company B opens Company A's screen and API | Nothing of A appears; 404 or empty list | **PASS** r7 |

## Service and follow-ups — integration #3475 (2026-10-26)

**Measured on real synthetic bench:** production build `20f335eae` /
`cyznjcUkNaQa9Fn5H6iU4`, Supabase own with baseline install/update
`ON_ERROR_STOP=1`, GoTrue and Realtime. [Report and limits](../../evidence/customer-service-followups-3475/README.md).
The six scenarios passed in directed rounds, without claiming the entire suite:

| Case | Observed result |
| --- | --- |
| Cancel dormant/collecting in dossier | PASS: queue → dossier → immediate status/timeline, bank/event, reload and tick without waking up; viewer403 and another org404 |
| Stop dormant via Inbox | PASS: button before, registration cancelled/without clock, reload loaded without Stopping and with Start selector |
| Send via integration on behalf of attendant | PASS: transport and real five-minute break; pure token does not pause, no scope403, automatic return to the screen after the deadline |
| Automation and Prospecting Subscription | PASS: real producers, controlled HTTP provider, exact signature in the receiver WAHA, persisted message and body in the Inbox |
| Notice filter/anchor | PASS in the INSERT/Realtime clipping, toast, authenticated route and Web Push job decision: word refused/accepted, media without text and agent already engaged |
| ACK out of order and recovery | PASS: UI → receiver; HMAC webhook, read does not regress by 2/1/-1; failed does not recover by1, recovers by2/3; indicator/reload and tenant isolation |
| Invisible bubble in real shift | Guard PASS: HMAC webhook → post-input → drain/claim/border/handler; U+200E refused with corpo_vazio observed in the provider's HTTP and non-dry-run canonical trace, without outbound/HTTP WAHA. Readable control completed with signature and bubble |

**Limits:** the invisible attempt ends due to the provider's intentional HTTP400
after refusal, to limit the evidence; does not measure autonomous rewriting. The sandbox
intercepts the tool before this custody and was not accepted as evidence. In the four
warning controls the complete dispatch of the AI by the post-entry/handler was not measured;
the anchor is persisted synthetic history. Push/FCM delivery was not measured
(envelope not received), nor external model/WhatsApp. PG15 was used on the bench
Supabase; the PG17 invariants are from the IC.

**Bench findings:** preflight confused candidate's reserved UUID with submission;
Prospecting requires a published admin, tool and pipeline; INSERT before JOIN
Realtime lost toast; absence of button during reload, still empty, does not prove
state. The runner has been corrected and old attempts/captures have been kept
with these limits. The original manager was not promoted, the product guards
were not changed and the unique features were removed at the end.


## Operation preferences and texts — rescue #3402/#3405/#3458

Estado: the first real CI run found four journey failures
new ones. Fixtures and loader have been fixed; the new execution is still
pending. Directed testing and collection of Playwright are not proof of UX. Contracts, consumers
shared, synthetic transport and limits on
[antigos-core-3402-3405-3458.md](antigos-core-3402-3405-3458.md).

| Origin | Journey prepared | Evidence to collect |
| --- | --- | --- |
| #3402 | Number and Unread by Organization, Reload, A/B/A, Removed, and Locked Storage | `inbox-busca-e-filtros-dizem-a-verdade.spec.ts`; PNG at `evidence/antigos-core-3402/` |
| #3405 | Quick response created by screen and text received via HTTP; campaign prepares reservation and name in real snapshot | `qa-l12-inbox.spec.ts` and `campanha-com-modelo-aprovado.spec.ts`; PNG at `evidence/antigos-core-3405/` |
| #3458 | Handler/tool pair with synthetic LLM response, real SQL and the card after generic, concrete, preservation and null | `qa-l12-funil.spec.ts`; PNG at `evidence/antigos-core-3458/` |

## Lot of access, document and service corrections (2026-10-26)

**Prepared; NOT RUN this batch in the browser nor Postgres local.**
The existing specs in CI use synthetic users, real apps and banks. The IC
publishes new evidence to `evidence/lote-bugfixes-01a178b3/` only if the party
pass. This document does not state that catches already exist.

| Journey | Instrument prepared |
|---|---|
| Draft preserved, delete reconnects, `/` replaces and resource with image opens preview without sending | `inbox-responder-citando.spec.ts`, actual upload to Storage and message count |
| CPF invalid after blur, fix and create; empty optional; PT organization checks NIF instead of CPF | `contato-salva-email.spec.ts`, real clicks and form POST |
| Two CNPJs entered invalidly do not create companies, people or contacts with the same name | `importar-leads-planilha.spec.ts`, real multipart API, batch/rows and reread tables |
| In Only yours, open free conversation takes over; repeat opening and two 409 claims do not repeat audit, event or activity | `inbox-responder-citando.spec.ts`, real agent session and four bank counts |
| SQL exception only for own claim with CAS, transfer refused, two tenants and two competing claims with one winner | `assumir-conversa-livre-claim-cas.test.ts`, invariant Postgres, without changing the previous transfer fence |
| New account by invitation, switch registration/login without losing token, confirm in Mailpit and only join the invited team | `invite-lifecycle.spec.ts`, account missing before, confirmation token_hash, tampered signature does not fill email, single agent link and invitation accepted; up to four catches |

#3475's previous records remain above with their head effectively
measured. Don't try this batch. Campaign offers are a new feature of
#3503 and remain outside this integration; there is no LLM receiver or proof of MCP
in this cut. There was no build, typecheck, DB, Docker or local browser execution.
Approval continues to depend on mandatory checks and inspection of
artifacts produced at the head of the batch.


## Name and label of the document received — adaptation #3511 (2026-10-26)

**Real proof confirmed in head `20e366d6f`.** A
[part 6 of the IC of 2026-10-27](https://github.com/melgarafael/DeskcommCRM/actions/runs/40449568814/job/122009511765)
passed the 87 cases, including the document in 11.4s, about the merge checkout
`28912fdea8ad75e5114f48ba073c2c56428dfa7f`. The E2E aggregator and the seven parties
passed. Further composition with `main@f44736e7b` keeps the code and case
of the document byte by byte; your own checks still need to confirm the set.

The case of `atender-pelo-celular.spec.ts` uses real bank and Storage, the agent account
and the synthetic talk of the spec. XLSX/PDF with accented names are saved by
native ringtone, with `suggestedFilename` and full bytes checked. The route of
preview is reread without asking for download. A third unnamed message uses object
real of generic extension `.bin` and shows `Documento XLSX` by MIME; the measurement
physics confirmed 124px visible for 124px text. Unitarians keep the
pathless discriminant controls; E2E needs the object to assemble the bubble.
No routes, responses or Storage were voiced in this case.

The three PNGs and the two JSONs in `evidence/documento-3511-01a178b3/` were
collected from the artifact and inspected. Each download measures an area of 44×44px,
four free points in the download and four in the menu, center in the viewport
390×844, contained card and page without horizontal overflow. The ringing concluded and
the chain observed was route302 → Storage200. Long arbitrary names keep
truncation and full title. Physical captures and receipts are preserved
before cleaning synthetic resources.

The CI already runs the spec in part 6; the distribution has not changed. Trace/video are
worker options and are turned off in this file so as not to file URLs
signed; the old captures and assertions remain, but their failures do not
will have trace/video. No download was measured in the window before persistence
from the worker, PDF viewer or external application. This head's UX PASS does not
replaces the five mandatory checks: the old verify failed the
clock, whose central repair enters the composition of the main, without repeating the old round.
## Delegated management of organizations by agency `[P1]`

Spec: `tests/e2e/agencias-organizacoes.spec.ts`. With module `agencias` turned off (the default, doc 321), the company panel does not show the agency card and `/api/v1/agencia/clientes` responds 404; the test turns on the module and only then does the platform enable the agency and define the quota; the direct administrator creates a customer using the selector at the top, enters the customer's CRM and returns. Disabling the platform invalidates the already opened session. The global API remains banned and the audit identifies the real person. Local test carried out and environmental limits registered at [organizations-agencies](../specs/organizacoes-agencias.md); Spec execution in the fresh official environment still pending.

## Transcription by OpenRouter service — adaptation #3408 (2026-10-27)

**Real proof confirmed in head `081d4b2a`.** A
[part 6 of the IC of 2026-10-27](https://github.com/melgarafael/DeskcommCRM/actions/runs/40451116611/job/122021774747)
passed 87 cases; the STT case itself concluded in 6.0s, on the checkout of
merge `988212603648ff7f5bacc2a045e66302927aa1d1`. PNG and physical receipt were
downloaded and inspected. This test is distinct from global E2E, which failed
in part 1 in the legacy hotfix proof step. The new candidate makes up the
repair of this bench and the catalog by normal #3544 merge; your checks
themselves still need to confirm the set.

The `atender-pelo-celular.spec.ts` case uses its own synthetic tenant,
credential encrypted by canonical helper and valid OGG/Opus generated by ffmpeg
from part 6. Input processor, persisted events, persistence handlers
and derivation, bank and Storage are real. Origin HTTP servers only
of the media and the supplier are synthetic, local and explicit. The transport
continues passing through the canonical egress; fetch global has not been replaced.

JSON confirmed equal bytes in Storage, multipart with file/model/language,
text and state `ready`, and reported cost of 0.0508 cents persisted. There was
a positive call and a rejected redirection control, with zero
requests to destination refused. Old converter control refused OGG
before HTTP. The PNG shows a manager reading the model ad on the panel and
the reason for the choice; does not measure credential editing. The receipt only contains
indicators and measures, without key or URL. Own resources have been cleaned up.

Units cover 25 MB only from this supplier, absence/invalidity of cost
and terminal state write error/rejection. The global ceiling remains 50 MiB.
The worker's current custody and terminal treatment were preserved; the repair
from the bench does not change the STT product already proven in this head.

**Limits:** does not measure acceptance, quality or latency of public OpenRouter,
WhatsApp peering, HTTP/HMAC webhook, scheduler or agent shift. Handlers
are called on the events of the message itself, without draining the global queue.
There was no paid provider or local runtime/DB/browser. Collection and units not
count as completion of this journey. Acceptance of the set depends on the five
mandatory checks and inspection of new artifacts.
## The holder's package in the manual path — redeem #3543

**PREPARED, not run against app/Storage/browser this round.** The case
independent of `suspensao-administrativa.spec.ts` prepares two own requests
with the real worker, without email, and measures two downloads, bytes/hash, JWT72h,
HTTP isolation, legacy without JSON and missing file. Approval is fixture; no
measure SMTP, PAdES with real key or wait for the deadline to expire. Capture and receipt
will only be written to `evidence/lgpd-pacote-manual/` after assertions and cleaning.

The route remains admin+, but its viewer403 is not proof of an admin-only ACL on
Storage. The policy observed in SQL is broader; auditing this direct access
is separate. Contract, instruments and limits:
[pacote-lgpd-manual.md](pacote-lgpd-manual.md).

## Quick responses with combined content — adaptation #3538

**Prepared for CI; without local browser or database execution.** The source of
@webtecnica (`48895c6f`) is preserved in the composition. Destination: **core**, as
registration, editing and use of quick responses belong to common service.

`respostas-rapidas-conteudos.spec.ts`, in the canonical CI, prepares an organization and a
new manager session, register the seven combinations on the screen and use the buttons on the
Inbox with preview and confirmation. App, authentication, PostgREST, Storage, pipeline
sending and bytes are real; only supplier shipping uses a receiver
Explicitly synthetic local HTTP. Does not measure pairing, audio conversion
nor delivery to public WhatsApp.

The same case prepares audio replacement on the ceiling5, image removal,
refusal that keeps the previous file, pending removal/undo/cancel,
conflict editing and file isolation controls. Directed tests
route, form and SDK also cover lost confirmation: retain the
object is preferable to leaving a reference without bytes. A creation whose upload
failed may remain empty and recoverable in the list; the dialogue closes and guides
to check it before repeating. The use of empty content remains rejected.

All new screen flows send the expected snapshot and consume the list
fresh. Legacy non-snapshot client compatibility only covers the
window between reading and writing the route; direct writing permitted by RLS does not
gains global guarantee of competition. No new monotonic review, schema,
RLS, bucket or configuration. The loopback uses the visible error, the list
reloaded and the existing edition; confirmed mutations continue in the audit
templates. Legacy subtitle rule after partial send failure is out
of this clipping.

PNG and sanitized receipt are written to `evidence/respostas-rapidas-3538/`
and attached by file to the result Playwright, including on failure. The receipt
comes before cleaning and receives its result at the end; failure of evidence too
fails after attempting to clean. Trace and video are only turned off
in this spec to not archive signed URLs. Cleaning is limited to UUIDs
synthetics of this execution. Collecting `--list` is not proof of UX; the acceptance
depends on the candidate's CI and inspection of the catches produced.

## J59 — Notify the team via the official number, with an approved model `[P1]` (2026-11-03)

Those who only have the official stable number were unable to notify the team: outside the 24-hour window they
it only sends an approved model, and the Notice screen on WhatsApp (AI Agent › Track Agent) only offered a free text number —
the case notice was condemned (`canal_nao_aceita_aviso_livre`) and the action "Message to the team"
jumped at every shot. Since 9094 the configuration saves the approved model
(`config_aviso_de_caso.modelo_id`), with ONE variable in the body, and the warning text enters it in a
line only. Single rule in `lib/escalacao/modelo-do-aviso.ts`. Spec:
`tests/e2e/aviso-pelo-numero-oficial.spec.ts` (no network: test is refused before provider).

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J59.1 | Official number with an approved one-variable model | appears in the selector marked “approved model only”; the screen asks for the model, already chosen when it is the only one, with a preview of the text and a warning that each message is charged; the two-variable one is not offered | spec writing; **not executed in this delivery** (without Docker on the bench) — keep the `e2e` of the CI, part 7 |
| J59.2 | Save | the bank keeps the model of THIS connection; reload shows the same model | ditto |
| J59.3 | Send test notice | passes the channel barrier: the remaining refusal is that of the bench's public address, not «only sends approved messages» | ditto |
| J59.4 | The model returns for review on the platform | lock «Choose the approved model that carries the warning», switch stuck; the saved connection remains in the selector and says it has no model; at 390px without side scrolling | ditto |
| J59.5 | Template from another organization or from another number | the composite FK refuses that of another organization; the RPC refuses both (`aviso_de_caso_modelo_invalido`); the unconnected line on the official account only serves her number | `tests/invariants/aviso-por-modelo-aprovado.test.ts` (test:db) |
| J59.6 | Case notice and "Message to the team" via official number | they come out INSIDE the model, checked upon shipping; no model that fits, the same reason as before | **PASS (unit)** — `tests/unit/aviso-de-caso-decide.test.ts`, `tests/unit/aviso-por-modelo-acao-equipe.test.ts` |

Not proven: actual delivery to the cell phone via a real official number (needs a template
approved by the platform); the ANSWER/ASK command by that number, which continues outside the
scope; and proposal, scheduling and transition to human notices, which share the connection
of the case notice and continue to require free text.

## Cold Call: calling a list of leads one at a time (2026-11-03)

- `[P1]` Queue and call session opened on the screen, with the API simulated by Playwright: `evidence/cold-call/fila-desktop.png`, `evidence/cold-call/sessao-desktop.png` and `evidence/cold-call/sessao-celular.png`. The script variables are filled in with the lead, caller and organization, without side scrolling at 1920 px or on cell phones.
- **Not measured:** `baseline.sql` fresh bank and real call via voice channel.

## J66 — The new company is born with the AI model chosen by the server owner `[P1]` (2026-11-03)

In an installation that hosts several companies, every new company was born without choosing a model by
function and with the product standard, and the server owner copied the AI configuration from a
reference company at hand, function by function. Since 9096, Optional Features › "AI
new companies" chooses an active company as a template
(`platform_settings.molde_de_ia_org_id`), and the trigger `fn_molde_de_ia_na_org_nova` copies the
Copyable functions with null `credential_id` — single rule in `lib/ai/molde-de-ia.ts`. Spec:
`tests/e2e/molde-de-ia-empresas-novas.spec.ts`.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J66.1 | No mold (the default) | the screen says that every new company starts with the product standard; the company was born without functions | **not measured by screen locally** — CI `e2e` part 7; bank: `tests/invariants/molde-de-ia-empresas-novas.test.ts` (CI `invariants`) |
| J66.2 | Choose the mold | the screen shows how many functions and which models will be copied, the default and what is left out; reload shows saved choice | **not measured by screen locally** — CI `e2e` part 7 |
| J66.3 | Create the company in Companies › New | the form notifies which company the AI comes from; the page of the new exhibition "AI copied from the mold" | **not measured by screen locally** — CI `e2e` part 7 |
| J66.4 | AI Agent › New Enterprise Providers | the functions copied with the mold model; the one with its own address did not come and inherits the template pattern | **not measured by screen locally** — CI `e2e` part 7 |
| J66.5 | Signature, Jev, Google, DeepSeek, own address; mold excluded; creation RPC; other organizations | none of this is copied; mold credential never goes together; deleted template resets the column and creating company does not fail; the PRC also copies; no other organization changes | **CI `invariants`** — `tests/invariants/molde-de-ia-empresas-novas.test.ts` |
| J66.6 | The list of providers that the screen promises = the one that the bank copies | `PROVEDORES_DO_MOLDE` = providers with installation key = trigger literals | **PASS (unit)** — `tests/unit/molde-de-ia.test.ts` |

Not proven: that the first AI call from the new company leaves with the installation key (the
panel shows model and origin, does not make paid calls).

## J68 — Product capability, linked by company `[P1]` (2026-11-06)

Clipping from #3472 (commit `44cac90dd`, from @adsinside, published by @igornewmedia). The report of
proof of the fork is context: its captures show the field `cor`, which main does not have, and therefore
don't come in here. The company is the one calling, at `/app/settings/tenant`, Catalog card.

| # | Case | Expectation | Result |
|---|------|-------------|-----------|
| J68.1 | Key off, the default | no field when creating and editing, no value in the list; POST and PATCH capacity gives 422 | **PASS (unit)** — `tests/unit/catalogo-edicao-do-produto.test.tsx`, `app/api/v1/products/route.test.ts`, `app/api/v1/products/[id]/route.test.ts`. Screen: **NOT MEASURED** |
| J68.2 | Call card Catalog | writes `settings.catalogo.capacidade`, audits it, and the concurrent writing becomes 409 | **PASS (unit)** — `app/api/v1/settings/catalogo/route.test.ts`. Screen: **NOT MEASURED** |
| J68.3 | Connected: create, edit, clear, view in list | the field comes after Category and the list shows the value | Screen: **NOT MEASURED** |
| J68.4 | Spreadsheet | off, the column goes to unused columns; on, reads the column, 61 characters refuse the line with the reason and without the column does not delete | **PASS (unit)** — `tests/unit/capacidade-do-produto.test.ts`. Screen: **NOT MEASURED** |
| J68.5 | Agent Search | On, «iphone 256gb» finds the product whose name does not repeat the capacity and eliminates the 512GB one; disconnected, does not score or return | **PASS (unit)** — `tests/unit/capacidade-do-produto.test.ts` |
| J68.6 | Power off again | the value disappears from the screen and remains in the bank | Screen: **NOT MEASURED** |
| J68.7 | Edit only the price of a product with stock | quantity, stock control and `ativo` do not change | **PASS (unit)** — `app/api/v1/products/[id]/route.test.ts`. Screen: **NOT MEASURED** |

## Organization email — account and domain (#3443 + #3464)

**Status:** spec `conta-resend-da-organizacao.spec.ts` green on CI at `d531c6ebe` (10/27,
53.2 s, part 2); test on the screen in a clean installation on the vps-test **green** in the head
`8e8871611` (08/11, 41 of 42 marks; what remains is observation: Disconnecting comes out in a
click, without confirmation — maintainer's decision). O
receiver receives real requests from the SDK with artificial credentials and recipients; this
does not prove delivery by Resend or arrival in the inbox.

| Journey | Accept | Status |
|---|---|---|
| Admin finds Settings › Branding › How your emails go out | connects an account with a valid From and domain enabled on Resend; key does not return after recharging | spec in CI; action/unitary SDK |
| Send-Only Key, Pending Domain, Send Disabled, or Network Failure | named cause; no writing or secret in payload/log | unitary; spec on CI |
| Missing account versus unreadable account | absence maintains transportation from the facility; cipher/query failing refusal, without sending from the other account | unitary; invariants and spec in CI |
| Two organizations with different accounts | automation delivers the key and From of your organization to the receiver; invitation/LGPD follow on the platform | Real SDK→HTTP for two accounts; spec on CI |
| Check domain with Reply-To from another domain | uses From account and official records; browser fields do not choose tenant/domain | unitary; spec on CI |
| Custom Return-Path/CNAME, null MX, divergent SPF and timeout | consult official names; shows divergence/unavailability separately from Resend status; without delivery guarantee seal | unitary; spec on CI |
| Disconnect via screen | removes only the active organization account and restores installation transport | unitary action; spec on CI |

Sources: `lib/email/resend-da-organizacao*.test.ts`, `lib/email/dominio-de-envio*.test.ts`,
`tests/unit/conferir-dominio-de-envio.test.ts` and
`tests/unit/conectar-conta-resend-da-organizacao.test.ts`. Evidence of rescue
remain associated with the checkout and head in operational receipts; no PASS
unit is counted as UX capture.

## Campaign offers on service — redemption #3503 (measured on 2026-11-07)

The final section of `prospeccao-auditoria-do-site.spec.ts` maintains the previous case of
score/KPI/ordination and its ceiling of 120s. Own fixtures cover three offers with
valid agent, site-only and two automations without site, by the reloaded configuration and
via the real modal, in production build on the new baseline database. The whole case
it took 14.1s. The new phrase fits in the modal at 1280px and 375px.

The inbound helper and direct tool use the same conversation and the same raw text. Model and
controlled channel measure chaining; do not prove template semantics, answer
persisted in Inbox or delivery. A/B invariant uses real SQL and measures filters
explicit, without claiming RLS/PostgREST by adapter postgres. The real model side
is NAO_ALCANCAVEL: no session reads provider key.

Entrada: `prospecting_campaigns.config.ofertas`; consumers: inbound context,
`crm_get_prospecting_site_audit` and strategy in the Prospecting modal. The consultation
appears in the agent's tool log; read failure keeps the result
explicit unavailability. Loop: compare persisted offers, direct tool
and observed response, blocking acceptance when they disagree. Map: `prospeccao-nativa`.
[Test record](ofertas-da-campanha.md). CNPJ already gone
delivered in 1.93.0 and does not integrate this new capability; offer credit: @paulolimajr77.

## Consultations MCP in Testing and assisted — redemption #3564 (2026-10-27)

Preserved source: `8088f3a65e3e3cece8d7427487ec4725f9aa23e8`, by @Denispds.
An external query chosen as readable by the administrator and declared
`readOnlyHint` by the server was rejected as an unknown tool in the preview.
The assembler now marks the final object, and politics recognizes this identity;
inbound wrappers preserve the object until this decision. Writings, copies and
conflicting names remain subject to existing safeguards.

**PASS of inprocess composition, without proof of HTTP or UX route.** The workbench
reserved applied the canonical baseline at PG17 in INSTALL and UPDATE modes with
`ON_ERROR_STOP`, templates for one/two applications and new bank per file. They rotated
only `pg-como-supabase.test.ts` and `mcp-previa-composta.test.ts`, a worker:
33/33 before causal controls (20.178s of process) and 33/33 after restoring
the hashes (20,036s). In the final GREEN, the 12 new cases totaled 12,496s;
the adapter's 21 controls totaled 0.556s. The entire DB suite was not executed.
The cutout unit and its two neighbors passed 34/34 before the bench.

| Measured path | Result observed in the final code |
|---|---|
| Testing and assisted drafting | real engine → real pick/wrappers/policy, same marked reference → real SDK and HTTP socket → candidate with received text |
| Missing/False Hint or Writing Choice | impediment before calling the tool on the server |
| Deliberate copying and clashing native name | copy without authority by the brand; native implementation preserved; no remote calls |
| No choice/option, divergent identity and contact from another organization | discovery/execution refused in corresponding points |
| Supplier refusal | observed call, no successful query candidate |
| Instrument | cipher bytes compared, actual load/decryption, read token revoked, actual audit, and client operational state preserved |

The sabotages had real RED, with the original predictions preserved:
removing the mark gave 5 fails/7 passes instead of 4/8 as refusal control
also stopped reaching the socket. Replace the brand conference with
`!catalog` gave 7 fails/5 passes: beyond rating controls, the mutant
broad released `send_message` without the preview treatment and reached the veto
`preview_operational_job_forbidden`. No assumptions were changed to correct the
count; the hashes were restored before the new separate GREEN.

The existing PG adapter was maintained. Only the new test translates `api_tokens.scopes`
to JSONB and saves bytea in wire format in a separate pool; the engine pool,
the token and crypto remain real. Model Provider and Supplier MCP
are explicit synthetics; the transport exception is in the existing joint of the
test for your own ephemeral socket. Productive AntiSSRF remains intact.
PostgREST, Auth, RLS, HTTP routes, interface, ERP or model were not measured
public. The five checks for the new remote head remain mandatory and pending
until his own execution; this registry is not a green global E2E.

The return uses existing consumers: `mcp.tool_called` in the audit and
Impediments in the preview result help the operator to review choices in
External server capabilities and configuration. The next run rereads this
configuration; there is no new subsystem, screen, route or write authorization.

## J-midia — Photos and PDFs received: order and Download (2026-11-09)

Report from an office via Meta's official API: Photo 1-2-3 and PDF 1-2-3 appeared 3-2-1, and the
photo was not downloadable anywhere. Spec: `tests/e2e/inbox-baixar-midia-e-ordem.spec.ts`
(part 6), 1366×900; evidence at `evidence/inbox-media-download-and-order/`.

| Case | What proves | How |
|---|---|---|
| Order in the same second `[P0]` | 3 photos and 3 PDFs with the same `sent_at` and ids drawn in reverse are in the order of arrival | E2E (order read from DOM) + invariant `messages-list-paginacao` (burst and page flip) |
| Download photo | thumbnail, enlarged photo and «Download» menu trigger download with `foto-AAAA-MM-DD-HHhMM-<id>.png` and the same bytes | E2E (Download Event) |
| Download the PDF through the menu | «Download» in the menu saves with the original name | E2E (Download Event) |

Test captures: `evidence/inbox-media-download-and-order/01-ordem-das-fotos.png`,
`evidence/inbox-media-download-and-order/02-ordem-dos-pdfs.png`,
`evidence/inbox-media-download-and-order/03-miniatura-com-baixar.png`,
`evidence/inbox-media-download-and-order/04-foto-ampliada-com-baixar.png`,
`evidence/inbox-media-download-and-order/05-menu-da-foto-com-baixar.png`,
`evidence/inbox-media-download-and-order/06-menu-do-pdf-com-baixar.png`.
