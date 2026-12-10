import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import { RoutingCard, ScheduleDialog } from "@/app/app/team/_components/AttendantsClient";
import type { AttendantAvailability } from "@/hooks/team/useAttendants";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";

vi.mock("@/hooks/team/useAttendants", async (original) => ({
  ...(await original<typeof import("@/hooks/team/useAttendants")>()),
  useRoutingConfig: () => ({
    data: { data: { mode: "round_robin", max_retries: 3, backoff_seconds: 30 } },
    isLoading: false,
    isError: false,
  }),
  useUpdateRouting: () => ({ mutate: vi.fn(), isPending: false }),
}));

const TIMEZONE = "America/Sao_Paulo";
const USER_ID = "11111111-1111-4111-8111-111111111111";

const availability: AttendantAvailability = {
  user_id: USER_ID,
  role: "agent",
  name: "Ana",
  email: "ana@exemplo.com.br",
  is_available: true,
  capacity: 5,
  schedule: { timezone: TIMEZONE, windows: [{ dow: 1, start: "08:00", end: "12:00" }] },
  updated_at: "2026-10-01T12:00:00.000Z",
  current_load: 0,
  last_heartbeat_at: null,
  present: false,
  sector_ids: [],
};

function inIdioma(locale: "pt-BR" | "es", children: React.ReactElement) {
  return render(createElement(IdiomaProvider, { locale, children }));
}

function schedule(locale: "pt-BR" | "es") {
  return inIdioma(
    locale,
    <ScheduleDialog
      attendant={{ userId: USER_ID, name: "Ana", email: null, sectorIds: [], availability: availability }}
      open
      onOpenChange={vi.fn()}
      onSave={vi.fn(async () => [])}
      isPending={false}
      organizationTimezone={TIMEZONE}
    />,
  );
}

afterEach(cleanup);

describe("Team › Attendants on the screen reader", () => {
  it("in Spanish, the window bin is called Eliminar ventana", () => {
    schedule("es");
    expect(screen.getByRole("button", { name: "Remove window" })).toBeInTheDocument();
  });

  it("In Spanish, the mode box is called Enrutamiento Mode", () => {
    inIdioma("es", <RoutingCard canManage />);
    expect(screen.getByRole("combobox", { name: "Routing mode" })).toBeInTheDocument();
  });

  it("in Portuguese, the two names follow those before", () => {
    schedule("pt-BR");
    expect(screen.getByRole("button", { name: "Remove window" })).toBeInTheDocument();
    cleanup();
    inIdioma("pt-BR", <RoutingCard canManage />);
    expect(screen.getByRole("combobox", { name: "Routing mode" })).toBeInTheDocument();
  });
});
