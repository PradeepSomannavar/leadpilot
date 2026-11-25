import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { EtapasDoFluxo } from "../EtapasDoFluxo";
import { NodeCard } from "./NodeCard";
import { NODE_VISUALS } from "./nodeVisuals";

let flowStages: EtapasDoFluxo = { etapas: [], carregando: false, falhou: false, nomes: {} };
vi.mock("../EtapasDoFluxo", () => ({ useEtapasDoFluxo: () => flowStages }));
vi.mock("@xyflow/react", () => ({
  Handle: () => null,
  Position: { Top: "top", Right: "right", Bottom: "bottom", Left: "left" },
}));

const LONGA = "The previous step's outcome wasn't “respondeu com interesse”";

describe("NodeCard — text is not cut to a single line", () => {
  it("the subtitle wraps to two lines and keeps the full text in the title", () => {
    render(<NodeCard id="c1" visual={NODE_VISUALS.condition} label="Check condition" subtitle={LONGA} />);

    const subtitulo = screen.getByTitle(LONGA);
    expect(subtitulo.className).toContain("line-clamp-2");
    expect(subtitulo.className).not.toContain("truncate");
  });

  it("the output label also wraps — that is where the rule value lives", () => {
    render(
      <NodeCard
        id="c1"
        visual={NODE_VISUALS.condition}
        label="Check condition"
        subtitle="2 regras"
        branches={[
          { id: "regra-1", label: LONGA, check: null, kind: "match", condition: { type: "branch", branch_id: "regra-1" } },
          { id: "else", label: "None of them", check: null, kind: "fallback", condition: { type: "always" } },
        ]}
      />,
    );

    const row = screen.getByTestId("node-branch-c1-regra-1");
    expect(row.querySelector("span.line-clamp-3")).not.toBeNull();
    expect(row.querySelector("span.truncate")).toBeNull();
  });
});

describe("NodeCard — a rule pointing to no stage is flagged on the card", () => {
  const stageRule = (value: string) => ({
    id: "regra-1",
    label: null,
    check: { id: "regra-1", field: "lead_stage" as const, op: "eq" as const, value: value },
    kind: "match" as const,
    condition: { type: "branch" as const, branch_id: "regra-1" },
  });
  const card = (value: string) =>
    render(
      <NodeCard
        id="c1"
        visual={NODE_VISUALS.condition}
        label="Check condition"
        subtitle="2 regras"
        branches={[
          stageRule(value),
          { id: "else", label: "None of them", check: null, kind: "fallback", condition: { type: "always" } },
        ]}
      />,
    );

  it("manually typed name: the output is flagged and the title explains what to do", () => {
    flowStages = { etapas: [], carregando: false, falhou: false, nomes: { etapa: () => null } };
    card("PAGO");

    const row = screen.getByTestId("node-branch-c1-regra-1");
    expect(row.dataset.regraSemEtapa).toBe("true");
    expect(row.getAttribute("title")).toContain("Open the node and choose the stage from the list.");
  });

  it("an existing stage is not flagged and appears by name", () => {
    const ID = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
    flowStages = { etapas: [], carregando: false, falhou: false, nomes: { etapa: (id) => (id === ID ? "Pago · Vendas" : null) } };
    card(ID);

    const row = screen.getByTestId("node-branch-c1-regra-1");
    expect(row.dataset.regraSemEtapa).toBeUndefined();
    expect(row).toHaveTextContent("The lead is in stage “Pago · Vendas”");
  });

  it("does not flag an existing stage while stages are still loading", () => {
    flowStages = { etapas: [], carregando: true, falhou: false, nomes: { etapa: () => "…" } };
    card("6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b");

    expect(screen.getByTestId("node-branch-c1-regra-1").dataset.regraSemEtapa).toBeUndefined();
  });

  it("a FAILED stage read is not an accusation — the card does not know, so it does not invent", () => {
    // The provider returns "…" when the query fails; the card reports an issue only for null.
    flowStages = { etapas: [], carregando: false, falhou: true, nomes: { etapa: () => "…" } };
    card("6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b");

    const row = screen.getByTestId("node-branch-c1-regra-1");
    expect(row.dataset.regraSemEtapa).toBeUndefined();
    expect(row).not.toHaveTextContent("(not found)");
  });
});
