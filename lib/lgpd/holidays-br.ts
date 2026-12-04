

import { diaEmTornoDaPascoa } from "./pascoa";


export const PRIMEIRO_ANO_COBERTO = 2000;


export const ULTIMO_ANO_COBERTO = 2100;


const FIXED_DATES = [
  "01-01",
  "04-21", // Tiradentes
  "05-01",
  "09-07",
  "10-12",
  "11-02",
  "11-15",
  "12-25",
];


export const PRIMEIRO_ANO_DA_CONSCIENCIA_NEGRA = 2024;


export function feriadosDoBrasilDoAno(year: number): string[] {
  return [
    ...FIXED_DATES.map((md) => `${year}-${md}`),

    ...(year >= PRIMEIRO_ANO_DA_CONSCIENCIA_NEGRA ? [`${year}-11-20`] : []),
    diaEmTornoDaPascoa(year, -48),
    diaEmTornoDaPascoa(year, -47),
    diaEmTornoDaPascoa(year, -2),
    diaEmTornoDaPascoa(year, 60),
  ];
}

export const HOLIDAYS_BR_ISO: string[] = (() => {
  const list: string[] = [];
  for (let year = PRIMEIRO_ANO_COBERTO; year <= ULTIMO_ANO_COBERTO; year++) {
    list.push(...feriadosDoBrasilDoAno(year));
  }
  return list;
})();

const _holidaySet = new Set(HOLIDAYS_BR_ISO);

/**
 * Returns true if the given date falls on a Brazilian national holiday.
 * Comparison is done in America/Sao_Paulo timezone.
 */
export function isHolidayBR(date: Date): boolean {

  const isoDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return _holidaySet.has(isoDate);
}
