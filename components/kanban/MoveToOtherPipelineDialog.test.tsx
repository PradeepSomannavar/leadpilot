import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MoveToOtherPipelineDialog } from "@/components/kanban/MoveToOtherPipelineDialog";

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({ apiClient: { get, post, patch: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

const LEAD_ID = "l-1";
const PIPELINE_ID = "p-origem";

const DESTINATIONS = [
  {
    id: "p-destino-1",
    name: "Suporte",
    stages: [
      { id: "s-triagem", name: "Triagem", position: 1000, is_won: false, is_lost: false },
      {
        id: "s-negociando",
        name: "Negociando",
        position: 2000,
        is_won: false,
        is_lost: false,
      },
      { id: "s-ganho", name: "Won", position: 3000, is_won: true, is_lost: false },
      { id: "s-perdido", name: "Lost", position: 4000, is_won: false, is_lost: true },
    ],
  },
  {
    id: "p-destino-2",
    name: "Billing",
    stages: [{ id: "s-cobranca", name: "Open", position: 1000, is_won: false, is_lost: false }],
  },
];

function renderDialog(onOpenChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    onOpenChange,
    ...render(
      <QueryClientProvider client={client}>
        <MoveToOtherPipelineDialog
          open
          onOpenChange={onOpenChange}
          leadId={LEAD_ID}
          pipelineId={PIPELINE_ID}
        />
      </QueryClientProvider>,
    ),
  };
}

async function choosePipeline(user: ReturnType<typeof userEvent.setup>, nameLocal: string) {
  await chooseOnlyOPipeline(user, nameLocal);
  return screen.findByRole("combobox", { name: "Entry stage" });
}

async function chooseOnlyOPipeline(user: ReturnType<typeof userEvent.setup>, nameLocal2: string) {
  await user.click(await screen.findByRole("combobox", { name: "Destination pipeline" }));
  await user.click(await screen.findByRole("option", { name: nameLocal2 }));
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockResolvedValue({ data: { pipelines: DESTINATIONS } });
  post.mockResolvedValue({
    data: { lead: { id: "clone-1" }, origem: { id: LEAD_ID, status: "lost" } },
  });
});

describe("MoveToOtherPipelineDialog", () => {
  it("Fetches destinations through /clone GET and lists pipelines without the source already excluded by the route", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(await screen.findByRole("combobox", { name: "Destination pipeline" }));
    expect(await screen.findByRole("option", { name: "Suporte" })).toBeTruthy();
    expect(await screen.findByRole("option", { name: "Billing" })).toBeTruthy();
    expect(get).toHaveBeenCalledWith(`/api/v1/leads/${LEAD_ID}/clone`);
  });

  it("Confirming without selecting a destination sends nothing and leaves the button disabled", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(screen.queryByRole("combobox", { name: "Entry stage" })).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("Without a selected stage, the body remains unchanged: only `pipeline_id`; the server chooses the first open stage", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);

    await choosePipeline(user, "Suporte");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(`/api/v1/leads/${LEAD_ID}/clone`, {
        pipeline_id: "p-destino-1",
      }),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("Pipeline + selected stage sends that stage's `stage_id` (#3643)", async () => {
    const user = userEvent.setup();
    renderDialog();

    const stage = await choosePipeline(user, "Suporte");
    await user.click(stage);
    await user.click(await screen.findByRole("option", { name: "Negociando" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(`/api/v1/leads/${LEAD_ID}/clone`, {
        pipeline_id: "p-destino-1",
        stage_id: "s-negociando",
      }),
    );
  });

  it("The stage selector offers only OPEN stages of the chosen pipeline, without won or lost", async () => {
    const user = userEvent.setup();
    renderDialog();

    const stageLocal = await choosePipeline(user, "Suporte");
    await user.click(stageLocal);

    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
      "Triagem",
      "Negociando",
    ]);
    expect(screen.queryByRole("option", { name: "Won" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Lost" })).toBeNull();
  });

  it("Switching pipelines CLEARS the selected stage belonging to the previous pipeline", async () => {
    const user = userEvent.setup();
    renderDialog();

    const stageOfSupport = await choosePipeline(user, "Suporte");
    await user.click(stageOfSupport);
    await user.click(await screen.findByRole("option", { name: "Negociando" }));
    expect(screen.getByRole("combobox", { name: "Entry stage" }).textContent).toContain(
      "Negociando",
    );

    const stageOfBilling = await choosePipeline(user, "Billing");
    expect(stageOfBilling.textContent).toContain("First open stage (default)");
    expect(stageOfBilling.textContent).not.toContain("Negociando");

    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(`/api/v1/leads/${LEAD_ID}/clone`, {
        pipeline_id: "p-destino-2",
      }),
    );
  });

  it("A pipeline without open stages explains on screen and does not confirm instead of showing a 422 toast", async () => {
    get.mockResolvedValue({
      data: {
        pipelines: [
          {
            id: "p-so-terminais",
            name: "Só desfechos",
            stages: [
              { id: "s-ganho", name: "Won", position: 1000, is_won: true, is_lost: false },
              { id: "s-perdido", name: "Lost", position: 2000, is_won: false, is_lost: true },
            ],
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderDialog();

    await chooseOnlyOPipeline(user, "Só desfechos");

    expect(
      await screen.findByText(
        "This pipeline has no open stage to receive the deal. Choose another pipeline.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Entry stage" })).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it("Without another pipeline in a new installation, explains instead of opening an empty list", async () => {
    get.mockResolvedValue({ data: { pipelines: [] } });
    renderDialog();

    expect(
      await screen.findByText(
        "This is the only pipeline. Create another pipeline to be able to move the deal to it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Destination pipeline" })).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  });

  it("Canceling closes without calling the API", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(post).not.toHaveBeenCalled();
  });
});
