import { useEffect } from "react";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { BulkActionBar } from "@/components/kanban/BulkActionBar";
import type { Pipeline, Stage } from "@/lib/kanban/types";

const mutate = vi.fn();
vi.mock("@/hooks/kanban/useBulkAction", () => ({
  useBulkAction: () => ({ mutate, isPending: false }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "u-1" }),
  useActiveOrg: () => ({ orgId: "org-1", role: "agent" }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));


vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/app/pipelines/p-1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/kanban/useBoard", () => ({
  useBoard: () => ({
    data: {
      pipeline: { id: "p-1", vocabulary: null },
      stages: [],
      leads: [{ id: "l-1", tags: ["google", "vip"] }],
    },
    isLoading: false,
    error: null,
    pulses: [],
    realtimeStatus: "SUBSCRIBED",
    seguranca: { divergencias: 0, ultimaVerificacao: null },
  }),
}));
vi.mock("@/components/kanban/FilterBar", () => ({ FilterBar: () => null }));
vi.mock("@/components/kanban/NewLeadDialog", () => ({ NewLeadDialog: () => null }));
vi.mock("@/components/kanban/KanbanBoard", () => ({
  KanbanBoard: ({ onSelectionChange }: { onSelectionChange: (ids: string[]) => void }) => {
    useEffect(() => onSelectionChange(["l-1"]), [onSelectionChange]);
    return null;
  },
}));

function renderBar() {
  return render(
    <BulkActionBar
      selectedIds={["l-1", "l-2"]}
      stages={[]}
      pipelineId="p-1"
      tagsExistentes={["google", "indicação", "vip"]}
      onClear={vi.fn()}
    />,
  );
}

const PIPELINE_LIGHT = {
  id: "p-1",
  name: "Pipeline",
  vocabulary: null,
  settings: {},
} as unknown as Pipeline;
const STAGES = [
  { id: "e-1", name: "Prospecting", position: 0, is_won: false, is_lost: false },
] as unknown as Stage[];

beforeEach(() => mutate.mockReset());

describe("BulkActionBar — batch tag", () => {
  it("the menu shows the existing tags and clicking applies the chosen one to the selected ones", async () => {
    renderBar();
    await userEvent.click(screen.getByRole("button", { name: /tag/i }));

    const google = await screen.findByRole("menuitem", { name: "google" });
    expect(screen.getByRole("menuitem", { name: "vip" })).toBeTruthy();

    await userEvent.click(google);

    expect(mutate).toHaveBeenCalledWith(
      { action: "tag", lead_ids: ["l-1", "l-2"], params: { add: ["google"] } },
      expect.anything(),
    );
  });

  it("typing filters existing tags", async () => {
    renderBar();
    await userEvent.click(screen.getByRole("button", { name: /tag/i }));
    await screen.findByRole("menuitem", { name: "vip" });

    const field = screen.getByPlaceholderText("new tag") as HTMLInputElement;
    await userEvent.type(field, "goo");

    expect(field.value).toBe("goo");
    expect(screen.getByRole("menuitem", { name: "google" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "vip" })).toBeNull();
  });

  it("⭐ typing a NEW tag that starts as an existing one applies the one entered, not the one in the menu", async () => {
    renderBar();
    await userEvent.click(screen.getByRole("button", { name: /tag/i }));
    await screen.findByRole("menuitem", { name: "vip" });

    const field = screen.getByPlaceholderText("new tag") as HTMLInputElement;
    await userEvent.type(field, "verão");
    expect(field.value).toBe("verão");

    await userEvent.type(field, "{Enter}");
    expect(mutate).toHaveBeenCalledWith(
      { action: "tag", lead_ids: ["l-1", "l-2"], params: { add: ["verão"] } },
      expect.anything(),
    );
  });
});

describe("the funnel page DELIVERS the frame tags to the bar", () => {
  it("board leads tags arrive in batch tag menu", async () => {
    const { PipelinePageClient } = await import("@/app/app/pipelines/[id]/_client");
    render(
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Pipeline"
        role="admin"
        funis={[]}
        funilInicial={PIPELINE_LIGHT}
        etapasIniciais={STAGES}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: /tag/i }));
    expect(await screen.findByRole("menuitem", { name: "google" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "vip" })).toBeTruthy();
  });
});
