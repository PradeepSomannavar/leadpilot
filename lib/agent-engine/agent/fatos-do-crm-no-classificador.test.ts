import { describe, expect, it, vi } from 'vitest';

import { buildClassifierPrompt, classifyIntent } from './intent-classifier';

const members = [
  {
    agentId: 'a-clara',
    intentName: 'vendas',
    intentDescription: 'Viagem nova, orçamento, primeiro contato ou saudação sem assunto',
    examples: ['quanto custa', 'bom dia'],
  },
  {
    agentId: 'a-heloisa',
    intentName: 'pos_venda',
    intentDescription: 'Cliente que já fechou a viagem — experiência, pós-viagem',
    examples: ['minha viagem foi ótima'],
  },
];

const router = {
  id: 'r1', name: 'R', classifierModel: 'claude-haiku-4-5', classifierProvider: null,
  sticky: true, minConfidence: 0.6, fallbackAgentId: null, members,
};


const factsFromCustomerWithTripClosed = {
  funis: [{ funil: 'Experiência', etapas: ['Pós-viagem'] }],
  etiquetas: ['cliente', 'viagem-fechada'],
  funisOmitidos: 0,
  etiquetasOmitidas: 0,
};

describe('#3917 — CRM facts in the classifier prompt', () => {
  it('the contact\'s OPEN deal pipeline and stage enter the prompt', () => {
    const p = buildClassifierPrompt(members, 'Bom dia! Tudo bem?', [], factsFromCustomerWithTripClosed);
    expect(p).toContain('This contact\'s CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):');
    expect(p).toContain('Funil "Experiência"');
    expect(p).toContain('Pós-viagem');
    expect(p).toContain('negócio ABERTO');
  });

  it('contact tags enter the prompt', () => {
    const p = buildClassifierPrompt(members, 'Bom dia! Tudo bem?', [], factsFromCustomerWithTripClosed);
    expect(p).toContain('Etiquetas do contato: cliente, viagem-fechada');
  });

  it('facts block comes AFTER intents and BEFORE the message to classify', () => {
    const p = buildClassifierPrompt(members, 'Bom dia! Tudo bem?', [], factsFromCustomerWithTripClosed);
    const positions = [
      '- none: none of the intents above applies.',
      'Fatos do CRM deste contato',
      'Mensagem do lead a classificar:\nBom dia! Tudo bem?',
    ].map((excerpt) => p.indexOf(excerpt));
    expect(positions.every((i) => i >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('facts header warns that facts are NOT the classification target', () => {
    const p = buildClassifierPrompt(members, 'Agradeço', [], factsFromCustomerWithTripClosed);
    expect(p).toContain('This contact\'s CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):');

    expect(p).toContain('Reply ONLY JSON:');
    expect(p).toContain('"intent"');
  });

  it('no facts means the previous prompt byte for byte, without phantom text', () => {
    const withoutFacts = { funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 };
    const before = buildClassifierPrompt(members, 'oi');
    expect(buildClassifierPrompt(members, 'oi', [], null)).toBe(before);
    expect(buildClassifierPrompt(members, 'oi', [], withoutFacts)).toBe(before);
    expect(before).not.toContain('Fatos do CRM');
  });

  it('capped list STATES truncation instead of pretending completeness', () => {
    const p = buildClassifierPrompt(members, 'ok', [], {
      funis: [{ funil: 'Experiência', etapas: ['Pós-viagem'] }],
      etiquetas: ['cliente'],
      funisOmitidos: 2,
      etiquetasOmitidas: 12,
    });
    expect(p).toContain('mais 2 funil(is) e 12 etiqueta(s)');
    expect(p).toContain('não é completa');
  });

  it('facts block contains no phone/email/document', () => {
    const p = buildClassifierPrompt(members, 'Bom dia', [], factsFromCustomerWithTripClosed);
    expect(p).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/); // CPF
    expect(p).not.toMatch(/\+?\d{2}\s?\(?\d{2}\)?\s?9?\d{4}-?\d{4}/);
    expect(p).not.toContain('@');
  });

  it('classifyIntent carries facts to the message received by the MODEL', async () => {
    const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"pos_venda","confidence":0.82}' } });
    const out = await classifyIntent({} as never, {} as never,
      {
        tenantId: 'o1', leadId: 'contato-1', jobId: 'j1', router, signal: 'Bom dia! Tudo bem?',
        fatosDoCrm: factsFromCustomerWithTripClosed,
      },
      { log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never, runModelCall } as never);
    expect(out).toEqual({ intentName: 'pos_venda', confidence: 0.82 });
    const contentLocal = (runModelCall.mock.calls[0]![2] as { messages: { content: string }[] }).messages[0]!.content;
    expect(contentLocal).toContain('Funil "Experiência"');
    expect(contentLocal).toContain('Etiquetas do contato: cliente, viagem-fechada');
  });

  it('without facts, classifyIntent sends the previous prompt with no new output fields', async () => {
    const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"vendas","confidence":0.7}' } });
    await classifyIntent({} as never, {} as never,
      { tenantId: 'o1', leadId: 'contato-1', jobId: 'j1', router, signal: 'oi' },
      { log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never, runModelCall } as never);
    const contentLocal2 = (runModelCall.mock.calls[0]![2] as { messages: { content: string }[] }).messages[0]!.content;
    expect(contentLocal2).toBe(buildClassifierPrompt(members, 'oi', [], null));
    expect(contentLocal2).not.toContain('Fatos do CRM');
  });
});
