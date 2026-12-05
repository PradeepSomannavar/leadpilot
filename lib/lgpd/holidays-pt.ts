

import { dayRelativeToEaster } from "./pascoa";


export const FIRST_COVERED_YEAR = 2000;


export const LAST_COVERED_YEAR = 2100;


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


export function portugalHolidaysForYear(year: number): string[] {
  return [
    ...FIXED_DATES.map((md) => `${year}-${md}`),
    dayRelativeToEaster(year, -2),
    dayRelativeToEaster(year, 60),
  ];
}

export const HOLIDAYS_PT_ISO: string[] = (() => {
  const list: string[] = [];
  for (let year = FIRST_COVERED_YEAR; year <= LAST_COVERED_YEAR; year++) {
    list.push(...portugalHolidaysForYear(year));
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
