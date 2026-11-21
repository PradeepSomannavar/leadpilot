/** A JANELA DO NEGÓCIO PERDIDO QUE VOLTA (#4076) — a régua, sem banco. */

/** O piso da janela: 1 dia. `0` é DESLIGADO, e não "reabra o de hoje". */
export const DIAS_MINIMO_PARA_REABRIR = 1;

/**
 * O teto — dez anos. Não é regra de negócio: é o limite que impede um número
 * absurdo (linha editada à mão) de virar janela infinita e reabrir um card de …
 */
export const DIAS_MAXIMO_PARA_REABRIR = 3650;

/** O que a tela sugere quando alguém liga a opção pela primeira vez. */
export const DIAS_PADRAO_PARA_REABRIR = 30;

const MILISSEGUNDOS_POR_DIA = 24 * 60 * 60 * 1000;

/** Os dias configurados neste funil, ou `null` quando a opção está DESLIGADA. */
export function diasParaReabrirPerdido(
  settings: Record<string, unknown> | null | undefined,
): number | null {
  const bruto = settings?.reabrir_perdido_dias;
  if (typeof bruto !== "number" || !Number.isInteger(bruto)) return null;
  if (bruto < DIAS_MINIMO_PARA_REABRIR || bruto > DIAS_MAXIMO_PARA_REABRIR) return null;
  return bruto;
}

/** O negócio foi perdido DENTRO da janela? */
export function perdidoDentroDaJanela(
  fechadoEm: string | null | undefined,
  dias: number,
  agora: Date = new Date(),
): boolean {
  if (!fechadoEm) return false;
  const quando = Date.parse(fechadoEm);
  if (Number.isNaN(quando)) return false;
  return quando >= agora.getTime() - dias * MILISSEGUNDOS_POR_DIA;
}
