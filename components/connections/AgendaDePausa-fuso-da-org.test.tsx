import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.fn();
const postMock = vi.fn();
const deleteMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    delete: (...a: unknown[]) => deleteMock(...a),
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { makeQueryClient } from "@/lib/query/client";

import { PauseSchedule } from "./AgendaDePausa";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  deleteMock.mockReset();
});

async function openDialog(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PauseSchedule canais={[]} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Schedule pause" }));
}

describe("AgendaDePausa — organization timezone has not arrived yet (#2676)", () => {
  it(
    "With GET pending, date/time and scheduling stay locked and NO payload is sent",
    { timeout: 30_000 },
    async () => {
      getMock.mockReturnValue(new Promise(() => {}));
      const user = userEvent.setup({ delay: null });
      await openDialog(user);

      const start = screen.getByLabelText("Pause starts (local time)");
      const end = screen.getByLabelText("Pause ends (local time)");
      const schedule = screen.getByRole("button", { name: "Schedule" });

      expect(start).toBeDisabled();
      expect(end).toBeDisabled();
      expect(schedule).toBeDisabled();

      fireEvent.change(start, { target: { value: "2026-10-10T03:00" } });
      fireEvent.change(end, { target: { value: "2026-10-10T05:00" } });
      fireEvent.click(schedule);
      expect(postMock).not.toHaveBeenCalled();
    },
  );

  it(
    "When the timezone arrives (America/Manaus), everything enables and 03:00 becomes 07:00Z",
    { timeout: 30_000 },
    async () => {
      getMock.mockResolvedValue({ data: { fuso: "America/Manaus", agendas: [] } });
      const user = userEvent.setup({ delay: null });
      await openDialog(user);

      await screen.findByText("America/Manaus", { exact: false });

      const startLocal = screen.getByLabelText("Pause starts (local time)");
      const endLocal = screen.getByLabelText("Pause ends (local time)");
      const scheduleLocal = screen.getByRole("button", { name: "Schedule" });
      expect(startLocal).toBeEnabled();
      expect(endLocal).toBeEnabled();
      expect(scheduleLocal).toBeEnabled();

      fireEvent.change(startLocal, { target: { value: "2026-10-10T03:00" } });
      fireEvent.change(endLocal, { target: { value: "2026-10-10T05:00" } });
      await user.click(scheduleLocal);

      expect(postMock).toHaveBeenCalledWith("/api/v1/channel-schedules", {
        starts_at: "2026-10-10T07:00:00.000Z",
        ends_at: "2026-10-10T09:00:00.000Z",
        channel_session_id: null,
      });
    },
  );

  it(
    "If GET fails, shows a notice and locks everything; closing and reopening retries GET and unlocks",
    { timeout: 30_000 },
    async () => {
      getMock.mockRejectedValueOnce(new Error("GET falhou"));
      getMock.mockResolvedValue({ data: { fuso: "America/Manaus", agendas: [] } });
      const user = userEvent.setup({ delay: null });
      render(
        <QueryClientProvider client={makeQueryClient()}>
          <PauseSchedule canais={[]} />
        </QueryClientProvider>,
      );
      await user.click(screen.getByRole("button", { name: "Schedule pause" }));

      await screen.findByRole("alert");
      expect(screen.getByLabelText("Pause starts (local time)")).toBeDisabled();
      expect(screen.getByLabelText("Pause ends (local time)")).toBeDisabled();
      expect(screen.getByRole("button", { name: "Schedule" })).toBeDisabled();

      await user.click(screen.getAllByRole("button", { name: "Close" })[0]!);
      await user.click(screen.getByRole("button", { name: "Schedule pause" }));

      await screen.findByText("America/Manaus", { exact: false });
      expect(getMock).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText("Pause starts (local time)")).toBeEnabled();
      expect(screen.getByLabelText("Pause ends (local time)")).toBeEnabled();
      expect(screen.getByRole("button", { name: "Schedule" })).toBeEnabled();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(postMock).not.toHaveBeenCalled();
    },
  );
});
