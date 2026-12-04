import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { KanbanCardActions } from "@/components/kanban/KanbanCardActions";
import type { Lead } from "@/lib/types/leads";

const state = vi.hoisted(() => ({ podeMover: true }));
const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const permission = vi.hoisted(() => vi.fn((key: string) => true));

vi.mock("@/lib/api/client", () => ({ apiClient: { post, get, patch: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (keyLocal: string) => permission(keyLocal),
}));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useWinLead: () => ({ mutate: vi.fn(), isPending: false }),
  useEditLead: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({ useAssignableAgents: () => ({ data: [] }) }));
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

const openDossier = vi.hoisted(() => vi.fn());

function renderMenu() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <div className="group" onClick={() => openDossier()}>
        <KanbanCardActions lead={LEAD} pipelineId="p-1" />
      </div>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.podeMover = true;
  permission.mockReset();
  permission.mockImplementation((keyLocal) => keyLocal === "pipeline.move_card" && state.podeMover);
  openDossier.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: { updated_count: 1 } });
  get.mockReset();
  get.mockResolvedValue({ data: [] });
});

describe("card menu — Delete", () => {
  it("delete asks for confirmation naming the card and only then deletes it via the batch route", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));

    expect(await screen.findByText('Delete "Proposta da ACME"?')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();


    expect(permission).toHaveBeenCalledWith("pipeline.move_card");

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith("/api/v1/leads/bulk", {
      action: "delete",
      lead_ids: ["l-1"],
      params: {},
    });
  });

  it("D10: deal with proposal sent — confirmation warns before excluding", async () => {
    get.mockResolvedValue({ data: [{ status: "enviada", numero: 2, ano: 2026 }] });
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    expect(await screen.findByText(/0002\/2026/)).toBeTruthy();
  });

  it("D10: deal without proposal sent — no extra notice in confirmation", async () => {
    get.mockResolvedValue({ data: [] });
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    expect(screen.queryByText(/stays in Proposals/)).toBeNull();
  });

  it("cancel closes the confirmation and continues without deleting", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByText('Delete "Proposta da ACME"?')).toBeNull());
    expect(post).not.toHaveBeenCalled();
  });

  it("confirming is what excludes — and only once, even with two clicks", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    const confirm = screen.getByRole("button", { name: "Delete" });
    await user.click(confirm);


    await user.click(confirm);

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("⭐ clicking OFF the confirmation does not open the lead dossier behind it", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');
    openDossier.mockReset();


    const overlay = document.querySelector("[data-slot=alert-dialog-overlay], [role=alertdialog]")!
      .parentElement!.querySelector("div.fixed.inset-0")!;
    await user.click(overlay as HTMLElement);

    expect(openDossier).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("CONTROL: clicking on the CARD, outside any window, OPENS the dossier", async () => {


    const user = userEvent.setup();
    const { container } = renderMenu();
    await user.click(container.querySelector("div.group")!);
    expect(openDossier).toHaveBeenCalledTimes(1);
  });

  it("without permission to touch the funnel, Delete is not offered", async () => {
    state.podeMover = false;
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await screen.findByRole("menuitem", { name: "Edit" });
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("without permission to move the funnel, 'Take to another funnel' also disappears", async () => {
    state.podeMover = false;
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await screen.findByRole("menuitem", { name: "Edit" });
    expect(screen.queryByRole("menuitem", { name: "Move to another pipeline" })).toBeNull();
  });

  it("with permission, 'Take to another funnel' appears in the menu — same gate as Delete", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Move to another pipeline" }),
    ).toBeTruthy();
  });

  it("the menu button does not depend on hover: on touch it is visible", () => {
    renderMenu();
    const button = screen.getByRole("button", { name: "Deal actions" });


    expect(button.className).toContain("[@media(hover:hover)]:opacity-0");
    expect(button.className).toContain("[@media(hover:hover)]:group-hover:opacity-100");
    expect(button.className.split(/\s+/)).not.toContain("opacity-0");


    expect(button.className).toContain("focus-visible:opacity-100");
  });
});
