import { describe, expect, it, vi } from "vitest";

import {
  MAX_DELAY_MS,
  MIN_DELAY_MS,
  TYPING_REFRESH_MS,
  TYPING_CAP_MS,
  startTyping,
  calculateHumanDelay,
  waitLikeHuman,
  keepTyping,
} from "@/lib/agent-engine/agent/atraso-humano";
import type { Logger } from "@/lib/agent-engine/obs/logger";


function logOfTeste(): Logger & { linhas: Array<{ nivel: string; msg: string }> } {
  const rows: Array<{ nivel: string; msg: string }> = [];
  return {
    linhas: rows,
    info: (msg) => rows.push({ nivel: "info", msg }),
    warn: (msg) => rows.push({ nivel: "warn", msg }),
    error: (msg) => rows.push({ nivel: "error", msg }),
  };
}

describe("calculateHumanDelay", () => {
  it("two-word answer waits for the FLOOR, not an eternity", () => {
    expect(calculateHumanDelay("Oi, tudo bem?")).toBe(MIN_DELAY_MS);
  });

  it("long paragraph is limited by the CEILING", () => {
    const paragraph = "a".repeat(4000);
    expect(calculateHumanDelay(paragraph)).toBe(MAX_DELAY_MS);
  });

  it("between floor and ceiling, the delay GROWS with the size of the text", () => {
    const short = calculateHumanDelay("Temos sim, o sítio está livre nessa data.");
    const average = calculateHumanDelay(
      "Temos sim, o sítio está livre nessa data. O pacote de casamento inclui " +
        "a cerimônia no jardim, o salão climatizado e a suíte dos noivos.",
    );
    expect(average).toBeGreaterThan(short);
    expect(average).toBeLessThanOrEqual(MAX_DELAY_MS);
  });

  it("the floor does not go below the 1.2s anti-ban floor", () => {


    expect(MIN_DELAY_MS).toBeGreaterThanOrEqual(1200);
    expect(calculateHumanDelay("")).toBeGreaterThanOrEqual(1200);
  });

  it("returns an integer of milliseconds (it is an argument to setTimeout)", () => {
    expect(Number.isInteger(calculateHumanDelay("um texto de tamanho médio aqui"))).toBe(true);
  });
});

describe("waitLikeHuman", () => {
  it("long processing already pays for the target: it does not add sleep or presence", async () => {
    const sleep = vi.fn();
    const sinalizarDigitando = vi.fn();
    expect(
      await waitLikeHuman({
        texto: "Uma resposta ao cliente",
        processamentoMs: 29_800,
        sleep,
        sinalizarDigitando,
        log: logOfTeste(),
      }),
    ).toBe(0);
    expect(sleep).not.toHaveBeenCalled();
    expect(sinalizarDigitando).not.toHaveBeenCalled();
  });

  it("fast processing only pays the remainder of the target", async () => {
    const sleep = vi.fn();
    expect(
      await waitLikeHuman({ texto: "Hi!", processamentoMs: 500, sleep, log: logOfTeste() }),
    ).toBe(700);
    expect(sleep).toHaveBeenCalledWith(700);
  });

  it.each([-100, NaN, Infinity])(
    "invalid time %s does not shorten the target",
    async (processingMs) => {
      const sleep = vi.fn();
      expect(
        await waitLikeHuman({ texto: "Hi!", processamentoMs: processingMs, sleep, log: logOfTeste() }),
      ).toBe(1200);
    },
  );

  it("signals 'typing' BEFORE waiting — the order is the product", async () => {
    const order: string[] = [];
    const sinalizarDigitando = vi.fn(async () => {
      order.push("digitando");
    });
    const sleep = vi.fn(async () => {
      order.push("espera");
    });

    await waitLikeHuman({
      texto: "Claro! Vou conferir a agenda do sítio para essa data.",
      sleep,
      log: logOfTeste(),
      sinalizarDigitando,
    });



    expect(order).toEqual(["digitando", "espera"]);
  });

  it("expect exactly what the formula calculated", async () => {
    const text = "Claro! Vou conferir a agenda do sítio para essa data.";
    const sleep = vi.fn(async () => undefined);

    await waitLikeHuman({ texto: text, sleep, log: logOfTeste() });

    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(calculateHumanDelay(text));
  });

  it("presence that FAILS does not drop the shipment or shorten the wait", async () => {
    const text = "Claro! Vou conferir a agenda do sítio para essa data.";
    const sleep = vi.fn(async () => undefined);
    const log = logOfTeste();

    await expect(
      waitLikeHuman({
        texto: text,
        sleep,
        log,
        sinalizarDigitando: async () => {
          throw new Error("waha_500");
        },
      }),
    ).resolves.toBeDefined();

    expect(sleep).toHaveBeenCalledWith(calculateHumanDelay(text));
    expect(log.linhas.some((l) => l.nivel === "warn")).toBe(true);
  });

  it("channel that doesn't know how to signal presence just waits", async () => {
    const sleep = vi.fn(async () => undefined);
    await waitLikeHuman({ texto: "Bom dia!", sleep, log: logOfTeste() });
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("returns the expected ms, so the shift log can confirm them", async () => {
    const text = "Uma resposta de tamanho médio para o cliente do sítio.";
    const ms = await waitLikeHuman({ texto: text, sleep: async () => undefined, log: logOfTeste() });
    expect(ms).toBe(calculateHumanDelay(text));
  });
});

describe("light upTyping — presence at the beginning of the shift", () => {
  it("calls the channel and DOES NOT wait for their response", () => {
    let resolves: () => void = () => {};
    const sinalizarDigitando = vi.fn(
      () => new Promise<void>((r) => {
        resolves = r;
      }),
    );


    expect(startTyping(sinalizarDigitando, logOfTeste())).toBeUndefined();
    expect(sinalizarDigitando).toHaveBeenCalledTimes(1);
    resolves();
  });

  it("channel refusal becomes a warn, never a loose rejection", async () => {
    const log = logOfTeste();
    startTyping(() => Promise.reject(new Error("waha_500")), log);
    await new Promise((r) => setTimeout(r, 0));
    expect(log.linhas).toEqual([
      { nivel: "warn", msg: 'não consegui sinalizar "digitando" (segue o turno)' },
    ]);
  });
});

function clockOfTeste() {
  let now = 0;
  let tick: (() => void) | null = null;
  let interval = 0;
  let cancelado = false;
  return {
    opts: {
      agora: () => now,
      setInterval: (fn: () => void, ms: number) => {
        tick = fn;
        interval = ms;
        return "handle";
      },
      clearInterval: () => {
        cancelado = true;
      },
    },

    avancar(ms: number) {
      now += ms;
      if (!cancelado) tick?.();
    },
    get intervalo() {
      return interval;
    },
    get cancelado() {
      return cancelado;
    },
  };
}

describe("keepTyping — indicator does not go out in the middle of a long shift", () => {
  it("Lights up instantly and renews at each break while the shift works", () => {
    const clock = clockOfTeste();
    const sinalizar = vi.fn(() => Promise.resolve());
    keepTyping(sinalizar, logOfTeste(), clock.opts);


    expect(sinalizar).toHaveBeenCalledTimes(1);
    expect(clock.intervalo).toBe(TYPING_REFRESH_MS);


    for (let i = 0; i < 6; i++) clock.avancar(TYPING_REFRESH_MS);
    expect(sinalizar).toHaveBeenCalledTimes(7);
  });

  it("The renew is within the window where WhatsApp maintains the indicator", () => {

    expect(TYPING_REFRESH_MS).toBeLessThan(25_000);
  });

  it("after `parar`, it no longer signals — the message has already gone out", () => {
    const clock = clockOfTeste();
    const sinalizar = vi.fn(() => Promise.resolve());
    const stop = keepTyping(sinalizar, logOfTeste(), clock.opts);

    clock.avancar(TYPING_REFRESH_MS);
    stop();
    stop();
    clock.avancar(TYPING_REFRESH_MS);

    expect(sinalizar).toHaveBeenCalledTimes(2);
    expect(clock.cancelado).toBe(true);
  });

  it("stops alone on the ceiling: locked shift does not pretend that someone is writing", () => {
    const clock = clockOfTeste();
    const sinalizar = vi.fn(() => Promise.resolve());
    keepTyping(sinalizar, logOfTeste(), clock.opts);

    const ticks = Math.ceil(TYPING_CAP_MS / TYPING_REFRESH_MS) + 5;
    for (let i = 0; i < ticks; i++) clock.avancar(TYPING_REFRESH_MS);

    expect(clock.cancelado).toBe(true);

    expect(sinalizar).toHaveBeenCalledTimes(TYPING_CAP_MS / TYPING_REFRESH_MS);
  });

  it("channel refusing with each renewal becomes a warn, never loose rejection", async () => {
    const clock = clockOfTeste();
    const log = logOfTeste();
    keepTyping(() => Promise.reject(new Error("waha_500")), log, clock.opts);
    clock.avancar(TYPING_REFRESH_MS);
    clock.avancar(TYPING_REFRESH_MS);
    await new Promise((r) => setTimeout(r, 0));

    expect(log.linhas).toEqual([
      { nivel: "warn", msg: 'não consegui sinalizar "digitando" (segue o turno)' },
    ]);
  });
});
