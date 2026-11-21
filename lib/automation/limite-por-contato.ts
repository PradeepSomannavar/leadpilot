/** AS DUAS RÉGUAS DO LIMITE POR CONTATO (#2974) — em UM lugar só. */

/** O teto do intervalo: 30 dias. Acima disso a opção já é "quase nunca". */
export const INTERVALO_POR_CONTATO_MAX_HORAS = 720;

/** O piso: menos de uma hora é pacing de envio, não intervalo por contato. */
export const INTERVALO_POR_CONTATO_MIN_HORAS = 1;

/** O intervalo, em horas, a partir do valor CRU da chave. */
export function horasDoIntervalo(valor: unknown): number | null {
  if (typeof valor !== "number" || !Number.isInteger(valor)) return null;
  if (valor < INTERVALO_POR_CONTATO_MIN_HORAS || valor > INTERVALO_POR_CONTATO_MAX_HORAS) {
    return null;
  }
  return valor;
}

/** O intervalo de um `trigger_config` inteiro. */
export function horasDoIntervaloNaConfig(config: unknown): number | null {
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  return horasDoIntervalo((config as Record<string, unknown>).repetir_apos_horas);
}

/** O N a GRAVAR, a partir do que a tela tem: o texto do campo e o checkbox. */
export function horasDoIntervaloDaTela(
  texto: string,
  umaVezPorContato: boolean,
): number | null {
  if (umaVezPorContato) return null;
  const limpo = texto.trim();
  if (!/^\d+$/.test(limpo)) return null;
  return horasDoIntervalo(Number(limpo));
}
