import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { EtapasDoFluxo } from "../EtapasDoFluxo";
import { ConditionForm } from "./ConditionForm";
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

const PER_RULE: ConfigOf<"condition"> = {
  combinator: "and",
  branching: "per_check",
  checks: [
    { id: "regra-1", label: "Cliente VIP", field: "tag", op: "contains", value: "vip" },
    { id: "regra-2", field: "steps_taken", op: "gte", value: 3 },
  ],
};

function renderizar(config: ConfigOf<"condition">, connectedBranches: string[] = []) {
  const saved: ConfigOf<"condition">[] = [];
  render(<ConditionForm config={config} onChange={(c) => saved.push(c)} ramosLigados={connectedBranches} />);
  return saved;
}

describe("ConditionForm — the mode survives any edit", () => {
  it("editing a rule value does NOT erase one-output-per-rule mode", async () => {
    const user = makeUser();
    const saved = renderizar(PER_RULE);

    await user.type(screen.getAllByLabelText("Value")[0]!, "x");

    expect(saved.length).toBeGreaterThan(0);
    expect(saved.at(-1)!.branching).toBe("per_check");
  });

  it("editing keeps the rule IDs — that is what holds the edge in place", async () => {
    const user = makeUser();
    const saved = renderizar(PER_RULE);

    await user.type(screen.getByLabelText("Output name 1"), "!");

    expect(saved.at(-1)!.checks.map((c) => c.id)).toEqual(["regra-1", "regra-2"]);
  });

  it("clearing the output name drops the field instead of saving empty and failing", async () => {
    const user = makeUser();
    const saved = renderizar(PER_RULE);

    await user.clear(screen.getByLabelText("Output name 1"));

    expect(saved.at(-1)!.checks[0]!.label).toBeUndefined();
    expect(saved.at(-1)!.checks[0]!.id).toBe("regra-1");
  });

  it("an old flow node does not gain the new key just by being edited", async () => {
    const user = makeUser();
    const v1: ConfigOf<"condition"> = {
      combinator: "and",
      checks: [{ field: "tag", op: "contains", value: "vip" }],
    };
    const saved = renderizar(v1);

    await user.type(screen.getByLabelText("Value"), "x");

    expect(saved.at(-1)).not.toHaveProperty("branching");
  });
});

describe("ConditionForm — changing modes warns first", () => {
  it("with a connection about to be orphaned, asks and says HOW MANY before applying", async () => {
    const user = makeUser();
    // Both rules are enabled; these branches do not exist in combined mode.
    const saved = renderizar(PER_RULE, ["regra-1", "regra-2"]);

    await user.click(screen.getByRole("combobox", { name: "How the rules decide the path" }));
    await user.click(await screen.findByRole("option", { name: /Avaliar as regras juntas/ }));

    const warning = screen.getByTestId("cond-troca-aviso");
    expect(warning).toHaveTextContent("2 ligações sem saída");
    // And most importantly: NOTHING has been saved yet.
    expect(saved).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Switch anyway" }));
    expect(saved.at(-1)).not.toHaveProperty("branching");
  });

  it("canceling leaves everything as it was", async () => {
    const user = makeUser();
    const saved = renderizar(PER_RULE, ["regra-1"]);

    await user.click(screen.getByRole("combobox", { name: "How the rules decide the path" }));
    await user.click(await screen.findByRole("option", { name: /Avaliar as regras juntas/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByTestId("cond-troca-aviso")).toBeNull();
    expect(saved).toEqual([]);
  });

  it("with no orphaned connection, switches immediately and assigns a stable ID to each rule", async () => {
    const user = makeUser();
    const v1: ConfigOf<"condition"> = {
      combinator: "and",
      checks: [
        { field: "tag", op: "contains", value: "vip" },
        { field: "steps_taken", op: "gte", value: 3 },
      ],
    };
    const saved = renderizar(v1, []);

    await user.click(screen.getByRole("combobox", { name: "How the rules decide the path" }));
    await user.click(await screen.findByRole("option", { name: "One output per rule" }));

    expect(screen.queryByTestId("cond-troca-aviso")).toBeNull();
    const last = saved.at(-1)!;
    expect(last.branching).toBe("per_check");
    const ids = last.checks.map((c) => c.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
  });
});

describe("ConditionForm — a rule is created and changed without deciding on its own", () => {
  const PAID_ID = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";

  beforeEach(() => {
    flowStages = {
      etapas: [{ stageId: PAID_ID, stageName: "Pago", pipelineId: "p1", pipelineName: "Sales", isPerda: false, settingsDoFunil: null }],
      carregando: false,
      falhou: false,
      nomes: { etapa: (id) => (id === PAID_ID ? "Pago · Vendas" : null) },
    };
  });

  it("'+ Condition' adds a rule LEFT TO BE FILLED IN — never one that matches every lead", async () => {
    // It used to be `passos ≥ 0`: always true, and in per-rule mode it diverted every lead.
    const user = makeUser();
    const saved = renderizar(PER_RULE);

    await user.click(screen.getByRole("button", { name: "Condition" }));

    expect(saved.at(-1)!.checks.at(-1)).toEqual({ id: "regra-3", field: "lead_stage", op: "eq", value: "" });
  });

  it("the stage is selected from the list by name and saves the ID the engine compares", async () => {
    const user = makeUser();
    const saved = renderizar({ combinator: "and", checks: [{ field: "lead_stage", op: "eq", value: "" }] });

    await user.click(screen.getByRole("combobox", { name: "Value" }));
    await user.click(await screen.findByRole("option", { name: "Pago · Vendas" }));

    expect(saved.at(-1)!.checks[0]!.value).toBe(PAID_ID);
    expect(screen.getByText("The lead is in stage “Pago · Vendas”")).toBeInTheDocument();
  });

  it("a manually typed name in a legacy flow appears as a WARNING, not as a selected stage", () => {
    renderizar({ combinator: "and", checks: [{ field: "lead_stage", op: "eq", value: "PAGO" }] });

    const warning = screen.getByTestId("regra-etapa-solta");
    expect(warning).toHaveTextContent("“PAGO” foi digitado à mão e não é uma etapa do funil");
    expect(screen.getByRole("combobox", { name: "Value" })).toHaveTextContent("Choose the stage");
  });

  it("a deleted stage warns without showing its ID", () => {
    const DELETED = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
    renderizar({ combinator: "and", checks: [{ field: "lead_stage", op: "neq", value: DELETED }] });

    const warning = screen.getByTestId("regra-etapa-solta");
    expect(warning).toHaveTextContent("The chosen stage is no longer in the list of active stages — it was archived or deleted.");
    expect(document.body).not.toHaveTextContent(DELETED);
  });

  it("does not flag a stray stage while stages are loading", () => {
    flowStages = { etapas: [], carregando: true, falhou: false, nomes: { etapa: () => "…" } };
    renderizar({ combinator: "and", checks: [{ field: "lead_stage", op: "eq", value: PAID_ID }] });

    expect(screen.queryByTestId("regra-etapa-solta")).toBeNull();
  });

  it("a failed read does not flag the rule: says it could not load, and preserves the value", () => {
    flowStages = { etapas: [], carregando: false, falhou: true, nomes: { etapa: () => "…" } };
    renderizar({ combinator: "and", checks: [{ field: "lead_stage", op: "eq", value: PAID_ID }] });

    expect(screen.getByTestId("regra-etapas-indisponiveis")).toHaveTextContent("I couldn't load the stages right now.");
    expect(screen.queryByTestId("regra-etapa-solta")).toBeNull();
  });

  it("a rule matching every contact is flagged while it is being written", () => {
    // It was the product default (`passos ≥ 0`) and remains editable: in one-output-
    // per-rule mode it takes everyone, leaving the other outputs unused.
    renderizar({ combinator: "and", checks: [{ field: "steps_taken", op: "gte", value: 0 }] });

    expect(screen.getByTestId("regra-vale-sempre-0")).toHaveTextContent("This rule applies to every contact.");
  });

  it("steps with a real value is not flagged as always matching", () => {
    renderizar({ combinator: "and", checks: [{ field: "steps_taken", op: "gte", value: 3 }] });

    expect(screen.queryByTestId("regra-vale-sempre-0")).toBeNull();
  });

  it("typed steps save a NUMBER — the engine does not compare text with a number", async () => {
    const user = makeUser();
    const saved = renderizar(PER_RULE);

    const field = screen.getAllByLabelText("Value")[1]!;
    await user.clear(field);
    await user.type(field, "5");

    expect(saved.at(-1)!.checks[1]!.value).toBe(5);
  });

  it("changing the field resets the value — the 3 from steps does not become stage “3”", async () => {
    const user = makeUser();
    const saved = renderizar(PER_RULE);

    await user.click(screen.getAllByRole("combobox", { name: "Field" })[1]!);
    await user.click(await screen.findByRole("option", { name: "Contact tag" }));

    expect(saved.at(-1)!.checks[1]).toMatchObject({ id: "regra-2", field: "tag", value: "" });
  });
});
