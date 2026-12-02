# Follow-up barred does not talk to customer — Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a follow-up text blocked by the value and negotiation lock only does not go out (without warning to the customer, without passing on the conversation) when the customer has no message waiting for a response, and every blocked send records the lock, the section that triggered it and the text.

**Architecture:** the ruler is `inboundsNaoRespondidos` (already exists) within the agent's turn; the commercial lock starts to return the portion that matched; line `send_vetoed` (already exists) receives text and excerpt; automation `send_ai_message` rewrites once instead of passing to the team; a new reason code gives the card the right phrase.

**Tech Stack:** Next.js 16, TypeScript estrito, Postgres (Supabase), vitest (`pnpm test:unit`, `pnpm test:db`).

**Spec:** `docs/specs/34-spec-followup-barrado-nao-fala-com-o-cliente.md` (measurements B1–B10, code C1–C22, decisions D1–D4). Read the spec before each task.

## Global Constraints

- Base: new branch from `origin/main` (`95f3103d1` or newer), name `fix/followup-barrado-nao-fala-com-o-cliente`.
- **No tests run on this machine** (Paulo's rule): no vitest, `pnpm test:*` or Docker. Every "check" step is: commit, push to the fork branch, read the CI job (`verify` for unit, `invariants` for `tests/invariants`). Location only `pnpm typecheck` and `pnpm lint`.
- Sabotage is mandatory in every test task: revert only the repair line, predict how many cases fall, push, check in the CI, restore. Record "N reds of M, as expected" in the body of the PR.
- The trace of the chain (`before_send_traces.trace`, `detail` of the gates, log) continues **without body and without section** (C7). Text and excerpt go **only** on line `send_vetoed` of `crm_lead_activities`.
- Every query with service role filters `organization_id`. None `console.log`.
- Schema = migration (number by `pnpm checar:colisao-de-migration`) + line `-- manifest:` + baseline + nothing in `MANIFEST.md`.
- Fragment `.changes/followup-barrado-nao-fala-com-o-cliente.md` with `impacto: capacidade_nova` (the line "I didn't send" becomes the excerpt) and `secao: corrigido`. Never write a section in `CHANGELOG.md`.
- Frases fixas (copiar literal):
  - `F_COMERCIAL` = `Não enviei: a mensagem tocava em valores ou negociação, que são só com a equipe`
  - snippet suffix = ` (o texto tinha "<trecho>")`
  - `F_COM_EQUIPE` = `Não enviei: a conversa está com a equipe`
  - agent error, 1st veto without pending = `Este texto não foi enviado porque toca em valores ou negociação, que são só com a equipe. Reescreva sem esse assunto, ou termine sem enviar. O cliente não está esperando resposta: não passe a conversa para a equipe.`
  - agent error, 2nd veto without pending = `O texto foi barrado de novo por tocar em valores ou negociação. Termine o turno sem enviar mensagem.`
  - new reason phrase = `A trava de valores e negociação barrou a resposta`

## Review Focus

1. **Gust: customer responds while the follow-up runs.** `inboundsPendentes` is read at the beginning of the shift; If the message arrived later, the shift treats it as "no pending" and does not notify you. Expected: acceptable (the response turn for this message comes right behind). Test: Task 3, case (e) — new message recorded after opening does not change the outcome of the follow-up turn, and no warning is output.
2. **Customer message with media only (empty body).** `inboundsNaoRespondidos` ignores empty body, so photo without caption counts as "no pending". Expected: unanswered photo **is** pending for this ruler. Test: Task 3, case (f) — inbound with `body = ''` and media after the last exit → warn and pass, like (c).
3. **Lock off.** With the layer off none of this can trigger: the text with price comes out. Test: Task 3, control case (layer off → text exits, no line `send_vetoed`).
4. **Excerpt with personal or long data.** The excerpt is cut from the standard text and limited to 40 characters. Test: Task 1, `trechoComercialNaSaida` never returns more than 40 characters.
5. **Old automation run with `commercial_requires_human_sem_passagem`.** The screen still has to translate runs recorded before the change. Test: Task 4, the key remains in `ActivityTab.tsx`'s dictionary.

---

### Task 1: The commercial lock returns the section that triggered it

**Files:**
- Modify: `lib/escalacao/assunto-comercial.ts:15-68`
- Test: `tests/unit/trecho-comercial-na-saida.test.ts` (new)

**Interfaces:**
- Produces: `trechoComercialNaSaida(texto: string): string | null` (exported). `contemAssuntoComercialNaSaida(texto)` continues with the same signature and becomes `trechoComercialNaSaida(texto) !== null`. `contemAssuntoComercialRestrito` does not change behavior.

- [ ] **Step 1: Write the test that fails**

```ts
import { describe, expect, it } from "vitest";
import { contemAssuntoComercialNaSaida, trechoComercialNaSaida } from "@/lib/escalacao/assunto-comercial";

describe("trechoComercialNaSaida", () => {
  it.each([
    ["Pode ficar tranquilo, é sem custo nenhum", "custo"],
    ["Sai por R$ 99 no plano", "r$ 99"],
    ["Dá para pagar em 3x no cartão", "pagar"],
    ["Parcelamos em 3x", "parcelamos"],
    ["Tudo grátis no primeiro mês", "gratis"],
  ])("%s → %s", (texto, trecho) => {
    expect(trechoComercialNaSaida(texto)).toBe(trecho);
  });
  it("texto sem assunto comercial → null", () => {
    expect(trechoComercialNaSaida("Bom dia! Conseguiu ver o diagnóstico do seu site?")).toBeNull();
  });
  it("nunca passa de 40 caracteres", () => {
    expect((trechoComercialNaSaida("r$ " + "9".repeat(80)) ?? "").length).toBeLessThanOrEqual(40);
  });
  it("concorda com contemAssuntoComercialNaSaida", () => {
    for (const t of ["sem custo", "oi tudo bem", "valor", "15.10 às 14.30"]) {
      expect(trechoComercialNaSaida(t) !== null).toBe(contemAssuntoComercialNaSaida(t));
    }
  });
});
```

- [ ] **Step 2: Local typecheck fails** — `pnpm typecheck` → error "has no exported member 'trechoComercialNaSaida'".

- [ ] **Step 3: Implementar**

Transform the `||` of `contemAssuntoComercialRestrito` into a list `PRECO_NA_ENTRADA: readonly RegExp[]` (same regex, same order); `contemAssuntoComercialRestrito` = `PRECO_NA_ENTRADA.some(...)` over the normalized text. `trechoComercialNaSaida` goes through `[...PRECO_NA_ENTRADA, ...PRECO_SO_NA_SAIDA]` in order and, the first time it matches, returns the normalized text from the beginning of the match until the end of the word where the match ends (`\S*` on the right), with `trim()` and cut at 40 characters. The cases in Step 1 fix the order: if any case fails in order, the order of the regex is that of `main`, and the expected case is the one that changes (note in the PR).

- [ ] **Step 4: Commit, push, verify** — CI job `verify`: the new green file and no more red tests.

- [ ] **Step 5: Sabotage** — make `trechoComercialNaSaida` return the wedding without extending to the end of the word → predicted: 1 red (`r$ 99` becomes `r$ 9`). Restore.

```bash
git add lib/escalacao/assunto-comercial.ts tests/unit/trecho-comercial-na-saida.test.ts
git commit -m "feat(trava-comercial): a trava diz qual trecho do texto a acionou"
```

---

### Task 2: The "I didn't send" line says lock, excerpt and save the text

**Files:**
- Modify: `lib/leads/veto-activity.ts` (`VetoActivityInput`, `emitVetoActivity`, `vetoReason`)
- Modify: `lib/agent-engine/guardrails/before-send.ts:1866-1880` (called `emitVetoActivity` in the veto branch)
- Test: `tests/unit/veto-activity-motivo.test.ts` (new); `tests/invariants/veto-grava-texto-e-trecho.test.ts` (new, template `tests/invariants/restricao-comercial-no-send-template.test.ts`); `tests/invariants/lgpd-cascata-alcanca-a-passagem.test.ts` (add case)

**Interfaces:**
- Consumes: `trechoComercialNaSaida` (Task 1).
- Produces: `VetoActivityInput` wins `textoBarrado?: string` and `trecho?: string | null`; `vetoReason(gate: string, code: string, trecho?: string | null): string`; `payload` of line = `{ gate, code, texto_barrado?, trecho? }` (missing keys when value did not come).

- [ ] **Step 1: Unit test of the reason**

```ts
expect(vetoReason("commercial_restriction", "commercial_requires_human", "sem custo"))
  .toBe('Não enviei: a mensagem tocava em valores ou negociação, que são só com a equipe (o texto tinha "sem custo")');
expect(vetoReason("commercial_restriction", "commercial_requires_human", null))
  .toBe("Não enviei: a mensagem tocava em valores ou negociação, que são só com a equipe");
expect(vetoReason("stop", "atendimento_com_humano")).toBe("Não enviei: a conversa está com a equipe");
expect(vetoReason("stop", "opted_out")).toBe("Não enviei: o contato pediu para parar de receber mensagens");
```

(Check the actual opt-out code in `stopGate` and use the right literal in the latter case.)

- [ ] **Step 2: Invariant Test** `veto-grava-texto-e-trecho.test.ts` — org with business layer on, contact with business open, `runBeforeSend` with body `"Fica sem custo nenhum"`:
  - line `crm_lead_activities` `type = 'send_vetoed'` with `payload->>'texto_barrado' = 'Fica sem custo nenhum'`, `payload->>'trecho' = 'custo'`, `reason` = `F_COMERCIAL` + suffix;
  - `before_send_traces.trace::text` **does not** contain `custo` nor the body (C7);
  - two more cases with `"Sai por R$ 99"` (section `r$ 99`) and `"Parcelamos em 3x"`.

- [ ] **Step 3: If LGPD** in `lgpd-cascata-alcanca-a-passagem.test.ts` — after anonymizing the contact, the line `send_vetoed` has empty `payload` and `reason` (C19 already does it; the test holds).

- [ ] **Step 4: Implement** — `vetoReason` with branch `commercial_restriction` and branch `stop` + `code === 'atendimento_com_humano'` before the gate map. In `before-send.ts`, in the veto branch, pass `textoBarrado: ctx.body` and `trecho: veto.gate === 'commercial_restriction' ? trechoComercialNaSaida(ctx.body) : null`. Nothing changes in `persistTrace` nor in the `detail` of the gate.

- [ ] **Step 5: Commit, push, verificar** — jobs `verify` e `invariants` verdes.

- [ ] **Step 6: Sabotage** — do not pass `trecho` in `before-send.ts` → predicted: the 3 cases from Step 2 are red. Removing `payload` from the cascade of LGPD in a local copy of the test is not valid; sabotage by commenting `texto_barrado` in the payload → Step 2 red. Restore.

```bash
git add lib/leads/veto-activity.ts lib/agent-engine/guardrails/before-send.ts tests/unit/veto-activity-motivo.test.ts tests/invariants/veto-grava-texto-e-trecho.test.ts tests/invariants/lgpd-cascata-alcanca-a-passagem.test.ts
git commit -m "feat(veto): a linha Não enviei diz a trava, o trecho e guarda o texto barrado"
```

---

### Task 3: In turn, commercial veto without pending message just doesn't send

**Files:**
- Modify: `lib/agent-engine/agent/inbound-turn.ts` — `passarComercialParaEquipe` (`:3271`), branches of `send_message` (`:4409`) and `send_template` (`:5013`), `request_human_handoff` (close to `:5405`) and `open_human_case` (close to `:5592`)
- Test: `tests/invariants/restricao-comercial-no-followup.test.ts` (new, harness from `restricao-comercial-no-send-template.test.ts`)

**Interfaces:**
- Consumes: `inboundsPendentes` (already calculated at `:3308` from `inboundsNaoRespondidos`).
- Produces: nothing exported. Local status of the shift: `vetosComerciaisSemPendencia: number` and the error code `handoff_bloqueado_apos_veto_comercial` returned by both tools.

- [ ] **Step 1: Test that fails** — all `followup_turn`, layer on, fake model calling `send_message` with `"Fica sem custo nenhum"`:
  - (a) contact without any incoming message → 0 new messages in `messages`, 0 items `handoff` in Central, `contacts.force_human = false`, flow step `skipped`, error returned to the model = the 1st veto sentence;
  - (b) customer message already answered (output after it) → equal to (a);
  - (c) unanswered customer message → ticket notice goes out and `force_human = true` (like today);
  - (d) equal to (a), and the model then calls `open_human_case` and `request_human_handoff` → both return `handoff_bloqueado_apos_veto_comercial`, no open case, no warning, `force_human = false`;
  - (e) same as (a), with a customer message recorded after the opening of the shift → no warning this shift;
  - (f) customer message with media only (`body = ''`) no response → equal to (c);
  - (g) model tries 3 times with price → 2nd returns the phrase from the 2nd veto, the 3rd does not call the chain (only 2 lines `send_vetoed`);
  - controle: camada desligada → o texto sai.
  - The existing `inbound_turn` test (C12) does not change.

- [ ] **Step 2: Implementar**
  - Pending = `inboundsPendentes.length > 0` **or** there is media inbound after the last output (case f). If `inboundsNaoRespondidos` is the source of the problem in (f), create `temMensagemDoClienteSemResposta(messages): boolean` next to it in `inbound-turn.ts` and use it only here (do not change `inboundsNaoRespondidos`, which feeds opt-out and urgency).
  - Pending: `passarComercialParaEquipe` like today.
  - No pending: increments `vetosComerciaisSemPendencia` and returns `{ ok: false, error: { code, message } }` with the phrase of the 1st or 2nd veto. With the counter already at 2, `send_message`/`send_template` with a body that `contemAssuntoComercialNaSaida` returns the 2nd veto sentence without calling the chain.
  - With `vetosComerciaisSemPendencia > 0`, `open_human_case` and `request_human_handoff` return `{ ok: false, error: { code: 'handoff_bloqueado_apos_veto_comercial', message: 'O cliente não está esperando resposta e o texto foi barrado por valores ou negociação: não passe a conversa. Termine sem enviar.' } }` before any effect.
  - The flow step is `skipped` alone (C15: no line accepted in `send_ledger`). Do not touch `followup-turn.ts`.

- [ ] **Step 3: Commit, push, verify** — job `invariants`: new green file, `restricao-comercial-no-send-template.test.ts` green.

- [ ] **Step 4: Sabotage** — (1) change the condition to "always pending" → predicted red: a, b, d, e, g (5); c, f and control green. (2) "never pending" → red: c, f and the `inbound_turn` test. (3) remove the lock from both tools → red: d. Restore.

```bash
git add lib/agent-engine/agent/inbound-turn.ts tests/invariants/restricao-comercial-no-followup.test.ts
git commit -m "fix(follow-up): texto barrado pela trava comercial sem cliente esperando só não sai"
```

---

### Task 4: Automation `send_ai_message` barred rewrites once and does not pass to team

**Files:**
- Modify: `lib/automation/actions/send-ai-message.ts:150-265`
- Modify: `lib/agent-engine/agent/abordagem-de-formulario.ts` (`AbordagemDeFormularioInput`, message construction starting at `:234`)
- Modify: `app/app/webhooks/_components/ActivityTab.tsx:203-210`
- Modify: `docs/specs/atendimento-comercial.md:15`
- Test: `lib/automation/actions/send-ai-message-restricao-comercial.test.ts`

**Interfaces:**
- Consumes: `trechoComercialNaSaida` (Task 1).
- Produces: `AbordagemDeFormularioInput.tentativaBarrada?: { texto: string; trecho: string | null }` — when present, a line appears in the prompt: `A primeira versão não pôde ser enviada porque tocava em valores ou negociação (trecho: "<trecho>"). Escreva de novo sem falar de valores, preço, custo, condições ou gratuidade.`

- [ ] **Step 1: Test that fails** (in the existing file, fake generator):
  - 1st slash, 2nd clear → 2nd is sent, `triggerHandoff` is not called, `detail.veto_anterior = { texto_barrado, trecho }`, `detail.texto_gerado` = 2nd;
  - the two strikes → nothing sent, `status: 'skipped'`, `detail.reason = 'commercial_requires_human'`, `detail.textos_barrados` with the 2, `detail.trecho` of the 2nd, generator called exactly 2 times, `triggerHandoff` not called;
  - `ActivityTab`: the key `commercial_requires_human_sem_passagem` remains in the dictionary (old executions) and the phrase `commercial_requires_human` no longer says that the conversation has passed to the team.

- [ ] **Step 2: Implement** — remove the `triggerHandoff` call from this branch; generate again with `tentativaBarrada`; new phrase from `commercial_requires_human` in `ActivityTab.tsx`: `Esta empresa deixou valores e negociação só com a equipe, e a mensagem escrita pela IA falava disso nas duas tentativas: nada foi enviado, e a conversa continua com a IA. O trecho barrado aparece no detalhe desta execução.` Update `docs/specs/atendimento-comercial.md:15` to say that the automation rewrites once and does not pass the conversation.

- [ ] **Step 3: Commit, push, verificar** — job `verify` verde.

- [ ] **Step 4: Sabotage** — (1) return `triggerHandoff` → predicted: 2 reds (both sending cases). (2) take out the 2nd generation → red: the "1st barred, 2nd clean" case. Restore.

```bash
git add lib/automation/actions/send-ai-message.ts lib/agent-engine/agent/abordagem-de-formulario.ts app/app/webhooks/_components/ActivityTab.tsx docs/specs/atendimento-comercial.md lib/automation/actions/send-ai-message-restricao-comercial.test.ts
git commit -m "fix(automacao): mensagem da IA barrada por valores reescreve uma vez e não passa à equipe"
```

---

### Task 5: The ticket card says it was the commercial lock

**Files:**
- Create: `supabase/migrations/<timestamp>_<NNNN>_motivo_restricao_comercial_na_passagem.sql`
- Modify: `supabase/baseline.sql` — the **single** block of `passagens_de_atendimento_motivo_codigo_check` (`:30436-30440`) receives the value, plus a comment at the end of the file along the lines of `verificacao_manual` (`:76671`)
- Modify: `lib/escalacao/passagem.ts:83-145` (`MOTIVOS_DA_PASSAGEM`, `FRASE_DO_MOTIVO`)
- Modify: `lib/ai/handoff/orchestrator.ts:56` (`HandoffReason`) and the map `MOTIVO_DA_PASSAGEM`
- Modify: `lib/agent-engine/agent/inbound-turn.ts` — `passarComercialParaEquipe` (`:3276-3282`) e `escalarComercialAntesDoModelo` (`:2455-2466`)
- Modify: `lib/i18n/traducoes/en.json`, `tr.json`, `zh-CN.json` (the key of the new phrase, where today there is that of `low_confidence`)
- Test: `tests/invariants/vocabulario-banco-x-typescript.test.ts`, `tests/unit/passagem-motivo-em-portugues.test.ts` (already covered; check that they take the new value)

**Interfaces:**
- Produces: `MotivoDaPassagem` includes `"restricao_comercial"`; `FRASE_DO_MOTIVO.restricao_comercial = "A trava de valores e negociação barrou a resposta"`.

- [ ] **Step 1: Migration number** — `pnpm checar:colisao-de-migration` and use the free number it indicates. Header: `-- manifest: motivo restricao_comercial na passagem — o cartão dizia "não teve confiança" quando quem barrou foi a trava de valores (Spec 34)`. Body: `do $$` block that drops and recreates `passagens_de_atendimento_motivo_codigo_check` with the entire list + `restricao_comercial` (idempotent, without BEGIN/COMMIT).
- [ ] **Step 2: Baseline** — add `'restricao_comercial'` to the single block (do not create a second block: `tests/unit/baseline-constraint-reconstruida.test.ts` fails).
- [ ] **Step 3: TypeScript** — the code at `MOTIVOS_DA_PASSAGEM`, `FRASE_DO_MOTIVO`, `HandoffReason` and the map; exchange `motivoCodigo: 'low_confidence'` and `reason: 'low_confidence'` for the two shift positions (the third, automation, left in Task 4). Key in the 3 translations.
- [ ] **Step 4: Commit, push, verify** — `verify` and `invariants` green; `vocabulario-banco-x-typescript` compares the new CHECK with the list.
- [ ] **Step 5: Sabotage** — remove `restricao_comercial` from the baseline → predicted: `vocabulario-banco-x-typescript` red. Restore.

```bash
git add supabase/migrations/*_motivo_restricao_comercial_na_passagem.sql supabase/baseline.sql lib/escalacao/passagem.ts lib/ai/handoff/orchestrator.ts lib/agent-engine/agent/inbound-turn.ts lib/i18n/traducoes/
git commit -m "feat(passagem): o cartão diz que foi a trava de valores, não falta de confiança"
```

---

### Task 6: Screen proof, fragment and internal PR

**Files:**
- Create: `.changes/followup-barrado-nao-fala-com-o-cliente.md`
- Create: `evidence/followup-barrado/` (prints)
- Modify: `docs/testing/user-journey-map.md` (journey line)

- [ ] **Step 1: Fragment** — `impacto: capacidade_nova`, `secao: corrigido`, title: `Follow-up barrado pela trava de valores não avisa o cliente nem pausa a conversa`. Paragraph for the operator: what stops happening and where to see the blocked section (Analysis › Activities).
- [ ] **Step 2: Screen test** — fresh bank from `baseline.sql` + `bootstrap-owner`, optional envs missing: follow-up flow whose step requests a text with "no charge", lock on, contact unanswered. Expected: no new messages in the conversation, nothing in Central, automatic not paused, line "I didn't send: … (the text had a "cost")" in Analysis › Activities. Prints at `evidence/followup-barrado/`. If the screen environment does not exist, declare in the PR "screen proof remains with the maintainer".
- [ ] **Step 3: Pre-flight** — `bash .agents/skills/deskcomm-contribuir/scripts/pre-voo.sh`; resolve what he points out.
- [ ] **Step 4: Internal PR in the fork** — body with: what changes for whoever uses it, the sabotages ("N reds of M, the expected") of each task, and the block "What I DIDN'T measure". Only after the fork CI turned green, the PR to Rafael, signed "— Paulo Lima Jr".

```bash
git add .changes/followup-barrado-nao-fala-com-o-cliente.md evidence/followup-barrado docs/testing/user-journey-map.md
git commit -m "docs: prova de tela e fragmento do follow-up barrado"
```

---

## Outside this plan

- Slice 4 of the spec (Test tab simulating follow-up): new feature, own plan.
- P1 (contact with no open deal) and P2 (`clinical_claim`, `case_promise`): remain as they are until the maintainer responds.
