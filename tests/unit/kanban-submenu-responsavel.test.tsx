import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { KanbanCardActions } from "@/components/kanban/KanbanCardActions";
import type { AssignableMember } from "@/hooks/inbox/useAssignableMembers";
import type { AssignableAgent } from "@/hooks/kanban/useAssignableAgents";
import type { Lead } from "@/lib/types/leads";

const members = vi.hoisted(() => ({
  lista: [] as AssignableMember[],
}));
const agents = vi.hoisted(() => ({
  lista: [] as AssignableAgent[],
}));
const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({ apiClient: { post, get, patch: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (key: string) => key === "pipeline.move_card",
}));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useWinLead: () => ({ mutate: vi.fn(), isPending: false }),
  useEditLead: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/kanban/usePropostaEnviadaDoLead", () => ({
  usePropostaEnviadaDoLead: () => ({ data: undefined }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: members.lista }),
}));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({
  useAssignableAgents: () => ({ data: agents.lista }),
}));
vi.mock("@/components/kanban/LoseLeadDialog", () => ({ LoseLeadDialog: () => null }));
vi.mock("@/components/kanban/MoveToOtherPipelineDialog", () => ({
  MoveToOtherPipelineDialog: () => null,
}));
vi.mock("@/components/kanban/EditLeadDialog", () => ({ EditLeadDialog: () => null }));

const LEAD = {
  id: "l-1",
  title: "Proposta da ACME",
  owner_user_id: null,
  owner_agent_id: null,
} as unknown as Lead;

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <div className="group">
        <KanbanCardActions lead={LEAD} pipelineId="p-1" />
      </div>
    </QueryClientProvider>,
  );
}


async function openSubmenuResponsible(user: ReturnType<typeof userEvent.setup>) {
  renderCard();
  await user.click(screen.getByRole("button", { name: "Deal actions" }));
  await screen.findByRole("menuitem", { name: "Edit" });
  await user.hover(screen.getByRole("menuitem", { name: "Owner" }));
  return await screen.findByRole("menu", { name: "Owner" });
}


function zIndexOf(el: HTMLElement): number {
  const home = el.className.match(/(?:^|\s)z-\[?(\d+)\]?/);
  return home ? Number(home[1]) : 0;
}

beforeEach(() => {
  members.lista = [];
  agents.lista = [];
  post.mockReset();
  post.mockResolvedValue({ data: { updated_count: 1 } });
  get.mockReset();
  get.mockResolvedValue({ data: [] });
});

describe("card menu — Responsible submenu (#2702)", () => {
  it("with many members, SubContent opens OUTSIDE the parent menu and a z-index layer above", async () => {
    members.lista = Array.from({ length: 12 }, (_, i) => ({
      user_id: `u-${i + 1}`,
      role: "agent",
      full_name: `Membro ${String(i + 1).padStart(2, "0")}`,
    }));
    agents.lista = [
      { agent_id: "a-1", name: "Comercial", version_number: 3, is_archived: false },
      { agent_id: "a-2", name: "Suporte", version_number: null, is_archived: false },
    ] as unknown as AssignableAgent[];

    const user = userEvent.setup();
    const subMenu = await openSubmenuResponsible(user);


    for (const m of members.lista) {
      expect(await screen.findByRole("menuitem", { name: m.full_name! })).toBeTruthy();
    }


    expect(screen.getByRole("menuitem", { name: /Comercial/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Suporte/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "No owner" })).toBeTruthy();

    const menuPai = screen.getByRole("menuitem", { name: "Edit" }).closest<HTMLElement>('[role="menu"]')!;
    expect(subMenu).not.toBe(menuPai);
    expect(menuPai.contains(subMenu)).toBe(false);
    expect(document.body.contains(subMenu)).toBe(true);


    expect(zIndexOf(subMenu)).toBeGreaterThan(zIndexOf(menuPai));

    expect(subMenu.className).toContain(
      "max-h-[var(--radix-dropdown-menu-content-available-height)]",
    );
  });

  it("without members and agents, the submenu still opens with 'No owner' — and likewise outside the parent menu", async () => {
    const user = userEvent.setup();
    const subMenu = await openSubmenuResponsible(user);

    expect(await screen.findByRole("menuitem", { name: "No owner" })).toBeTruthy();

    expect(subMenu.querySelectorAll('[role="menuitem"]')).toHaveLength(1);



    const menuPai = screen.getByRole("menuitem", { name: "Edit" }).closest<HTMLElement>('[role="menu"]')!;
    expect(menuPai.contains(subMenu)).toBe(false);
    expect(document.body.contains(subMenu)).toBe(true);
    expect(zIndexOf(subMenu)).toBeGreaterThan(zIndexOf(menuPai));
  });
});
