

import { diaEmTornoDaPascoa } from "./pascoa";


export const PRIMEIRO_ANO_COBERTO = 2000;


export const ULTIMO_ANO_COBERTO = 2100;


const FIXED_DATES = [
  "01-01",
  "04-25",
  "05-01",
  "06-10",
  "08-15",
  "10-05",
  "11-01",
  "12-01",
  "12-08",
  "12-25",
];


export function feriadosDePortugalDoAno(year: number): string[] {
  return [
    ...FIXED_DATES.map((md) => `${year}-${md}`),
    diaEmTornoDaPascoa(year, -2),
    diaEmTornoDaPascoa(year, 60),
  ];
}

export const HOLIDAYS_PT_ISO: string[] = (() => {
  const list: string[] = [];
  for (let year = PRIMEIRO_ANO_COBERTO; year <= ULTIMO_ANO_COBERTO; year++) {
    list.push(...feriadosDePortugalDoAno(year));
  }
  return list;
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
