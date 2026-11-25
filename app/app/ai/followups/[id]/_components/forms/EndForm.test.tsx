import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";


import { ACOES_AO_FINALIZAR, EndForm } from "./EndForm";

  // The list of flows to chain comes from a network hook; this test isolates the
  // form and fixes the list (one active, one draft — only the active one is offered).
vi.mock("@/hooks/followup/useFollowupFlows", () => ({
  useFollowupFlows: () => ({
    data: [
      {
        id: "flow-b",
        name: "Financiamento",
        status: "active",
        active_version_id: "ver-b",
        handoff_policy: "none",
        updated_at: "2026-09-17T00:00:00Z",
      },
      {
        id: "flow-draft",
        name: "Draft",
        status: "draft",
        active_version_id: null,
        handoff_policy: "none",
        updated_at: "2026-09-17T00:00:00Z",
      },
    ],
  }),
}));

beforeAll(() => {
  // Radix Select usa pointer capture e scrollIntoView; o jsdom não implementa
    // neither is available, so clicking the trigger fails before opening the list.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const makeUser = () => userEvent.setup({ delay: null });

const MAX_MS = 30_000;

describe("EndForm — result selector", () => {
  it("offers Converted/Exhausted/Custom and saves the wire value for the choice", { timeout: MAX_MS }, async () => {
    const saved: Array<{ outcome: string }> = [];
    const user = makeUser();
    render(
      <EndForm
        config={{ outcome: "exhausted" }}
        onChange={(c) => saved.push(c as { outcome: string })}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Result" }));

    const items = await screen.findAllByRole("option");
    expect(items.map((i) => i.textContent)).toEqual(["Converted", "Exhausted", "Custom"]);

    await user.click(screen.getByRole("option", { name: "Converted" }));

    // The label is Portuguese; the value passed to the graph remains the wire value.
    expect(saved).toEqual([{ outcome: "converted" }]);
  });
});

describe("EndForm — chaining the next service flow", () => {
  it("offers the action, lists ACTIVE flows, and saves the chosen ID", { timeout: MAX_MS }, async () => {
    const saved: Array<Record<string, unknown>> = [];
    const user = makeUser();
    render(
      <EndForm
        config={{ outcome: "converted" }}
        onChange={(c) => saved.push(c as Record<string, unknown>)}
        surface="atendimento"
        flowId="flow-a"
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "When it finishes, what to do" }));
    await user.click(
      await screen.findByRole("option", { name: "Start another support flow" }),
    );

    await user.click(screen.getByRole("combobox", { name: "Next flow" }));
    const fluxos = await screen.findAllByRole("option");
    // The draft and the current service flow are omitted (only active flows chain;
    // the engine would silently ignore chaining to itself — practical proof of #1130, J5).
    expect(fluxos.map((f) => f.textContent)).toEqual(["Choose a flow", "Financiamento"]);

    await user.click(screen.getByRole("option", { name: "Financiamento" }));
    expect(saved.at(-1)).toEqual({
      outcome: "converted",
      ao_finalizar: { tipo: "proximo_fluxo", fluxo: "flow-b" },
    });
  });
});

describe("EndForm by surface (PR 3 of the #1130 port)", () => {
  it("a FOLLOW-UP has no 'On completion' (it does not exist for the clock)", () => {
    render(<EndForm config={{ outcome: "converted" }} onChange={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Result" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "When it finishes, what to do" })).toBeNull();
  });

  it("a SERVICE FLOW has no 'Result' — the engine determines the outcome", () => {
    render(<EndForm config={{ outcome: "converted" }} onChange={() => {}} surface="atendimento" />);
    expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "When it finishes, what to do" })).toBeTruthy();
  });

  it("does not offer chaining to the service flow itself", { timeout: MAX_MS }, async () => {
    const user = makeUser();
    render(
      <EndForm
        config={{ outcome: "converted", ao_finalizar: { tipo: "proximo_fluxo", fluxo: "" } }}
        onChange={() => {}}
        surface="atendimento"
        flowId="flow-b"
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Next flow" }));
    const fluxos = await screen.findAllByRole("option");
    expect(fluxos.map((f) => f.textContent)).toEqual(["Choose a flow"]);
  });
});

describe("translation of the completion actions", () => {
    // They come from a `.map()` — the i18n text scan does not see them.
  it("every action has an English label without changing the saved value", () => {
    expect(ACOES_AO_FINALIZAR).toEqual([
      { valor: "nada", rotulo: "Nothing (just ends)" },
      { valor: "ia", rotulo: "Return to AI" },
      { valor: "skill", rotulo: "Call a skill" },
      { valor: "proximo_fluxo", rotulo: "Start another support flow" },
    ]);
  });
});
