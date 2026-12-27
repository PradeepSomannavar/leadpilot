import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { tool } from '@/lib/agent-engine/edge/llm/run-model-call';
import {
  applyPreviewPolicy,
  newPreviewResult,
  previewGateContext,
  scenarioContext,
  type TurnPreview,
} from '@/lib/agent-engine/agent/preview';
import { evaluateBeforeSend, type GateContext } from '@/lib/agent-engine/guardrails/before-send';
import type { Logger } from '@/lib/agent-engine/obs/logger';


const NIGHT = new Date('2026-10-04T01:57:58Z');

const DAY = new Date('2026-10-04T15:00:00Z');

const ORG = 'org-do-teste';
const SESSION = 'sessao-do-teste';

function poolWithWindowsConfigured(): pg.Pool {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('window_start_hour'))
        return {
          rows: [
            {
              throttle_ms: null,
              jitter_max_ms: null,
              window_start_hour: 7,
              window_end_hour: 22,
              resposta_start_hour: 0,
              resposta_end_hour: 24,
              atraso_notar_ms: null,
              ms_por_caractere: null,
              atraso_minimo_ms: null,
              atraso_maximo_ms: null,
              allow_sunday: true,
              timezone: 'America/Sao_Paulo',
              warmup_daily_caps: null,
              number_activated_at: null,
              org_timezone: 'America/Sao_Paulo',
            },
          ],
        };
      return { rows: [] };
    }),
  } as unknown as pg.Pool;
}

const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function preview(kind: TurnPreview['kind']): TurnPreview {
  return {
    kind,
    organizationId: ORG,
    runId: 'run-do-teste',
    contactId: null,
    channelId: SESSION,
    agent: {
      casesEnabled: false,
      toolIds: [],
      handoffKeywords: [],
    } as unknown as TurnPreview['agent'],
    context: scenarioContext([]),
    result: newPreviewResult(),
  };
}


async function contextOfPreview(now: Date): Promise<GateContext> {
  const ctx = await previewGateContext(poolWithWindowsConfigured(), preview('assisted'), log, now);

  return { ...ctx, messagingWindow: { lastInboundAt: now } };
}

const definition = (run: (args: unknown) => unknown) =>
  tool({
    inputSchema: z.object({ body: z.string().optional() }).passthrough(),
    execute: async (args) => run(args),
  });

async function call(
  tools: ReturnType<typeof applyPreviewPolicy>,
  name: string,
  args: unknown = {},
): Promise<unknown> {
  return tools[name]!.execute!(args, { toolCallId: 't', messages: [], context: undefined });
}

const ANSWER = 'Que bom! Para eu te ajudar melhor: o chalé seria para lazer, moradia ou locação?';

describe('#2555 the preview evaluates the RESPONSE window, not the trigger window', () => {
  it('outside trigger times (response 0-24) draft is NOT vetoed by outside_window', async () => {
    const ctx = await contextOfPreview(NIGHT);


    expect(ctx.pacing.resposta).toBe(true);

    expect(ctx.pacing.knobs.windowStartHour).toBe(7);
    expect(ctx.pacing.knobs.windowEndHour).toBe(22);
    expect(ctx.pacing.knobs.respostaStartHour).toBe(0);
    expect(ctx.pacing.knobs.respostaEndHour).toBe(24);

    const r = evaluateBeforeSend({ ...ctx, body: ANSWER });
    expect(r.veto).toBeNull();
    expect(r.trace.find((t) => t.gate === 'pacing')).toEqual({ gate: 'pacing', verdict: 'pass' });
  });

  it('without the flag, the SAME context falls into the trigger window — the measured cause of the issue', async () => {
    const ctx = await contextOfPreview(NIGHT);
    const withoutAnswer: GateContext = { ...ctx, pacing: { ...ctx.pacing, resposta: undefined } };

    const r = evaluateBeforeSend({ ...withoutAnswer, body: ANSWER });
    expect(r.veto?.code).toBe('outside_window');
    expect(r.veto?.message).toMatch(/outside the .* window/);
  });
});

describe('the sandbox continues to downgrade the pacing veto to a warning (#2555 does not change the downgrade)', () => {
  it('cap blown: candidate + warning in Testar; the assisted draft remains vetoed', async () => {
    const ctx = await contextOfPreview(DAY);
    const exceeded: GateContext = {
      ...ctx,
      pacing: {
        ...ctx.pacing,
        resposta: undefined,
        state: { lastSentAt: null, sentToday: 999, numberActivatedAt: null },
      },
    };

    const pSandbox = preview('sandbox');
    const sandbox = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      pSandbox,
      exceeded,
      () => [],
    );
    await call(sandbox, 'send_message', { body: ANSWER });

    expect(pSandbox.result.candidates.map((c) => c.body)).toEqual([ANSWER]);
    expect(pSandbox.result.warnings.map((w) => w.code)).toEqual(['warmup_cap']);
    expect(pSandbox.result.warnings[0]!.message).toMatch(/In production this reply wouldn't go out now \(/);
    const pacing = pSandbox.result.candidates[0]!.trace.find((t) => t.gate === 'pacing');
    expect(pacing).toEqual({ gate: 'pacing', verdict: 'skipped', code: 'sandbox_send_embargo' });

    const pAssisted = preview('assisted');
    const assisted = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      pAssisted,
      exceeded,
      () => [],
    );
    await call(assisted, 'send_message', { body: ANSWER });

    expect(pAssisted.result.candidates).toEqual([]);
    expect(pAssisted.result.impediments.map((i) => i.code)).toEqual(['warmup_cap']);
    expect(pAssisted.result.warnings).toEqual([]);
  });

  it('cap blown in a RESPONSE: the preview neither warns nor vetoes (9061)', async () => {
    const ctx = await contextOfPreview(DAY);
    expect(ctx.pacing.resposta).toBe(true);
    const exceeded: GateContext = {
      ...ctx,
      pacing: { ...ctx.pacing, state: { lastSentAt: null, sentToday: 999, numberActivatedAt: null } },
    };

    const pAssisted = preview('assisted');
    const assisted = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      pAssisted,
      exceeded,
      () => [],
    );
    await call(assisted, 'send_message', { body: ANSWER });

    expect(pAssisted.result.candidates.map((c) => c.body)).toEqual([ANSWER]);
    expect(pAssisted.result.impediments).toEqual([]);
    expect(pAssisted.result.warnings).toEqual([]);
  });
});
