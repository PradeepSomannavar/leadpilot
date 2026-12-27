

import { dayRelativeToEaster } from "./pascoa";


export const FIRST_COVERED_YEAR = 2000;


export const LAST_COVERED_YEAR = 2100;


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


export const FIRST_BLACK_AWARENESS_DAY_YEAR = 2024;


export function brazilHolidaysForYear(year: number): string[] {
  return [
    ...FIXED_DATES.map((md) => `${year}-${md}`),

    ...(year >= FIRST_BLACK_AWARENESS_DAY_YEAR ? [`${year}-11-20`] : []),
    dayRelativeToEaster(year, -48),
    dayRelativeToEaster(year, -47),
    dayRelativeToEaster(year, -2),
    dayRelativeToEaster(year, 60),
  ];
}

export const HOLIDAYS_BR_ISO: string[] = (() => {
  const list: string[] = [];
  for (let year = FIRST_COVERED_YEAR; year <= LAST_COVERED_YEAR; year++) {
    list.push(...brazilHolidaysForYear(year));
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
