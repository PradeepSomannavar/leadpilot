import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { sendInBubbles } from "@/lib/agent-engine/agent/split-message";

describe("human delay does NOT replace anti-ban throttle between bubbles", () => {
  it("with the delay turned on, every pause between bubbles continues to be paid", async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));

    const beforeOfFirst = vi.fn(async () => undefined);
    const text = "Bolha um aqui.\n\nBolha dois aqui.\n\nBolha três aqui.";

    await sendInBubbles(text, {
      enabled: true,
      maxChars: 20,
      send,
      sleep,
      jitter: () => 1500,
      antesDaPrimeira: beforeOfFirst,
    });

    const bubbles = send.mock.calls.length;
    expect(bubbles).toBeGreaterThanOrEqual(3);

    expect(sleep.mock.calls).toEqual(Array.from({ length: bubbles - 1 }, () => [1500]));


    expect(beforeOfFirst).toHaveBeenCalledTimes(1);
  });

  it("human delay does not use jitter's `sleep` — the two waits have different owners", async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));

    await sendInBubbles("uma bolha só", {
      enabled: false,
      maxChars: 600,
      send,
      sleep,
      jitter: () => 1500,
      antesDaPrimeira: async () => undefined,
    });

    expect(send).toHaveBeenCalledTimes(1);

    expect(sleep).not.toHaveBeenCalled();
  });

  it("Without delay turned on, jitter is exactly as before — no callers regress", async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    const text = "Bolha um aqui.\n\nBolha dois aqui.\n\nBolha três aqui.";

    await sendInBubbles(text, { enabled: true, maxChars: 20, send, sleep, jitter: () => 1500 });

    const bubbles = send.mock.calls.length;
    expect(sleep.mock.calls).toEqual(Array.from({ length: bubbles - 1 }, () => [1500]));
  });
});

const SOURCE_INBOUND = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("wiring — the \"typing…\" covers the entire turn until the 1st bubble", () => {
  it("lights up at the START of work (before the assistants and the model), only during the shift when talking to the lead", () => {
    const template = SOURCE_INBOUND.indexOf("    const turn = await runModelCall(");
    const auxiliares = SOURCE_INBOUND.indexOf("await Promise.all([", SOURCE_INBOUND.indexOf("    let jailbreakLevel: JailbreakLevel = 'none';"));
    const start = SOURCE_INBOUND.indexOf("  let mcpCleanup: (() => Promise<void>) | null = null;\n  try {");
    expect(template).toBeGreaterThan(-1);
    expect(auxiliares).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(-1);
    const acende = SOURCE_INBOUND.indexOf("pararDigitando = manterDigitando(", start);
    expect(acende).toBeGreaterThan(start);
    expect(acende).toBeLessThan(auxiliares);
    expect(acende).toBeLessThan(template);
    expect(SOURCE_INBOUND.slice(start, acende)).toMatch(
      /if \(channel\?\.signalTyping && turnoVaiFalarComOLead\(liveJob\(\)\)\) \{\s*$/,
    );
  });

  it("stops renewing before every bubble leaves and at `finally` of the shift", () => {

    const sends = SOURCE_INBOUND.match(/send: \(finalBody: string\) => \{\n\s*pararDigitando\(\);/g) ?? [];
    const all = SOURCE_INBOUND.match(/send: \(finalBody: string\) => \{/g) ?? [];
    expect(all.length).toBeGreaterThan(0);
    expect(sends.length).toBe(all.length);
    expect(SOURCE_INBOUND).toMatch(/\} finally \{\n\s*\/\/[^\n]*\n\s*pararDigitando\(\);\n\s*await mcpCleanup\?\.\(\);/);
  });

  it("team ticket stops renewing BEFORE roster notice goes out", () => {
    const tool = SOURCE_INBOUND.indexOf("    request_human_handoff: tool({");
    expect(tool).toBeGreaterThan(-1);
    const notice = SOURCE_INBOUND.indexOf("avisarLeadDaEscalacao(", tool);
    expect(notice).toBeGreaterThan(tool);
    expect(SOURCE_INBOUND.slice(tool, notice)).toMatch(/^\s*pararDigitando\(\);$/m);
  });
});

describe("wiring — human wait is paid ONCE per shift", () => {
  it("`esperaForaDoLock` opens with flag guard and weapon before waiting", () => {
    const i = SOURCE_INBOUND.indexOf("esperaForaDoLock: async (): Promise<void> => {");
    expect(i).toBeGreaterThan(-1);
    const window = SOURCE_INBOUND.slice(i, i + 400);

    expect(window).toMatch(/if \(jaEsperouComoHumano\) return;\s*\n\s*jaEsperouComoHumano = true;/);
  });

  it("the flag is from TURNO — declared in the closure of the turn, never in a module", () => {


    expect(SOURCE_INBOUND).toMatch(/^ {2}let jaEsperouComoHumano = false;$/m);
  });

  it("the call site maintains the anti-ban jitter between bubbles, without the human pause inside the lock", () => {
    const ofSendMessage = SOURCE_INBOUND.indexOf("send_message: tool({");
    expect(ofSendMessage).toBeGreaterThan(-1);
    const i = SOURCE_INBOUND.indexOf("send: (finalBody: string) =>", ofSendMessage);
    expect(i).toBeGreaterThan(-1);
    const window = SOURCE_INBOUND.slice(i, i + 3600);
    expect(window).not.toContain(": tool({");
    expect(window).toMatch(/const jitter = \(\) =>/);
    expect(window).toMatch(/pacingDoTurno\?\.knobs\.throttleMs \?\? 1200/);
    expect(window).toMatch(/Math\.floor\(Math\.random\(\) \* \(pacingDoTurno\?\.knobs\.jitterMaxMs \?\? 800\)\)/);
    expect(window).toContain("sendInBubbles(texto, {");
    expect(window).not.toContain("antesDaPrimeira:");
    expect(window).not.toContain("esperarComoHumano(");
  });
});
