/** O DESEMPENHO da campanha — a régua que diz se a lista presta. */

export interface ContagemDaCampanha {
  /** Linhas do snapshot, elegíveis ou não. */
  total: number;
  elegiveis: number;
  excluidos: number;

  /** Ainda por despachar. */
  pendentes: number;
  naFila: number;
  enviando: number;

  /** Cumulativos, por carimbo. */
  enviados: number;
  entregues: number;
  lidos: number;
  responderam: number;

  falharam: number;
  cancelados: number;
  optOut: number;
}

export interface TaxasDaCampanha {
  entrega: number | null;
  leitura: number | null;
  resposta: number | null;
  falha: number | null;
  optOut: number | null;
}

/** Divisão que não mente: sem denominador, a taxa é `null`, nunca 0. */
function taxa(numerador: number, denominador: number): number | null {
  if (denominador <= 0) return null;
  return numerador / denominador;
}

/** Os denominadores, declarados — a Spec 12 §19.2 exige que sejam visíveis: */
export function taxasDaCampanha(c: ContagemDaCampanha): TaxasDaCampanha {
  const tentados = c.enviados + c.falharam;
  return {
    entrega: taxa(c.entregues, c.enviados),
    leitura: taxa(c.lidos, c.entregues),
    resposta: taxa(c.responderam, c.enviados),
    falha: taxa(c.falharam, tentados),
    optOut: taxa(c.optOut, c.enviados),
  };
}

/** Quanto da fila já andou, de 0 a 1. */
export function progresso(c: ContagemDaCampanha): number {
  // Lista ainda não montada é 0%, nunca 100%. Medido na tela: o rascunho recém
  // criado mostrava "Progresso 100%" antes de existir um destinatário sequer …
  if (c.total <= 0) return 0;
  // Preparada e com ninguém elegível: não há o que andar, e a barra cheia é a
  // leitura certa — a campanha terminou antes de começar.
  if (c.elegiveis <= 0) return 1;
  // CANCELADO conta como restante, e não como andado. Medido na tela:
  const restantes = c.pendentes + c.naFila + c.enviando + c.cancelados;
  return Math.min(1, Math.max(0, (c.elegiveis - restantes) / c.elegiveis));
}
