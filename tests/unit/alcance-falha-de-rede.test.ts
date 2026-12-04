import { describe, expect, it } from "vitest";

import {
  alvoDe,
  classificarFalhaDeAlcance,
  explicarFalhaDeAlcance,
} from "@/lib/net/alcance";
import { wahaFriendlyError } from "@/lib/waha/client";


function fetchFailed(code: string): Error {
  const causa = Object.assign(new Error(`${code} the-host`), { code });
  return Object.assign(new TypeError("fetch failed"), { cause: causa });
}


function fetchFailedAgregado(...codes: string[]): Error {
  const agg = Object.assign(new AggregateError(codes.map((c) => Object.assign(new Error(c), { code: c }))), {
    code: undefined,
  });
  return Object.assign(new TypeError("fetch failed"), { cause: agg });
}

describe("classificarFalhaDeAlcance", () => {
  it("finds the code inside `cause` — reading just the error above would always return 'undetermined'", () => {


    const error = fetchFailed("ENOTFOUND");
    expect((error as { code?: string }).code).toBeUndefined();
    expect(error.message).toBe("fetch failed");

    expect(classificarFalhaDeAlcance(error)).toBe("endereco_nao_resolve");
  });

  it("comes down by AggregateError (host with multiple IPs)", () => {
    expect(classificarFalhaDeAlcance(fetchFailedAgregado("ECONNREFUSED", "ECONNREFUSED"))).toBe(
      "conexao_recusada",
    );
  });

  it("separates non-existent address from closed door — they are opposite actions", () => {
    const dns = classificarFalhaDeAlcance(fetchFailed("ENOTFOUND"));
    const port = classificarFalhaDeAlcance(fetchFailed("ECONNREFUSED"));
    expect(dns).toBe("endereco_nao_resolve");
    expect(port).toBe("conexao_recusada");
    expect(dns).not.toBe(port);
  });

  it("classifies host unreachable and timed out", () => {
    expect(classificarFalhaDeAlcance(fetchFailed("EHOSTUNREACH"))).toBe("host_inalcancavel");
    expect(classificarFalhaDeAlcance(fetchFailed("UND_ERR_CONNECT_TIMEOUT"))).toBe("tempo_esgotado");

    expect(classificarFalhaDeAlcance(new Error("timeout after 3000ms"))).toBe("tempo_esgotado");
  });

  it("accepts the already flattened message, for the points that missed the raw error", () => {
    expect(classificarFalhaDeAlcance("getaddrinfo ENOTFOUND waha")).toBe("endereco_nao_resolve");
  });

  it("what you don't know how to classify becomes 'indeterminate' - not a plausible cause", () => {
    expect(classificarFalhaDeAlcance(new Error("algo completamente diferente"))).toBe("indeterminada");
    expect(classificarFalhaDeAlcance(null)).toBe("indeterminada");
    expect(classificarFalhaDeAlcance(undefined)).toBe("indeterminada");
  });

  it("does not crash with cyclic `cause`", () => {
    const a = new Error("a") as Error & { cause?: unknown };
    const b = new Error("b") as Error & { cause?: unknown };
    a.cause = b;
    b.cause = a;
    expect(classificarFalhaDeAlcance(a)).toBe("indeterminada");
  });
});

describe("explicarFalhaDeAlcance", () => {
  it("each cause produces a distinct sentence—none collapses into its neighbor's", () => {
    const phrases = (
      [
        "endereco_nao_resolve",
        "conexao_recusada",
        "host_inalcancavel",
        "tempo_esgotado",
        "tls_recusado",
        "indeterminada",
      ] as const
    ).map((f) => explicarFalhaDeAlcance(f, "o WhatsApp (WAHA)"));
    expect(new Set(phrases).size).toBe(phrases.length);
  });

  it("non-existent address DOES NOT have the service checked — that was the defect", () => {
    const phrase = explicarFalhaDeAlcance("endereco_nao_resolve", "o WhatsApp (WAHA)");
    expect(phrase).toMatch(/Configuration/i);
    expect(phrase).not.toMatch(/container/i);
    expect(phrase).not.toMatch(/no ar/i);
  });
});

describe("wahaFriendlyError", () => {
  it("address that does not resolve and closed door stop giving the same answer", () => {
    const dns = wahaFriendlyError(fetchFailed("ENOTFOUND"));
    const port = wahaFriendlyError(fetchFailed("ECONNREFUSED"));
    expect(dns).not.toBe(port);

    expect(dns).not.toMatch(/container/i);
    expect(port).toMatch(/nothing is listening on that port\./i);
  });

  it("non-network error continues to reach the operator with the original text", () => {
    expect(wahaFriendlyError(new Error("waha_422: session already exists"))).toContain(
      "waha_422: session already exists",
    );
  });
});

describe("alvoDe", () => {
  it("shows protocol, host and port — and discards path and query", () => {
    expect(alvoDe("https://waha.exemplo.com.br:3000/api/sessions?token=segredo")).toBe(
      "https://waha.exemplo.com.br:3000",
    );
    expect(alvoDe("http://waha:3000")).toBe("http://waha:3000");
    expect(alvoDe("https://exemplo.com/x")).toBe("https://exemplo.com");
  });

  it("invalid address does not explode the health check", () => {
    expect(alvoDe("nao-e-uma-url")).toBe("(invalid address)");
  });
});
