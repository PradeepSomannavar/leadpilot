// @vitest-environment node
import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.exemplo",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-de-teste",
  },
}));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function passByProxy(path: string, headers?: Record<string, string>) {
  const { proxy } = await import("@/proxy");
  const { NextRequest } = await import("next/server");
  const answer = await proxy(new NextRequest(`https://crm.exemplo${path}`, { headers: headers }));
  return {

    idNaRequisicao: answer.headers.get("x-middleware-request-x-request-id"),
    idNaResposta: answer.headers.get("x-request-id"),
  };
}


async function routeThatFailure(idProxyInAnswer: string | null, idOfRoute: string) {
  const { fail } = await import("@/lib/api/wrappers");
  const rows: string[] = [];
  vi.spyOn(console, "error").mockImplementation((row: unknown) => {
    rows.push(String(row));
  });
  const answer = fail("internal_error", "falhou", 500, { requestId: idOfRoute });
  const idsInLog = rows.map((l) => (JSON.parse(l) as { requestId?: string }).requestId);

  const end = idProxyInAnswer ?? answer.headers.get("X-Request-Id");
  return { final: end, idsNoLog: idsInLog };
}

afterEach(() => vi.restoreAllMocks());

describe("the X-Request-Id that the screen sees is what is in the log (#3971)", () => {
  it("route that generates its own id: the final response carries the id that fail() logged", async () => {
    const { idNaResposta: idInAnswer } = await passByProxy("/api/v1/health", { "x-request-id": randomUUID() });
    const { final: end, idsNoLog: idsInLog } = await routeThatFailure(idInAnswer, randomUUID());
    expect(idsInLog).toHaveLength(1);
    expect(end).toBe(idsInLog[0]);
  });

  it("route that reads the request id: receives that from the proxy, and the final response is it", async () => {
    const { idNaRequisicao: idInRequest, idNaResposta: idInAnswer } = await passByProxy("/api/v1/health");
    expect(idInRequest).toMatch(UUID);
    const { final: end, idsNoLog: idsInLog } = await routeThatFailure(idInAnswer, idInRequest!);
    expect(end).toBe(idInRequest);
    expect(idsInLog).toEqual([idInRequest]);
  });

  it("Outside /api/ the response still takes the X-Request-Id, the same as the request", async () => {
    const { idNaRequisicao: idInRequest, idNaResposta: idInAnswer } = await passByProxy("/login");
    expect(idInAnswer).toMatch(UUID);
    expect(idInAnswer).toBe(idInRequest);
  });

  it("accepts the UUID that the browser sent and changes what is not a UUID", async () => {
    const doBrowser = randomUUID();
    expect((await passByProxy("/login", { "x-request-id": doBrowser })).idNaRequisicao).toBe(doBrowser);
    const forged = (await passByProxy("/login", { "x-request-id": "nao-e-uuid" })).idNaRequisicao;
    expect(forged).toMatch(UUID);
  });
});
