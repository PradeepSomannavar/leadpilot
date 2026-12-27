import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ApiError } from "@/lib/api/types";
import type { TeamMember } from "@/hooks/team/useTeamMembers";

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { apiClient } from "@/lib/api/client";
import { toast } from "sonner";
import { TeamMembersClient } from "./TeamMembersClient";

// Polyfills que o Radix Select exige e o jsdom não tem.
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function members(): TeamMember[] {
  return [
    {
      user_id: ADMIN_ID,
      role: "admin",
      invited_at: null,
      accepted_at: "2026-01-01T00:00:00Z",
      revoked_at: null,
      created_at: "2026-01-01T00:00:00Z",
      email: "admin@example.com",
      full_name: "Admin",
      last_sign_in_at: null,
    },
    {
      user_id: AGENT_ID,
      role: "agent",
      invited_at: null,
      accepted_at: "2026-01-02T00:00:00Z",
      revoked_at: null,
      created_at: "2026-01-02T00:00:00Z",
      email: "agente@example.com",
      full_name: "Agent",
      last_sign_in_at: null,
    },
  ];
}

function renderClient(props: Partial<{ canManage: boolean }> = {}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TeamMembersClient currentUserId={ADMIN_ID} canManage={props.canManage ?? true} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue({ data: members() });
});

describe("TeamMembersClient — role selector (G2-02)", () => {
  it("a non-admin sees no role selector (badge only)", async () => {
    const rows = members();
    rows[1]!.interface_settings = { preset: "completa", destinos: ["/app/tasks"] };
    vi.mocked(apiClient.get).mockResolvedValue({ data: rows });
    renderClient({ canManage: false });
    expect(await screen.findByText("agente@example.com")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(screen.getByRole("cell", { name: "Agent" })).getByText("Agent")).toBeInTheDocument();
    expect(screen.getByText("Custom")).toBeInTheDocument();
  });

  it("admin selects a new role → PATCH /api/v1/team/[user_id] with optimistic state", async () => {
    let resolvePatch!: (v: unknown) => void;
    vi.mocked(apiClient.patch).mockImplementation(
      () => new Promise((resolve) => (resolvePatch = resolve)),
    );

    const user = userEvent.setup();
    renderClient();

    const trigger = await screen.findByRole("combobox", { name: "Role of Agent" });
    expect(trigger).toHaveTextContent("Agent");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Manager" }));

    // Otimista: UI já mostra o novo papel ANTES da resposta do PATCH.
    await waitFor(() => expect(trigger).toHaveTextContent("Manager"));
    expect(apiClient.patch).toHaveBeenCalledWith(`/api/v1/team/${AGENT_ID}`, {
      role: "manager",
    });

    resolvePatch({ data: { user_id: AGENT_ID, role: "manager" } });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Role updated."));
  });

  it("PATCH error → role rollback and error toast", async () => {
    vi.mocked(apiClient.patch).mockRejectedValue(
      new ApiError(
        409,
        "state_conflict",
        undefined,
        "req-1",
        "Can't demote the tenant's last admin.",
      ),
    );

    const user = userEvent.setup();
    renderClient();

    const trigger = await screen.findByRole("combobox", { name: "Role of Agent" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Read only" }));

    // Rollback: volta ao papel original após o erro.
    await waitFor(() => expect(trigger).toHaveTextContent("Agent"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("TeamMembersClient — mobile card", () => {
  it("the header disappears below md and Last activity carries the label in the attribute", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: members().map((m) => ({ ...m, last_sign_in_at: "2026-10-20T12:00:00Z" })),
    });
    const { container } = renderClient();
    await screen.findByText("agente@example.com");

    expect(container.querySelector("thead")).toHaveClass("max-md:hidden");
    const comRotulo = container.querySelectorAll('td[data-rotulo="Last activity"]');
    expect(comRotulo).toHaveLength(2);
    expect(comRotulo[0]).toHaveClass("max-md:before:content-[attr(data-rotulo)]");
  });
});
