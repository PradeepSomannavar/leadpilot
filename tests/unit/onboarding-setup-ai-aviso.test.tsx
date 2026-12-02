import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { CreateAgentResult } from "@/app/actions/onboarding/createDefaultAgent";

const createDefaultAgentMock = vi.fn<() => Promise<CreateAgentResult>>();
vi.mock("@/app/actions/onboarding/createDefaultAgent", () => ({
  createDefaultAgent: () => createDefaultAgentMock(),
  skipAi: vi.fn(),
}));

const toastWarning = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { warning: (m: string) => toastWarning(m), error: (m: string) => toastError(m), success: vi.fn() },
}));

import { SetupAiForm } from "@/app/onboarding/setup-ai/_form";

function build() {
  return (
    <SetupAiForm
      capacidades={["Ver os clientes", "Mover o negócio no funil"]}
      conferencias={["Respect those who asked to stop"]}
    />
  );
}

async function send() {
  fireEvent.click(await screen.findByRole("button", { name: /Create and continue/i }));
}

afterEach(() => {
  cleanup();
  createDefaultAgentMock.mockReset();
  toastWarning.mockReset();
  toastError.mockReset();
});

describe("AI setup: what the screen says when the agent becomes sketchy", () => {
  it("shows the warning, the cause, and a way out — instead of nothing", async () => {
    createDefaultAgentMock.mockResolvedValue({
      ok: true,
      agent_id: "agente-1",
      publish_error: "channel_sessions_list_failed: permission denied for table channel_sessions",
    });

    render(build());
    await send();

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(/Draft/i);

    expect(notice).toHaveTextContent(/permission denied for table channel_sessions/);

    expect(screen.getByRole("button", { name: /Continue without publishing/i })).toBeInTheDocument();
    expect(toastWarning).toHaveBeenCalled();
  });

  it("normal path does not create an alarm", async () => {


    createDefaultAgentMock.mockResolvedValue({ ok: true, agent_id: "agente-1" });

    render(build());
    await send();

    await waitFor(() => expect(createDefaultAgentMock).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("'model' cause: does not accuse WhatsApp, and tells the real path", async () => {
    createDefaultAgentMock.mockResolvedValue({
      ok: true,
      agent_id: "agente-1",
      publish_blocked_by: "modelo",
      provider: "openrouter",
    });

    render(build());
    await send();

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(/Draft/i);

    expect(notice).toHaveTextContent(/openrouter/i);

    expect(notice).not.toHaveTextContent(/números de WhatsApp/i);
    expect(screen.getByRole("button", { name: /Continue without publishing/i })).toBeInTheDocument();
    expect(toastWarning).toHaveBeenCalled();
  });

  it("A successful retry erases the previous warning", async () => {
    createDefaultAgentMock.mockResolvedValueOnce({
      ok: true,
      agent_id: "agente-1",
      publish_error: "channel_sessions_list_failed: connection refused",
    });
    render(build());
    await send();
    await screen.findByRole("alert");

    createDefaultAgentMock.mockResolvedValueOnce({ ok: true, agent_id: "agente-1" });
    await send();

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
