import { describe, expect, it } from "vitest";

import { buildCardInput } from "@/lib/kanban/card-state";
import { readableName } from "@/lib/kanban/nome-do-dono";
import { mergeResponseIntoCard, resolveLeadOwner } from "@/lib/kanban/owner";
import type { Lead } from "@/lib/types/leads";

const NOW = new Date("2026-11-07T12:00:00.000Z");

const lead = (over: Record<string, unknown> = {}) =>
  ({
    id: "l-1",
    title: "Clínica Vitalis",
    value_cents: 0,
    currency: "BRL",
    tags: [],
    owner_kind: "user",
    owner_user_id: "u-1",
    owner_agent_id: null,
    owner_agent: null,
    next_action: null,
    score: null,
    created_at: "2026-11-01T12:00:00.000Z",
    stage_changed_at: "2026-11-06T12:00:00.000Z",
    ...over,
  }) as unknown as Parameters<typeof buildCardInput>[0];

const opts = { stageName: "Negociação", ownerNames: undefined, now: NOW };

describe("name of the person responsible on the card — payload expires, absence falls on the previous one", () => {
  it("⭐ with `owner_user_name` in the lead, the card shows the name without the team map", () => {
    const card = buildCardInput(lead({ owner_user_name: "Ana Souza" }), opts);

    expect(card.owner).toEqual({ kind: "user", name: "Ana Souza", agentVersion: null });
  });

  it("⭐ `owner_user_name` wins the team map (the server name is the name of the board)", () => {
    const card = buildCardInput(lead({ owner_user_name: "Ana Souza" }), {
      ...opts,
      ownerNames: new Map([["u-1", "Ana (nome antigo da lista)"]]),
    });

    expect(card.owner.name).toBe("Ana Souza");
  });

  it("⭐ `null` in payload falls on team map — previous behavior intact", () => {
    const card = buildCardInput(lead({ owner_user_name: null }), {
      ...opts,
      ownerNames: new Map([["u-1", "Ana Souza"]]),
    });

    expect(card.owner.name).toBe("Ana Souza");
  });

  it("old payload (missing field) also falls on the map — nothing regresses", () => {
    const card = buildCardInput(lead(), {
      ...opts,
      ownerNames: new Map([["u-1", "Ana Souza"]]),
    });

    expect(card.owner.name).toBe("Ana Souza");
  });

  it("no name anywhere: `null` — badge says 'Responsible', never 'undefined'", () => {
    const card = buildCardInput(lead({ owner_user_name: null }), opts);

    expect(card.owner).toEqual({ kind: "user", name: null, agentVersion: null });
    expect(resolveLeadOwner(lead({}) as Lead, undefined).name).toBeNull();
  });
});

describe("responsible person who left the team and changes ownership of the cache", () => {
  it("⭐ `owner_user_removed` becomes `foraDaEquipe` on the card, with the name kept", () => {
    const card = buildCardInput(lead({ owner_user_name: "Bia", owner_user_removed: true }), opts);

    expect(card.owner).toEqual({ kind: "user", name: "Bia", agentVersion: null, foraDaEquipe: true });
  });

  it("owner on the team does not get the key `foraDaEquipe`", () => {
    const card = buildCardInput(lead({ owner_user_name: "Ana Souza" }), opts);

    expect("foraDaEquipe" in card.owner).toBe(false);
  });

  it("⭐ the mutation response changes the owner: the name of the PREVIOUS owner leaves the card", () => {
    const inCache = lead({ owner_user_name: "Ana Souza", owner_user_removed: true }) as unknown as Lead;
    const merged = mergeResponseIntoCard(inCache, { owner_user_id: "u-2", updated_at: "x" } as Partial<Lead>);

    expect(merged.owner_user_id).toBe("u-2");
    expect(merged.owner_user_name).toBeUndefined();
    expect(merged.owner_user_removed).toBeUndefined();

    expect(resolveLeadOwner(merged, new Map([["u-2", "Beto Lima"]])).name).toBe("Beto Lima");
  });

  it("the answer without changing ownership keeps the name resolved by the frame", () => {
    const inCache = lead({ owner_user_name: "Ana Souza" }) as unknown as Lead;
    const merged = mergeResponseIntoCard(inCache, { owner_user_id: "u-1", stage_id: "e2" } as Partial<Lead>);

    expect(merged.owner_user_name).toBe("Ana Souza");
  });
});

describe("legible name — what can become a label", () => {
  it("collapses internal space and trims the ends", () => {
    expect(readableName("  Ana   Souza ")).toBe("Ana Souza");
  });

  it("emptiness, space and absence are not names", () => {
    expect(readableName("")).toBeNull();
    expect(readableName("   ")).toBeNull();
    expect(readableName(null)).toBeNull();
    expect(readableName(undefined)).toBeNull();
  });

  it("raw email is not a name — `full_name` is a free field and receives email upon registration", () => {
    expect(readableName("ana@exemplo.com")).toBeNull();
    expect(readableName("  Ana <ana@exemplo.com>  ")).toBeNull();
  });

  it("name with accent and compound surname passes in full", () => {
    expect(readableName("João da Silva")).toBe("João da Silva");
  });
});
