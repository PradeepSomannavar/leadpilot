// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { TimelineView } from "@/components/contacts/TimelineView";

const TIMEZONE_PROCESS = process.env.TZ;


const NOW = new Date("2026-10-14T17:30:00.000Z");

vi.mock("@/hooks/contacts/useTimeline", () => ({
  useTimeline: () => ({
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: () => undefined,
    refetch: () => undefined,
    data: {
      pages: [
        {
          data: [
            {
              id: "a1",
              organization_id: "org-1",
              lead_id: "l-1",
              contact_id: "c-1",
              source_module: "crm",
              source_id: null,
              type: "note",

              payload: { note: "Hoje à tarde" },
              metadata: {},
              performed_at: "2026-10-14T17:27:14.000Z",
              performed_by_user_id: null,
            },
            {
              id: "a2",
              organization_id: "org-1",
              lead_id: "l-1",
              contact_id: "c-1",
              source_module: "crm",
              source_id: null,
              type: "note",

              payload: { note: "Ontem à tarde" },
              metadata: {},
              performed_at: "2026-10-13T15:00:00.000Z",
              performed_by_user_id: null,
            },
            {
              id: "a3",
              organization_id: "org-1",
              lead_id: "l-1",
              contact_id: "c-1",
              source_module: "crm",
              source_id: null,
              type: "note",

              payload: { note: "Antes de ontem" },
              metadata: {},
              performed_at: "2026-10-12T13:00:00.000Z",
              performed_by_user_id: null,
            },
          ],
        },
      ],
    },
  }),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useLocaleDeData: () => ptBR };
});


function headers(): string[] {
  return screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent ?? "");
}


function desenharInTimezone(timezone: string): string[] {
  process.env.TZ = timezone;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  render(<TimelineView contactId="c-1" />);
  return headers();
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

afterAll(() => {
  if (TIMEZONE_PROCESS === undefined) delete process.env.TZ;
  else process.env.TZ = TIMEZONE_PROCESS;
});

describe("contact timeline: the day's header follows the reader's time zone", () => {
  it("in Brasília, what happened today is under 'Today' (and not under 'Yesterday')", () => {
    process.env.TZ = "America/Sao_Paulo";

    expect(process.env.TZ).toBe("America/Sao_Paulo");
    expect(new Date("2026-10-14").getDate()).toBe(13);

    expect(desenharInTimezone("America/Sao_Paulo")).toEqual(["Today", "Yesterday", "12/10/2026"]);
  });

  it("in UTC nothing changes: the same labels as before the repair (control)", () => {
    expect(desenharInTimezone("UTC")).toEqual(["Today", "Yesterday", "12/10/2026"]);
  });

  it("east of UTC (Tokyo) also does not shift (control)", () => {


    expect(desenharInTimezone("Asia/Tokyo")).toEqual(["Today", "Yesterday", "12/10/2026"]);
  });
});
