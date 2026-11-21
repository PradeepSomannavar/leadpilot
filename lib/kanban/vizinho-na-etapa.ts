import type { Lead } from "@/lib/types/leads";
import { midpoint } from "./fractional-indexing";
import { compararNaEtapa } from "./entrada-na-etapa";

/** O que a conta precisa de um card: identidade e posição na etapa. */
type CardNaEtapa = Pick<Lead, "id" | "position_in_stage">;

/**
 * O vizinho de baixo do card solto, contado na etapa INTEIRA (sem o filtro da
 * página).
 */
export function proximoNaEtapaInteira<C extends CardNaEtapa>(
  acima: C | null,
  abaixoVisivel: C | null,
  etapaInteira: readonly C[] | null,
  arrastadoId: string,
): C | null {
  if (!etapaInteira) return abaixoVisivel;
  const todos = etapaInteira
    .filter((l) => l.id !== arrastadoId)
    .sort(compararNaEtapa);
  if (!acima) return todos[0] ?? null;
  const i = todos.findIndex((l) => l.id === acima.id);
  if (i < 0) return abaixoVisivel;
  const empatado = (l: C) => l.position_in_stage === acima.position_in_stage;
  return todos.slice(i + 1).find((l) => l.id === abaixoVisivel?.id || !empatado(l)) ?? null;
}

/**
 * A posição no FIM da etapa para quem é movido sem ponto de soltura para a
 * etapa onde JÁ está (reordenar, não chegar).
 */
export function posicaoNoFimDaEtapa(etapa: readonly CardNaEtapa[], leadId: string): number {
  const ultima = etapa.reduce<number | null>(
    (max, l) => (l.id === leadId || (max !== null && max >= l.position_in_stage) ? max : l.position_in_stage),
    null,
  );
  return midpoint(ultima, null);
}
