import { describe, expect, it } from "vitest";

import { agrupaTimeline, ehBlocoColapsavel } from "@/lib/leads/timeline-grouping";
import type { TimelineItemView } from "@/lib/types/contacts";

let n = 0;
function item(over: Partial<TimelineItemView> = {}): TimelineItemView {
  n += 1;
  return {
    id: `a${n}`,
    organization_id: "org",
    lead_id: "lead",
    contact_id: "contato",
    source_module: "ai",
    source_id: null,
    type: "ai_turn",
    payload: {},
    metadata: {},
    performed_at: "2026-07-25T10:00:00Z",
    performed_by_user_id: null,
    actor_kind: "ai",
    actor_agent_id: "agente-1",
    reason: null,
    evidence: null,
    ...over,
  };
}

describe("timeline grouping", () => {
  it("consecutive actions by the same agent, in the same minute, become a block", () => {
    const blocks = agrupaTimeline([
      item({ performed_at: "2026-07-25T10:00:30Z" }),
      item({ performed_at: "2026-07-25T10:00:20Z" }),
      item({ performed_at: "2026-07-25T10:00:10Z" }),
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.tipo).toBe("grupo");
    expect(ehBlocoColapsavel(blocks[0]!)).toBe(true);
  });

  it("different actors DO NOT come together, even side by side", () => {
    const blocks = agrupaTimeline([
      item({ actor_kind: "ai" }),
      item({ actor_kind: "user", actor_agent_id: null, performed_by_user_id: "u1" }),
    ]);
    expect(blocks).toHaveLength(2);
  });

  it("HUMAN DECISION never collapses, nor surrounded by actions of the same actor", () => {
    const blocks = agrupaTimeline([
      item({ actor_kind: "user", performed_by_user_id: "u1", type: "lead_edited" }),
      item({ actor_kind: "user", performed_by_user_id: "u1", type: "next_action_dismissed" }),
      item({ actor_kind: "user", performed_by_user_id: "u1", type: "lead_edited" }),
    ]);
    expect(blocks).toHaveLength(3);
    expect(blocks[1]!.tipo).toBe("item");
  });

  it("WHAT ARRIVES LIVE stays OUTSIDE the block — the new is seen, not told", () => {


    const a = item({ performed_at: "2026-07-25T10:00:30Z" });
    const b = item({ performed_at: "2026-07-25T10:00:20Z" });
    const newValue = item({ performed_at: "2026-07-25T10:00:25Z" });

    const withoutToAlive = agrupaTimeline([a, newValue, b]);
    expect(withoutToAlive).toHaveLength(1);

    const withToAlive = agrupaTimeline([a, newValue, b], new Set([newValue.id]));
    expect(withToAlive).toHaveLength(3);
    expect(withToAlive[1]).toMatchObject({ tipo: "item", aoVivo: true });
  });

  it("distance greater than the window breaks the block — pause is information", () => {
    const blocks = agrupaTimeline([
      item({ performed_at: "2026-07-25T12:00:00Z" }),
      item({ performed_at: "2026-07-25T10:00:00Z" }),
    ]);
    expect(blocks).toHaveLength(2);
  });

  it("an item alone is not presented as a block", () => {
    const blocks = agrupaTimeline([item()]);
    expect(blocks).toHaveLength(1);
    expect(ehBlocoColapsavel(blocks[0]!)).toBe(false);
  });

  it("no items are lost in the grouping", () => {


    const items = [
      item({ actor_kind: "ai" }),
      item({ actor_kind: "ai" }),
      item({ actor_kind: "user", type: "next_action_approved" }),
      item({ actor_kind: "user", type: "lead_edited" }),
      item({ actor_kind: "ai", performed_at: "2026-07-25T08:00:00Z" }),
    ];
    const blocks = agrupaTimeline(items, new Set([items[3]!.id]));
    const total = blocks.reduce(
      (sum, b) => sum + (b.tipo === "item" ? 1 : b.itens.length),
      0,
    );
    expect(total).toBe(items.length);
  });

  it("empty list does not break", () => {
    expect(agrupaTimeline([])).toEqual([]);
  });
});

describe("groupTimeline · long list", () => {
  const item = (i: number, day: number, actor: string, type = "stage_changed"): TimelineItemView =>
    ({
      id: `i${i}`,
      type: type,

      actor_kind: actor,
      actor_agent_id: null,
      performed_by_user_id: actor,
      performed_at: new Date(2026, 6, day, 9 + (i % 8), 0, 0).toISOString(),
    }) as unknown as TimelineItemView;

  it("the case that decides: 26 items that did NOT collapse became blocks per day", () => {

    const items = Array.from({ length: 26 }, (_, i) => item(i, 20 + (i % 3), `u${i}`));
    const blocks = agrupaTimeline(items);
    expect(blocks.length).toBeLessThan(26);
    expect(blocks.every((b) => b.tipo === "dia")).toBe(true);

    const inside = blocks.reduce((n, b) => n + (b.tipo === "dia" ? b.itens.length : 1), 0);
    expect(inside).toBe(26);
  });

  it("short list does NOT change behavior — size is the trigger", () => {
    const items = Array.from({ length: 5 }, (_, i) => item(i, 20, `u${i}`));
    const blocks = agrupaTimeline(items);
    expect(blocks.some((b) => b.tipo === "dia")).toBe(false);
  });

  it("human decision NEVER enters the block of day", () => {

    const items = [
      ...Array.from({ length: 20 }, (_, i) => item(i, 20, `u${i}`)),
      item(99, 20, "u99", "next_action_approved"),
      ...Array.from({ length: 10 }, (_, i) => item(30 + i, 21, `v${i}`)),
    ];
    const blocks = agrupaTimeline(items);
    const decision = blocks.find((b) => b.tipo === "item" && b.item.type === "next_action_approved");
    expect(decision).toBeDefined();

    const escondida = blocks.some(
      (b) => b.tipo === "dia" && b.itens.some((i) => i.type === "next_action_approved"),
    );
    expect(escondida).toBe(false);
  });

  it("what arrived LIVE remains outside the day block", () => {
    const items = Array.from({ length: 20 }, (_, i) => item(i, 20, `u${i}`));
    const blocks = agrupaTimeline(items, new Set(["i7"]));
    const loose = blocks.find((b) => b.tipo === "item" && b.item.id === "i7");
    expect(loose).toBeDefined();
    expect(loose && loose.tipo === "item" && loose.aoVivo).toBe(true);
  });

  it("the label of the day is legible to anyone who reads it, not a key", () => {
    const items = Array.from({ length: 20 }, (_, i) => item(i, 20, `u${i}`));
    const day = agrupaTimeline(items).find((b) => b.tipo === "dia");
    expect(day && day.tipo === "dia" && day.rotulo).toMatch(/jul/i);
  });
});
