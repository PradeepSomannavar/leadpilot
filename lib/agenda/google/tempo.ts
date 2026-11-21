/** O instante em que um DIA começa, num fuso — o inverso de `localMoment()`. */

import { instanteDe, type HoraDeParede } from "@/lib/agenda/fuso";
import { fusoValido } from "@/lib/tempo/fusos";

/** `AAAA-MM-DD`, o formato que o Google usa em evento de dia inteiro. */
const SO_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** O primeiro instante do dia `AAAA-MM-DD` naquele fuso. */
export function primeiroInstanteDoDia(dataYmd: string, fuso: string): Date | null {
  const casou = SO_DATA.exec(dataYmd.trim());
  if (!casou) return null;
  const [, anoTexto, mesTexto, diaTexto] = casou;
  if (!anoTexto || !mesTexto || !diaTexto) return null;

  const ano = Number(anoTexto);
  const mes = Number(mesTexto);
  const dia = Number(diaTexto);

  // Data que não existe no calendário: `Date.UTC(2026, 1, 31)` devolve 3 de
  // março sem reclamar, e o dia ocupado seria outro.
  const conferencia = new Date(Date.UTC(ano, mes - 1, dia));
  if (
    conferencia.getUTCFullYear() !== ano ||
    conferencia.getUTCMonth() !== mes - 1 ||
    conferencia.getUTCDate() !== dia
  ) {
    return null;
  }

  // `instanteDe` assume fuso válido — o `Intl` lança num fuso que não existe,
  // e o acento que um hispanofalante escreve é o caso real (ver o cabeçalho de …
  if (!fusoValido(fuso)) return null;

  return instanteDe({ ano, mes, dia, hora: 0, minuto: 0, segundo: 0 }, fuso);
}

/** Hora de parede qualquer → instante, com as mesmas três recusas. */
export function instanteDaParede(parede: HoraDeParede, fuso: string): Date | null {
  const { ano, mes, dia } = parede;
  const hora = parede.hora ?? 0;
  const minuto = parede.minuto ?? 0;
  const segundo = parede.segundo ?? 0;
  if (![ano, mes, dia, hora, minuto, segundo].every((n) => Number.isInteger(n))) return null;

  const conferencia = new Date(Date.UTC(ano, mes - 1, dia, hora, minuto, segundo));
  if (
    conferencia.getUTCFullYear() !== ano ||
    conferencia.getUTCMonth() !== mes - 1 ||
    conferencia.getUTCDate() !== dia ||
    conferencia.getUTCHours() !== hora ||
    conferencia.getUTCMinutes() !== minuto ||
    conferencia.getUTCSeconds() !== segundo
  ) {
    return null;
  }
  if (!fusoValido(fuso)) return null;

  return instanteDe({ ano, mes, dia, hora, minuto, segundo }, fuso);
}

export type { HoraDeParede };
