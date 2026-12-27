import { DEFAULT_CHANNEL_PROVIDER } from '@/lib/channels';
import { describe, it, expect, vi } from 'vitest';
import { tool } from '../edge/llm/run-model-call';
import { z } from 'zod';
import { applyPreviewPolicy, newPreviewResult, scenarioContext, type TurnPreview } from './preview';
import { evaluateBeforeSend, type GateContext } from '../guardrails/before-send';
import { PACING_DEFAULTS } from '../pacing/defaults';
import { SPINNING_DEFAULTS } from '../spinning/defaults';

// A prévia não faz rede: a guarda anti-SSRF (C6) não pode ser chamada aqui.
const mocks = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup, default: { lookup: mocks.lookup } }));

const gate = (): GateContext => ({
  now: new Date('2026-09-07T15:00:00Z'),
  body: 'Olá, posso ajudar?',
  optedOut: false,
  provider: DEFAULT_CHANNEL_PROVIDER,
  messagingWindow: { lastInboundAt: new Date('2026-09-07T14:00:00Z') },
  pacing: {
    knobs: PACING_DEFAULTS,
    state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
    crmDailyLimit: null,
  },
  spinning: { knobs: SPINNING_DEFAULTS, window: [] },
  promise: { table: null },
  semanticPromise: null,
  disclosure: { template: null, isFirstOutbound: false, mode: 'inject' },
  lgpd: null,
  casesEnabled: false,
  hasOpenCase: false,
  openedCaseThisTurn: false,
});

const preview = () =>
  ({
    kind: 'sandbox',
    organizationId: 'real-org',
    runId: 'preview-run',
    contactId: null,
    channelId: null,
    agent: {},
    context: scenarioContext([]),
    result: newPreviewResult(),
  }) as TurnPreview;

const definition = (execute: (args: unknown) => unknown) =>
  tool({
    inputSchema: z.object({ body: z.string().optional() }),
    execute: async (args) => execute(args),
  });

async function execute(t: ReturnType<typeof applyPreviewPolicy>, name: string, args: unknown = {}) {
  return t[name]!.execute!(args, { toolCallId: 'test', messages: [], context: undefined });
}

describe('send_message preview with imagem_url fetches and sends nothing', () => {
  it('accepted URL format reports a would-send photo without calling channel or network guard', async () => {
    mocks.lookup.mockReset();
    const send = vi.fn(),
      p = preview();
    const tools = applyPreviewPolicy({ send_message: definition(send) }, p, gate(), () => []);
    const r = await execute(tools, 'send_message', {
      body: 'Olá, posso ajudar?',
      imagem_url: 'https://exemplo.test/receitas/casa-1.jpg',
    });
    expect(send).not.toHaveBeenCalled();
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(r).toMatchObject({ ok: true, foto_enviada: false, foto_prevista: 'formato_aceito' });
    expect(p.result.candidates).toHaveLength(1);
  });

  it('URL returned by no tool this turn: preview warns text would send without a photo', async () => {
    const p = preview();
    const tools = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      p,
      gate(),
      () => [],
      undefined,
      undefined,
      undefined,
      undefined,
      (url) => url === 'https://exemplo.test/receitas/outra.jpg',
    );
    const r = await execute(tools, 'send_message', {
      body: 'Olá, posso ajudar?',
      imagem_url: 'https://exemplo.test/receitas/casa-1.jpg',
    });
    expect(r).toMatchObject({ ok: true, foto_enviada: false, foto_prevista: 'refused: url_fora_dos_resultados' });
    expect(p.result.warnings.map((w) => w.code)).toContain('imagem_recusada');
  });

  it('rejected URL extension: preview warns text would send without a photo', async () => {
    const p = preview();
    const tools = applyPreviewPolicy({ send_message: definition(vi.fn()) }, p, gate(), () => []);
    const r = await execute(tools, 'send_message', {
      body: 'Olá, posso ajudar?',
      imagem_url: 'https://exemplo.test/receitas/casa-1.gif',
    });
    expect(r).toMatchObject({ ok: true, foto_enviada: false, foto_prevista: 'recusada_pelo_formato: extensao_nao_aceita' });
    expect(p.result.warnings.map((w) => w.code)).toContain('imagem_recusada');
  });

  it('imagem_url together with produto_codigo: instructive preview error, no proposal', async () => {
    const p = preview();
    const send = vi.fn();
    const tools = applyPreviewPolicy({ send_message: definition(send) }, p, gate(), () => []);
    const r = await execute(tools, 'send_message', {
      body: 'Olá, posso ajudar?',
      imagem_url: 'https://exemplo.test/receitas/casa-1.jpg',
      produto_codigo: 'IP15',
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'imagem_e_produto_juntos' } });
    expect(p.result.candidates).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });
});
