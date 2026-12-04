# QA screening round visual of 06/09/2026

Screenshot of PRs **#597** (@JowaniOrantes), **#599** (@rafaelcesardev),
**#600** (@JowaniOrantes) and recoveries **#595/#596** (@maugarciasa), all
**merged together into an integration branch** and exercised at once — which
no CI does, because each PR is tested alone.

## The environment

The CI, not an approximation: Supabase local **pg17**, `supabase start` **without the
migration chain**, `supabase/baseline.sql` applied with `ON_ERROR_STOP=1`
(the same file as the kit's `install.sh` applies), Realtime restarted after the
baseline, `pnpm e2e:env` + `pnpm e2e:build` and `next start` in production.

The `e2e-build.sh` control confirmed, in the output, that the browser bundle points
to `127.0.0.1:54321` — without it, "the test passed" could mean "the client
spoke to the production database."

## What each file proves

| file | what proves |
|---|---|
| `597-resumo-da-importacao.png` | Spreadsheet import works again. On `main` on 06/09 she returned `422 "Escolha o funil e a etapa de destino."` and **zero leads**, in three consecutive releases — `ImportarLeads.tsx` is the only caller on the route and never sends `stage_id`. |
| `597-importou-em-funil-mal-ordenado.png` | The blocker that the screening measured: in a pipeline in which the **win** stage was dragged to the first column, the entire spreadsheet was born as a deal already closed (the `fn_crm_lead_close_on_stage` trigger overwrites the handler's `status: "open"`). |
| `597-card-na-coluna-aberta.png` | The same lead, after repair, on the board — in the first **open** stage. |
| `599-canal-existente-segue-aberto.png` | #599's most expensive promise: a channel that already existed (metadata without `ai_gate`) **does not wake up mute** after the update. The stamp on the card says "AI open to the public." If you woke up mute, every existing installation would lose automatic answering at `update.sh`. |
| `599-em-modo-de-teste-com-um-numero.png` | Test mode turned on by the screen, with the count on the card. It was **looking at this screen** that "1 authorized test **numbers**" appeared — agreement that no test takes, fixed in the same PR. |
| `599-confirmacao-de-liberacao.png` | Opening to the public requires explicit confirmation, and the test list is preserved for a future round. |

## Discrimination — the part that stops this from being theater

Spec `tests/e2e/triagem-set06-etapa-ganha.spec.ts` was **sabotaged** with a
prediction written before running: *remove `.eq("is_won", false).eq("is_lost",
false)` of the route fails 1 case, in "fell in the GAIN stage"; the spec of
contribuidor (funil bem ordenado) segue verde.*

Observed, after rebuilding the image with sabotage applied:

```
✓  importar-leads-planilha.spec.ts       (funil bem ordenado — verde, como previsto)
✘  triagem-set06-etapa-ganha.spec.ts     Error: caiu na etapa de GANHO — o conserto não está valendo
1 failed / 1 passed
```

Source restored then (`git diff --numstat` empty).

## What visual QA found and no gate would find

1. **"1 authorized test numbers"** — agreement on the channel card, on the
most common case while the operator configures. And the case of **zero** showed
a "0" instead of saying that the AI doesn't respond to anyone there.
2. **The regression of #607.** Run `system-update.spec.ts` on the integration
failed the case *"when the update fails, the screen names the right version"*:
   the rule recovered from @maugarciasa ("the last writer wins") fixed the
rollback of eight days and **broke** the rollback that had just occurred, because
two the host reports after the run. What separates is the **version** reported, not
the clock. The 7 cases of `system-update` turned green after refinement.

## Final heat score

```
11 specs · 11 verdes
i18n-espanhol-na-tela · importar-leads-planilha · triagem-set06-etapa-ganha
triagem-set06-pre-go-live · system-update (7 casos)
```

## One trap, measured twice

The specs run **in parallel**, and a fixture with a name that exists in the dictionary
contaminates the neighbor: a step called `"Novo"` appears at `/app/metrics` and does the
guardian of Spanish accuse "text in Portuguese not translated". QA fixture uses
name with a single suffix and **no word that is in the dictionary**.
