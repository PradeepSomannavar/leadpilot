import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  avisarClienteDaTrocaDeAgente,
  montarBlocoDePassagemDoRoteador,
  textoDaPassagemAoCliente,
  type DesfechoDoEnvioDaPassagem,
  type TrocaQuePedeAviso,
} from '@/lib/agent-engine/agent/passagem-do-roteador';

const PHRASE = 'Só um instante: agora quem continua o atendimento é o time de suporte.';

function logOfTest() {
  const rows: Array<{ nivel: string; msg: string; fields?: Record<string, unknown> }> = [];
  return {
    linhas: rows,
    log: {
      info: (msg: string, fields?: Record<string, unknown>) => rows.push({ nivel: 'info', msg, fields }),
      warn: (msg: string, fields?: Record<string, unknown>) => rows.push({ nivel: 'warn', msg, fields }),
    },
  };
}


function sender(outcomeLocal: DesfechoDoEnvioDaPassagem = 'sent') {
  const sent: string[] = [];
  return {
    enviados: sent,
    enviar: async (text: string) => {
      sent.push(text);
      return outcomeLocal;
    },
  };
}

function change(over: Partial<TrocaQuePedeAviso> = {}): TrocaQuePedeAviso {
  return {
    outcome: 'reclassified',
    textoConfigurado: PHRASE,
    agenteAnteriorId: 'agent-vendas',
    agenteNovoId: 'agent-suporte',
    ...over,
  };
}

describe('automatic handoff message to the CUSTOMER (#4363)', () => {
  it('ENABLED + change: sends exactly ONE message using the router\'s phrase', async () => {
    const { enviados: sentLocal, enviar: send } = sender('sent');
    const { log } = logOfTest();

    const outcomeLocal2 = await avisarClienteDaTrocaDeAgente({ enviar: send, log }, change());

    expect(sentLocal).toHaveLength(1);
    expect(sentLocal[0]).toBe(PHRASE);
    expect(outcomeLocal2).toEqual({ enviado: true, desfecho: 'sent' });
  });

  it('DISABLED (null, "", whitespace): sends nothing, matching previous behavior', async () => {
    for (const disabled of [null, undefined, '', '   '] as const) {
      const { enviados: sentLocal2, enviar: sendLocal } = sender();
      const { log } = logOfTest();
      const outcomeLocal3 = await avisarClienteDaTrocaDeAgente(
        { enviar: sendLocal, log },
        change({ textoConfigurado: disabled }),
      );
      expect(sentLocal2, `textoConfigurado=${JSON.stringify(disabled)}`).toHaveLength(0);
      expect(outcomeLocal3.enviado).toBe(false);
    }
  });

  it('RESPONSIBLE agent unchanged: sends nothing for the same agent or no previous agent', async () => {
    for (const over of [
      { agenteAnteriorId: 'agent-suporte', agenteNovoId: 'agent-suporte' },
      { agenteAnteriorId: null },
      { agenteNovoId: null },
    ]) {
      const { enviados: sentLocal3, enviar: sendLocal2 } = sender();
      const { log } = logOfTest();
      const outcomeLocal4 = await avisarClienteDaTrocaDeAgente({ enviar: sendLocal2, log }, change(over));
      expect(sentLocal3, JSON.stringify(over)).toHaveLength(0);
      expect(outcomeLocal4).toEqual({ enviado: false, motivo: 'mesmo_agente' });
    }
  });

  it('EXPLICIT handoff (#3823) is not announced here: sticky/classified are not changes', async () => {
    for (const outcome of ['sticky', 'classified', 'fallback', 'no_match', 'classifier_failed']) {
      const { enviados: sentLocal4, enviar: sendLocal3 } = sender();
      const { log } = logOfTest();
      const outcomeLocal5 = await avisarClienteDaTrocaDeAgente({ enviar: sendLocal3, log }, change({ outcome }));
      expect(sentLocal4, outcome).toHaveLength(0);
      expect(outcomeLocal5).toEqual({ enviado: false, motivo: 'nao_e_troca' });
      expect(textoDaPassagemAoCliente(change({ outcome }))).toBeNull();
    }

    const sourceFromExplicit = readFileSync(
      join(process.cwd(), 'lib/agent-engine/agent/transferir-agente.ts'),
      'utf8',
    );
    expect(sourceFromExplicit).not.toContain('passagem-do-roteador');
    expect(sourceFromExplicit).not.toContain('avisarClienteDaTrocaDeAgente');
  });

  it('chain veto or channel failure does NOT throw and reports an honest outcome', async () => {
    const cases: Array<[DesfechoDoEnvioDaPassagem, string]> = [
      ['queued', 'na_fila'],
      ['blocked', 'contato_bloqueado'],
      ['failed', 'canal_falhou'],
      ['unavailable', 'canal_indisponivel'],
    ];
    for (const [outcomeOfSend, reason] of cases) {
      const { enviar: sendLocal4 } = sender(outcomeOfSend);
      const { log } = logOfTest();
      const outcomeLocal6 = await avisarClienteDaTrocaDeAgente({ enviar: sendLocal4, log }, change());
      expect(outcomeLocal6).toEqual({ enviado: false, motivo: reason });
    }

    const { log } = logOfTest();
    const outcomeLocal7 = await avisarClienteDaTrocaDeAgente(
      { enviar: async () => { throw new Error('canal explodiu'); }, log },
      change(),
    );
    expect(outcomeLocal7).toEqual({ enviado: false, motivo: 'canal_falhou' });
  });

  it('sends the owner\'s exact phrase with only outer whitespace trimmed', async () => {
    const { enviados: sentLocal5, enviar: sendLocal5 } = sender();
    const { log } = logOfTest();
    await avisarClienteDaTrocaDeAgente(
      { enviar: sendLocal5, log },
      change({ textoConfigurado: `\n  ${PHRASE}  \n` }),
    );
    expect(sentLocal5).toEqual([PHRASE]);
  });
});

describe('AGENT block when the customer has ALREADY been notified (#4363)', () => {
  const handoff = { agenteAnteriorId: 'agent-vendas', agenteAnteriorNome: 'Ana, do comercial' };

  it('disabled (default): new agent introduces itself as before', () => {
    const block = montarBlocoDePassagemDoRoteador(handoff, 'en');
    expect(block).toMatch(/The customer has NOT been told about the switch yet\./);
    expect(block).toMatch(/- Introduce yourself to the customer by your name and say, in one sentence, that you'll continue the conversation\./);
  });

  it('notified: instructs NOT to repeat the notice, preventing duplicate handoff messages', () => {
    const blockLocal = montarBlocoDePassagemDoRoteador(handoff, 'en', true);
    expect(blockLocal).toMatch(/The customer was ALREADY told about the switch by an automatic message from this number\./);
    expect(blockLocal).not.toMatch(/ainda NÃO foi avisado/);
    expect(blockLocal).not.toMatch(/Apresente-se ao cliente/);
    expect(blockLocal).toMatch(/- DON'T introduce yourself again or repeat the switch notice:/);

    expect(blockLocal).toMatch(/NÃO recomece/);
    expect(blockLocal).toMatch(/português/);
  });
});
