/** O SINAL DE PRESENÇA DO ATENDENTE — a peça que faltava desde o AT-08. */

/** Espaçamento entre dois sinais da MESMA aba. É o teto de custo: */
export const INTERVALO_DO_SINAL_SEGUNDOS = 60;

/** Por quanto tempo um sinal ainda vale. */
export const PRESENCA_EXPIRA_SEGUNDOS = 180;

/** O atendente tem sinal de presença válido NESTE instante? */
export function estaPresente(
  ultimoSinalEm: string | Date | null | undefined,
  now: Date,
): boolean {
  if (ultimoSinalEm === null || ultimoSinalEm === undefined) return false;
  const instante = ultimoSinalEm instanceof Date ? ultimoSinalEm : new Date(ultimoSinalEm);
  const ms = instante.getTime();
  // Carimbo ilegível não vira "presente": na dúvida, a resposta honesta é "não
  // sei quando foi o último sinal" — e o leitor mostra isso como sem sinal.
  if (Number.isNaN(ms)) return false;
  // Negativo (relógio do cliente adiantado em relação ao servidor) conta como
  // presente: a pergunta é "houve sinal recente?", não "quando exatamente".
  return now.getTime() - ms <= PRESENCA_EXPIRA_SEGUNDOS * 1000;
}

/** A aba deve mandar o sinal agora? (o espaçamento, do lado do EMISSOR) */
export function deveEmitirSinal(input: { ultimoEnvioEm: Date | null; now: Date }): boolean {
  if (!input.ultimoEnvioEm) return true;
  return (
    input.now.getTime() - input.ultimoEnvioEm.getTime() >= INTERVALO_DO_SINAL_SEGUNDOS * 1000
  );
}
