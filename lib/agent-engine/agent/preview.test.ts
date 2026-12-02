import { DEFAULT_CHANNEL_PROVIDER } from '@/lib/channels';
import { describe, it, expect, vi } from 'vitest';
import { tool } from '../edge/llm/run-model-call';
import { z } from 'zod';
import {
  applyPreviewPolicy,
  blocoDeNotasDaPrevia,
  lerNotaDaPrevia,
  newPreviewResult,
  PREVIEW_NOTES_INLINE_MAX_TOKENS,
  scenarioContext,
  type TurnPreview,
} from './preview';
import { renderNotesIndexBlock } from './lead-notes';
import { countPayloadTokens } from '@/lib/ai/estimativa-de-tokens';
import { evaluateBeforeSend, type GateContext } from '../guardrails/before-send';
import { marcarLeituraRemota } from '@/lib/mcp/servidor-externo/leitura-remota';
import { PACING_DEFAULTS } from '../pacing/defaults';
import { SPINNING_DEFAULTS } from '../spinning/defaults';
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
describe('preview policy shares gates and contains side effects', () => {
  it('registers text and mutation proposals without calling either operational executor', async () => {
    const send = vi.fn(),
      write = vi.fn(),
      p = preview();
    const tools = applyPreviewPolicy(
      { send_message: definition(send), update_lead_state: definition(write) },
      p,
      gate(),
      () => [],
    );
    await execute(tools, 'update_lead_state', { stage: 'qualified' });
    await execute(tools, 'send_message', { body: 'Olá, posso ajudar?' });
    expect(send).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(p.result.proposals).toHaveLength(1);
    expect(p.result.candidates[0]?.body).toBe('Olá, posso ajudar?');
  });
  it('uses exactly the real opt-out decision and prevents a simulated candidate too', async () => {
    const p = preview(),
      ctx = { ...gate(), optedOut: true },
      spy = vi.fn();
    const tools = applyPreviewPolicy({ send_message: definition(spy) }, p, ctx, () => []);
    await execute(tools, 'send_message', { body: ctx.body });
    expect(p.result.candidates).toEqual([]);
    expect(p.result.impediments[0]?.code).toBe(evaluateBeforeSend(ctx).veto?.code);
    expect(spy).not.toHaveBeenCalled();
  });
  it('keeps knowledge reads real and preserves independently generated citations', async () => {
    const read = vi.fn(async () => ({
        ok: true,
        results: [{ content: 'Conhecimento autorizado' }],
      })),
      p = preview();
    const tools = applyPreviewPolicy(
      { search_knowledge: definition(read), send_message: definition(vi.fn()) },
      p,
      gate(),
      () => [],
    );
    await execute(tools, 'search_knowledge');
    await execute(tools, 'send_message', { body: 'Conhecimento autorizado' });
    expect(read).toHaveBeenCalledOnce();
    expect(p.result.candidates).toHaveLength(1);
  });
  it('fails closed for unknown capability and never invokes it', async () => {
    const p = preview(),
      spy = vi.fn();
    const tools = applyPreviewPolicy({ hidden_mutation: definition(spy) }, p, gate(), () => []);
    await execute(tools, 'hidden_mutation');
    expect(spy).not.toHaveBeenCalled();
    expect(p.result.impediments[0]?.code).toBe('unknown_preview_tool');
  });
  it('runs only the remote MCP tool pickToolsFromMcp classified as read', async () => {
    const p = preview(),
      readLocal = vi.fn().mockResolvedValue({ itens: [] }),
      withoutHint = vi.fn(),
      native = vi.fn();
    (p.agent as { toolIds: string[] }).toolIds = [
      'mcp_externo:leitura:buscar_produtos',
      'mcp_externo:leitura:cancelar_pedido',
      'mcp_externo:leitura:hidden_mutation',
    ];
    const tools = applyPreviewPolicy(
      {
        buscar_produtos: marcarLeituraRemota(definition(readLocal)),
        cancelar_pedido: definition(withoutHint),
        hidden_mutation: definition(native),
      },
      p,
      gate(),
      () => [],
    );
    await execute(tools, 'buscar_produtos', { body: 'colar 925' });
    await execute(tools, 'cancelar_pedido');
    await execute(tools, 'hidden_mutation');
    expect(readLocal).toHaveBeenCalledOnce();
    expect(withoutHint).not.toHaveBeenCalled();
    expect(native).not.toHaveBeenCalled();
    expect(p.result.impediments.map((i) => i.message)).toEqual([
      'cancelar_pedido',
      'hidden_mutation',
    ]);
  });
  it('does not mutate the original gate context when disclosure amends a body', () => {
    const ctx = {
      ...gate(),
      disclosure: {
        template: 'Sou assistente virtual.',
        isFirstOutbound: true,
        mode: 'inject' as const,
      },
    };
    const before = structuredClone(ctx);
    const result = evaluateBeforeSend(ctx);
    expect(ctx).toEqual(before);
    expect(result.trace.length).toBeGreaterThan(1);
  });
});

it('refreshes agenda read state for each candidate while writes stay proposals', async () => {
  const p = preview();
  p.contactId = 'actual-contact';
  let called = false;
  const ctx = { ...gate(), agenda: { active: true, ferramentas: ['crm_find_free_slots'], toolCalledThisTurn: false } };
  const tools = applyPreviewPolicy(
    {
      crm_find_free_slots: definition(() => {
        called = true;
        return { ok: true, slots: [] };
      }),
      send_message: definition(vi.fn()),
    },
    p,
    ctx,
    () => [],
    undefined,
    () => ({ agenda: { active: true, ferramentas: ['crm_find_free_slots'], toolCalledThisTurn: called } }),
  );
  await execute(tools, 'send_message', { body: 'Vou verificar o horário para você.' });
  expect(p.result.impediments.some((i) => i.code === 'agenda_stall_sem_ferramenta')).toBe(true);
  await execute(tools, 'crm_find_free_slots');
  await execute(tools, 'send_message', { body: 'Vou verificar o horário para você.' });
  expect(p.result.candidates).toHaveLength(1);
});
it('uses only supplied in-memory sample contact in sandbox', () => {
  const context = scenarioContext([], { name: 'Maria Cenário', phone: '+5511999999999' });
  expect(context.context.contact.name).toBe('Maria Cenário');
  expect(context.context.contact.phone).toBe('+5511999999999');
});

describe('preview: calling open_human_case counts as an open case for the lock (#4592)', () => {

  const phraseOfWait = 'Vou verificar com a equipe e já te retorno, aguarde um pouquinho por aqui.';
  const caseValid = {
    title: 'Voo cancelado',
    summary: 'Cliente pede reembolso da passagem cancelada.',
    blocker: 'Estorno fora do playbook e exige decisão de uma pessoa.',
  };
  const contextCases = () => ({ ...gate(), casesEnabled: true });

  it('valid payload and tool call release the waiting phrase without writing anything', async () => {
    const p = preview(),
      runOfReal = vi.fn(),
      send = vi.fn();
    const tools = applyPreviewPolicy(
      { open_human_case: definition(runOfReal), send_message: definition(send) },
      p,
      contextCases(),
      () => [],
    );
    const proposal = await execute(tools, 'open_human_case', caseValid);

    expect(proposal).toMatchObject({ ok: true, status: 'proposal_only' });
    await execute(tools, 'send_message', { body: phraseOfWait });
    expect(p.result.impediments).toEqual([]);
    expect(p.result.candidates.map((c) => c.body)).toEqual([phraseOfWait]);
    expect(p.result.proposals).toEqual([{ tool: 'open_human_case', arguments: caseValid }]);

    expect(runOfReal).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('without the call, the lock vetoes the same phrase as before', async () => {
    const p = preview(),
      runOfRealLocal = vi.fn();
    const tools = applyPreviewPolicy(
      { open_human_case: definition(runOfRealLocal), send_message: definition(vi.fn()) },
      p,
      contextCases(),
      () => [],
    );
    await execute(tools, 'send_message', { body: phraseOfWait });
    expect(p.result.impediments.map((i) => i.code)).toEqual(['case_promise_without_case']);
    expect(p.result.candidates).toEqual([]);
    expect(runOfRealLocal).not.toHaveBeenCalled();
  });

  it('invalid payload does not mark the case; lock still vetoes', async () => {
    const p = preview(),
      runOfRealLocal2 = vi.fn();
    const tools = applyPreviewPolicy(
      { open_human_case: definition(runOfRealLocal2), send_message: definition(vi.fn()) },
      p,
      contextCases(),
      () => [],
    );

    await execute(tools, 'open_human_case', { ...caseValid, status: 'resolved' });
    await execute(tools, 'send_message', { body: phraseOfWait });
    expect(p.result.impediments.map((i) => i.code)).toEqual(['case_promise_without_case']);
    expect(p.result.candidates).toEqual([]);
    expect(runOfRealLocal2).not.toHaveBeenCalled();
  });
});


describe('commercial protection: tool and preview agree', () => {
  it.each(['Os óculos custam R$ 299,90.', 'Pode pagar em 10x.', 'Temos desconto de 15%.'])
    ('blocks the same text without invoking transport: %s', async body => {
      const p = preview(), send = vi.fn(), ctx = { ...gate(), body, commercialRestrictionEnforced: true };
      const direct = evaluateBeforeSend(ctx);
      const tools = applyPreviewPolicy({ send_message: definition(send) }, p, ctx, () => []);
      await execute(tools, 'send_message', { body });
      expect(direct.veto?.code).toBe('commercial_requires_human');
      expect(p.result.impediments[0]?.code).toBe(direct.veto?.code);
      expect(p.result.candidates).toEqual([]);
      expect(p.result.proposals).toContainEqual({ tool: 'crm_request_human_handoff', arguments: {
        reason: 'Amounts and negotiation: human-only support.',
      } });
      expect(send).not.toHaveBeenCalled();
    });
  it('retains literal addresses and leaves unrestricted organizations unchanged', async () => {
    const p = preview(), body = 'Rua das Flores, 2054';
    await execute(applyPreviewPolicy({ send_message: definition(vi.fn()) }, p,
      { ...gate(), commercialRestrictionEnforced: true }, () => []), 'send_message', { body });
    expect(p.result.candidates[0]?.body).toBe(body);
    expect(evaluateBeforeSend({ ...gate(), body: 'São R$ 299,90.' }).veto).toBeNull();
  });
});

describe('preview notes: inline cap and index', () => {
  const long = (i: number) => ({
    id: `n${i}`,
    headline: `Nota ${i}`,
    body: `CORPO-LONGO-${i} ` + 'x'.repeat(4_000),
  });

  it('no notes means an empty inline block, matching previous output', () => {
    expect(blocoDeNotasDaPrevia([], 500)).toEqual({ bloco: '', inline: true });
  });

  it('short notes appear whole in the previous "headline: corpo" format', () => {
    const notesLocal = [
      { id: 'n1', headline: 'Prefere manhã', body: 'CORPO-SENTINELA-91' },
      { id: 'n2', headline: 'Tem filho', body: 'Dois anos' },
    ];
    expect(blocoDeNotasDaPrevia(notesLocal, 500)).toEqual({
      bloco: 'Prefere manhã: CORPO-SENTINELA-91\nTem filho: Dois anos',
      inline: true,
    });
  });

  it('above the cap, uses the real turn index without bodies', () => {
    const notesLocal2 = [0, 1, 2, 3].map(long);
    const inline = notesLocal2.map((n) => n.headline + ': ' + n.body).join('\n');
    expect(countPayloadTokens(inline)).toBeGreaterThan(PREVIEW_NOTES_INLINE_MAX_TOKENS);
    const r = blocoDeNotasDaPrevia(notesLocal2, 500);
    expect(r.inline).toBe(false);
    expect(r.bloco).toBe(renderNotesIndexBlock(notesLocal2, 500));
    expect(r.bloco).toContain('- [n0] Nota 0');
    expect(r.bloco).not.toContain('CORPO-LONGO-');
  });

  it('inline get_lead_note returns all notes without ids, matching previous response', () => {
    const notesLocal3 = [{ id: 'n1', headline: 'Prefere manhã', body: 'CORPO-SENTINELA-91' }];
    expect(lerNotaDaPrevia(notesLocal3, true, { note_id: 'qualquer' })).toEqual({
      ok: true,
      notes: [{ headline: 'Prefere manhã', body: 'CORPO-SENTINELA-91' }],
    });
  });

  it('indexed get_lead_note returns ONE body by id in real-tool format', () => {
    const notesLocal4 = [0, 1].map(long);
    expect(lerNotaDaPrevia(notesLocal4, false, { note_id: ' n1 ' })).toEqual({
      ok: true,
      note_id: 'n1',
      body: notesLocal4[1]!.body,
    });
  });

  it('unknown or missing id in the index becomes note_not_found', () => {
    const notesLocal5 = [long(0)];
    for (const args of [{ note_id: 'nao-existe' }, {}, null]) {
      const r = lerNotaDaPrevia(notesLocal5, false, args);
      expect(r.ok).toBe(false);
      expect(r).toMatchObject({ error: { code: 'note_not_found' } });
    }
  });
});
