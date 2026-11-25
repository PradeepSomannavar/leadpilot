import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { FollowupFlowDetailRow } from "@/hooks/followup/useFollowupFlow";
import type { FlowGraph } from "@/lib/followup/graph-schema";

import { PublishBar } from "./PublishBar";

    // The bar's mutations are not part of the tested flow — deleting the
    // selection is a canvas callback (local state), not a request. No-op mutation; no QueryClient.
vi.mock("@/hooks/followup/useFollowupFlow", () => {
  const mutacao = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useDeleteFollowupFlow: mutacao,
    useDisableFollowupFlow: mutacao,
    usePublishFollowupFlow: mutacao,
    useRenameFollowupFlow: mutacao,
    useRollbackFollowupFlow: mutacao,
    useSaveFollowupFlowDraft: mutacao,
    useUpdateHandoffPolicy: mutacao,
    useUpdateSendWhenAssigned: mutacao,
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("./TriggerConfigControl", () => ({ TriggerConfigControl: () => null }));

const FLOW: FollowupFlowDetailRow = {
  id: "fluxo-1",
  name: "Boas-vindas",
  status: "draft",
  active_version_id: null,
  draft_graph: null,
  handoff_policy: "pause",
  send_when_assigned: false,
  trigger_config: {},
  surface: "followup",
  created_at: "2026-09-01T00:00:00.000Z",
  updated_at: "2026-09-01T00:00:00.000Z",
  versions_count: 1,
  previous_version_id: null,
};

const GRAPH: FlowGraph = { nodes: [], edges: [] };

function renderForm(selection: "node" | "edge" | null) {
  const onDeleteSelection = vi.fn();
  render(
    <PublishBar
      flowId="fluxo-1"
      flow={FLOW}
      graph={GRAPH}
      dirty={false}
      selection={selection}
      onDeleteSelection={onDeleteSelection}
      onSaved={() => {}}
      onPublishErrors={() => {}}
      onPublishSuccess={() => {}}
      canAutoFit={false}
    />,
  );
  return onDeleteSelection;
}

function makeUser() {
  return userEvent.setup({ delay: null });
}

describe("PublishBar — deleting the selection requires confirmation", () => {
  it("clicking Delete node opens confirmation without deleting anything", async () => {
    const onDeleteSelection = renderForm("node");

    await makeUser().click(screen.getByTestId("delete-selection"));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Delete this node?");
    expect(dialog).toHaveTextContent("This can't be undone.");
    expect(onDeleteSelection).not.toHaveBeenCalled();
  });

  it("canceling closes the confirmation without deleting", async () => {
    const onDeleteSelection = renderForm("node");
    const user = makeUser();

    await user.click(screen.getByTestId("delete-selection"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onDeleteSelection).not.toHaveBeenCalled();
  });

  it("only confirmation deletes, and only once", async () => {
    const onDeleteSelection = renderForm("node");
    const user = makeUser();

    await user.click(screen.getByTestId("delete-selection"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(onDeleteSelection).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("with an edge selected, confirmation names the edge, not the node", async () => {
    const onDeleteSelection = renderForm("edge");
    const user = makeUser();

    await user.click(screen.getByTestId("delete-selection"));
    const dialog = await screen.findByRole("alertdialog");

    expect(dialog).toHaveTextContent("Delete this edge?");
    expect(dialog).not.toHaveTextContent("Delete this node?");

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(onDeleteSelection).toHaveBeenCalledTimes(1);
  });

  it("without a selection, the flow sibling occupies the space; the selection button is absent", () => {
    renderForm(null);

    expect(screen.queryByTestId("delete-selection")).toBeNull();
    expect(screen.getByTestId("delete-followup-flow")).toBeInTheDocument();
  });
});
