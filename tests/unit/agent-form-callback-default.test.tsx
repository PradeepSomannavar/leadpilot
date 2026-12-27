import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

import { buildState } from "@/app/app/ai/agents/[id]/_components/AgentForm";
import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

function renderEditorNew() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="create"
        credentials={[] as never}
        channelSessions={[] as never}
      />
    </QueryClientProvider>,
  );
}

describe("agent editor callback configuration", () => {
  it("opens legacy versions as enabled without touching normal flows", () => {
    const state = buildState({
      version: {
        followup: { enabled: true, flow_pointer_ids: ["flow-1"] },
      } as never,
      t: (text) => text,
    });

    expect(state.followup.callback_enabled).toBe(true);
    expect(state.followup.enabled).toBe(true);
    expect(state.followup.flow_pointer_ids).toEqual(["flow-1"]);
  });

  it("loads callback_enabled=false without turning off normal flows", () => {
    const state = buildState({
      version: {
        followup: {
          enabled: true,
          flow_pointer_ids: ["flow-1"],
          callback_enabled: false,
        },
      } as never,
      t: (text) => text,
    });

    expect(state.followup.callback_enabled).toBe(false);
    expect(state.followup.enabled).toBe(true);
    expect(state.followup.flow_pointer_ids).toEqual(["flow-1"]);
  });

  it("exposes separate controls on configuration screen", () => {
    renderEditorNew();

    expect(
      screen.getByRole("switch", {
        name: "Allow the agent to schedule new follow-ups on its own",
      }),
    ).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Enable automatic follow-up triggers" }),
    ).not.toBeChecked();
  });
});
