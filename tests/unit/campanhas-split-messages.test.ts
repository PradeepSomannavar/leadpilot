import { describe, expect, it, vi } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import {
  MAX_BALOES_POR_DESTINATARIO,
  baloesDaCampanha,
  enviarEmBaloes,
  pausaEntreBaloes,
} from "@/lib/campanhas/baloes";
import { editarCampanhaSchema } from "@/lib/campanhas/schemas";
import type { Message } from "@/lib/types/messaging";

type Send = Pick<Message, "id" | "status" | "error_code" | "error_message">;

const send = (id: string, status: string): Send => ({ id, status, error_code: null, error_message: null });

describe("baloesDaCampanha", () => {
  const text = "Oi, Ana!\n\nChegou a coleção nova.\n\nQuer ver?";

  it("turned off, a balloon comes out with only its body intact", () => {
    expect(baloesDaCampanha(text, false)).toEqual([text]);
  });

  it("on, one balloon per paragraph", () => {
    expect(baloesDaCampanha(text, true)).toEqual(["Oi, Ana!", "Chegou a coleção nova.", "Quer ver?"]);
  });

  it(`more than ${MAX_BALOES_POR_DESTINATARIO} paragraphs: the rest goes together in the last one, without losing text`, () => {
    const five = "A\n\nB\n\nC\n\nD\n\nE";
    const bubbles = baloesDaCampanha(five, true);
    expect(bubbles).toHaveLength(MAX_BALOES_POR_DESTINATARIO);
    expect(bubbles).toEqual(["A", "B", "C\n\nD\n\nE"]);
  });

  it("long paragraph is not chopped: the campaign divides only by paragraph", () => {
    const long = "palavra ".repeat(200).trim();
    expect(baloesDaCampanha(long, true)).toEqual([long]);
  });

  it("Empty body on still returns a balloon (the channel decides)", () => {
    expect(baloesDaCampanha("", true)).toEqual([""]);
  });
});

describe("enviarEmBaloes", () => {
  it("each balloon sent counts a recordSend, and the pause only between balloons", async () => {
    const sendLocal = vi.fn<(body: string, index: number) => Promise<Send>>(async (cLocal, i) => send(`m${i}`, "sent"));
    const record = vi.fn<() => Promise<void>>(async () => {});
    const wait = vi.fn<() => Promise<void>>(async () => {});

    const r = await enviarEmBaloes(["A", "B", "C"], { enviar: sendLocal, registrar: record, esperar: wait });

    expect(sendLocal.mock.calls.map(([c]) => c)).toEqual(["A", "B", "C"]);
    expect(record).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
    expect(r.primeira.id).toBe("m0");
    expect(r.desfecho.status).toBe("sent");
  });

  it("stops at the first balloon that fails, and it becomes the recipient's outcome", async () => {
    const sendLocal = vi.fn<(body: string, index: number) => Promise<Send>>(async (cLocal, i) =>
      send(`m${i}`, i === 1 ? "failed" : "sent"),
    );
    const record = vi.fn<() => Promise<void>>(async () => {});

    const r = await enviarEmBaloes(["A", "B", "C"], { enviar: sendLocal, registrar: record, esperar: async () => {} });

    expect(sendLocal).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(2);
    expect(r.desfecho.status).toBe("failed");
    expect(r.indiceDoDesfecho).toBe(1);
    expect(r.primeira.id).toBe("m0");
  });

  it("just one balloon: one send, one recordSend, no pause", async () => {
    const record = vi.fn<() => Promise<void>>(async () => {});
    const wait = vi.fn<() => Promise<void>>(async () => {});
    const r = await enviarEmBaloes(["só"], { enviar: async () => send("m0", "sent"), registrar: record, esperar: wait });
    expect(record).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
    expect(r.indiceDoDesfecho).toBe(0);
  });
});

describe("pausaEntreBaloes", () => {
  it("stays in the anti-ban rhythm of the number (throttle + jitter), not in the campaign interval", () => {
    expect(pausaEntreBaloes(PACING_DEFAULTS, () => 0)).toBe(PACING_DEFAULTS.throttleMs);
    const maximum = pausaEntreBaloes(PACING_DEFAULTS, () => 0.999);
    expect(maximum).toBeLessThan(PACING_DEFAULTS.throttleMs + PACING_DEFAULTS.jitterMaxMs);
  });
});

describe("editarCampanhaSchema", () => {
  it("accepts boolean split_messages and refuses the rest", () => {
    expect(editarCampanhaSchema.safeParse({ split_messages: true }).success).toBe(true);
    expect(editarCampanhaSchema.safeParse({ split_messages: false }).success).toBe(true);
    expect(editarCampanhaSchema.safeParse({ split_messages: "sim" }).success).toBe(false);
    expect(editarCampanhaSchema.safeParse({ split_messages: null }).success).toBe(false);
  });
});
