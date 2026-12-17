import {
  readCustomerServiceWindow,
  msUntilWindowOpens,
  type CustomerServiceWindow,
} from "@/lib/agent-engine/agent/customer-service-window";
import { isUsableTimeZone } from "@/lib/time/time-zones";


export interface WaitSchedule {
  /** `HH:MM` local. */
  start: string;

  end: string;

  weekdays: number[];
}


export function waitWindow(
  time: WaitSchedule | undefined,
  timeZone: string | null | undefined,
): CustomerServiceWindow | null {
  if (!time) return null;
  return readCustomerServiceWindow({
    filters: {
      business_hours: {
        timezone: isUsableTimeZone(timeZone),
        start: time.start,
        end: time.end,
        weekdays: time.weekdays,
      },
    },
  });
}


export function firstInstantInSchedule(instant: Date, window: CustomerServiceWindow | null): Date {
  if (window === null) return instant;
  const missing = msUntilWindowOpens(window, instant);
  return missing === null ? instant : new Date(instant.getTime() + missing);
}


export function isWaitScheduleValid(timeLocal: WaitSchedule): boolean {
  return waitWindow(timeLocal, "UTC") !== null;
}
