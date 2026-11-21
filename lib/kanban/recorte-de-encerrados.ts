import type { Lead } from "@/lib/types/leads";

/** O RECORTE DE ENCERRADOS ANTIGOS DO QUADRO (#2995). */

/** O piso do recorte: 1 dia. `0` é DESLIGADO, e não "esconda o de hoje". */
export const DIAS_MINIMO_DO_RECORTE = 1;

/**
 * O teto — dez anos. Não é regra de negócio: é o limite que impede um número
 * absurdo de virar `Infinity` no cálculo do corte e esconder o quadro inteiro.
 */
export const DIAS_MAXIMO_DO_RECORTE = 3650;

/** O que a tela sugere quando alguém liga a opção pela primeira vez. */
export const DIAS_PADRAO_DO_RECORTE = 30;

const MILISSEGUNDOS_POR_DIA = 24 * 60 * 60 * 1000;

/** Os dias configurados neste funil, ou `null` quando a opção está DESLIGADA. */
export function diasDeRecorte(
  settings: Record<string, unknown> | null | undefined,
): number | null {
  const bruto = settings?.ocultar_encerrados_dias;
  if (typeof bruto !== "number" || !Number.isInteger(bruto)) return null;
  if (bruto < DIAS_MINIMO_DO_RECORTE || bruto > DIAS_MAXIMO_DO_RECORTE) return null;
  return bruto;
}

/** Tira do quadro os negócios ENCERRADOS há mais de `dias` dias. */
export function recortaEncerradosAntigos<
  T extends Pick<Lead, "id" | "status" | "closed_at">,
>(
  leads: readonly T[],
  dias: number | null | undefined,
  agora: Date = new Date(),
  manter: string | null = null,
): T[] {
  if (!ehDiasValidos(dias)) return [...leads];
  const corte = agora.getTime() - dias * MILISSEGUNDOS_POR_DIA;

  return leads.filter((lead) => {
    if (lead.status === "open") return true;
    if (manter !== null && lead.id === manter) return true;
    if (!lead.closed_at) return true;
    const encerradoEm = Date.parse(lead.closed_at);
    // Data que o `Date.parse` não entende é ausência de data: fica.
    if (Number.isNaN(encerradoEm)) return true;
    return encerradoEm >= corte;
  });
}

function ehDiasValidos(dias: number | null | undefined): dias is number {
  return (
    typeof dias === "number" &&
    Number.isInteger(dias) &&
    dias >= DIAS_MINIMO_DO_RECORTE &&
    dias <= DIAS_MAXIMO_DO_RECORTE
  );
}
