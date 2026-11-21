/** O que as varreduras de DATA têm em comum (issues #989 e o aniversário). */
import { partesNoFuso } from "@/lib/agenda/fuso";

/** Fuso de quem não declarou o seu — o mesmo padrão do resto do produto. */
export const FUSO_PADRAO = "America/Sao_Paulo";

/** A hora local em que a varredura age. */
export const HORA_DA_VARREDURA = 9;

/** Quantos leads/contatos uma organização rende por rodada. */
export const TETO_POR_ORGANIZACAO = 200;

/** O PostgREST monta a lista do `in` dentro da URL, e URL tem fim. */
export const TAMANHO_DO_LOTE = 100;

/** O relógio de parede da organização neste instante. */
export function relogioDaOrganizacao(agora: Date, fuso: string): ReturnType<typeof partesNoFuso> {
  return partesNoFuso(agora, fuso);
}

/** O fuso que vale para a organização: o dela, ou o padrão do produto. */
export function fusoDaOrganizacao(timezone: string | null | undefined): string {
  return timezone?.trim() || FUSO_PADRAO;
}

/** É a hora marcada no relógio da organização? */
export function eHoraDaVarredura(agora: Date, fuso: string, hora = HORA_DA_VARREDURA): boolean {
  return partesNoFuso(agora, fuso).hora === hora;
}

/** O dia do relógio de parede (`YYYY-MM-DD`) — o "hoje" que a organização vê. */
export function diaLocal(agora: Date, fuso: string): string {
  const { ano, mes, dia } = partesNoFuso(agora, fuso);
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${ano}-${dois(mes)}-${dois(dia)}`;
}
