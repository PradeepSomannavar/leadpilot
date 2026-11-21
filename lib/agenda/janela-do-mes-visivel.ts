import { addDays, endOfMonth, startOfMonth } from "date-fns";

/**
 * O recorte que a consulta de horários livres pede para o mês que o painel
 * está mostrando.
 */
export function janelaDoMesVisivel(mes: Date, agora: Date): { de: Date; ate: Date } {
  const inicio = startOfMonth(mes);
  const ate = addDays(endOfMonth(mes), 1);
  if (inicio.getTime() >= agora.getTime()) return { de: inicio, ate };
  if (ate.getTime() <= agora.getTime()) return { de: inicio, ate };
  return { de: agora, ate };
}
