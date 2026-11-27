import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { EtapasDoFluxo } from "../EtapasDoFluxo";
import { MoveLeadForm } from "./MoveLeadForm";
import type { ConfigOf } from "./shared";

  /** Stages visible to the builder, replaced by the test — no react-query or network. */
let flowStages: EtapasDoFluxo = { etapas: [], carregando: false, falhou: false, nomes: {} };
vi.mock("../EtapasDoFluxo", () => ({ useEtapasDoFluxo: () => flowStages }));

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

  /** `delay: null` — otherwise Radix Select can exceed Vitest's timeout under load. */
const makeUser = () => userEvent.setup({ delay: null });

const COMMON = "bbbbbbbb-2222-4222-8222-222222222222";
const LOSS = "aaaaaaaa-1111-4111-8111-111111111111";
const LOSS_SAME_PIPELINE = "cccccccc-3333-4333-8333-333333333333";
const LOSS_OTHER_PIPELINE = "dddddddd-4444-4444-8444-444444444444";

function withStages() {
  flowStages = {
    etapas: [
      { stageId: COMMON, stageName: "Proposal", pipelineId: "p1", pipelineName: "Sales", isPerda: false, settingsDoFunil: null },
      {
        stageId: LOSS,
        stageName: "Lost",
        pipelineId: "p1",
        pipelineName: "Sales",
        isPerda: true,
        settingsDoFunil: { lost_reasons: ["No budget"] },
      },
      {
        stageId: LOSS_SAME_PIPELINE,
        stageName: "Perdido 2",
        pipelineId: "p1",
        pipelineName: "Sales",
        isPerda: true,
        settingsDoFunil: { lost_reasons: ["No budget"] },
      },
      {
        stageId: LOSS_OTHER_PIPELINE,
        stageName: "Lost",
        pipelineId: "p2",
        pipelineName: "Suporte",
        isPerda: true,
        settingsDoFunil: { lost_reasons: ["Sem verba"] },
      },
    ],
    carregando: false,
    falhou: false,
    nomes: {},
  };
}

function renderizar(config: ConfigOf<"move_lead">) {
  const saved: ConfigOf<"move_lead">[] = [];
  render(<MoveLeadForm config={config} onChange={(c) => saved.push(c)} />);
  return saved;
}

describe("MoveLeadForm — loss reason", () => {
  it("a regular stage does not show the reason selector", () => {
    withStages();
    renderizar({ stage_id: COMMON });

    expect(screen.queryByLabelText("Loss reason")).toBeNull();
    expect(screen.queryByText("Choose the loss reason.")).toBeNull();
  });

  it("a loss stage shows the required selector with the pipeline options", async () => {
    withStages();
    const user = makeUser();
    renderizar({ stage_id: LOSS });

    await user.click(screen.getByRole("combobox", { name: "Loss reason" }));
    expect(await screen.findByRole("option", { name: "No budget" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Other reason" })).toBeInTheDocument();
    expect(screen.getByText("Choose the loss reason.")).toBeInTheDocument();
  });

  it("choosing the reason saves lost_reason in the config", async () => {
    withStages();
    const user = makeUser();
    const saved = renderizar({ stage_id: LOSS });

    await user.click(screen.getByRole("combobox", { name: "Loss reason" }));
    await user.click(await screen.findByRole("option", { name: "No budget" }));

    expect(saved.at(-1)).toEqual({ stage_id: LOSS, lost_reason: "No budget" });
  });

  it("a loss with a reason does not show the error", () => {
    withStages();
    renderizar({ stage_id: LOSS, lost_reason: "No budget" });

    expect(screen.getByLabelText("Loss reason")).toBeInTheDocument();
    expect(screen.queryByText("Choose the loss reason.")).toBeNull();
  });

  it("switching to a regular stage clears lost_reason", async () => {
    withStages();
    const user = makeUser();
    const saved = renderizar({ stage_id: LOSS, lost_reason: "No budget" });

    await user.click(screen.getByRole("combobox", { name: "Destination stage" }));
    await user.click(await screen.findByRole("option", { name: "Proposta · Vendas" }));

    expect(saved.at(-1)).toEqual({ stage_id: COMMON });
  });

  it("a loss to a loss in the same pipeline keeps the reason", async () => {
    withStages();
    const user = makeUser();
    const saved = renderizar({ stage_id: LOSS, lost_reason: "No budget" });

    await user.click(screen.getByRole("combobox", { name: "Destination stage" }));
    await user.click(await screen.findByRole("option", { name: "Perdido 2 · Vendas" }));

    expect(saved.at(-1)).toEqual({ stage_id: LOSS_SAME_PIPELINE, lost_reason: "No budget" });
  });

  it("a loss to a loss in another pipeline discards a reason that is not there", async () => {
    withStages();
    const user = makeUser();
    const saved = renderizar({ stage_id: LOSS, lost_reason: "No budget" });

    await user.click(screen.getByRole("combobox", { name: "Destination stage" }));
    await user.click(await screen.findByRole("option", { name: "Perdido · Suporte" }));

    expect(saved.at(-1)).toEqual({ stage_id: LOSS_OTHER_PIPELINE });
  });

  it("a saved reason outside the options shows an empty selector and the error", () => {
    withStages();
    renderizar({ stage_id: LOSS_OTHER_PIPELINE, lost_reason: "No budget" });

    expect(screen.getByRole("combobox", { name: "Loss reason" })).toHaveTextContent("Choose the reason");
    expect(screen.getByText("Choose the loss reason.")).toBeInTheDocument();
  });
});
