import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import { ScheduleDialog, summaryTimeZone } from "@/app/app/team/_components/AttendantsClient";
import type { AttendantAvailability } from "@/hooks/team/useAttendants";
import type { ScheduleWindow } from "@/lib/schemas/routing";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";

const IN_SCREEN = "America/Sao_Paulo";

function availability(windows: ScheduleWindow[]): AttendantAvailability {
  return {
    user_id: "11111111-1111-4111-8111-111111111111",
    role: "agent",
    name: "Ana",
    email: "ana@exemplo.com.br",
    is_available: true,
    capacity: 5,
    schedule: { timezone: IN_SCREEN, windows },
    updated_at: "2026-10-01T12:00:00.000Z",
    current_load: 0,
    last_heartbeat_at: null,
    present: false,
    sector_ids: [],
  };
}

type Salvador = (windows: ScheduleWindow[], timezone: string) => Promise<ScheduleWindow[]>;

function open(windows: ScheduleWindow[], onSave: Salvador) {
  return render(
    <IdiomaProvider locale="en">
      <ScheduleDialog
        attendant={{ userId: "11111111-1111-4111-8111-111111111111", name: "Ana", email: null, sectorIds: [], availability: availability(windows) }}
        open
        onOpenChange={vi.fn()}
        onSave={onSave}
        isPending={false}
        organizationTimezone={IN_SCREEN}
      />
    </IdiomaProvider>,
  );
}


function faixasInScreen(): Record<string, string[]> {
  const byDay: Record<string, string[]> = {};
  for (const row of screen.getAllByTestId("janela")) {
    const dow = row.getAttribute("data-dow") ?? "?";
    const start = row.querySelector('input[aria-label="Start"]') as HTMLInputElement | null;
    const end = row.querySelector('input[aria-label="End"]') as HTMLInputElement | null;
    if (!start || !end) continue;
    (byDay[dow] ??= []).push(`${start.value}–${end.value}`);
  }
  return byDay;
}

describe("copy these times to other business days", () => {
  it("with times in 2nd, target days appear with the same bands", async () => {
    const user = userEvent.setup();
    open(
      [
        { dow: 1, start: "08:00", end: "11:30" },
        { dow: 1, start: "14:00", end: "18:00" },
      ],
      vi.fn(async () => []),
    );

    expect(faixasInScreen()["2"]).toBeUndefined();

    await user.click(screen.getByRole("button", { name: /Copy these hours to the other weekdays/i }));

    const inScreen = faixasInScreen();
    for (const dow of ["2", "3", "4", "5"]) {
      expect(inScreen[dow]).toEqual(["08:00–11:30", "14:00–18:00"]);
    }
    expect(inScreen["1"]).toEqual(["08:00–11:30", "14:00–18:00"]);
  });
});

describe("summary of what was published", () => {
  it("reads the recording return and not the form, and stays before exiting", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();

    const recorded: ScheduleWindow[] = [
      { dow: 1, start: "08:00", end: "11:30" },
      { dow: 1, start: "14:00", end: "18:00" },
    ];
    const onSave = vi.fn(async () => recorded);

    render(
      <IdiomaProvider locale="en">
        <ScheduleDialog
          attendant={{ userId: "11111111-1111-4111-8111-111111111111", name: "Ana", email: null, sectorIds: [], availability: availability([{ dow: 1, start: "08:00", end: "11:30" }, { dow: 1, start: "20:00", end: "22:00" }]) }}
          open
          onOpenChange={onOpenChange}
          onSave={onSave}
          isPending={false}
          organizationTimezone={IN_SCREEN}
        />
      </IdiomaProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Save" }));

    const summary = await screen.findByTestId("resumo-publicado");
    expect(onSave).toHaveBeenCalledTimes(1);

    expect(within(summary).getByText("Mon 14:00–18:00")).toBeInTheDocument();

    expect(within(summary).queryByText(/20:00/)).toBeNull();
    expect(within(summary).getByText("Mon 08:00–11:30")).toBeInTheDocument();

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("recording the entire week, the summary lists the days the bank accepted", async () => {
    const user = userEvent.setup();
    const recorded: ScheduleWindow[] = [1, 2, 3, 4, 5].map((dow) => ({
      dow,
      start: "08:00",
      end: "11:30",
    }));
    const onSave = vi.fn(async () => recorded);

    open([{ dow: 1, start: "08:00", end: "11:30" }], onSave);
    await user.click(screen.getByRole("button", { name: /Copy these hours to the other weekdays/i }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    const summary = await screen.findByTestId("resumo-publicado");
    expect(within(summary).getByText("Mon–Fri 08:00–11:30")).toBeInTheDocument();
  });

  it("Touching the draft after the summary returns the Save option — otherwise the edit disappears on Close", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (w: ScheduleWindow[]) => w);
    open([{ dow: 1, start: "08:00", end: "11:30" }], onSave);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByTestId("resumo-publicado");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();


    await user.click(screen.getByRole("button", { name: /Copy these hours/i }));
    expect(screen.getAllByTestId("janela")).toHaveLength(5);


    expect(screen.queryByTestId("resumo-publicado")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[1]?.[0]).toHaveLength(5);
  });

  it("the status region is already assembled BEFORE the summary — it is the change within it that announces itself", async () => {
    const user = userEvent.setup();
    open([{ dow: 1, start: "08:00", end: "11:30" }], vi.fn(async (w: ScheduleWindow[]) => w));

    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByTestId("resumo-publicado");

    expect(screen.getByRole("status")).toBe(region);
    expect(within(region).getByText("Mon 08:00–11:30")).toBeInTheDocument();
  });

  it("recording failed, no summary is shown", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => {
      throw new Error("internal_error");
    });
    open([{ dow: 1, start: "08:00", end: "11:30" }], onSave);

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("resumo-publicado")).toBeNull();
  });
});

describe("the window line on cell phone (ADR-0006, F4)", () => {
  it("hour fields may shrink and lose their wide breath below md", () => {
    open([{ dow: 1, start: "08:00", end: "18:00" }], vi.fn(async (w: ScheduleWindow[]) => w));
    const row = screen.getByTestId("janela");
    for (const label of ["Start", "End"]) {
      expect(within(row).getByLabelText(label)).toHaveClass("min-w-0", "max-md:px-2");
    }
  });
});

describe("time zone in the Time column summary", () => {
  const window = [{ dow: 1, start: "08:00", end: "18:00" }];

  it("appears when the person's time zone differs from that of the organization", () => {
    expect(summaryTimeZone(window, "America/Manaus", "America/Sao_Paulo")).toBe(" (America/Manaus)");
  });

  it("disappears when it is the same time zone, when there is no journey or when the time zone has not been recorded", () => {
    expect(summaryTimeZone(window, "America/Sao_Paulo", "America/Sao_Paulo")).toBe("");
    expect(summaryTimeZone([], "America/Manaus", "America/Sao_Paulo")).toBe("");
    expect(summaryTimeZone(window, undefined, "America/Sao_Paulo")).toBe("");
  });
});
