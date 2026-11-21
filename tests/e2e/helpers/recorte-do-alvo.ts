
/** Uma borda de cima e uma de baixo, nas coordenadas do `getBoundingClientRect`. */
export interface Caixa {
  top: number;
  bottom: number;
}

const MEIO_PIXEL = 0.5;

/** A caixa está inteira dentro do recorte? */
export function caixaInteiraNoRecorte(caixa: Caixa, porto: Caixa): boolean {
  return caixa.top >= porto.top - MEIO_PIXEL && caixa.bottom <= porto.bottom + MEIO_PIXEL;
}

export function ajusteDeRolagem(caixa: Caixa, porto: Caixa, folga = 0): number {
  if (caixa.top < porto.top + folga) return caixa.top - (porto.top + folga);
  if (caixa.bottom > porto.bottom - folga) return caixa.bottom - (porto.bottom - folga);
  return 0;
}
