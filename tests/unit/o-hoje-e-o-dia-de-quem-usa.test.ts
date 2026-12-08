import { afterEach, describe, expect, it, vi } from "vitest";

import { today as hojeDoLancamento } from "@/app/app/faturamento/_lancamentos";
import {
  today as hojeDoPeriodo,
  firstOfMonth,
} from "@/app/app/faturamento/_client";
import { defaultValidity } from "@/app/app/proposals/novo/_client";
import { localDateToday } from "@/lib/ai/pacing-knobs";
import { applyFilters } from "@/lib/kanban/filters";
import type { Lead } from "@/lib/types/leads";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));


const TIMEZONE_OPERATOR = "America/Sao_Paulo";

const INSTANT_23_H_30_BRT = "2026-10-01T02:30:00.000Z";
const DAY_OF_WHO_USES = "2026-09-30";

const DAY_UTC = "2026-10-01";

const TZ_ORIGINAL = process.env.TZ;

afterEach(() => {
  vi.useRealTimers();
  if (TZ_ORIGINAL === undefined) delete process.env.TZ;
  else process.env.TZ = TZ_ORIGINAL;
});


function clock(timezone: string, instant: string): void {
  process.env.TZ = timezone;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(instant));
}


const lead = (id: string, fields: Partial<Lead> = {}): Lead =>
  ({
    id,
    title: id,
    status: "open",
    owner_user_id: "u1",
    owner_agent_id: null,
    tags: [],
    conversation_tags: [],
    contact_tags: [],
    ...fields,
  }) as Lead;

describe("at 11:30 pm in Brasília, the 'today' of the 4 screens is the day of those who use the screen", () => {
  it("DISCRIMINATOR: the local day and the UTC day diverge at this moment", () => {
    clock(TIMEZONE_OPERATOR, INSTANT_23_H_30_BRT);


    expect(localDateToday()).toBe(DAY_OF_WHO_USES);
    expect(new Date().toISOString().slice(0, 10)).toBe(DAY_UTC);
    expect(DAY_OF_WHO_USES).not.toBe(DAY_UTC);
  });

  it("point 1 — the new release is born TODAY, not tomorrow", () => {
    clock(TIMEZONE_OPERATOR, INSTANT_23_H_30_BRT);

    expect(hojeDoLancamento()).toBe(DAY_OF_WHO_USES);

    expect(hojeDoLancamento()).not.toBe(DAY_UTC);
  });

  it("point 2 — the period ends TODAY and the '1st' is of today's month", () => {
    clock(TIMEZONE_OPERATOR, INSTANT_23_H_30_BRT);

    expect(hojeDoPeriodo()).toBe(DAY_OF_WHO_USES);
    expect(firstOfMonth()).toBe("2026-09-01");

    expect(firstOfMonth()).not.toBe(`${DAY_UTC.slice(0, 7)}-01`);
  });

  it("point 3 — 'Just late' DOES NOT mark those who close TODAY", () => {
    clock(TIMEZONE_OPERATOR, INSTANT_23_H_30_BRT);
    const closesToday = lead("fecha-hoje", { expected_close_date: DAY_OF_WHO_USES });
    const closedYesterday = lead("fechou-ontem", { expected_close_date: "2026-09-29" });
    const closesTomorrow = lead("fecha-amanha", { expected_close_date: DAY_UTC });

    const late = applyFilters([closesToday, closedYesterday, closesTomorrow], {
      overdueOnly: true,
    });


    expect(late.map((l) => l.id)).toEqual(["fechou-ontem"]);
  });

  it("point 4 — the default validity is today + 15 exactly, not 16 days", () => {
    clock(TIMEZONE_OPERATOR, INSTANT_23_H_30_BRT);


    expect(defaultValidity()).toBe("2026-10-15");
    expect(defaultValidity()).not.toBe("2026-10-16");
  });
});

describe("with the browser in UTC, nothing changes — the local day IS the UTC day", () => {
  it("the 4 screens return what they returned before (UTC day = local day)", () => {
    clock("UTC", INSTANT_23_H_30_BRT);
    expect(localDateToday()).toBe(DAY_UTC);
    expect(hojeDoLancamento()).toBe(DAY_UTC);
    expect(hojeDoPeriodo()).toBe(DAY_UTC);
    expect(firstOfMonth()).toBe("2026-10-01");
    expect(defaultValidity()).toBe("2026-10-16");
  });

  it("funnel in UTC treats today as today (no invented delay)", () => {
    clock("UTC", INSTANT_23_H_30_BRT);
    const closesToday = lead("fecha-hoje", { expected_close_date: DAY_UTC });
    const closedYesterday = lead("fechou-ontem", { expected_close_date: "2026-09-30" });
    expect(
      applyFilters([closesToday, closedYesterday], { overdueOnly: true }).map((l) => l.id),
    ).toEqual(["fechou-ontem"]);
  });
});
