
export interface Caixa {
  top: number;
  bottom: number;
}

const MEDIUM_PIXEL = 0.5;

export function caixaInteiraNoRecorte(box: Caixa, porto: Caixa): boolean {
  return box.top >= porto.top - MEDIUM_PIXEL && box.bottom <= porto.bottom + MEDIUM_PIXEL;
}

export function ajusteDeRolagem(box: Caixa, porto: Caixa, slack = 0): number {
  if (box.top < porto.top + slack) return box.top - (porto.top + slack);
  if (box.bottom > porto.bottom - slack) return box.bottom - (porto.bottom - slack);
  return 0;
}
