import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  HANDOFF_BLOCK_TITLE,
  buildRouterHandoffBlock,
} from '@/lib/agent-engine/agent/passagem-do-roteador';
import { buildOpeningMessage, ritualBlocks } from '@/lib/agent-engine/agent/abertura/ritual';

const context = { contact: { name: 'Client', email: null }, messages: [] } as never;

describe('router automatic handoff notice (#4363)', () => {
  it('names WHO passed the conversation and requires the new agent\'s introduction', () => {
    const block = buildRouterHandoffBlock(
      { agenteAnteriorId: 'agent-vendas', agenteAnteriorNome: 'Ana, do comercial' },
      'en',
    );
    expect(block).toContain(HANDOFF_BLOCK_TITLE);
    expect(block).toContain('Ana, do comercial');
    expect(block).toMatch(/- Introduce yourself to the customer by your name and say, in one sentence, that you'll continue the conversation\./);

    expect(block).toMatch(/The customer has NOT been told about the switch yet\./);
    expect(block).toMatch(/NÃO recomece/);
  });


  it('unknown name is not invented, but the notice still applies', () => {
    const blockLocal = buildRouterHandoffBlock({ agenteAnteriorId: 'agent-x', agenteAnteriorNome: null });
    expect(blockLocal).toContain('outro agente');
    expect(blockLocal).not.toContain('""');
    expect(blockLocal).toContain(HANDOFF_BLOCK_TITLE);
  });

});

describe('notice reaches the turn prompt', () => {
  const blockLocal2 = buildRouterHandoffBlock(
    { agenteAnteriorId: 'agent-vendas', agenteAnteriorNome: 'Ana' },
    'en',
  );

  it('buildOpeningMessage forwards block to the ritual', () => {
    const text = buildOpeningMessage(
      null, null, context, 'sem notas', false, [], '', undefined, undefined, '', 'json', blockLocal2,
    );
    expect(text).toContain(HANDOFF_BLOCK_TITLE);
  });

  it('without handoff, the SAME opening lacks the notice (non-vacuity control)', () => {
    const textLocal = buildOpeningMessage(
      null, null, context, 'sem notas', false, [], '', undefined, undefined, '', 'json', '',
    );
    expect(textLocal).not.toContain(HANDOFF_BLOCK_TITLE);
    expect(textLocal).toContain('## Lead context (contact + latest messages — the author is the label, never the text)');
  });

  it('block precedes lead context; it governs the turn', () => {
    const blocks = ritualBlocks(null, null, context, 'sem notas', false, '', '', 'json', blockLocal2);
    const textLocal2 = blocks.join('\n');
    expect(textLocal2.indexOf(HANDOFF_BLOCK_TITLE)).toBeGreaterThanOrEqual(0);
    expect(textLocal2.indexOf(HANDOFF_BLOCK_TITLE)).toBeLessThan(
      textLocal2.indexOf('## Contexto do lead'),
    );
  });
});

describe('inbound turn forwards the block to buildOpening', () => {
  const source = readFileSync(join(__dirname, 'inbound-turn.ts'), 'utf8');

  it('calculates the block from routed.passagemRecebida', () => {
    expect(source).toContain("'passagemRecebida' in routed");
    expect(source).toMatch(/montarBlocoDePassagemDoRoteador\(\s*passagemRecebida,/);
    expect(source).toContain('idiomaDaOrganizacaoDoTurno(pool, tenantId, runLog)');
  });

  it('supplies the block to buildOpening through the opening ritual', () => {
    expect(source).toMatch(/origemBlock,\n\s+passagemBlock,\n\s+formatoDoHistorico/);
    expect(source).toMatch(/origemBlock,\n\s+formatoDoHistorico,\n\s+passagemBlock,\n\s+\)/);
  });
});
