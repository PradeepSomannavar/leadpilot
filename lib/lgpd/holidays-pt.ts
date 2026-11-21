/**
 * Feriados nacionais de Portugal — CALCULADOS, não listados à mão.
 * Usados pelo cálculo do prazo do RGPD para saltar dias não úteis.
 */

import { diaEmTornoDaPascoa } from "./pascoa";

/** Primeiro ano coberto pelo calendário gerado. */
export const PRIMEIRO_ANO_COBERTO = 2000;

/**
 * Último ano coberto. O teste `perfil-portugal` exige que ele alcance o ano
 * atual + 2; quando a data chegar perto, o vermelho é o pedido de estender.
 */
export const ULTIMO_ANO_COBERTO = 2100;

/** Feriados fixos — mesma data em todo ano (`MM-DD`). */
const FIXED_DATES = [
  "01-01", // Ano Novo
  "04-25", // Dia da Liberdade (25 de Abril)
  "05-01", // Dia do Trabalhador
  "06-10", // Dia de Portugal, de Camões e das Comunidades Portuguesas
  "08-15", // Assunção de Nossa Senhora
  "10-05", // Implantação da República
  "11-01", // Dia de Todos os Santos
  "12-01", // Restauração da Independência
  "12-08", // Imaculada Conceição
  "12-25", // Natal
];

/**
 * Os doze feriados obrigatórios de um ano: os dez fixos, a Sexta-feira Santa
 * (Páscoa − 2) e o Corpo de Deus (Páscoa + 60).
 */
export function feriadosDePortugalDoAno(ano: number): string[] {
  return [
    ...FIXED_DATES.map((md) => `${ano}-${md}`),
    diaEmTornoDaPascoa(ano, -2), // Sexta-feira Santa
    diaEmTornoDaPascoa(ano, 60), // Corpo de Deus
  ];
}

export const HOLIDAYS_PT_ISO: string[] = (() => {
  const lista: string[] = [];
  for (let ano = PRIMEIRO_ANO_COBERTO; ano <= ULTIMO_ANO_COBERTO; ano++) {
    lista.push(...feriadosDePortugalDoAno(ano));
  }
  return lista;
})();

const _holidaySet = new Set(HOLIDAYS_PT_ISO);

/**
 * Returns true if the given date falls on a Portuguese national holiday.
 * Comparison is done in the Europe/Lisbon timezone.
 */
export function isHolidayPT(date: Date): boolean {
  // Format: YYYY-MM-DD in Lisbon timezone
  const isoDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Lisbon",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return _holidaySet.has(isoDate);
}
