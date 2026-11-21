/** Para onde a grade da Agenda vai quando o painel de marcação fecha. */

/** painel, ou `null` quando nada foi marcado. */
export function ancoraAoFecharPainel(
  instanteMarcado: string | null | undefined,
  inicioDoDia: (d: Date) => Date,
): Date | null {
  // ⛔ O CASO QUE DECIDE TUDO: abrir o painel, olhar e desistir não pode mover
  // a grade.
  if (!instanteMarcado) return null;

  const quando = new Date(instanteMarcado);
  // Data ilegível é o mesmo que não saber: não mexer é sempre recuperável,
  // teleportar para `Invalid Date` deixa a grade em branco sem explicação.
  if (Number.isNaN(quando.getTime())) return null;

  // O DIA, nunca o instante: a âncora é o dia de referência da visão.
  return inicioDoDia(quando);
}
