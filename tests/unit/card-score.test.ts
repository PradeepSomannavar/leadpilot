import { describe, expect, it } from "vitest";

import { buildCardInput, resolveCardState } from "@/lib/kanban/card-state";
import type { Lead } from "@/lib/types/leads";

function lead(over: Partial<Lead> = {}): Lead {
  return {
    id: "l1",
    organization_id: "org",
    pipeline_id: "p1",
    stage_id: "s1",
    contact_id: "c1",
    title: "Lead de prova",
    description: null,
    value_cents: null,
    currency: "BRL",
    status: "open",
    lost_reason: null,
    position_in_stage: 1,
    owner_kind: "user",
    owner_user_id: "u1",
    owner_agent_id: null,
    assigned_at: null,
    last_activity_at: "2026-07-25T10:00:00Z",
    created_at: "2026-07-20T10:00:00Z",
    updated_at: "2026-07-25T10:00:00Z",
    tags: [],
    custom_fields: {},
    ...over,
  } as Lead;
}

const opts = { stageName: "Proposal", ownerNames: new Map<string, string | null>() };

describe("o score no card", () => {
  it("score 0 RENDERS zero — does not become absence", () => {
    const card = buildCardInput(
      lead({
        score: { probability: 0, reason: "−24 3 objeções em aberto, limitado a 0", band: "frio", factors: [], at: null },
      }),
      opts,
    );
    const state = resolveCardState(card);
    expect(state.slot.type).toBe("meter");
    if (state.slot.type !== "meter") return;
    expect(state.slot.probability).toBe(0);
  });

  it("score ABSENT does not turn to zero on the screen", () => {


    const card = buildCardInput(lead({ score: null }), opts);
    const state = resolveCardState(card);
    expect(state.slot.type).toBe("idle");
    expect(card.probability).toBeNull();
  });

  it("UI SHOWS THE PERSISTED RANGE, not what the raw ruler would give", () => {
    const card = buildCardInput(
      lead({
        score: { probability: 67, reason: "…", band: "quente", factors: [], at: null },
      }),
      opts,
    );
    const state = resolveCardState(card);
    if (state.slot.type !== "meter") throw new Error("esperava medidor");
    expect(state.slot.band).toBe("quente");
  });

  it("shows UP TO three pieces of evidence, and does not fill in what is missing", () => {

    const four = [1, 2, 3, 4].map((n) => ({ pontos: n, frase: `fator ${n}` }));
    const card = buildCardInput(
      lead({ score: { probability: 70, reason: "…", band: "quente", factors: four, at: null } }),
      opts,
    );
    const state = resolveCardState(card);
    if (state.slot.type !== "meter") throw new Error("esperava medidor");
    expect(state.slot.factors).toHaveLength(3);

    const one = buildCardInput(
      lead({
        score: {
          probability: 70,
          reason: "…",
          band: "quente",
          factors: [{ pontos: 12, frase: "um compromisso" }],
          at: null,
        },
      }),
      opts,
    );
    const stateOne = resolveCardState(one);
    if (stateOne.slot.type !== "meter") throw new Error("esperava medidor");
    expect(stateOne.slot.factors).toHaveLength(1);
  });

  it("PRECEDENCE: with a pending proposal, the score DOES NOT appear — and that is correct", () => {


    const card = buildCardInput(
      lead({
        next_action: { label: "ligar amanhã", seq: 1, proposed_at: "2026-07-25T10:00:00Z" },
        score: { probability: 80, reason: "…", band: "quente", factors: [], at: null },
      }),
      opts,
    );
    const state = resolveCardState(card);
    expect(state.slot.type).toBe("awaiting");
  });

  it("missing track with present number does not render meter at half", () => {


    const card = buildCardInput(lead({ score: null }), opts);
    const state = resolveCardState({ ...card, probability: 70, band: null });
    expect(state.slot.type).toBe("idle");
  });
});
