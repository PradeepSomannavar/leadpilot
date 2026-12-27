
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DragDropContext } from "@hello-pangea/dnd";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/kanban/KanbanCard", () => ({ KanbanCard: () => null }));

import { StageColumn } from "@/components/kanban/StageColumn";
import type { Stage } from "@/lib/kanban/types";

const stage = {
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  pipeline_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  name: "Proposal",
  position: 1,
  color: null,
} as unknown as Stage;

function build(canRename: boolean) {
  const onRename = vi.fn();
  render(
    <DragDropContext onDragEnd={() => {}}>
      <StageColumn
        stage={stage}
        leads={[]}
        pipelineId={stage.pipeline_id}
        podeRenomear={canRename}
        onRenomear={onRename}
      />
    </DragDropContext>,
  );
  return onRename;
}

const field = () => screen.getByTestId("nome-etapa-quadro") as HTMLInputElement;

describe("step name in the board header", () => {
  it("those who cannot rename only see the title, without a field", () => {
    build(false);
    expect(screen.getByRole("heading", { name: "Proposal" })).toBeTruthy();
    expect(screen.queryByTestId("nome-etapa-quadro")).toBeNull();
  });

  it("Enter saves the trimmed name", async () => {
    const onRename = build(true);
    await userEvent.clear(field());
    await userEvent.type(field(), "  Negociação  {Enter}");
    expect(onRename).toHaveBeenCalledExactlyOnceWith("Negociação");
  });

  it("equal or empty name does not save and the field returns to the saved name", async () => {
    const onRename = build(true);
    await userEvent.type(field(), " {Enter}");
    await userEvent.clear(field());
    await userEvent.type(field(), "   {Enter}");
    expect(onRename).not.toHaveBeenCalled();
    expect(field().value).toBe("Proposal");
  });

  it("Escape undo without saving", async () => {
    const onRename = build(true);
    await userEvent.type(field(), " fechada{Escape}");
    expect(onRename).not.toHaveBeenCalled();
    expect(field().value).toBe("Proposal");
  });
});
