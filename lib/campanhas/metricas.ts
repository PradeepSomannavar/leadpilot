

export interface ContagemDaCampanha {

  total: number;
  elegiveis: number;
  excluidos: number;


  pendentes: number;
  naFila: number;
  enviando: number;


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


function rate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return numerator / denominator;
}


export function taxasDaCampanha(c: ContagemDaCampanha): TaxasDaCampanha {
  const attempted = c.enviados + c.falharam;
  return {
    entrega: rate(c.entregues, c.enviados),
    leitura: rate(c.lidos, c.entregues),
    resposta: rate(c.responderam, c.enviados),
    falha: rate(c.falharam, attempted),
    optOut: rate(c.optOut, c.enviados),
  };
}


export function progresso(c: ContagemDaCampanha): number {


  if (c.total <= 0) return 0;


  if (c.elegiveis <= 0) return 1;

  const remaining = c.pendentes + c.naFila + c.enviando + c.cancelados;
  return Math.min(1, Math.max(0, (c.elegiveis - remaining) / c.elegiveis));
}
