import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { sendInBubbles } from "@/lib/agent-engine/agent/split-message";

describe("sendInBubbles", () => {
  it("split off → 1 delivery with the entire body", async () => {
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    const sleep = vi.fn(async () => undefined);
    const out = await sendInBubbles("um texto qualquer", { enabled: false, maxChars: 600, send, sleep, jitter: () => 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("um texto qualquer");
    expect(out.kind).toBe("sent");
  });

  it("split on + long text → N sends with jitter between them", async () => {
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    const sleep = vi.fn(async () => undefined);
    const text = "Primeira ideia aqui.\n\nSegunda ideia aqui.\n\nTerceira ideia aqui.";
    const out = await sendInBubbles(text, { enabled: true, maxChars: 25, send, sleep, jitter: () => 900 });
    expect(send.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(sleep).toHaveBeenCalledWith(900);
    expect(out.kind).toBe("sent");
  });

  it("call `antesDaPrimeira` ONCE, before the 1st sending, with the 1st bubble", async () => {


    const order: string[] = [];
    const send = vi.fn(async (b: string) => {
      order.push(`send:${b}`);
      return { kind: "sent", messageId: "m" };
    });
    const beforeOfFirst = vi.fn(async (b: string) => {
      order.push(`antes:${b}`);
    });
    const text = "Bolha um aqui.\n\nBolha dois aqui.\n\nBolha três aqui.";

    await sendInBubbles(text, {
      enabled: true,
      maxChars: 20,
      send,
      sleep: async () => undefined,
      jitter: () => 0,
      antesDaPrimeira: beforeOfFirst,
    });

    expect(beforeOfFirst).toHaveBeenCalledTimes(1);
    expect(order[0]).toBe("antes:Bolha um aqui.");
    expect(order[1]).toBe("send:Bolha um aqui.");
  });

  it("without `antesDaPrimeira` the behavior is as usual", async () => {
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    const out = await sendInBubbles("texto", {
      enabled: false,
      maxChars: 600,
      send,
      sleep: async () => undefined,
      jitter: () => 0,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(out.kind).toBe("sent");
  });

  it("stops at the first non-sent send (veto/failure) and returns this outcome", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ kind: "sent", messageId: "m1" })
      .mockResolvedValueOnce({ kind: "blocked" });
    const sleep = vi.fn(async () => undefined);
    const text = "Bolha um aqui.\n\nBolha dois aqui.\n\nBolha três aqui.";
    const out = await sendInBubbles(text, { enabled: true, maxChars: 20, send, sleep, jitter: () => 0 });
    expect(out.kind).toBe("blocked");
    expect(send).toHaveBeenCalledTimes(2);
  });

  const sevenParagraphs = ["Opções:", "1. Azul", "2. Verde", "3. Preto", "4. Branco", "5. Rosa", "Qual prefere?"];

  it("with maxBubbles 3, 7 paragraphs are sent in 3 deliveries, the excess together in the last one, in order", async () => {
    const send = vi.fn(async (bLocal: string) => ({ kind: "sent", messageId: "m" }));
    await sendInBubbles(sevenParagraphs.join("\n\n"), {
      enabled: true,
      maxChars: 600,
      maxBubbles: 3,
      send,
      sleep: async () => undefined,
      jitter: () => 0,
    });
    expect(send.mock.calls.map((c) => c[0])).toEqual([
      "Opções:",
      "1. Azul",
      sevenParagraphs.slice(2).join("\n\n"),
    ]);
  });

  it("with maxBubbles 1, a bubble with just the entire text comes out", async () => {
    const send = vi.fn(async (bLocal: string) => ({ kind: "sent", messageId: "m" }));
    await sendInBubbles(sevenParagraphs.join("\n\n"), {
      enabled: true,
      maxChars: 600,
      maxBubbles: 1,
      send,
      sleep: async () => undefined,
      jitter: () => 0,
    });
    expect(send.mock.calls.map((c) => c[0])).toEqual([sevenParagraphs.join("\n\n")]);
  });

  it("the shift passes what remains of the ceiling at TWO points: the human pause and the send", () => {


    const shift = readFileSync("lib/agent-engine/agent/inbound-turn.ts", "utf8");
    expect(shift.match(/Math\.max\(1, maxSendsPerTurn - seq\)/g)?.length).toBe(2);
    expect(shift).toMatch(/maxBubbles: Math\.max\(1, maxSendsPerTurn - seq\)/);
  });
});
