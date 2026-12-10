import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(async () => ({ data: [] })) },
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: vi.fn() }));

import { useAuth } from "@/hooks/auth/AuthProvider";
import { ActionConfigForm, type ActionItem } from "@/app/app/webhooks/_components/ActionConfigForm";

afterEach(() => cleanup());

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

function openTypeOfFlow(modules: string[], surface: "followup" | "atendimento") {
  vi.mocked(useAuth).mockReturnValue({
    activeOrg: { modulos_ligados: modules },
  } as unknown as ReturnType<typeof useAuth>);
  const action: ActionItem = { type: "start_message_flow", config: { flow_pointer_id: "", surface } };
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={customer}>
      <ActionConfigForm action={action} onChange={vi.fn()} />
    </QueryClientProvider>,
  );

  fireEvent.click(container.querySelector("button")!);
}

describe("Start message flow: Service option follows module", () => {
  it("module connected: Service appears", async () => {
    openTypeOfFlow(["fluxos_atendimento"], "followup");
    expect(await screen.findByRole("option", { name: "Support" })).toBeInTheDocument();
  });

  it("module off: Follow-up only", async () => {
    openTypeOfFlow([], "followup");
    expect(await screen.findByRole("option", { name: "Follow-up" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Support" })).toBeNull();
  });

  it("module turned off in a rule that already records Service: the screen does not hide the message", async () => {
    openTypeOfFlow([], "atendimento");
    expect(await screen.findByRole("option", { name: "Support" })).toBeInTheDocument();
  });
});
