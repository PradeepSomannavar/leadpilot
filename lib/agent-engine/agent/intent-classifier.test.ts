import { describe, expect, it, vi } from 'vitest';

import { montarFatosDoCrm } from '@/lib/leads/fatos-do-crm-no-prompt';

import { buildClassifierPrompt, parseIntentVerdict, classifyIntent } from './intent-classifier';

const members = [
  { agentId: 'a1', intentName: 'vendas', intentDescription: 'Quer comprar ou saber preço', examples: ['quanto custa'] },
  { agentId: 'a2', intentName: 'suporte', intentDescription: 'Problema técnico', examples: [] },
];
const router = { id: 'r1', name: 'R', classifierModel: 'claude-haiku-4-5',
    classifierProvider: null, sticky: true, minConfidence: 0.6, fallbackAgentId: null, members };

describe('buildClassifierPrompt', () => {
  it('lists intents with descriptions and the none option', () => {
    const p = buildClassifierPrompt(members, 'quanto custa o plano?');
    expect(p).toContain('vendas');
    expect(p).toContain('Quer comprar ou saber preço');
    expect(p).toContain('suporte');
    expect(p).toContain('none');
    expect(p).toContain('quanto custa o plano?');
  });

  it('recent context precedes the classification message in received order with Lead/Agent labels', () => {
    const p = buildClassifierPrompt(members, 'Primeira', [
      { direction: 'inbound', body: 'Quero marcar uma consulta' },
      { direction: 'outbound', body: 'Qual data prefere: a primeira ou a segunda?' },
    ]);
    const positions = [
      'Contexto recente da conversa',
      'Lead: Quero marcar uma consulta',
      'Agente: Qual data prefere: a primeira ou a segunda?',
      'Mensagem do lead a classificar:\nPrimeira',
    ].map((excerpt) => p.indexOf(excerpt));
    expect(positions.every((i) => i >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('without context, prompt matches the pre-context version byte for byte', () => {
    const before = [
      'You\'re an auxiliary intent classifier (you DON\'T reply to the lead).',
      'Possible intents:',
      '- vendas: Quer comprar ou saber preço. Exemplos: quanto custa.',
      '- suporte: Problema técnico.',
      '- none: none of the intents above applies.',
      '',
      'Lead message to classify:',
      'oi',
      '',
      'Reply ONLY JSON: {"intent": "<exact name of an intent from the list or none>", "confidence": <0 to 1>}',
    ].join('\n');
    expect(buildClassifierPrompt(members, 'oi')).toBe(before);
    expect(buildClassifierPrompt(members, 'oi', [])).toBe(before);
  });

  it('masks customer data in CRM fact names while retaining ordinary names (#3917)', () => {


    const withData = buildClassifierPrompt(members, 'oi', [], montarFatosDoCrm(
      [{ funil: 'Sales', etapa: 'Ligar 11 98765-4321' }],
      ['cpf 123.456.789-09', 'ana@exemplo.com'],
    ));
    expect(withData).toContain('This contact\'s CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):');
    expect(withData).toContain('- Pipeline "Vendas", etapa "Ligar [PHONE]": OPEN deal');
    expect(withData).not.toContain('98765');
    expect(withData).not.toContain('123.456.789-09');
    expect(withData).not.toContain('ana@exemplo.com');

    const common = buildClassifierPrompt(members, 'oi', [], montarFatosDoCrm(
      [{ funil: 'Experiência', etapa: 'Pós-viagem' }],
      ['cliente'],
    ));
    expect(common).toContain('- Pipeline "Experiência", etapa "Pós-viagem": OPEN deal');
    expect(common).toContain('- Contact\'s tags: cliente');
  });
});

describe('parseIntentVerdict', () => {
  it('extracts intent and confidence from JSON', () => {
    expect(parseIntentVerdict('{"intent":"vendas","confidence":0.9}', members)).toEqual({ intentName: 'vendas', confidence: 0.9 });
  });
  it('accepts JSON surrounded by text', () => {
    expect(parseIntentVerdict('Claro!\n{"intent":"suporte","confidence":0.7}\n', members)).toEqual({ intentName: 'suporte', confidence: 0.7 });
  });
  it('none becomes null intentName', () => {
    expect(parseIntentVerdict('{"intent":"none","confidence":0.2}', members)).toEqual({ intentName: null, confidence: 0.2 });
  });
  it('rejects intents absent from the router (model hallucination)', () => {
    expect(parseIntentVerdict('{"intent":"financeiro","confidence":0.95}', members)).toEqual({ intentName: null, confidence: 0, falhou: true });
  });
  it('invalid JSON becomes a null verdict without throwing', () => {
    expect(parseIntentVerdict('desculpe, não sei', members)).toEqual({ intentName: null, confidence: 0, falhou: true });
  });
  it('JSON without intent is not a response', () => {
    expect(parseIntentVerdict('{"confidence":0.9}', members)).toEqual({ intentName: null, confidence: 0, falhou: true });
  });
  it('clamps confidence outside 0..1', () => {
    expect(parseIntentVerdict('{"intent":"vendas","confidence":7}', members).confidence).toBe(1);
  });
});

describe('classifyIntent', () => {
  it('uses router model and intent_router purpose', async () => {
    const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"vendas","confidence":0.88}' } });
    const out = await classifyIntent({} as never, {} as never,
      { tenantId: 'o1', leadId: 'l1', jobId: 'j1', router, signal: 'quanto custa' },
      { log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never, runModelCall } as never);
    expect(out).toEqual({ intentName: 'vendas', confidence: 0.88 });
    const call = runModelCall.mock.calls[0]![2];
    expect(call.model).toBe('claude-haiku-4-5');
    expect(call.purpose).toBe('intent_router');
  });

  it('carries recent context into the model prompt', async () => {
    const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"vendas","confidence":0.9}' } });
    await classifyIntent({} as never, {} as never,
      { tenantId: 'o1', leadId: 'l1', jobId: 'j1', router, signal: 'Primeira',
        recentMessages: [{ direction: 'outbound', body: 'Qual data prefere?' }] },
      { log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never, runModelCall } as never);
    expect(runModelCall.mock.calls[0]![2].messages[0].content).toContain('Agente: Qual data prefere?');
  });

  it('model failure returns null for caller fallback and does NOT throw', async () => {
    const runModelCall = vi.fn().mockRejectedValue(new Error('model not enabled'));
    const warn = vi.fn();
    const out = await classifyIntent({} as never, {} as never,
      { tenantId: 'o1', leadId: 'l1', jobId: 'j1', router, signal: 'oi' },
      { log: { info: vi.fn(), warn, error: vi.fn() } as never, runModelCall } as never);
    expect(out).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});

describe('classifyIntent — classifier provider', () => {
  const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) as never;

  it('routers with a custom provider send llmOverride alongside the model', async () => {
    const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"vendas","confidence":0.9}' } });
    await classifyIntent({} as never, {} as never,
      {
        tenantId: 'o1', leadId: null, jobId: null, signal: 'quanto custa',
        router: { ...router, classifierModel: 'gpt-5-mini', classifierProvider: 'openai' },
      },
      { log: log(), runModelCall } as never);
    const call = runModelCall.mock.calls[0]![2];
    expect(call.model).toBe('gpt-5-mini');

    expect(call.llmOverride).toEqual({ provider: 'openai' });
  });

  it('no custom provider means NO override; the organization still decides', async () => {
    const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"vendas","confidence":0.9}' } });
    await classifyIntent({} as never, {} as never,
      {
        tenantId: 'o1', leadId: null, jobId: null, signal: 'oi',
        router: { ...router, classifierProvider: null },
      },
      { log: log(), runModelCall } as never);
    expect(runModelCall.mock.calls[0]![2]).not.toHaveProperty('llmOverride');
  });
});
