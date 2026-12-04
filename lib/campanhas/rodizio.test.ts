import { describe, expect, it } from "vitest";

import { escolherNumero, poolDaCampanha, type NumeroDisponivel } from "./rodizio";

function number(over: Partial<NumeroDisponivel> & { sessionId: string }): NumeroDisponivel {
  return {
    folgaDoDia: "folgaDoDia" in over ? (over.folgaDoDia ?? null) : 100,
    podeAgora: over.podeAgora ?? true,
    ultimoEnvio: over.ultimoEnvio ?? null,
    sessionId: over.sessionId,
  };
}

describe("number rotation", () => {
  it("history beats spare capacity: contacts already talking to A receive from A", () => {


    const choice = escolherNumero(
      [number({ sessionId: "a", folgaDoDia: 10 }), number({ sessionId: "b", folgaDoDia: 300 })],
      "a",
    );
    expect(choice).toEqual({ sessionId: "a", motivo: "historico" });
  });

  it("history that CANNOT send now does not block the recipient: chooses a send-capable number", () => {
    const choice = escolherNumero(
      [number({ sessionId: "a", podeAgora: false }), number({ sessionId: "b" })],
      "a",
    );
    expect(choice).toEqual({ sessionId: "b", motivo: "folga" });
  });

  it("history outside the pool is ignored: campaign uses only declared numbers", () => {
    const choice = escolherNumero([number({ sessionId: "b" })], "z");
    expect(choice?.sessionId).toBe("b");
  });

  it("no history: greatest daily spare capacity wins", () => {
    const choice = escolherNumero(
      [
        number({ sessionId: "a", folgaDoDia: 5 }),
        number({ sessionId: "b", folgaDoDia: 80 }),
        number({ sessionId: "c", folgaDoDia: 40 }),
      ],
      null,
    );
    expect(choice).toEqual({ sessionId: "b", motivo: "folga" });
  });

  it("capacity tie: longest-idle number wins", () => {
    const now = Date.now();
    const choice = escolherNumero(
      [
        number({ sessionId: "a", folgaDoDia: 50, ultimoEnvio: new Date(now - 60_000) }),
        number({ sessionId: "b", folgaDoDia: 50, ultimoEnvio: new Date(now - 600_000) }),
      ],
      null,
    );
    expect(choice?.sessionId).toBe("b");
  });

  it("never-sent numbers win idle ties", () => {
    const choice = escolherNumero(
      [
        number({ sessionId: "a", folgaDoDia: 50, ultimoEnvio: new Date() }),
        number({ sessionId: "b", folgaDoDia: 50, ultimoEnvio: null }),
      ],
      null,
    );
    expect(choice?.sessionId).toBe("b");
  });

  it("unknown limit is NOT infinite: ranks behind declared spare capacity", () => {


    const choice = escolherNumero(
      [number({ sessionId: "sem-teto", folgaDoDia: null }), number({ sessionId: "com-teto", folgaDoDia: 3 })],
      null,
    );
    expect(choice?.sessionId).toBe("com-teto");
  });

  it("nobody can send now: null means wait, not failure", () => {
    const choice = escolherNumero(
      [number({ sessionId: "a", podeAgora: false }), number({ sessionId: "b", podeAgora: false })],
      "a",
    );
    expect(choice).toBeNull();
  });

  it("empty pool selects nobody", () => {
    expect(escolherNumero([], null)).toBeNull();
  });

  it("selection is stable: same input, same output", () => {
    const entry = [
      number({ sessionId: "b", folgaDoDia: 10 }),
      number({ sessionId: "a", folgaDoDia: 10 }),
    ];
    expect(escolherNumero(entry, null)?.sessionId).toBe("a");
    expect(escolherNumero([...entry].reverse(), null)?.sessionId).toBe("a");
  });

  it("pool is primary plus linked numbers without duplicates", () => {
    expect(poolDaCampanha("a", ["b", "a", "c"])).toEqual(["a", "b", "c"]);
    expect(poolDaCampanha("a", [])).toEqual(["a"]);
  });
});
