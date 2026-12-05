import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BulkActionBar } from "./BulkActionBar";

const get = vi.hoisted(() => vi.fn());
const bulkMutate = vi.hoisted(() => vi.fn());
const bulkMutateAsync = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({ apiClient: { get, post: vi.fn(), patch: vi.fn() } }));
const language = vi.hoisted(() => ({ atual: "en" as const }));
vi.mock("@/hooks/i18n/useT", async () => {
  const { translate: translate } = await import("@/lib/i18n/dicionario");
  return { useT: () => (key: string) => translate(key, language.atual) };
});
vi.mock("sonner", () => ({ toast: { success: toastSuccess, warning: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "u1", is_platform_admin: false }),
  useActiveOrg: () => ({ role: "manager" }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useBulkAction", () => ({
  useBulkAction: () => ({ mutate: bulkMutate, mutateAsync: bulkMutateAsync, isPending: false }),
}));
vi.mock("@/hooks/kanban/useMotivosDePerdaDoFunil", () => ({
  useMotivosDePerdaDoFunil: () => ["preço alto", "prazo curto"],
}));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useLoseLead: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const STAGES = [{ id: "s1", name: "New" }] as never;
const STAGES_WITH_LOSS = [
  { id: "s1", name: "New", is_lost: false },
  { id: "s-perdido", name: "Lost", is_lost: true },
] as never;

describe("BulkActionBar — D10, aggregated warning on batch deletion", () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: [] });
    bulkMutate.mockReset();
  });

  it("A selected deal has a sent proposal: warns during confirmation", async () => {
    get.mockImplementation(async (url: string) =>
      url.includes("lead-1") ? { data: [{ status: "enviada" }] } : { data: [] },
    );
    const user = userEvent.setup();
    render(
      <BulkActionBar
        selectedIds={["lead-1", "lead-2"]}
        stages={STAGES}
        pipelineId="p-1"
        tagsExistentes={[]}
        onClear={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByText(/Proposals already sent stay available in Proposals\./i)).toBeInTheDocument());
  });

  it("No selected deal has a sent proposal: no extra warning", async () => {
    get.mockResolvedValue({ data: [] });
    const user = userEvent.setup();
    render(
      <BulkActionBar
        selectedIds={["lead-1", "lead-2"]}
        stages={STAGES}
        pipelineId="p-1"
        tagsExistentes={[]}
        onClear={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByText("This action removes what's selected. It can't be undone.");
    expect(screen.queryByText(/continuam disponíveis em Propostas/i)).not.toBeInTheDocument();
  });
});

describe("BulkActionBar — F2 (#2484): batch loss", () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: [] });
    bulkMutate.mockReset();
    bulkMutateAsync.mockReset();
    bulkMutateAsync.mockResolvedValue({ data: { updated_count: 2 } });
    toastSuccess.mockReset();
  });

  function mount(stages = STAGES_WITH_LOSS, onClear = vi.fn()) {
    render(
      <BulkActionBar
        selectedIds={["lead-1", "lead-2"]}
        stages={stages}
        pipelineId="p-1"
        tagsExistentes={[]}
        onClear={onClear}
      />,
    );
    return onClear;
  }

  it("Selection → action → dialog with pipeline reasons → confirmation: route receives IDs and reason", async () => {
    const onClear = mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Mark as lost…" }));

    const box = await screen.findByRole("dialog");
    expect(within(box).getByRole("radio", { name: "preço alto" })).toBeInTheDocument();
    expect(within(box).getByRole("radio", { name: "prazo curto" })).toBeInTheDocument();

    await user.click(within(box).getByRole("radio", { name: "preço alto" }));
    await user.click(within(box).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(bulkMutateAsync).toHaveBeenCalledWith({
        action: "move",
        lead_ids: ["lead-1", "lead-2"],
        params: { stage_id: "s-perdido", lost_reason: "preço alto" },
      }),
    );
    expect(bulkMutateAsync).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith("2 marked as lost.");
  });

  it("Without a reason, the action does not confirm and no write occurs", async () => {
    mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Mark as lost…" }));
    const boxLocal = await screen.findByRole("dialog");

    expect(within(boxLocal).getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(bulkMutateAsync).not.toHaveBeenCalled();
    expect(bulkMutate).not.toHaveBeenCalled();
  });

  it("A pipeline without a loss stage does not offer the action", () => {
    mount(STAGES);
    expect(screen.queryByRole("button", { name: "Mark as lost…" })).not.toBeInTheDocument();
  });
});

describe("BulkActionBar — the card represents a pipeline DEAL (#3811)", () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: [] });
  });


  it("Without vocabulary: '1 Deal selected', never the person's name", () => {
    render(
      <BulkActionBar selectedIds={["lead-1"]} stages={STAGES} pipelineId="p-1" tagsExistentes={[]} onClear={vi.fn()} />,
    );
    expect(screen.getByText(/^1 Deal selected$/)).toBeInTheDocument();
  });

  it("Pipeline vocabulary wins: an e-commerce card represents an order, not a customer", async () => {
    const user = userEvent.setup();
    render(
      <BulkActionBar
        selectedIds={["lead-1"]}
        stages={STAGES}
        pipelineId="p-1"
        tagsExistentes={[]}
        onClear={vi.fn()}
        vocabulary={{ lead: "Client", deal: "Pedido" }}
      />,
    );
    expect(screen.getByText(/^1 Pedido selected$/)).toBeInTheDocument();
    expect(screen.queryByText(/Client/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Delete 1 Pedido?")).toBeInTheDocument();
  });
});

describe("Pipeline: \"promocao\" suggests the \"Promoção\" tag", () => {
  it("Without an accent, the existing tag is still suggested", async () => {
    get.mockResolvedValue({ data: [] });
    const user = userEvent.setup();
    render(
      <BulkActionBar
        selectedIds={["lead-1"]}
        stages={STAGES}
        pipelineId="p-1"
        tagsExistentes={["Promoção", "vip"]}
        onClear={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Tag…" }));
    const field = await screen.findByPlaceholderText("new tag");
    await user.type(field, "promocao");

    expect(await screen.findByRole("menuitem", { name: "Promoção" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "vip" })).not.toBeInTheDocument();
  });

  it("An absent term still produces no suggestion", async () => {
    get.mockResolvedValue({ data: [] });
    const user = userEvent.setup();
    render(
      <BulkActionBar
        selectedIds={["lead-1"]}
        stages={STAGES}
        pipelineId="p-1"
        tagsExistentes={["Promoção", "vip"]}
        onClear={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Tag…" }));
    const fieldLocal = await screen.findByPlaceholderText("new tag");
    await user.type(fieldLocal, "inverno");

    expect(screen.queryByRole("menuitem", { name: "Promoção" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "vip" })).not.toBeInTheDocument();
  });
});
