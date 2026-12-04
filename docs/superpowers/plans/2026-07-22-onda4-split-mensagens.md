# Wave 4 — Configurable Message Split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The agent can respond in several short messages (bubbles), one at a time, instead of a text — configurable per agent, with the existing anti-ban pacing spacing each bubble.

**Architecture:** Two mechanisms. (1) **Instruction to the model**: when `split_messages` is on, the opening gets a block instructing it to respond in short messages (the model calls `send_message` several times — each call is already a paced bubble). (2) **Deterministic Splitter (guarantee)**: in the `send` callback of `send_message`, the `finalBody` (after the guardrails) is broken into bubbles ≤ `split_max_chars` per paragraph→sentence→word; each bubble gets its `seq` and a human jitter between them. Gating (stop/disclosure/promise/anti-ban) runs ONCE in the logical body; only SHIPPING is divided.

**Tech Stack:** TypeScript pure, agent-engine, Vitest. Zero new infrastructure.

## Global Constraints

- Master Spec (Wave 4): `docs/superpowers/specs/2026-07-21-inbox-multimodal-design.md`. Handoff `HANDOFF-inbox-multimodal.md` (visible proof protocol).
- Migration: versioned file + idempotent appendix in `baseline.sql` + line in MANIFEST + `database.types.ts`. Next number: **0059** (the pre-commit hook can force renumbering if it collides with a sister branch — follow the number that the hook accepts, reflected in all artifacts).
- Guardrail gating (`runBeforeSend`) runs ONCE per logic body — DO NOT run the chain per bubble (avoids duplicate disclosure, false-positive spinning). Only `channel.send` divides.
- Each bubble increments `seq` (F2-06 ledger alignment). Jitter between bubbles via `deps.sleep`.
- `split_max_chars` default **600**; accepted range 200–4000. `split_messages` default **false** (opt-in).
- Splitter is PURE and never returns empty: text ≤ max → `[texto]`; never cuts in the middle of words unnecessarily.
- Zod in input; without `console.log`; typecheck/lint/green tests by task (without pipe-tail).
- Proof: agent with split on responds with MULTIPLE outbound messages in one turn (SQL + screen).

## File Structure

| Archive | Responsibility |
|---|---|
| `lib/agent-engine/agent/split-message.ts` (novo) | `splitIntoBubbles(text, maxChars): string[]` — puro. |
| `lib/agent-engine/agent/agent-config.ts` (mod) | Reads `splitMessages`/`splitMaxChars`. |
| `lib/agent-engine/agent/inbound-turn.ts` (mod) | Split in the `send` `send_message` callback; instruction in opening. |
| `supabase/migrations/..._0059_...` + baseline + MANIFEST | Colunas `split_messages`, `split_max_chars`. |

---

### Task 1: Migration 0059 — per-agent split flags

**Files:**
- Create: `supabase/migrations/20260722130000_0059_agent_split_messages.sql`
- Modify: `supabase/baseline.sql` (appendix), `supabase/migrations/MANIFEST.md`, `lib/database.types.ts`

**Interfaces:**
- Produces: `ai_agent_versions.split_messages boolean not null default false`, `ai_agent_versions.split_max_chars integer not null default 600`.

- [ ] **Step 1: Create the migration**

```sql
-- 0059: split de mensagens por-agente (Onda 4). split_messages liga o
-- comportamento; split_max_chars é o teto por bolha antes de quebrar.
alter table ai_agent_versions
  add column if not exists split_messages boolean not null default false,
  add column if not exists split_max_chars integer not null default 600;
```

- [ ] **Step 2: Idempotent appendix in `supabase/baseline.sql`** (at the end, pattern of existing blocks)

```sql
-- ---- split de mensagens por-agente (migration 0059) ----
alter table ai_agent_versions
  add column if not exists split_messages boolean not null default false,
  add column if not exists split_max_chars integer not null default 600;
```

- [ ] **Step 3: Line in MANIFEST**

```markdown
| 0059 | 20260722130000_0059_agent_split_messages | Colunas `split_messages`/`split_max_chars` em ai_agent_versions (Onda 4 split de mensagens). |
```

- [ ] **Step 4: Apply and prove** — via `supabase db query --linked` (lessons from previous waves: MCP requires OAuth; `agent_worker` lacks grants). Proof:

```sql
select column_name from information_schema.columns
where table_name='ai_agent_versions' and column_name in ('split_messages','split_max_chars') order by column_name;
```

Expected: 2 linhas.

- [ ] **Step 5: Refletir em `lib/database.types.ts`** — nas Row/Insert/Update de `ai_agent_versions`: `split_messages: boolean` (Insert/Update `?: boolean`), `split_max_chars: number` (Insert/Update `?: number`).

- [ ] **Step 6: Typecheck + commit**

```bash
npm run typecheck
git add supabase/migrations/20260722130000_0059_agent_split_messages.sql supabase/baseline.sql supabase/migrations/MANIFEST.md lib/database.types.ts
git commit -m "feat(split): migration 0059 — flags split_messages/split_max_chars por-agente"
```

---

### Task 2: `splitIntoBubbles` — splitter puro

**Files:**
- Create: `lib/agent-engine/agent/split-message.ts`
- Test: `tests/unit/agent-split-message.test.ts`

**Interfaces:**
- Produces: `splitIntoBubbles(text: string, maxChars: number): string[]`. Rules: `text.trim()` ≤ maxChars → `[trimmed]`; otherwise break by paragraph (`\n\n`), then by sentence (`. ! ?`), then by word; joins adjacent pieces that fit; never returns `""` nor exceeds maxChars (except a single word greater than maxChars, which goes alone). Empty/whitespace → `[]`.

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/agent-split-message.test.ts
import { describe, expect, it } from "vitest";

import { splitIntoBubbles } from "@/lib/agent-engine/agent/split-message";

describe("splitIntoBubbles", () => {
  it("texto curto vira uma bolha só (trim)", () => {
    expect(splitIntoBubbles("  Olá, tudo bem?  ", 600)).toEqual(["Olá, tudo bem?"]);
  });
  it("vazio/whitespace → []", () => {
    expect(splitIntoBubbles("", 600)).toEqual([]);
    expect(splitIntoBubbles("   \n  ", 600)).toEqual([]);
  });
  it("quebra por parágrafo quando cabe", () => {
    const out = splitIntoBubbles("Primeiro parágrafo.\n\nSegundo parágrafo.", 30);
    expect(out).toEqual(["Primeiro parágrafo.", "Segundo parágrafo."]);
  });
  it("nenhuma bolha excede maxChars (quebra por sentença)", () => {
    const text = "Oi! Como você está hoje? Queria falar do seu pedido. Ele já saiu para entrega.";
    const out = splitIntoBubbles(text, 30);
    expect(out.every((b) => b.length <= 30)).toBe(true);
    expect(out.join(" ")).toContain("pedido");
  });
  it("junta sentenças curtas adjacentes até o teto", () => {
    const out = splitIntoBubbles("Oi. Tudo bem? Beleza.", 100);
    expect(out).toHaveLength(1); // tudo cabe em 100
  });
  it("palavra única maior que o teto vai sozinha (não corta no meio)", () => {
    const big = "a".repeat(50);
    const out = splitIntoBubbles(`curto ${big} fim`, 20);
    expect(out).toContain(big);
    expect(out.every((b) => b.length > 0)).toBe(true);
  });
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run tests/unit/agent-split-message.test.ts` → FAIL.

- [ ] **Step 3: Implementar**

```ts
// lib/agent-engine/agent/split-message.ts
/**
 * Quebra o texto da resposta em "bolhas" curtas (Onda 4) — parágrafo → sentença
 * → palavra, juntando pedaços adjacentes que caibam em maxChars. Puro. Usado no
 * send do agente quando split_messages está on; o pacing anti-ban espaça cada
 * bolha. Nunca devolve bolha vazia nem (salvo palavra atômica gigante) > maxChars.
 */
export function splitIntoBubbles(text: string, maxChars: number): string[] {
  const trimmed = (text ?? "").trim();
  if (trimmed === "") return [];
  if (trimmed.length <= maxChars) return [trimmed];

  // Unidades atômicas: parágrafos → sentenças. Cada unidade que ainda estoura é
  // quebrada por palavra.
  const units: string[] = [];
  for (const para of trimmed.split(/\n{2,}/)) {
    const p = para.trim();
    if (p === "") continue;
    if (p.length <= maxChars) {
      units.push(p);
      continue;
    }
    for (const sentence of splitSentences(p)) {
      if (sentence.length <= maxChars) units.push(sentence);
      else units.push(...splitWords(sentence, maxChars));
    }
  }

  // Junta unidades adjacentes enquanto couberem (com espaço).
  const bubbles: string[] = [];
  let cur = "";
  for (const u of units) {
    const joined = cur === "" ? u : `${cur} ${u}`;
    if (joined.length <= maxChars) {
      cur = joined;
    } else {
      if (cur !== "") bubbles.push(cur);
      cur = u;
    }
  }
  if (cur !== "") bubbles.push(cur);
  return bubbles;
}

/** Divide em sentenças mantendo a pontuação final (. ! ?). */
function splitSentences(text: string): string[] {
  const out = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g);
  return (out ?? [text]).map((s) => s.trim()).filter((s) => s !== "");
}

/** Última linha de defesa: agrupa palavras até maxChars; palavra atômica > max vai sozinha. */
function splitWords(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    if (w === "") continue;
    const joined = cur === "" ? w : `${cur} ${w}`;
    if (joined.length <= maxChars) cur = joined;
    else {
      if (cur !== "") out.push(cur);
      cur = w;
    }
  }
  if (cur !== "") out.push(cur);
  return out;
}
```

- [ ] **Step 4: Run and see pass** — PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/agent-engine/agent/split-message.ts tests/unit/agent-split-message.test.ts
git commit -m "feat(split): splitIntoBubbles — quebra pura por parágrafo/sentença/palavra"
```

---

### Task 3: agent-config reads split flags

**Files:**
- Modify: `lib/agent-engine/agent/agent-config.ts`
- Test: (covered by E2E proof; agent-config has no isolated unit test in the repo)

**Interfaces:**
- Consumes: columns from Task 1.
- Produces: `PublishedAgentConfig.splitMessages: boolean` e `PublishedAgentConfig.splitMaxChars: number`.

- [ ] **Step 1: Extend the interface** — at `PublishedAgentConfig` (after `handoffToolEnabled`):

```ts
  splitMessages: boolean;
  splitMaxChars: number;
```

- [ ] **Step 2: Extend `Row`** — after `handoff_tool_enabled: boolean;`:

```ts
  split_messages: boolean;
  split_max_chars: number;
```

- [ ] **Step 3: SELECT** — after `v.handoff_tool_enabled,`:

```ts
            v.split_messages,
            v.split_max_chars,
```

- [ ] **Step 4: return** — after `handoffToolEnabled: r.handoff_tool_enabled,`:

```ts
    splitMessages: r.split_messages,
    splitMaxChars: r.split_max_chars,
```

- [ ] **Step 5: Typecheck + commit**

```bash
npm run typecheck
git add lib/agent-engine/agent/agent-config.ts
git commit -m "feat(split): agent-config lê split_messages/split_max_chars"
```

---

### Task 4: Split on sending + instruction on opening

**Files:**
- Modify: `lib/agent-engine/agent/inbound-turn.ts`
- Test: `tests/unit/agent-split-send.test.ts` (testa o helper de envio-em-bolhas isolado)

**Interfaces:**
- Consumes: `splitIntoBubbles` (Task 2); `agentConfig.splitMessages`/`splitMaxChars` (Task 3).
- Produces: in `send` callback of `send_message`, when split on and `finalBody` > maxChars, sends N bubbles (each one `channel.send` with `seq++`), with jitter between them; returns the outcome of the last one (or the first non-`sent`, ending). Instruction at opening when split on.

- [ ] **Step 1: Write the bubble-sending helper test**

Send-in-bubbles is extracted as pure-ish helper `sendInBubbles` to be testable without the entire shift.

```ts
// tests/unit/agent-split-send.test.ts
import { describe, expect, it, vi } from "vitest";

import { sendInBubbles } from "@/lib/agent-engine/agent/split-message";

describe("sendInBubbles", () => {
  it("split off → 1 envio com o corpo inteiro", async () => {
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    const sleep = vi.fn(async () => undefined);
    const out = await sendInBubbles("um texto qualquer", { enabled: false, maxChars: 600, send, sleep, jitter: () => 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("um texto qualquer");
    expect(out.kind).toBe("sent");
  });

  it("split on + texto longo → N envios com jitter entre eles", async () => {
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    const sleep = vi.fn(async () => undefined);
    const text = "Primeira ideia aqui.\n\nSegunda ideia aqui.\n\nTerceira ideia aqui.";
    const out = await sendInBubbles(text, { enabled: true, maxChars: 25, send, sleep, jitter: () => 900 });
    expect(send.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(sleep).toHaveBeenCalledWith(900); // jitter entre bolhas
    expect(out.kind).toBe("sent");
  });

  it("para no primeiro envio não-sent (veto/falha) e devolve esse outcome", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ kind: "sent", messageId: "m1" })
      .mockResolvedValueOnce({ kind: "blocked" });
    const sleep = vi.fn(async () => undefined);
    const text = "Bolha um aqui.\n\nBolha dois aqui.\n\nBolha três aqui.";
    const out = await sendInBubbles(text, { enabled: true, maxChars: 20, send, sleep, jitter: () => 0 });
    expect(out.kind).toBe("blocked");
    expect(send).toHaveBeenCalledTimes(2); // parou na 2ª
  });
});
```

- [ ] **Step 2: Run and see fail** — FAIL (`sendInBubbles` does not exist).

- [ ] **Step 3: Implementar `sendInBubbles`** — adicionar em `lib/agent-engine/agent/split-message.ts`:

```ts
/** Outcome mínimo que o send do canal devolve (subconjunto usado aqui). */
export interface BubbleOutcome {
  kind: string;
  messageId?: string;
}

export interface SendInBubblesOpts {
  enabled: boolean;
  maxChars: number;
  send: (body: string) => Promise<BubbleOutcome>;
  sleep: (ms: number) => Promise<void>;
  /** ms de jitter humano entre bolhas (só entre, não antes da 1ª). */
  jitter: () => number;
}

/**
 * Envia o corpo em bolhas quando `enabled`; senão um envio só. Cada bolha passa
 * pelo mesmo `send` (que no runtime é o channel.send pós-guardrails, com seq++).
 * Para no 1º outcome que não seja de sucesso ('sent'/'already_sent'/'queued')
 * e o devolve — não segue mandando bolha após veto/bloqueio/falha.
 */
const OK_KINDS = new Set(["sent", "already_sent", "queued"]);

export async function sendInBubbles(body: string, opts: SendInBubblesOpts): Promise<BubbleOutcome> {
  const bubbles = opts.enabled ? splitIntoBubbles(body, opts.maxChars) : [body];
  if (bubbles.length === 0) return opts.send(body); // corpo vazio: deixa o canal decidir
  let last: BubbleOutcome = { kind: "sent" };
  for (let i = 0; i < bubbles.length; i++) {
    if (i > 0) await opts.sleep(opts.jitter());
    last = await opts.send(bubbles[i]!);
    if (!OK_KINDS.has(last.kind)) return last; // veto/bloqueio/falha: para aqui
  }
  return last;
}
```

- [ ] **Step 4: Run and confirm success** — `npx vitest run tests/unit/agent-split-send.test.ts` → PASS (3 tests).

- [ ] **Step 5: Integrar no `send` callback do `send_message`** — em `lib/agent-engine/agent/inbound-turn.ts`, o `send: (finalBody) => { seq += 1; return channel.send({...}) }` (dentro de `runBeforeSend`, ~L809-819) passa a usar `sendInBubbles`:

```ts
            send: (finalBody) =>
              sendInBubbles(finalBody, {
                enabled: agentConfig?.splitMessages ?? false,
                maxChars: agentConfig?.splitMaxChars ?? 600,
                sleep: deps.sleep,
                jitter: () => 700 + Math.floor(Math.random() * 800), // 700–1500ms humano
                send: (bubble) => {
                  seq += 1;
                  return channel.send({
                    tenantId,
                    leadId,
                    jobId: job.id,
                    seq,
                    conversationId: input.conversationId,
                    body: bubble,
                  });
                },
              }),
```

Add the import at the top: `import { sendInBubbles, splitIntoBubbles } from './split-message';` (the `splitIntoBubbles` may already come with it if used in the opening — see Step 6).

> **Note:** `channel.send` returns an outcome with `kind` — check the real shape (`sent`/`already_sent`/`queued`/`blocked`/`failed`/`unavailable`) and that `BubbleOutcome` (Task 4 Step 3) matches. If `channel.send` returns a richer type, `sendInBubbles` only reads `.kind` — compatible. Set the internal `send` return type to the actual outcome (not `any`).

- [ ] **Step 6: Instruction in the opening when split on** — in `ritualBlocks`/`buildOpeningMessage` (or where the opening blocks are assembled), add, conditioned to `splitMessages`, a short block. The simplest point: in `inbound-turn.ts`, where `openingSuffixes` is mounted (~L1150), include a suffix:

```ts
  const splitHint = (agentConfig?.splitMessages ?? false)
    ? 'Responda em mensagens curtas e naturais, uma ideia por mensagem — como uma pessoa digitando no WhatsApp. Prefira várias mensagens curtas a um texto único e longo.'
    : '';
  const openingSuffixes = [matchedSkillsBlock, stageHintBlock, splitHint].filter((b) => b !== '');
```

(replaces the current line of `openingSuffixes`.)

- [ ] **Step 7: Run all + commit**

```bash
npm run typecheck
npx vitest run
git add lib/agent-engine/agent/inbound-turn.ts lib/agent-engine/agent/split-message.ts tests/unit/agent-split-send.test.ts
git commit -m "feat(split): envia em bolhas no send_message + instrução no opening (split on)"
```

---

### Task 5: Real E2E Proof + HANDOFF

**Files:**
- Modify: `HANDOFF-inbox-multimodal.md`
- Evidence: `.superpowers/evidence/inbox-multimodal-onda4-*.png`

- [ ] **Step 1: Environment** — dev server + WAHA + agent worker running; agent published with `split_messages=true`, `split_max_chars` small (e.g.: 120) to force split; provider with valid credential (OpenAI).

- [ ] **Step 2: Shift with long response** — trigger a shift whose prompt leads the agent to a long response (e.g. asking for an explanation of several steps). Verify by SQL that ONE turn generated SEVERAL outbound messages (bubbles), each with `seq` ascending and `sent_at` spaced:

```sql
select seq_from_metadata, left(body,60), sent_at
from messages where conversation_id = '<conv>' and direction='outbound'
  and created_at > now() - interval '2 minutes' order by created_at;
```

Expected: ≥2 lines (bubbles) of the same turn; none > split_max_chars.

- [ ] **Step 3: On-screen proof** — in the conversation (Playwright), screenshot showing the agent's several short bubbles (not a text). Compare with split off (a bubble) in a second round.

- [ ] **Step 4: UX check** — the bubbles arrive spaced out (jitter), in order; none cut in the middle of a word; clean console.

- [ ] **Step 5: Suite + HANDOFF + commit** — `npm run typecheck` + `npm run lint` + `npx vitest run` greens. Update `HANDOFF-inbox-multimodal.md` (Wave 4 → status + proof) and commit.

---

## Self-review (performed while writing)

- **Spec coverage (Wave 4):** per-agent flag at `ai_agent_versions` (T1), instruction to the model (T4 Step 6), deterministic splitter with each part by before_send/pacing — design note: gating runs 1x and only SEND divides (avoids duplicate disclosure), each bubble with its own seq and jitter; zero new infra (T2+T4). Test of multiple bubbles in one shift (T5).
- **No placeholders:** concrete code/commands/expected. The Step 5 note points out checking the real shape of `channel.send` — mandatory reading, not open-ended logic.
- **Consistency of types:** `splitIntoBubbles`/`sendInBubbles`/`BubbleOutcome` (T2/T4) used in inbound-turn; `splitMessages`/`splitMaxChars` (T3) read on T4.
