# Channel Seam (Phases 0–2) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open the channel seam in DeskcommCRM — declarative capabilities, WAHA as the first adapter, `provider` in the schema and anti-leak lint — **without changing a single behavior visible to the user**.

**Architecture:** Features stop knowing providers and start asking **capabilities** (`lib/channels/capabilities.ts`). The WAHA becomes the first `ChannelAdapter`; all business logic (pacing, window, gates) is outside the adapters. The existing `before_send` chain gains capability awareness without changing order or behavior version. See the doctrine at `docs/doctrine/channel-restriction.md`.

**Tech Stack:** Next.js 16 App Router, TypeScript 6 strict, Vitest (`npm run test:unit`), Playwright (`npm run test:e2e`), Supabase/Postgres with RLS.

## Global Constraints

- **Zero behavior change in Phases 0–2.** All observable output (message sent, gate order, verdict, line in the bank) is identical before and after. This is the acceptance criteria, not an meta.
- **Regression baseline recorded BEFORE Task 1** and re-checked at the end of each task (see Task 0).
- No file outside of `lib/channels/` may contain the strings `waha`, `WAHA`, `graph.facebook.com` or `meta_cloud` after Task 7. Exceptions: migrations, `lib/database.types.ts`, channel tests, and `lib/waha/` itself while it exists.
- Every schema change comes out as a versioned migration in `supabase/migrations/` **+** idempotent appendix in `supabase/baseline.sql` **+** line in `supabase/migrations/MANIFEST.md` (migrations doctrine, `CLAUDE.md`).
- Atomic commits per task. No task starts with the previous one unproven.
- Every task feeds `HANDOFF-canais-oficial.md` at the root — what changed, what I proved, what broke.
- `pnpm typecheck` and `pnpm lint` reset at the end of each task. **Never validate with `| tail`** (the exit code becomes `tail` — false green). Use `set -o pipefail` + `$?`; **never `${PIPESTATUS[0]}`**, which in zsh expands to empty string.
- **Filter test with `pnpm run test:unit -- <nome>` is FALSE GREEN.** Measured: `pnpm run test:unit -- arquivo-que-nao-existe-xyz` → `1046 passed, exit 0`. pnpm's `--` makes vitest ignore the filter and run the entire suite — that is, TDD's "run and see fail" step would report PASS with the file non-existent. Always use **`pnpm exec vitest run <filtro>`**.

> ✅ **`tests/invariants/` GATED the CI AGAIN — corrected in `main` during the execution of this plan.**
>
> History, because the change of premise matters: at `0ea9f4b` (base of this branch) the
> `ci.yml` only ran `typecheck` + `lint` + `test:unit`, and **no** workflow invoked
> `test:db` — 56 invariant files, including `rls-isolation.test.ts`, were left out
> do PR gate. This was measured and reported. Another front fixed it at `ce93ab0`
> ("CI proves RLS isolation") + `696f083` ("project requires Node 22 — the
> invariants never ran on 20"), already integrated here via merge.
>
> Current state: CI has **two required jobs** — `verify` (typecheck/lint/test:unit)
> and `invariants` (`pnpm test:db`, which goes up Postgres, applies `baseline.sql` in install and
> update, and run the invariants).
>
> Consequence for this plan: **Task 6 can and should be at `tests/invariants/`** — it is
> real bank invariant and now gates PR. Tasks 1–5, which test constant and
> pure function, they follow `tests/unit/` because they don't need Postgres and they run in seconds.
> **When closing Task 6, run `pnpm test:db` locally** — it's the only way to exercise
> the `baseline.sql` that the self-hoster actually applies.

---

## File structure

| Archive | Responsibility |
|---|---|
| `lib/channels/capabilities.ts` | **Create.** Declarative descriptor by provider. The only archive that knows the difference between the worlds. |
| `lib/channels/types.ts` | **Create.** `ChannelAdapter`, `OutboundEnvelope`, `InboundEvent`, `ChannelProvider`. |
| `lib/channels/index.ts` | **Create.** `getAdapter(provider)` — fail-closed resolution. |
| `lib/channels/adapters/waha.ts` | **Create.** Implements `ChannelAdapter` by delegating to the existing `lib/waha/*`. No business rules. |
| `lib/agent-engine/pacing/engine.ts` | **Modify.** `decidePacing` now receives `banRisk` and disarms only what is anti-ban. |
| `app/api/v1/messages/_handler.ts` | **Modificar.** Passa a resolver o adapter em vez de `getWahaClient()` direto. |
| `scripts/lint-channels.ts` | **Create.** Deprecate provider name outside of `lib/channels/`. |
| `tests/unit/channel-capability-matrix.test.ts` | **Create.** Exhaustive capability × provider matrix. **In `tests/unit/`, not `tests/invariants/`** — see warning below. |
| `tests/unit/pacing-cortesia-vs-antiban.test.ts` | **Create.** Invariant 3 of the doctrine. |

---

## Task 0: Regression baseline — the “before” photo

**Files:**
- Create: `HANDOFF-canais-oficial.md`
- Create: `evidence/channels/baseline/` (screenshots + traces)

**Interfaces:**
- Consumes: nothing (it's the first).
- Produces: `evidence/channels/baseline/` — the benchmark against which **every** subsequent task compares.

> **Why first:** Phases 0–2 do not create any buttons. Proving "it didn't regress" requires a before photo. Without it, "it's the same" is a statement, not a measurement.

- [ ] **Step 1: Subir o ambiente fresco estilo VPS**

Visual QA doctrine recipe (`CLAUDE.md`). Postgres pg17 with `supabase/baseline.sql`, **not** migrations:

```bash
cd ~/DeskcommCRM-canais
npm install
npx supabase start                 # config.toml já em major_version = 17
psql "$DATABASE_URL" -f supabase/baseline.sql
npx tsx scripts/bootstrap-owner.ts
npx tsx scripts/seed-e2e-credentials.ts   # gera .e2e-creds.json (gitignored)
```

- [ ] **Step 2: Upload WAHA location and the app in production mode**

`next dev` is useless — it compiles slowly and Turbopack breaks `cookies()`.

```bash
docker compose up -d          # WAHA na 3030
npm run build && npm run start &
```

- [ ] **Step 3: Run the entire suite and save the result**

Without `set -o pipefail`, `$?` after a pipe is the exit of `tee` — the original recipe
registered `exit=0` with the red suite, and the false green from the baseline would contaminate the 7
following tasks. **Do not use `${PIPESTATUS[0]}` here:** this variable is from bash, and in zsh
(default team Mac shell) it expands to **empty string** — measured, recorded `exit=`
at `unit.txt`. With `pipefail`, `$?` is the exit of the suite in both shells.

And e2e runs **in series**: with 5 workers on shared fixtures the log does not distinguish
defect flake (measured in Task 0.1: 15 reds in parallel, 4 in series).

```bash
set -o pipefail

pnpm run test:unit 2>&1 | tee evidence/channels/baseline/unit.txt
echo "exit=$?" >> evidence/channels/baseline/unit.txt

# E2E_PORT: o config usa reuseExistingServer:false de propósito; se a 3001 estiver
# ocupada por outro worktree a suíte aborta inteira em vez de testar o build errado.
E2E_PORT=3007 pnpm exec playwright test --workers=1 2>&1 | tee evidence/channels/baseline/e2e.txt
echo "exit=$?" >> evidence/channels/baseline/e2e.txt
```

Expected: both green. **If something is already red on `main`, STOP** — fix it or register it in HANDOFF before moving on; otherwise you don't know if it broke later.

- [ ] **Step 4: Live the WAHA journey as a user and record**

Playwright running the frontend with `.e2e-creds.json`'s real account. Screenshot at each stop:

1. login → `evidence/channels/baseline/01-login.png`
2. conectar WhatsApp (QR aparece) → `evidence/channels/baseline/02-qr.png`
3. inbox com conversa → `evidence/channels/baseline/03-inbox.png`
4. send text via inbox → `evidence/channels/baseline/04-texto-enviado.png`
5. send audio → `evidence/channels/baseline/05-audio-enviado.png`
6. agendar follow-up → `evidence/channels/baseline/06-followup.png`
7. Radar de Risco carregado → `evidence/channels/baseline/07-radar.png`

- [ ] **Step 5: Gravar o trace da cadeia before_send**

`before_send_traces.trace` is a **jsonb array** of `{gate, verdict, code?, detail?}` — not columns. And the table requires `job_id` of `job_queue`: **only records during AI agent shift**, never when manually sent via inbox. Therefore, the Step 4 journey **needs to include a turn for the agent to respond** (send an inbound and let the AI respond), otherwise this CSV comes out empty and proves nothing.

```bash
psql "$DATABASE_URL" -c "\copy (select e->>'gate' as gate, e->>'verdict' as verdict, coalesce(e->>'code','') as code from before_send_traces t, jsonb_array_elements(t.trace) e order by t.created_at, (e->>'gate')) to 'evidence/channels/baseline/gates.csv' csv header"
wc -l evidence/channels/baseline/gates.csv
```

Expected: **more than 1 line** (the header). If only the header comes, the agent did not rotate — go back to Step 4 and trigger an AI turn before moving on. An empty baseline passes any `diff` and proves nothing.

This CSV is the hardest test of the plan: **the sequence of evaluated gates cannot change** in Phases 0–2.

- [ ] **Step 6: Escrever o HANDOFF inicial**

`HANDOFF-canais-oficial.md` with: date, base SHA (`git rev-parse --short HEAD`), what the baseline covers, what was left out and why.

- [ ] **Step 7: Commit**

```bash
git add HANDOFF-canais-oficial.md evidence/channels/baseline/
git commit -m "test(canais): baseline de regressão da jornada WAHA antes do seam"
```

---

## Task 1: Courtesy stops being anti-ban

**Files:**
- Modify: `lib/agent-engine/pacing/engine.ts` (`decidePacing`, `PacingInput`)
- Test: `tests/unit/pacing-cortesia-vs-antiban.test.ts`

**Interfaces:**
- Consumes: `PacingKnobs` from `lib/agent-engine/pacing/defaults.ts` (unchanged).
- Produces: `PacingInput` gets the **optional** field `banRisk?: boolean` (default `true`). Task 5 passes `caps.banRisk` here.

> **Design decision:** we did not separate `PacingKnobs` into two types. A flag in `decidePacing` + the test below delivers the same invariant with 1/5 the diff — and smaller diff is less conflict with the other active sessions in the repo. The invariant is the test, not the form (see `docs/doctrine/channel-restriction.md`, invariant 3).

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/pacing-cortesia-vs-antiban.test.ts
import { describe, expect, it } from 'vitest';
import { decidePacing } from '@/lib/agent-engine/pacing/engine';
import { PACING_DEFAULTS } from '@/lib/agent-engine/pacing/defaults';

// Assinatura REAL (conferida em lib/agent-engine/pacing/engine.ts:23):
//   PacingInput = { now, knobs, state: PacingState, crmDailyLimit, rng? }
//   PacingState = { lastSentAt, sentToday, numberActivatedAt }   ← ANINHADO
//   PacingDecision = { allow: true, waitMs } | { allow: false, code, nextAllowedAt, reason }
// Repare: o campo é `allow`, não `allowed`. `code` só existe no ramo de veto.

const MADRUGADA = new Date('2026-07-28T06:00:00Z');       // 03h BRT — fora da janela 7h–22h
const COMERCIAL = new Date('2026-07-28T13:00:00Z');       // 10h BRT — terça, dentro da janela

function input(over: { now: Date; banRisk?: boolean; sentToday?: number }) {
  return {
    now: over.now,
    knobs: PACING_DEFAULTS,
    banRisk: over.banRisk,
    state: {
      lastSentAt: null,
      sentToday: over.sentToday ?? 0,
      numberActivatedAt: null,   // idade 0 = degrau mais conservador (cap 20)
    },
    crmDailyLimit: null,
    rng: () => 0,
  };
}

describe('cortesia não é anti-ban', () => {
  it('sem risco de ban, o horário comercial CONTINUA armado', () => {
    const d = decidePacing(input({ now: MADRUGADA, banRisk: false }));
    expect(d.allow).toBe(false);
    if (d.allow) throw new Error('inalcançável');   // estreita o tipo p/ ler .code
    expect(d.code).toBe('outside_window');
  });

  it('sem risco de ban, o cap de warm-up DESARMA', () => {
    const d = decidePacing(input({ now: COMERCIAL, banRisk: false, sentToday: 999 }));
    expect(d.allow).toBe(true);
  });

  it('COM risco de ban, o cap de warm-up continua vetando (comportamento atual)', () => {
    const d = decidePacing(input({ now: COMERCIAL, banRisk: true, sentToday: 999 }));
    expect(d.allow).toBe(false);
    if (d.allow) throw new Error('inalcançável');
    expect(d.code).toBe('warmup_cap');
  });

  it('omitir banRisk preserva o comportamento atual (default = true)', () => {
    const d = decidePacing(input({ now: COMERCIAL, sentToday: 999 }));
    expect(d.allow).toBe(false);   // nenhum chamador existente muda de resultado
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
pnpm exec vitest run pacing-cortesia-vs-antiban
```

Expected: **FAIL, and specifically in the 2nd case** (`o cap de warm-up DESARMA`) — today the cap vetoes even without the risk of ban. Cases 1, 3 and 4 should pass right away, because they describe the current behavior.

If the 2nd case **passes** the first time, the test is not proving anything: `banRisk` is being silently ignored (extra field in an object does not generate an error at runtime). Verify that `PacingInput` actually won the field before moving on — a test that never turned red is not proof.

- [ ] **Step 3: Implement the minimum**

In `lib/agent-engine/pacing/engine.ts`, add `banRisk?: boolean` to `PacingInput` and, inside `decidePacing`, short-circuit **only** the anti-ban rules:

```ts
const banRisk = input.banRisk ?? true;   // default preserva o comportamento atual
// ... a checagem de janela/domingo roda SEMPRE, antes disto ...
if (banRisk) {
  // throttle, jitter, warm-up cap, cap diário do CRM — bloco inalterado
}
```

Order matters: the window check **cannot** be inside `if`.

- [ ] **Step 4: Run and confirm that passes**

```bash
pnpm exec vitest run pacing-cortesia-vs-antiban   # 3 passed
npm run test:unit                                  # suíte inteira, sem regressão
npm run typecheck && npm run lint
```

- [ ] **Step 5: Prove on the screen that nothing has changed**

Re-run the Task 0 journey (steps 4 and 5). Compare new `gates.csv` with the baseline: **they must be identical** (`diff`). Visually identical screenshots.

- [ ] **Step 6: HANDOFF + commit**

```bash
git add lib/agent-engine/pacing/engine.ts tests/unit/pacing-cortesia-vs-antiban.test.ts HANDOFF-canais-oficial.md
git commit -m "fix(canais): horário comercial deixa de ser desarmado junto com o anti-ban"
```

---

## Task 2: O descritor de capabilities

**Files:**
- Create: `lib/channels/types.ts`
- Create: `lib/channels/capabilities.ts`
- Test: `tests/invariants/channel-capability-matrix.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `ChannelProvider = 'waha' | 'meta_cloud'`; `ChannelCapabilities`; `CHANNEL_CAPABILITIES: Record<ChannelProvider, ChannelCapabilities>`; `capabilitiesOf(provider): ChannelCapabilities` (launches on unknown provider — fail-closed).

- [ ] **Step 1: Write the test that fails**

```ts
// tests/invariants/channel-capability-matrix.test.ts
import { describe, expect, it } from 'vitest';
import { CHANNEL_CAPABILITIES, capabilitiesOf, type ChannelProvider } from '@/lib/channels/capabilities';

const PROVIDERS: ChannelProvider[] = ['waha', 'meta_cloud'];
const CAPABILITIES = [
  'freeformOutsideWindow', 'requiresTemplates', 'banRisk',
  'minIntervalMs', 'voiceNote', 'groups', 'costPerMessage',
] as const;

describe('matriz capability × provider é exaustiva', () => {
  it('todo provider declara TODA capability', () => {
    for (const p of PROVIDERS) {
      for (const c of CAPABILITIES) {
        expect(CHANNEL_CAPABILITIES[p], `${p} não declara ${c}`).toHaveProperty(c);
      }
    }
  });

  it('nenhuma capability é declarada sem estar na lista (código morto)', () => {
    for (const p of PROVIDERS) {
      for (const key of Object.keys(CHANNEL_CAPABILITIES[p])) {
        expect(CAPABILITIES as readonly string[]).toContain(key);
      }
    }
  });

  it('resolução é fail-closed — provider desconhecido lança', () => {
    expect(() => capabilitiesOf('telegram' as ChannelProvider)).toThrow(/unknown_channel_provider/);
  });

  it('as duas famílias de restrição são mutuamente exclusivas por provider', () => {
    // auto-restrição (banRisk) e hetero-restrição (requiresTemplates) nunca coexistem:
    // é o que a doutrina restricao-de-canal.md afirma sobre a física dos canais.
    for (const p of PROVIDERS) {
      const c = CHANNEL_CAPABILITIES[p];
      expect(c.banRisk && c.requiresTemplates, `${p} declara as duas famílias`).toBe(false);
    }
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
pnpm exec vitest run channel-capability-matrix
```

Expected: FAIL com "Cannot find module '@/lib/channels/capabilities'".

- [ ] **Step 3: Implementar**

```ts
// lib/channels/types.ts
export type ChannelProvider = 'waha' | 'meta_cloud';

export interface ChannelCapabilities {
  /** Pode enviar texto livre a qualquer momento? false = exige template fora da janela. */
  freeformOutsideWindow: boolean;
  /** A plataforma hospeda definições de mensagem que precisam de aprovação prévia. */
  requiresTemplates: boolean;
  /** Há risco de banimento por volume/padrão → arma throttle, warm-up e cap. */
  banRisk: boolean;
  /** Intervalo mínimo imposto PELA PLATAFORMA entre msgs ao mesmo destinatário (ms). */
  minIntervalMs: number | null;
  /** 'server-convert' = o canal converte áudio; 'opus-only' = precisamos entregar ogg/opus. */
  voiceNote: 'server-convert' | 'opus-only';
  groups: 'full' | 'limited' | 'none';
  /** Mensagem entregue gera custo → decisões de envio precisam considerar orçamento. */
  costPerMessage: boolean;
}
```

```ts
// lib/channels/capabilities.ts
import type { ChannelCapabilities, ChannelProvider } from './types';
export type { ChannelProvider, ChannelCapabilities };

export const CHANNEL_CAPABILITIES: Record<ChannelProvider, ChannelCapabilities> = {
  // Auto-restrição: falo quando quiser, mas o WhatsApp me bane se eu abusar.
  waha: {
    freeformOutsideWindow: true,
    requiresTemplates: false,
    banRisk: true,
    minIntervalMs: null,
    voiceNote: 'server-convert',
    groups: 'full',
    costPerMessage: false,
  },
  // Hetero-restrição: não me banem, mas a Meta me proíbe e me cobra.
  meta_cloud: {
    freeformOutsideWindow: false,
    requiresTemplates: true,
    banRisk: false,
    minIntervalMs: 6000,
    voiceNote: 'opus-only',
    groups: 'limited',
    costPerMessage: true,
  },
};

export function capabilitiesOf(provider: ChannelProvider): ChannelCapabilities {
  const caps = CHANNEL_CAPABILITIES[provider];
  if (!caps) throw new Error(`unknown_channel_provider: ${provider}`);
  return caps;
}
```

- [ ] **Step 4: Run and confirm that passes**

```bash
pnpm exec vitest run channel-capability-matrix   # 4 passed
npm run typecheck && npm run lint
```

- [ ] **Step 5: HANDOFF + commit**

```bash
git add lib/channels/ tests/invariants/channel-capability-matrix.test.ts HANDOFF-canais-oficial.md
git commit -m "feat(canais): descritor de capabilities por provider, fail-closed"
```

---

## Task 3: `ChannelAdapter` and WAHA as the first implementation

**Files:**
- Create: `lib/channels/adapters/waha.ts`
- Create: `lib/channels/index.ts`
- Modify: `lib/channels/types.ts` (adds transport interfaces)
- Test: `tests/unit/channel-adapter-waha.test.ts`

**Interfaces:**
- Consumes: `ChannelProvider` (Task 2); `getWahaClient`, `wahaSendPlanFor`, `resolveWahaChatId`, `parseWahaMessageId` de `lib/waha/*`.
- Produces:
  - `OutboundEnvelope = { sessionRef: string; to: string; kind: 'text'|'image'|'video'|'audio'|'file'; body?: string; media?: OutboundMedia }` — `OutboundMedia` is reused from `lib/waha/media-send.ts`, not redefined.
  - `RecipientInput = { isGroup: boolean; groupChatId: string | null; phoneNumber: string | null | undefined; waIdentity: string | null | undefined }` — mirrors `ResolveWahaChatIdInput` (`lib/waha/send.ts:20`) so that the adapter can forward without adapting. Set it to `types.ts`; **do not** import it from `lib/waha/` (the seam cannot depend on the provider).
  - `ChannelAdapter = { provider; send(env): Promise<{ externalId: string | null }>; resolveRecipient(input): string | null }`
  - **`InboundEvent` DOES NOT enter this task.** It only gains a consumer in Phase 3b (Meta webhook parse); creating it now is kind of speculative. The "File Structure" table mentions it as the final destination of `types.ts`, not as the scope of Task 3.
  - `getAdapter(provider: ChannelProvider): ChannelAdapter` — launches on unknown provider.

> The adapter is **dumb on purpose**. If you feel like writing a `if` about the 24-hour window or daily cap here, the drawing has been leaked — this rule belongs to the `before_send` chain.

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/channel-adapter-waha.test.ts
import { describe, expect, it } from 'vitest';
import { getAdapter } from '@/lib/channels';

describe('adapter WAHA', () => {
  it('resolve destinatário 1:1 por telefone', () => {
    const a = getAdapter('waha');
    expect(a.resolveRecipient({
      isGroup: false, groupChatId: null, phoneNumber: '+5531999998888', waIdentity: null,
    })).toBe('5531999998888@c.us');
  });

  it('resolve destinatário por lid quando não há telefone', () => {
    const a = getAdapter('waha');
    expect(a.resolveRecipient({
      isGroup: false, groupChatId: null, phoneNumber: null, waIdentity: 'lid:12345',
    })).toBe('12345@lid');
  });

  it('resolução de adapter é fail-closed', () => {
    // @ts-expect-error provider inexistente é erro de tipo E de runtime
    expect(() => getAdapter('telegram')).toThrow(/unknown_channel_provider/);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
pnpm exec vitest run channel-adapter-waha
```

Expected: FAIL com "Cannot find module '@/lib/channels'".

- [ ] **Step 3: Implementar**

`lib/channels/adapters/waha.ts` delegates everything — **don't rewrite the logic**, reuse `lib/waha/*`:

```ts
import { getWahaClient } from '@/lib/waha/client';
import { wahaSendPlanFor } from '@/lib/waha/media-send';
import { parseWahaMessageId } from '@/lib/waha/message-id';
import { resolveWahaChatId } from '@/lib/waha/send';
import type { ChannelAdapter, OutboundEnvelope, RecipientInput } from '../types';

export const wahaAdapter: ChannelAdapter = {
  provider: 'waha',
  resolveRecipient: (input: RecipientInput) => resolveWahaChatId(input),
  async send(env: OutboundEnvelope) {
    const client = getWahaClient();
    if (!client) return { externalId: null };   // não configurado = noop, não erro
    const res = env.media
      ? await client.sendMedia(env.sessionRef, env.to, wahaSendPlanFor(env.kind, env.media))
      : await client.sendMessage(env.sessionRef, env.to, env.body ?? '');
    return { externalId: parseWahaMessageId(res) };
  },
};
```

```ts
// lib/channels/index.ts
import { wahaAdapter } from './adapters/waha';
import type { ChannelAdapter, ChannelProvider } from './types';

const ADAPTERS: Record<ChannelProvider, ChannelAdapter | null> = {
  waha: wahaAdapter,
  meta_cloud: null,   // Fase 3b
};

export function getAdapter(provider: ChannelProvider): ChannelAdapter {
  const a = ADAPTERS[provider];
  if (!a) throw new Error(`unknown_channel_provider: ${provider}`);
  return a;
}
export type { ChannelAdapter, ChannelProvider } from './types';
```

- [ ] **Step 4: Run and confirm that passes**

```bash
pnpm exec vitest run channel-adapter-waha    # 3 passed
npm run test:unit && npm run typecheck && npm run lint
```

- [ ] **Step 5: HANDOFF + commit**

```bash
git add lib/channels/ tests/unit/channel-adapter-waha.test.ts HANDOFF-canais-oficial.md
git commit -m "feat(canais): ChannelAdapter com WAHA como primeira implementação"
```

---

## Task 4: The send handler now uses the adapter

**Files:**
- Modify: `app/api/v1/messages/_handler.ts:219-305`
- Test: reuse `tests/invariants/automation-send-whatsapp.test.ts` (should not change results)

**Interfaces:**
- Consumes: `getAdapter` (Task 3), `capabilitiesOf` (Task 2).
- Produces: `ChannelAdapter` wins `isConfigured(): boolean` and `codes: { notConfigured: string; sendFailed: string }` (see "Contract Correction" below). Other than that, nothing new. **This task is invisible from the outside — that's the point.**

### Contract correction (found in Task 3, mandatory before coding)

`send()` devolvendo `{ externalId: null }` **colapsa dois desfechos que o handler trata de forma diferente**:

| Situation | Current behavior (`_handler.ts`) |
|---|---|
| `getWahaClient()` returns `null` | message is **`queued`** + `metadata.queued_reason = 'waha_not_configured'`. **Nothing is sent.** |
| Sent, but `parseWahaMessageId` couldn't find the id | `status: 'sent'`, `external_id: null`, `ack: 0` |

With the original contract, the first would become `sent` without having left. This is a loss of message, not refactoring.

**The fix:** the adapter exposes the state *before* sending, mirroring today's `if (!waha)` one-to-one — and **loads its own error codes**:

```ts
// lib/channels/types.ts — acrescentar a ChannelAdapter
isConfigured(): boolean;
/**
 * Códigos que o handler grava em metadata/status. Vivem NO ADAPTER porque
 * carregam nome de provider ('waha_not_configured'), e o lint da Task 7
 * proíbe esse nome fora de lib/channels/. O handler escreve o que o adapter
 * disser — comportamento byte-idêntico, zero vazamento.
 */
readonly codes: { notConfigured: string; sendFailed: string };
```

```ts
// lib/channels/adapters/waha.ts
isConfigured: () => getWahaClient() !== null,
codes: { notConfigured: 'waha_not_configured', sendFailed: 'waha_error' },
```

Note that this **is not a new state**: it is the same pre-check that the handler already does, moved behind the seam. And it resolves beforehand the conflict that Task 7 would have with the literals `waha_not_configured` / `waha_error` in `_handler.ts`.

Write the `isConfigured` test (with `vi.stubEnv` in both states) **before** touching the handler.

> This is the highest risk task in the plan: it is the production path for every shipment. The criterion is not "the tests pass", it is "the `gates.csv` and the screens match the baseline".

> ⚠️ **This task has been broken down into 5 sub-tasks (4a–4e), one substitution at a time.**
>
> Reason, measured: the **only** test that exercises `sendMessageHandler` is
> `tests/invariants/automation-send-whatsapp.test.ts`, which is in a deleted folder
> from the CI and (b) imports `sql`/`seedGov` from `./gov-helpers`, that is, **requires Postgres real**.
> The product's central shipping path currently has no network that gates a PR.
>
> Refactoring critical path without networking is gambling. The network comes **first** (4a), and only then
> each call is switched in isolation — so if something breaks, the culprit is
> a `git diff` of 5 lines and not 50.

### The 6 handler outcomes (listed in the code, `_handler.ts:219-318`)

The **order** between them is part of the behavior: without WAHA configured and without a phone, the
result is `waha_not_configured`, **not** `missing_phone_number`.

| # | Condition | Result at the bank |
|---|---|---|
| 1 | `getWahaClient()` → null | `status` continua `queued`; `metadata.queued_reason = 'waha_not_configured'` |
| 2 | without `chatId` solvable | `status: 'failed'`, `error_code: 'missing_phone_number'` |
| 3 | missing session or `status !== 'WORKING'` | `queued`; `metadata.queued_reason = 'channel_session_not_working'` |
| 4 | tem `media_storage_path` → `sendMedia` | `status: 'sent'`, `external_id`, `ack: 0` |
| 5 | no media → `sendMessage` | `status: 'sent'`, `external_id`, `ack: 0` |
| 6 | shipping launches | `status: 'failed'`, `error_code: 'waha_error'` \| `'storage_sign_failed'` |

---

- [ ] **Task 4a — the safety net (no production lines change)**

Create `tests/unit/messages-handler-desfechos.test.ts` with **one case per outcome above**, written against the **current** code, with its own and lean fake `SupabaseClient`.

Don't reuse the fake `automation-send-whatsapp.test.ts`: it drags `gov-helpers` and Postgres real. Duplicating test scaffolding is the right price for a test that runs on the CI in 2 seconds.

Assert the **end-of-line state** (`status`, `error_code`, `metadata.queued_reason`, `external_id`, `ack`) — not the internal call sequence. Testing that asserts calls crashes the refactor that it is supposed to protect.

```bash
pnpm exec vitest run messages-handler-desfechos
```

Expected: **6 passed** against the current code, without touching `_handler.ts`.
Then, **sabotage each outcome** (swap a `error_code`, reverse the order of the `if`) and confirm that the right case appears. A network that doesn't catch anything is not a network.

Commit: `test(canais): fixa os 6 desfechos do handler de envio antes do refactor`

- [ ] **Task 4b — change ONLY `resolveWahaChatId`**

A replacement: `resolveWahaChatId({...})` → `adapter.resolveRecipient({...})`.
Nothing more. `getWahaClient()`, `sendMedia`, `sendMessage`, `parseWahaMessageId` are untouched.

```bash
pnpm exec vitest run messages-handler-desfechos   # 6 passed
pnpm run test:unit && pnpm run typecheck && pnpm run lint
```

Own commit.

- [ ] **Task 4c — change ONLY the configuration pre-check**

`const waha = getWahaClient(); if (!waha)` → `if (!adapter.isConfigured())`, e o literal
`"waha_not_configured"` → `adapter.codes.notConfigured`.

**Attention to outcome 4/5:** the body of `else` still uses the variable `waha`. Keep the
`getWahaClient()` alive for now (it's Task 4d that removes him) or TypeScript accuses —
and resist "taking advantage and changing", which is how a micro-step becomes a macro-step.

```bash
pnpm exec vitest run messages-handler-desfechos   # 6 passed
pnpm run test:unit && pnpm run typecheck && pnpm run lint
```

Own commit.

- [ ] **Task 4d — trocar o envio propriamente dito**

`waha.sendMedia(...)` / `waha.sendMessage(...)` + `parseWahaMessageId(...)` → `adapter.send({...})`, e `"waha_error"` → `adapter.codes.sendFailed`. Aqui `getWahaClient()` sai do handler.

`storage_sign_failed` **continues literal in the handler** — it's our Storage fault, not the channel's, and the signed URL is assembled before anything touches the adapter.

> **Alert from Task 4a that DOES NOT proceed — do not "fix" this.** 4a noted that
> `WahaClient.sendMedia` includes the response body in the error message (`waha_500: boom`)
> and `sendMessage` did not (`waha_500`), and concluded that the 4d would have to choose one of the two.
> **No.** Checked at `lib/channels/adapters/waha.ts`: the `send` of the adapter **preserves
> the branch** — it calls `client.sendMedia` or `client.sendMessage` exactly as the handler
> does it today. The error comes up from the same method, with the same message. The asymmetry crosses the
> seam intact, which is desired in Phases 0–2. Uniformizing would be a change of
> behavior that this plan prohibits.

```bash
pnpm exec vitest run messages-handler-desfechos   # 6 passed
pnpm run test:unit && pnpm run typecheck && pnpm run lint
```

Own commit.

- [ ] **Task 4e — real-world testing**

Only now the journey. Before this, nothing came out of `vitest`.

```bash
CANAIS_EVIDENCE_DIR=evidence/channels/task4 pnpm exec playwright test --config tests/journeys/playwright.config.ts
# regravar gates.csv com o filtro do turno da vez (ver README de evidence/channels)
diff evidence/channels/baseline/gates.csv evidence/channels/task4/gates.csv
```

Expected: **`diff` empty** and the green journey. Any different line = regression: stop, find the root cause and **don't commit it**.

Also check, at the bank, that a message sent via the screen arrived with `status='sent'` and `external_id` non-null — `gates.csv` does not cover the manual inbox path.

Final commit: `refactor(canais): handler de envio fala com ChannelAdapter, não com WAHA`

---

## Task 5: Capability desarma o pacing (liga Task 1 na Task 2)

**Files:**
- Modify: `lib/agent-engine/guardrails/before-send.ts` (gate `pacing`)
- Test: `tests/unit/gate-pacing-capability.test.ts`

**Interfaces:**
- Consumes: `capabilitiesOf` (Task 2), `banRisk` em `decidePacing` (Task 1).
- Produces: gate verdict wins `skipped: 'not_applicable'` as third estate, alongside `pass` and veto; `GateContext` wins `provider: ChannelProvider`.

### Three premises of the original plan that were WRONG (checked in the code)

1. **`pacingGate` is not exported.** `before-send.ts:304` is `const pacingGate: Gate = {`, without `export` — unlike `lgpdGate`, `promiseGate` and the others, which are exported. You need to **export it** to test it directly (that's what the brothers already do, so it's no style exception), or test it through `BEFORE_SEND_GATES`. Prefer export: isolated gate test is the repo default (`tests/invariants/case-guardrail.test.ts`).

2. **`GateContext` doesn't have `provider`.** Check the real shape in `before-send.ts:62-...`: it has `now`, `body`, `optedOut`, `pacing`, `spinning`, `promise`, `semanticPromise`, `disclosure`. You need to **add** `provider: ChannelProvider`.

3. **The ctx production constructor is in the same file, around `before-send.ts:507`** (`spinning: { knobs: spinningKnobs, window }`). That's where `provider` needs to be filled in — and, as the `channel_sessions.provider` column only arrives in **Task 6**, fix `'waha'` with a comment, exactly as Task 4b did in `_handler.ts:220`. Task 6 exchanges the literal for the bank value.

**Important consequence:** in production the provider continues `'waha'`, so `banRisk` continues `true` and **nothing changes its behavior** — `gates.csv` must come out identical to the baseline again. The `banRisk: false` branch is exercised only by testing this task, injecting `provider: 'meta_cloud'` into ctx. This is expected and is the design: the channel that truly disarms it is born in Phase 3b.

- [ ] **Step 1: Write the test that fails**

The repo **has no shared fixture** from `GateContext` — each gate test builds its own (see `tests/invariants/case-guardrail.test.ts:32`). Follow the same pattern:

```ts
// tests/unit/gate-pacing-capability.test.ts
import { describe, expect, it } from 'vitest';
import { pacingGate, type GateContext } from '@/lib/agent-engine/guardrails/before-send';
import { PACING_DEFAULTS } from '@/lib/agent-engine/pacing/defaults';
import { SPINNING_DEFAULTS } from '@/lib/agent-engine/spinning/defaults';

// Espelha o baseCtx de tests/invariants/case-guardrail.test.ts:32 — copie de lá os
// campos obrigatórios do GateContext vigente e sobrescreva só o que o caso exige.
function baseCtx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    body: 'oi',
    provider: 'waha',
    pacing: { knobs: PACING_DEFAULTS, sentToday: 0, lastSentAt: null, numberActivatedAt: null },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    lgpd: null,
    promise: { table: null },
    ...overrides,
  } as GateContext;
}

describe('gate de pacing respeita a capability do canal', () => {
  it('em canal SEM risco de ban, o gate registra skipped — não pass silencioso', () => {
    const v = pacingGate.evaluate(baseCtx({ provider: 'meta_cloud' }));
    expect(v.pass).toBe(true);
    expect(v.skipped).toBe('not_applicable');   // a doutrina exige o registro
  });

  it('em canal COM risco de ban, o gate avalia normalmente', () => {
    const v = pacingGate.evaluate(baseCtx({ provider: 'waha' }));
    expect(v.skipped).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
pnpm exec vitest run gate-pacing-capability
```

Expected: FAIL — `skipped` does not yet exist in the verdict type.

- [ ] **Step 3: Implementar**

Add `skipped?: 'not_applicable'` to the verdict type, and `pacingGate`:

```ts
const caps = capabilitiesOf(ctx.provider);
if (!caps.banRisk) return { pass: true, skipped: 'not_applicable' };
```

Propagate `skipped` until the writing in `before_send_traces` — a gate that does not apply **appears in the trace**, does not disappear from it (invariant 4 of the doctrine).

- [ ] **Step 4: Run and confirm that passes**

```bash
pnpm exec vitest run gate-pacing-capability   # 2 passed
npm run test:unit && npm run typecheck && npm run lint
```

- [ ] **Step 5: Prove that WAHA has not changed**

Replay the journey; `diff` of `gates.csv` against the baseline. Since no session is `meta_cloud` yet, the CSV has to be **identical**.

- [ ] **Step 6: HANDOFF + commit**

```bash
git add lib/agent-engine/guardrails/before-send.ts tests/unit/gate-pacing-capability.test.ts HANDOFF-canais-oficial.md
git commit -m "feat(canais): pacing desarma por capability e registra skipped no trace"
```

---

## Task 6: `provider` in schema

**Files:**
- Create: `supabase/migrations/<timestamp>_00NN_channel_provider.sql`
- Modify: `supabase/baseline.sql` (idempotent appendix at the end)
- Modify: `supabase/migrations/MANIFEST.md`
- Modify: `lib/database.types.ts` (regenerar)
- Test: `tests/invariants/channel-provider-schema.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `channel_sessions.provider` (`'waha' | 'meta_cloud'`, default `'waha'`), `meta_phone_number_id`, `meta_waba_id`, `meta_token_encrypted`.

- [ ] **Step 1: Find the next sequential number**

```bash
ls supabase/migrations/ | tail -3
```

- [ ] **Step 2: Escrever a migration**

```sql
alter table public.channel_sessions
  add column if not exists provider text not null default 'waha',
  add column if not exists meta_phone_number_id text,
  add column if not exists meta_waba_id text,
  add column if not exists meta_token_encrypted bytea;

alter table public.channel_sessions alter column waha_session_name drop not null;

do $$ begin
  alter table public.channel_sessions add constraint channel_sessions_provider_check
    check (provider in ('waha','meta_cloud'));
exception when duplicate_object then null; end $$;

-- tagged union: cada provider exige o SEU identificador
do $$ begin
  alter table public.channel_sessions add constraint channel_sessions_provider_ref_check check (
    (provider = 'waha'       and waha_session_name    is not null) or
    (provider = 'meta_cloud' and meta_phone_number_id is not null)
  );
exception when duplicate_object then null; end $$;

-- um número vive em UM provider: migrar p/ Cloud API desconecta do app.
create unique index if not exists channel_sessions_org_phone_uniq
  on public.channel_sessions (organization_id, phone_number)
  where phone_number is not null;
```

- [ ] **Step 3: Write the invariant test**

```ts
// tests/invariants/channel-provider-schema.test.ts — roda via npm run test:db
it('sessão meta_cloud sem phone_number_id é rejeitada pelo banco', async () => {
  await expect(insertSession({ provider: 'meta_cloud', meta_phone_number_id: null }))
    .rejects.toThrow(/channel_sessions_provider_ref_check/);
});

it('duas sessões com o mesmo telefone na mesma org são rejeitadas', async () => {
  await insertSession({ provider: 'waha', phone_number: '+5531999998888' });
  await expect(insertSession({ provider: 'meta_cloud', phone_number: '+5531999998888' }))
    .rejects.toThrow(/channel_sessions_org_phone_uniq/);
});
```

- [ ] **Step 4: Apply and prove that existing sessions survived**

```bash
psql "$DATABASE_URL" -c "select count(*) from channel_sessions"          # ANTES
npx supabase db push
psql "$DATABASE_URL" -c "select provider, count(*) from channel_sessions group by 1"  # DEPOIS
npm run test:db
```

Expected: every pre-existing line with `provider='waha'`; total count **unchanged**.

- [ ] **Step 5: Mirror the baseline and prove on a disposable Postgres**

Add the same SQL to the `supabase/baseline.sql` appendix with the label `-- ---- channel provider (migration 00NN) ----`, and validate the two self-host kit paths:

```bash
docker run -d --name pgtest -e POSTGRES_PASSWORD=x -p 55432:5432 pgvector/pgvector:pg17
psql "postgres://postgres:x@localhost:55432/postgres" -v ON_ERROR_STOP=1 -f supabase/baseline.sql  # install
psql "postgres://postgres:x@localhost:55432/postgres" -f supabase/baseline.sql                     # update (re-aplica)
```

Expected: both without error. **This step is not optional** — migration that does not reach the baseline does not reach the self-hosters.

- [ ] **Step 6: MANIFEST + regenerar tipos + commit**

```bash
npm run typecheck && npm run lint
git add supabase/ lib/database.types.ts tests/invariants/channel-provider-schema.test.ts HANDOFF-canais-oficial.md
git commit -m "feat(canais): provider em channel_sessions + tagged union e unicidade de número"
```

---

## Task 7: O lint que impede o vazamento

**Files:**
- Create: `scripts/lint-channels.ts`
- Modify: `package.json` (script `lint:channels`, e incluir em `gov:verify`)

**Interfaces:**
- Consumes: nothing.
- Produces: `npm run lint:channels` — exit 1 if a provider name appears outside `lib/channels/`.

> It is this lint that guarantees invariant 1 of the doctrine **from now on**, without depending on anyone remembering it. The repo does not yet have any lint of this type — the `scripts/lint-pacing.ts` mentioned in `lib/agent-engine/pacing/defaults.ts`'s comment **does not exist here** (it was in the harness repo). This is the first.

- [ ] **Step 1: Escrever o lint**

`.nvmrc` fixes node 20, where `fs.globSync` does not exist — so the scan is an 8-line recursive walk instead of a glob. No new dependency.

```ts
// scripts/lint-channels.ts
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FORBIDDEN = /\b(waha|WAHA|meta_cloud|graph\.facebook\.com)\b/;
const ROOTS = ['app', 'lib', 'components', 'workers'];
const ALLOWED = [
  /^lib\/channels\//, /^lib\/waha\//,          // lib/waha some quando a Fase 3 absorver
  /^lib\/database\.types\.ts$/,
];

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const offenders = ROOTS.flatMap(walk)
  .filter((f) => !ALLOWED.some((re) => re.test(f)))
  .filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')));

if (offenders.length) {
  console.error('Nome de provider fora de lib/channels/ (doutrina restricao-de-canal, invariante 1):');
  for (const f of offenders) console.error(`  ${f}`);
  process.exit(1);
}
console.log('lint-channels: ok');
```

- [ ] **Step 2: Rotate and see the real list of offenders**

```bash
npx tsx scripts/lint-channels.ts
```

Expected: FAILS, listing files that still leak (expected: `lib/ai/runtime/agent.ts`, `app/api/v1/channel-sessions/*`, `app/onboarding/connect-whatsapp/page.tsx`, `lib/agent-engine/edge/crm/session-reconciler.ts`). **Note the list in HANDOFF** — it is the exact scope of the next step.

- [ ] **Step 3: Clear each offender**

One at a time, running the lint between each one. Swap direct import from `lib/waha/*` to `getAdapter()` / `capabilitiesOf()`. Where it is UI text ("connect WhatsApp"), replace with channel-neutral copy.

- [ ] **Step 4: Green and connected to IC**

```bash
npx tsx scripts/lint-channels.ts            # ok
npm run test:unit && npm run typecheck && npm run lint
```

Acrescentar a `package.json`: `"lint:channels": "tsx scripts/lint-channels.ts"` e incluir em `gov:verify`.

- [ ] **Step 5: A prova final da Fase — jornada completa + diff contra a baseline**

Repeat Task 0 steps 3–5 whole. Phase 0–2 acceptance criteria:
- `unit.txt` and `e2e.txt`: same green tests (plus new ones)
- `gates.csv`: **identical** to baseline
- screenshots: visualmente iguais

- [ ] **Step 6: HANDOFF de fechamento + commit**

```bash
git add scripts/lint-channels.ts package.json evidence/channels/phase2/ HANDOFF-canais-oficial.md
git commit -m "feat(canais): lint reprova nome de provider fora de lib/channels"
```

---

## Living System Checklist — Seam de Canais (Fases 0–2)

```
[ ] Quem me alimenta?  channel_sessions.provider (banco) → capabilitiesOf()
[ ] Quem eu alimento?  before_send (gate pacing), _handler (envio), Console de knobs
[ ] Que atividade/log eu emito?  before_send_traces com skipped:'not_applicable'
[ ] Onde eu apareço na tela?  N/A NESTA FASE — justificado: refactor sem superfície nova.
    A superfície (seletor de canal, tela de templates) é entregável obrigatório da Fase 3a,
    e o invariante 6 do sistema vivo é cobrado LÁ. Nenhuma configuração nova nasce aqui.
[ ] Qual meu mecanismo anti-morte?  lint-channels no gov:verify — o seam não se degrada sozinho
[ ] Qual a continuidade IA↔humano?  N/A nesta fase (nenhum handoff novo)
[ ] Atualizei o mapa vivo?  docs/architecture/*.json ganha o nó "channels" com arestas
    → before_send e → messages/_handler (Task 7, antes do commit final)
```

---

## Next phases (own plans)

Each one becomes its own file at `docs/superpowers/plans/`, written **after** the previous one is green and vivid:

- **Phase 3a** — `deriveTemplateContract` + sync via webhook + template screen. *Blocks 3b: the contract must exist before the sender.*
- **Phase 3b** — adapter Meta Cloud (send + webhook + media), hand-pasted BYO credentials. **Requires external resource:** App Meta + trial number + public webhook URL.
- **Phase 4** — gate `messaging-window`, template fallback in follow-up, template proposal by the agent.
- **Phase 5 — credential per session, with screen** (NOT Embedded Signup; see `docs/doctrine/channel-restriction.md`, section "Embedded Signup does not fit in self-host").
