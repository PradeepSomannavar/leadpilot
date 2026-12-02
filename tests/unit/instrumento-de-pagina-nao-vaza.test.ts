import { describe, expect, it } from "vitest";

import type { Page } from "@playwright/test";

import { instalarInstrumento } from "../e2e/helpers/instrumento-da-pagina";

type Ouvinte = (arg: unknown) => void;


class SurfaceFalse {
  private readonly ouvintes = new Map<string, Set<Ouvinte>>();

  on(event: string, ouvinte: Ouvinte): this {
    if (!this.ouvintes.has(event)) this.ouvintes.set(event, new Set());
    this.ouvintes.get(event)!.add(ouvinte);
    return this;
  }

  removeListener(event: string, ouvinte: Ouvinte): this {
    this.ouvintes.get(event)?.delete(ouvinte);
    return this;
  }

  emitir(event: string, argument: unknown): void {
    for (const ouvinte of [...(this.ouvintes.get(event) ?? [])]) ouvinte(argument);
  }

  totalDeOuvintes(): number {
    let total = 0;
    for (const setValue of this.ouvintes.values()) total += setValue.size;
    return total;
  }

  comoPagina(): Page {
    return this as unknown as Page;
  }
}

describe("the page instrument (issue #1374)", () => {
  it("allocates one listener per event — two total, never stacks per call", () => {
    const surface = new SurfaceFalse();
    instalarInstrumento(surface.comoPagina());
    expect(surface.totalDeOuvintes()).toBe(2);



    instalarInstrumento(surface.comoPagina());
    expect(surface.totalDeOuvintes()).toBe(4);
  });

  it("collects pageerror and console with the content that the spec attaches", () => {
    const surface = new SurfaceFalse();
    const instrument = instalarInstrumento(surface.comoPagina());

    surface.emitir("pageerror", new Error("hydration failed"));
    surface.emitir("console", {
      type: () => "error",
      text: () => "Warning: text content did not match",
    });

    expect(instrument.erros).toEqual(["hydration failed"]);
    expect(instrument.console).toEqual(["error: Warning: text content did not match"]);
    instrument.encerrar();
  });

  it("terminate() releases BOTH listeners — no leakage between tests", () => {
    const surface = new SurfaceFalse();
    const instrument = instalarInstrumento(surface.comoPagina());
    instrument.encerrar();

    expect(
      surface.totalDeOuvintes(),
      "ouvinte sobrando depois do encerrar(): o próximo teste herdaria a escuta do anterior",
    ).toBe(0);



    surface.emitir("pageerror", new Error("tarde demais"));
    expect(instrument.erros).toEqual([]);
  });

  it("terminate() is idempotent — two-layer try/finally does not overflow", () => {
    const surface = new SurfaceFalse();
    const instrument = instalarInstrumento(surface.comoPagina());
    expect(() => {
      instrument.encerrar();
      instrument.encerrar();
    }).not.toThrow();
    expect(surface.totalDeOuvintes()).toBe(0);
  });

  it("surface without removeListener does not drop finally", () => {
    const withoutRemoval = {
      on: () => undefined,
    } as unknown as Page;
    const instrument = instalarInstrumento(withoutRemoval);
    expect(() => instrument.encerrar()).not.toThrow();
  });

  it("the message ceiling is real — furious console does not become infinite log", () => {
    const surface = new SurfaceFalse();
    const instrument = instalarInstrumento(surface.comoPagina());
    for (let i = 0; i < 120; i += 1) {
      surface.emitir("console", { type: () => "log", text: () => `msg ${i}` });
    }
    expect(instrument.console).toHaveLength(50);
    instrument.encerrar();
  });
});
