# Screen proof — WhatsApp Templates (Phase 3a, Task 5)

Journey at `tests/journeys/templates-screen.spec.ts`, 3 cases, real login with TOTP,
production build on 3007. **3 passed in 15.4s.**

Re-rodar:
`E2E_PORT=3007 CANAIS_EVIDENCE_DIR=evidence/channels/phase3a/screen pnpm exec playwright test --config tests/journeys/playwright.config.ts templates-screen`

| Step | Evidence | What proves |
|---|---|---|
| 1 | [settings hub](evidence/channels/phase3a/screen/01-hub-settings.png) | The WhatsApp** **Templates card exists in the settings hub — the screen is reachable by clicking, not just by decorated URL. |
| 2 | [the screen](evidence/channels/phase3a/screen/02-tela-templates.png) | The screen opens with the WABA mirror and the template count. |
| 3 | [derived parameters](evidence/channels/phase3a/screen/03-parametros-derivados.png) | **The central case.** The body appears once with all the `{{n}}` highlighted in the place where they live; the media header appears as a parameter **even without `{{n}}` none**; and the carousel shows `card 1 › cabeçalho` / `card 2 › cabeçalho`. It is the derivative, visible contract. |
| 4 | [sync executed](evidence/channels/phase3a/screen/04-sync-executado.png) | The **Sync with Meta** button did what it promises: `POST` 200 against the real Graph API and toast with the counts. |

## Two defects that only appeared BY LOOKING

All 3 cases passed before these repairs — both survived `toContainText`.

1. **`Recusado: NONE` in an APPROVED template.** The line was recorded by the webhook
before normalization fix. The fix prevents new writing and does not clean
the old ones; an updated clone would load the same garbage. It started to normalize
also in **reading** (`app/api/v1/channels/templates/route.ts`).
2. **The preview repeated the entire body for each parameter** — each line highlighted the
yours and left the neighbor raw (`Ola (1), seu atendimento {{2}}…` followed by
`Ola {{1}}, seu atendimento (2)…`). Correct and illegible. Now the text comes out
only once, with everyone marked.

Visual QA doctrine is not about automating the click. It's about someone needing to see it.
