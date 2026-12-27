import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

import type * as AuthModulo from "./auth";

let auth: typeof AuthModulo;

beforeEach(async () => {

  vi.resetModules();
  vi.clearAllMocks();
  auth = await import("./auth");
});


function callingOf(ip: string): void {
  vi.mocked(headers).mockResolvedValue({ get: () => ip } as never);
}

function databaseFake(result: { data: unknown; error: { message: string } | null }): void {
  const chain = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => unknown) => resolve(result);
        }
        return () => chain;
      },
    },
  ) as never;
  vi.mocked(createAdminClient).mockReturnValue({ from: () => chain } as never);
}

/** Linha de `api_tokens` como o lookup devolve (schema real, token morto ou vivo). */
function rowOfToken(extra: { revoked_at?: string | null; expires_at?: string | null; organizations?: { status: string } } = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "22222222-2222-4222-8222-222222222222",
    scopes: ["mcp:read"],
    revoked_at: null,
    expires_at: null,
    created_by: "33333333-3333-4333-8333-333333333333",
    organizations: { status: "active" },
    ...extra,
  };
}

const WITHOUT_TOKEN = { data: null, error: null };


type Attempt =
  | { tipo: "ok" }
  | { tipo: "falha"; mcpCode: number; httpStatus: number; message: string };

async function attemptOperation(token: string | null, ip = "10.0.0.1"): Promise<Attempt> {
  callingOf(ip);
  try {
    await auth.validateBearerToken(token === null ? null : `Bearer ${token}`);
    return { tipo: "ok" };
  } catch (err) {
    const e = err as { mcpCode?: number; httpStatus?: number; message?: string };
    return {
      tipo: "falha",
      mcpCode: e.mcpCode ?? NaN,
      httpStatus: e.httpStatus ?? NaN,
      message: e.message ?? "",
    };
  }
}

describe("validateBearerToken: teto of falhas (issue #1447)", () => {
  it("chute repetido: 5 recusas of 401 and the 6ª já é 429/-32004", async () => {
    databaseFake(WITHOUT_TOKEN);

    const attempts: Attempt[] = [];
    for (let i = 0; i < 7; i++) {
      attempts.push(await attemptOperation("dsk_chute_de_valor_fixo"));
    }

    for (const refusal of attempts.slice(0, 5)) {
      expect(refusal).toMatchObject({ tipo: "falha", mcpCode: -32001, httpStatus: 401 });
    }
    expect(attempts[5]).toMatchObject({ tipo: "falha", mcpCode: -32004, httpStatus: 429 });

    expect(attempts[6]).toMatchObject({ tipo: "falha", mcpCode: -32004, httpStatus: 429 });
  });

  it("30 chutes DIFERENTES of the same IP caem by the balde by origem", async () => {
    databaseFake(WITHOUT_TOKEN);

    const attempts: Attempt[] = [];
    for (let i = 0; i < 32; i++) {
      attempts.push(await attemptOperation(`dsk_chute_${i}`));
    }

    expect(attempts[28]).toMatchObject({ tipo: "falha", mcpCode: -32001, httpStatus: 401 });
    expect(attempts[30]).toMatchObject({ tipo: "falha", mcpCode: -32004, httpStatus: 429 });
  });

  it("trocar of IP the each palpite nãthe salva quem repete the same valor", async () => {
    databaseFake(WITHOUT_TOKEN);

    const attempts: Attempt[] = [];
    for (let i = 0; i < 6; i++) {

      attempts.push(await attemptOperation("dsk_mesmo_valor_em_ips_diferentes", `10.7.7.${i}`));
    }

    expect(attempts[4]).toMatchObject({ tipo: "falha", mcpCode: -32001, httpStatus: 401 });
    expect(attempts[5]).toMatchObject({ tipo: "falha", mcpCode: -32004, httpStatus: 429 });
  });

  it("token válido in uso nãthe paga imposto: 40 chamadas seguidas, none barrada", async () => {
    databaseFake({ data: rowOfToken(), error: null });

    for (let i = 0; i < 40; i++) {
      expect(await attemptOperation("dsk_token_valido", "10.5.5.5")).toEqual({ tipo: "ok" });
    }
  });

  it("buraco of database (lookup_failed) nãthe tranca cliente: 40 falhas of 500 and zero 429", async () => {
    databaseFake({ data: null, error: { message: "conexão recusada pelo pool" } });

    for (let i = 0; i < 40; i++) {
      expect(await attemptOperation("dsk_token_valido", "10.6.6.6")).toMatchObject({
        tipo: "falha",
        mcpCode: -32603,
        httpStatus: 500,
      });
    }
  });

  it("token expirado debita só the balde of the valor: the 6ª repetiçãthe é 429, same trocando of IP", async () => {
    databaseFake({ data: rowOfToken({ expires_at: "2020-01-01T00:00:00.000Z" }), error: null });

    const attempts: Attempt[] = [];
    for (let i = 0; i < 6; i++) {
      attempts.push(await attemptOperation("dsk_token_expirado", `10.8.8.${i}`));
    }

    expect(attempts[0]).toMatchObject({ tipo: "falha", mcpCode: -32001, httpStatus: 401 });
    expect(attempts[4]).toMatchObject({ tipo: "falha", mcpCode: -32001, httpStatus: 401 });
    expect(attempts[5]).toMatchObject({ tipo: "falha", mcpCode: -32004, httpStatus: 429 });
  });

  it("token válido of org suspended nãthe paga imposto: 40 chamadas, all 403, none 429", async () => {
    databaseFake({ data: rowOfToken({ organizations: { status: "suspended" } }), error: null });
    for (let i = 0; i < 40; i++) {
      expect(await attemptOperation("dsk_token_de_org_suspensa", "10.9.9.9")).toMatchObject({ tipo: "falha", mcpCode: -32002, httpStatus: 403 });
    }
  });
});
