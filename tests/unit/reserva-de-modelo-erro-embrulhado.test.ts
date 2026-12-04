import { describe, expect, it } from "vitest";
import { APICallError, RetryError } from "ai";

import { normalizeError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { decidirQuedaDoModeloDeReserva } from "@/lib/ai/pontos/reserva-da-assinatura";

const RESERVE = { provider: "deepseek", model: "deepseek-chat" };

function failureDoProvider(statusCode: number, message: string): APICallError {
  return new APICallError({
    message,
    url: "https://provedor.invalid/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    isRetryable: true,
  });
}


function embrulhada(statusCode: number, message: string): RetryError {
  const tentativas = [1, 2, 3].map(() => failureDoProvider(statusCode, message));
  return new RetryError({
    message: `Failed after 3 attempts. Last error: ${message}`,
    reason: "maxRetriesExceeded",
    errors: tentativas,
  });
}

describe("normalizeError reads status from within RetryError", () => {
  it("429 wrapped: 429 status and limit_or_balance", () => {
    const n = normalizeError(embrulhada(429, "Rate limit exceeded"));
    expect(n.http_status).toBe(429);
    expect(n.error_code).toBe("limite_ou_saldo");
  });

  it("503 wrapped: status 503 and provider_unavailable, not unknown_error", () => {
    const n = normalizeError(embrulhada(503, "Service Unavailable"));
    expect(n.http_status).toBe(503);
    expect(n.error_code).toBe("provedor_indisponivel");
  });

  it("control: raw APICallError continues to be read as before", () => {
    expect(normalizeError(failureDoProvider(429, "Rate limit exceeded")).http_status).toBe(429);
  });

  it("control: error with no status anywhere remains null", () => {
    expect(normalizeError(new Error("algo quebrou")).http_status).toBeNull();
  });
});

describe("the reservation takes over with the error wrapped", () => {
  it.each([
    [429, "Rate limit exceeded", "cota"],
    [503, "Service Unavailable", "falha_do_provedor"],
  ] as const)("%i wrapped ⇒ drops to reserve (%s)", (statusCode, message, reason) => {
    const { http_status: status, error_message: detail } = normalizeError(embrulhada(statusCode, message));
    const decision = decidirQuedaDoModeloDeReserva({ reserva: RESERVE, status, detalhe: detail, jaCaiuParaAReserva: false });
    expect(decision).not.toBeNull();
    expect(decision?.motivo).toBe(reason);
  });

  it("400 wrapped (malformed order) does not fall", () => {
    const { http_status: status, error_message: detail } = normalizeError(embrulhada(400, "Bad Request"));
    expect(decidirQuedaDoModeloDeReserva({ reserva: RESERVE, status, detalhe: detail, jaCaiuParaAReserva: false })).toBeNull();
  });
});
