import { describe, it, expect } from 'vitest';
import {
  normalizeForComparison,
  diceSimilarity,
  isDuplicateOrNearDuplicate,
  findDuplicate,
  createDuplicateGuard,
  NEAR_DUPLICATE_THRESHOLD,
} from '@/lib/agent-engine/agent/near-dup';

describe('normalizeForComparison', () => {
  it('collapses spaces, trim and box', () => {
    expect(normalizeForComparison('  Ola,\n  mundo   ')).toBe('ola, mundo');
    expect(normalizeForComparison('OLA MUNDO')).toBe('ola mundo');
  });

  it('remove zero-width and BOM', () => {
    expect(normalizeForComparison('a\u200Bb\ufeff')).toBe('ab');
  });

  it('preserves Devanagari script (no box, no break)', () => {

    const s = '१२ घंटे का उपवास';
    expect(normalizeForComparison(`  ${s}  `)).toBe(s);
  });
});

describe('diceSimilarity', () => {
  it('identical = 1', () => {
    expect(diceSimilarity('abc def', 'abc def')).toBe(1);
  });

  it('completely different = 0', () => {
    expect(diceSimilarity('aaaa', 'zzzz')).toBe(0);
  });

  it('near-identical ones stand tall', () => {
    const a = 'O preço do perfil de tireoide é R$ 550, agende com antecedência.';
    const b = 'O preço do perfil de tireoide é R$ 550, agende com antecedência agora.';
    expect(diceSimilarity(a, b)).toBeGreaterThan(NEAR_DUPLICATE_THRESHOLD);
  });

  it('short strings (<2 chars) without equality = 0', () => {
    expect(diceSimilarity('a', 'b')).toBe(0);
  });
});

describe('isDuplicateOrNearDuplicate', () => {
  it('exact duplicate after normalization', () => {
    expect(isDuplicateOrNearDuplicate('Sim, o exame custa R$550.', 'sim,  o exame custa r$550.')).toBe(true);
  });

  it('blank body never suppress', () => {
    expect(isDuplicateOrNearDuplicate('', '')).toBe(false);
    expect(isDuplicateOrNearDuplicate('   ', '')).toBe(false);
  });

  it('genuinely distinct wording passes (does not suppress)', () => {
    expect(
      isDuplicateOrNearDuplicate(
        'Seu resultado do TSH fica pronto em 2 dias úteis.',
        'Para o exame de TSH é necessário 12 horas de jejum.',
      ),
    ).toBe(false);
  });

  it('almost identical repetition suppresses', () => {
    expect(
      isDuplicateOrNearDuplicate(
        'Jejum de 12 horas é necessário para o perfil da tireoide.',
        'Jejum de 12 horas é necessário para o perfil da tireoide, ok?',
      ),
    ).toBe(true);
  });

  it('Almost identical Devanagari suppresses; distinct content passes', () => {
    expect(
      isDuplicateOrNearDuplicate('१२ घंटे का उपवास आवश्यक है।', '१२ घंटे का उपवास आवश्यक है।'),
    ).toBe(true);
    expect(
      isDuplicateOrNearDuplicate('१२ घंटे का उपवास आवश्यक है।', 'रिपोर्ट तैयार है, कृपया संपर्क करें।'),
    ).toBe(false);
  });

  it('respects custom threshold', () => {
    const a = 'abcde fghij';
    const b = 'abcde fghix';

    expect(isDuplicateOrNearDuplicate(a, b, 1.0)).toBe(false);
    expect(isDuplicateOrNearDuplicate(a, b, 0.5)).toBe(true);
  });
});

describe('findDuplicate', () => {
  it('returns the FIRST body of which the candidate is a duplicate', () => {
    const sent = [
      'Jejum de 12 horas é necessário.',
      'Outra coisa completamente diferente aqui.',
    ];
    const target = 'Jejum de 12 horas é necessário, ok?';
    expect(findDuplicate(target, sent)).toBe(sent[0]);
  });

  it('returns null when nothing is a duplicate', () => {
    expect(findDuplicate('conteúdo novo e distinto', ['algo velho e diferente'])).toBeNull();
  });

  it('empty list = null', () => {
    expect(findDuplicate('qualquer coisa', [])).toBeNull();
  });
});


describe('new information (value/negation) DO NOT delete — review exception', () => {
  const almostId = (a: string, b: string): void => {
    expect(diceSimilarity(normalizeForComparison(a), normalizeForComparison(b))).toBeGreaterThanOrEqual(
      NEAR_DUPLICATE_THRESHOLD,
    );
  };

  it('changed price (R$ 1,250 → R$ 1,350) passes', () => {
    const a = 'O valor total do tratamento fica em R$ 1.250, podendo ser parcelado em 10x sem juros.';
    const b = 'O valor total do tratamento fica em R$ 1.350, podendo ser parcelado em 10x sem juros.';
    almostId(a, b);
    expect(isDuplicateOrNearDuplicate(b, a)).toBe(false);
  });

  it('changed time (9am → 10am) passes', () => {
    const a = 'Sua consulta está marcada para amanhã às 9h, com a Dra. Ana, na unidade Centro.';
    const b = 'Sua consulta está marcada para amanhã às 10h, com a Dra. Ana, na unidade Centro.';
    almostId(a, b);
    expect(isDuplicateOrNearDuplicate(b, a)).toBe(false);
  });

  it('negation added (Yes → No on delivery) passes', () => {
    const a = 'Sim, fazemos entrega na região central, das 8h às 18h.';
    const b = 'Não, fazemos entrega na região central, das 8h às 18h.';
    almostId(a, b);
    expect(isDuplicateOrNearDuplicate(b, a)).toBe(false);
  });

  it('negation in the middle of the sentence (was → was not confirmed) passes', () => {
    const a = 'O seu pagamento foi confirmado e o agendamento está liberado para você.';
    const b = 'O seu pagamento não foi confirmado e o agendamento está liberado para você.';
    almostId(a, b);
    expect(isDuplicateOrNearDuplicate(b, a)).toBe(false);
  });

  it('REMOVING negation is also information (not just adding)', () => {
    const a = 'Não conseguimos entregar hoje, mas amanhã podemos sim.';
    const b = 'Conseguimos entregar hoje, mas amanhã podemos sim.';
    almostId(a, b);
    expect(isDuplicateOrNearDuplicate(b, a)).toBe(false);
  });

  it('Changed LOOSE number is also information (date, time with colon, price without separator)', () => {
    const pairs: Array<[string, string]> = [
      [
        'Sua consulta está marcada para dia 15 de outubro às 9h, com a Dra. Ana.',
        'Sua consulta está marcada para dia 16 de outubro às 9h, com a Dra. Ana.',
      ],
      [
        'Sua consulta está marcada para amanhã às 9:00, com a Dra. Ana, na unidade Centro.',
        'Sua consulta está marcada para amanhã às 10:00, com a Dra. Ana, na unidade Centro.',
      ],
      [
        'O frete para o seu CEP fica R$ 25 e chega em até 3 dias úteis.',
        'O frete para o seu CEP fica R$ 35 e chega em até 3 dias úteis.',
      ],
      [
        'Oi! Passando para saber se ficou alguma dúvida sobre a proposta. Tentativa 1 de 3.',
        'Oi! Passando para saber se ficou alguma dúvida sobre a proposta. Tentativa 2 de 3.',
      ],
    ];
    for (const [a, b] of pairs) {
      almostId(a, b);
      expect(isDuplicateOrNearDuplicate(b, a)).toBe(false);
    }
  });

  it('same numbers, just changed punctuation: continues to suppress', () => {
    const a = 'O valor do tratamento fica em R$ 1.250, podendo ser parcelado em 10x sem juros.';
    const b = 'O valor do tratamento fica em R$ 1.250, podendo ser parcelado em 10x sem juros!';
    almostId(a, b);
    expect(isDuplicateOrNearDuplicate(b, a)).toBe(true);
  });

  it('identical reentry continues to suppress even with value and negation present', () => {
    const msg = 'Não é preciso pagar agora, o valor é R$ 1.250, às 9h.';
    expect(isDuplicateOrNearDuplicate(msg, msg)).toBe(true);
    expect(isDuplicateOrNearDuplicate(msg, '  Não é preciso pagar agora, o valor é R$ 1.250, às 9h.  ')).toBe(true);
  });

  it('Thank you! → Thank you! already passed below the threshold (not the exception)', () => {
    const a = 'Obrigado!';
    const b = 'Obrigada!';
    expect(diceSimilarity(normalizeForComparison(a), normalizeForComparison(b))).toBeLessThan(
      NEAR_DUPLICATE_THRESHOLD,
    );
    expect(isDuplicateOrNearDuplicate(b, a)).toBe(false);
  });
});


describe('createDuplicateTrava — in-flight, promotion and release', () => {
  it('check → reserve atomic: the 2nd identical candidate SEES the 1st in flight', () => {
    const t = createDuplicateGuard();
    expect(t.checar('Sua consulta é amanhã às 10h.')).toBeNull();
    t.reservar('Sua consulta é amanhã às 10h.');

    expect(t.checar('Sua consulta é amanhã às 10h!')).not.toBeNull();

    expect(t.checar('Outro assunto: seu exame ficou pronto.')).toBeNull();
  });

  it('Promise.all: of 3 identical candidates only ONE passes — deterministic', async () => {
    const t = createDuplicateGuard();
    const body = 'Oi! Tudo bem? Vi que você pediu um orçamento, posso ajudar?';
    const results = await Promise.all(
      Array.from({ length: 3 }, async () => {


        const r = t.checar(body);
        if (r === null) t.reservar(body);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (r === null) t.promover(body);
        return r;
      }),
    );
    expect(results.filter((r) => r === null)).toHaveLength(1);
    expect(t.aceitos()).toHaveLength(1);
    expect(t.emVoo()).toHaveLength(0);
  });

  it('release returns candidate to eligibility (no orphan reserve)', () => {
    const t = createDuplicateGuard();
    const body = 'Seu pagamento foi aprovado.';
    expect(t.checar(body)).toBeNull();
    t.reservar(body);
    t.liberar(body);
    expect(t.emVoo()).toHaveLength(0);
    expect(t.aceitos()).toHaveLength(0);
    expect(t.checar(body)).toBeNull();
  });

  it('promote transitions exactly once; finally next is no-op', () => {
    const t = createDuplicateGuard();
    const body = 'Segunda via do comprovante a caminho.';
    expect(t.checar(body)).toBeNull();
    t.reservar(body);
    t.promover(body);
    t.promover(body);
    expect(t.aceitos()).toEqual([body]);
    expect(t.emVoo()).toHaveLength(0);
    t.liberar(body);
    expect(t.aceitos()).toEqual([body]);
    expect(t.checar('Segunda via do comprovante a caminho!')).not.toBeNull();
  });

  it('seed populates durable memory without touching in-flight', () => {
    const t = createDuplicateGuard();
    t.semear(['Resposta histórica um.', 'Resposta histórica dois.']);
    t.semear(['Resposta histórica um.']);
    expect(t.aceitos()).toHaveLength(2);
    expect(t.emVoo()).toHaveLength(0);
    expect(t.checar('Resposta histórica um.')).not.toBeNull();
  });
});
