import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi, beforeEach } from "vitest";

const postMock = vi.fn();
const deleteMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: (...args: unknown[]) => postMock(...args),
    delete: (...args: unknown[]) => deleteMock(...args),
  },
}));

const showApiErrorMock = vi.fn();
vi.mock("@/components/feedback/ApiErrorToast", () => ({
  showApiError: (...args: unknown[]) => showApiErrorMock(...args),
}));

import { SnoozeButton } from "@/components/inbox/SnoozeButton";

function wrap(ui: React.ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;
}


function openTrigger(btn: HTMLElement) {
  fireEvent.pointerDown(btn, { button: 0, ctrlKey: false, pointerId: 1 });
}

beforeEach(() => {
  postMock.mockReset();
  deleteMock.mockReset();
  showApiErrorMock.mockReset();
});

describe("SnoozeButton", () => {
  it("without active reminder: open the dropdown and 'In 3 hours' calls the mutation with duration_hours:3", async () => {
    postMock.mockResolvedValue({ data: { snooze_until: "2026-07-22T12:00:00.000Z" } });

    render(wrap(<SnoozeButton conversationId="conv-1" snoozeUntil={null} />));

    openTrigger(screen.getByRole("button", { name: /Remind/i }));
    fireEvent.click(await screen.findByText("In 3 hours"));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/v1/conversations/conv-1/snooze", {
        duration_hours: 3,
      }),
    );
  });

  it("with active reminder (future): shows active status and 'Cancel reminder' calls DELETE", async () => {
    deleteMock.mockResolvedValue(undefined);
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();

    render(wrap(<SnoozeButton conversationId="conv-1" snoozeUntil={futureIso} />));

    expect(screen.getByRole("button", { name: /Active reminder/i })).toBeInTheDocument();
    openTrigger(screen.getByRole("button", { name: /Active reminder/i }));
    fireEvent.click(await screen.findByText("Cancel reminder"));

    await waitFor(() =>
      expect(deleteMock).toHaveBeenCalledWith("/api/v1/conversations/conv-1/snooze"),
    );
  });

  it("disabled prop disables the button", () => {
    render(wrap(<SnoozeButton conversationId="conv-1" snoozeUntil={null} disabled />));
    expect(screen.getByRole("button", { name: /Remind/i })).toBeDisabled();
  });

  it("error in mutation calls showApiError", async () => {
    postMock.mockRejectedValue(new Error("falhou"));

    render(wrap(<SnoozeButton conversationId="conv-1" snoozeUntil={null} />));
    openTrigger(screen.getByRole("button", { name: /Remind/i }));
    fireEvent.click(await screen.findByText("In 1 hour"));

    await waitFor(() => expect(showApiErrorMock).toHaveBeenCalled());
  });
});
