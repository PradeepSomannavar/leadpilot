/**
 * O bloco "mover lead" pede o motivo quando o destino é etapa de perda.
 *
 * Molde: `ConditionForm.test.tsx` (mocka `../EtapasDoFluxo`, sem react-query
 * nem rede; estes testes guardam COMPORTAMENTO — o que desce no onChange).
 * As opções vêm da MESMA fonte da janela "Marcar como perdido"
 * (`opcoesDeMotivoDePerda` + `motivosDoFunil`).
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { EtapasDoFluxo } from "../EtapasDoFluxo";
import { MoveLeadForm } from "./MoveLeadForm";
import type { ConfigOf } from "./shared";

/** As etapas que o construtor enxerga, trocadas por teste — sem react-query nem rede. */
let etapasDoFluxo: EtapasDoFluxo = { etapas: [], carregando: false, falhou: false, nomes: {} };
vi.mock("../EtapasDoFluxo", () => ({ useEtapasDoFluxo: () => etapasDoFluxo }));

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

/** `delay: null` — sem isso o Radix Select estoura o teto do vitest sob carga. */
const usuario = () => userEvent.setup({ delay: null });

const COMUM = "bbbbbbbb-2222-4222-8222-222222222222";
const PERDA = "aaaaaaaa-1111-4111-8111-111111111111";
const PERDA_MESMO_FUNIL = "cccccccc-3333-4333-8333-333333333333";
const PERDA_OUTRO_FUNIL = "dddddddd-4444-4444-8444-444444444444";

function comEtapas() {
  etapasDoFluxo = {
    etapas: [
      { stageId: COMUM, stageName: "Proposal", pipelineId: "p1", pipelineName: "Sales", isPerda: false, settingsDoFunil: null },
      {
        stageId: PERDA,
        stageName: "Lost",
        pipelineId: "p1",
        pipelineName: "Sales",
        isPerda: true,
        settingsDoFunil: { lost_reasons: ["No budget"] },
      },
      {
        stageId: PERDA_MESMO_FUNIL,
        stageName: "Perdido 2",
        pipelineId: "p1",
        pipelineName: "Sales",
        isPerda: true,
        settingsDoFunil: { lost_reasons: ["No budget"] },
      },
      {
        stageId: PERDA_OUTRO_FUNIL,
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
  const gravados: ConfigOf<"move_lead">[] = [];
  render(<MoveLeadForm config={config} onChange={(c) => gravados.push(c)} />);
  return gravados;
}

describe("MoveLeadForm — motivo da perda", () => {
  it("etapa comum não mostra o seletor de motivo", () => {
    comEtapas();
    renderizar({ stage_id: COMUM });

    expect(screen.queryByLabelText("Loss reason")).toBeNull();
    expect(screen.queryByText("Choose the loss reason.")).toBeNull();
  });

  it("etapa de perda mostra o seletor obrigatório com as opções do funil", async () => {
    comEtapas();
    const user = usuario();
    renderizar({ stage_id: PERDA });

    await user.click(screen.getByRole("combobox", { name: "Loss reason" }));
    expect(await screen.findByRole("option", { name: "No budget" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Other reason" })).toBeInTheDocument();
    expect(screen.getByText("Choose the loss reason.")).toBeInTheDocument();
  });

  it("escolher o motivo grava lost_reason no config", async () => {
    comEtapas();
    const user = usuario();
    const gravados = renderizar({ stage_id: PERDA });

    await user.click(screen.getByRole("combobox", { name: "Loss reason" }));
    await user.click(await screen.findByRole("option", { name: "No budget" }));

    expect(gravados.at(-1)).toEqual({ stage_id: PERDA, lost_reason: "No budget" });
  });

  it("perda com motivo não mostra o erro", () => {
    comEtapas();
    renderizar({ stage_id: PERDA, lost_reason: "No budget" });

    expect(screen.getByLabelText("Loss reason")).toBeInTheDocument();
    expect(screen.queryByText("Choose the loss reason.")).toBeNull();
  });

  it("trocar para etapa comum limpa o lost_reason", async () => {
    comEtapas();
    const user = usuario();
    const gravados = renderizar({ stage_id: PERDA, lost_reason: "No budget" });

    await user.click(screen.getByRole("combobox", { name: "Destination stage" }));
    await user.click(await screen.findByRole("option", { name: "Proposta · Vendas" }));

    expect(gravados.at(-1)).toEqual({ stage_id: COMUM });
  });

  it("perda para perda do mesmo funil mantém o motivo", async () => {
    comEtapas();
    const user = usuario();
    const gravados = renderizar({ stage_id: PERDA, lost_reason: "No budget" });

    await user.click(screen.getByRole("combobox", { name: "Destination stage" }));
    await user.click(await screen.findByRole("option", { name: "Perdido 2 · Vendas" }));

    expect(gravados.at(-1)).toEqual({ stage_id: PERDA_MESMO_FUNIL, lost_reason: "No budget" });
  });

  it("perda para perda de outro funil descarta o motivo que não está lá", async () => {
    comEtapas();
    const user = usuario();
    const gravados = renderizar({ stage_id: PERDA, lost_reason: "No budget" });

    await user.click(screen.getByRole("combobox", { name: "Destination stage" }));
    await user.click(await screen.findByRole("option", { name: "Perdido · Suporte" }));

    expect(gravados.at(-1)).toEqual({ stage_id: PERDA_OUTRO_FUNIL });
  });

  it("motivo gravado fora das opções mostra o seletor vazio e o erro", () => {
    comEtapas();
    renderizar({ stage_id: PERDA_OUTRO_FUNIL, lost_reason: "No budget" });

    expect(screen.getByRole("combobox", { name: "Loss reason" })).toHaveTextContent("Choose the reason");
    expect(screen.getByText("Choose the loss reason.")).toBeInTheDocument();
  });
});
