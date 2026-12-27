import { describe, expect, it } from "vitest";
import { mergeThreadItems } from "@/components/inbox/ChatThread";

describe("mergeThreadItems", () => {
  it("Interleave messages and notes by time", () => {
    const msgs = [
      { id: "m1", sent_at: "2026-07-23T10:00:00Z" },
      { id: "m2", sent_at: "2026-07-23T10:02:00Z" },
    ] as never;
    const notes = [{ id: "n1", created_at: "2026-07-23T10:01:00Z" }] as never;
    const out = mergeThreadItems(msgs, notes);
    expect(out.map((i) => i.data.id)).toEqual(["m1", "n1", "m2"]);
    expect(out[1]!.kind).toBe("note");
  });

  it("no notes → just messages", () => {
    const msgs = [{ id: "m1", sent_at: "2026-07-23T10:00:00Z" }] as never;
    expect(mergeThreadItems(msgs, []).every((i) => i.kind === "message")).toBe(true);
  });

  it("timestamp tie maintains stable order (message before note)", () => {
    const msgs = [{ id: "m1", sent_at: "2026-07-23T10:00:00Z" }] as never;
    const notes = [{ id: "n1", created_at: "2026-07-23T10:00:00Z" }] as never;
    const out = mergeThreadItems(msgs, notes);
    expect(out.map((i) => i.data.id)).toEqual(["m1", "n1"]);
  });

  it("empty array of both returns empty", () => {
    expect(mergeThreadItems([], [])).toEqual([]);
  });
});

describe("mergeThreadItems — the thread enters the thread", () => {
  const card = (id: string, createdIn: string) => ({ id, criadoEm: createdIn }) as never;

  it("the card enters through `criadoEm`, in the middle of the messages", () => {
    const msgs = [
      { id: "m1", sent_at: "2026-09-18T10:00:00Z" },
      { id: "m2", sent_at: "2026-09-18T10:05:00Z" },
    ] as never;
    const out = mergeThreadItems(msgs, [], [card("p1", "2026-09-18T10:02:00Z")]);
    expect(out.map((i) => i.data.id)).toEqual(["m1", "p1", "m2"]);
    expect(out[1]!.kind).toBe("passagem");
  });

  it("at the SAME moment as the message that caused it, the card comes AFTER it", () => {
    const msgs = [{ id: "m1", sent_at: "2026-09-18T10:00:00Z" }] as never;
    const notes = [{ id: "n1", created_at: "2026-09-18T10:00:00Z" }] as never;
    const out = mergeThreadItems(msgs, notes, [card("p1", "2026-09-18T10:00:00Z")]);
    expect(out.map((i) => i.data.id)).toEqual(["m1", "n1", "p1"]);
  });

  it("the third argument is OPTIONAL — conversation that never left automatic has no", () => {


    const msgs = [{ id: "m1", sent_at: "2026-09-18T10:00:00Z" }] as never;
    expect(mergeThreadItems(msgs, []).map((i) => i.kind)).toEqual(["message"]);
  });

  it("just passages, without any message, it is still a thread with content", () => {
    const out = mergeThreadItems([], [], [card("p1", "2026-09-18T10:00:00Z")]);
    expect(out).toHaveLength(1);
    expect(out[0]!.kind).toBe("passagem");
  });
});
