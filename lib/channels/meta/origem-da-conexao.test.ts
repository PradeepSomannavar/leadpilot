import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ORIGEM_DO_EMBEDDED_SIGNUP,
  ORIGEM_DO_TOKEN_MANUAL,
  lerOrigemDaConexao,
  origemGravada,
  patchDaOrigem,
  registrarOrigemDaConexao,
} from "@/lib/channels/meta/origem-da-conexao";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const ORG = "org-1";
const SESSION = "sessao-1";
const TOKEN_ENCRYPTED = "\\xdeadbeef-cifrado";

interface Call {
  tabela: string;
  op: "select" | "update";
  colunas: string;
  patch: Record<string, unknown> | null;
  filtros: Array<[string, unknown]>;
}

function adminFake(opts: { erro?: { code?: string; message?: string }; linha?: Record<string, unknown> | null } = {}) {
  const calls: Call[] = [];

  function constructor(table: string, op: "select" | "update", patch: Record<string, unknown> | null) {
    const call: Call = { tabela: table, op, colunas: "", patch, filtros: [] };
    calls.push(call);
    const result = () =>
      Promise.resolve(
        opts.erro
          ? { data: null, error: opts.erro }
          : { data: op === "select" ? (opts.linha ?? null) : null, error: null },
      );

    const inLocal = {
      select(columns?: string) {
        call.colunas = columns ?? "";
        return inLocal;
      },
      eq(column: string, value: unknown) {
        call.filtros.push([column, value]);
        return inLocal;
      },
      maybeSingle() {
        return result();
      },
      then<T>(ok: (v: unknown) => T, failure?: (e: unknown) => T) {
        return result().then(ok, failure);
      },
    };
    return inLocal;
  }

  const client = {
    from(tableLocal: string) {
      return {
        select: (columnsLocal?: string) => constructor(tableLocal, "select", null).select(columnsLocal),
        update: (patch: Record<string, unknown>) => constructor(tableLocal, "update", patch),
      };
    },
  };

  return { client: client as unknown as SupabaseClient, chamadas: calls };
}

beforeEach(() => vi.clearAllMocks());

describe("origemGravada — closed vocabulary", () => {
  it("Recognizes an Embedded Signup connection", () => {
    expect(origemGravada(ORIGEM_DO_EMBEDDED_SIGNUP)).toEqual({
      ok: true,
      origem: "embedded_signup",
      rotulo: "Meta Embedded Signup",
      inferida: false,
    });
  });

  it("Recognizes a connection created with a manually pasted token", () => {
    expect(origemGravada("token_manual")).toEqual({
      ok: true,
      origem: "token_manual",
      rotulo: "token pasted by hand",
      inferida: false,
    });
  });

  it("Rejects unknown vocabulary instead of labeling it manual", () => {
    for (const invalid of ["", "EMBEDDED_SIGNUP", "embedded", "manual", 42, {}, []]) {
      expect(origemGravada(invalid), String(invalid)).toEqual({
        ok: false,
        motivo: "origem_desconhecida",
      });
    }
  });

  it("A row predating the column is inferred manual and STATES the inference", () => {
    for (const missing of [null, undefined]) {
      expect(origemGravada(missing)).toEqual({
        ok: true,
        origem: "token_manual",
        rotulo: "token pasted by hand",
        inferida: true,
      });
    }
  });

  it("Does not echo rejected values — a token pasted as source never enters logs", () => {
    const secret = "EAAG-token-de-usuario-de-sistema";
    const read = origemGravada(secret);
    expect(read.ok).toBe(false);
    expect(JSON.stringify(read)).not.toContain(secret);
  });
});

describe("patchDaOrigem — what the next entry point may save", () => {
  it("Saves exactly the source column", () => {
    expect(patchDaOrigem(ORIGEM_DO_EMBEDDED_SIGNUP)).toEqual({
      ok: true,
      patch: { meta_connection_origin: "embedded_signup" },
    });
  });

  it("Rejects an invented source without repeating the input", () => {
    const secretLocal = "codigo-do-embedded-signup-AQ123";
    const patch = patchDaOrigem(secretLocal);
    expect(patch).toEqual({ ok: false, motivo: "origem_invalida" });
    expect(JSON.stringify(patch)).not.toContain(secretLocal);
  });
});

describe("registrarOrigemDaConexao — tolerant writes", () => {
  it("Writes with organization_id and id filters because service role bypasses RLS", async () => {
    const { client, chamadas: callsLocal } = adminFake();
    const outcome = await registrarOrigemDaConexao(client, {
      organizationId: ORG,
      channelSessionId: SESSION,
      origem: ORIGEM_DO_TOKEN_MANUAL,
    });

    expect(outcome).toEqual({ gravada: true });
    expect(callsLocal).toHaveLength(1);
    expect(callsLocal[0]!.tabela).toBe("channel_sessions");
    expect(callsLocal[0]!.op).toBe("update");
    expect(callsLocal[0]!.patch).toEqual({ meta_connection_origin: "token_manual" });
    expect(callsLocal[0]!.filtros).toEqual([
      ["organization_id", ORG],
      ["id", SESSION],
    ]);
  });

  it("A missing column (42703) does not break the saved connection", async () => {
    const { client } = adminFake({ erro: { code: "42703", message: "column does not exist" } });
    await expect(
      registrarOrigemDaConexao(client, {
        organizationId: ORG,
        channelSessionId: SESSION,
        origem: ORIGEM_DO_TOKEN_MANUAL,
      }),
    ).resolves.toEqual({ gravada: false, motivo: "coluna_ausente" });
  });

  it("Schema-cache rejection of a missing column (PGRST204) also preserves the saved connection", async () => {
    const { client } = adminFake({ erro: { code: "PGRST204", message: "Could not find the 'meta_connection_origin' column of 'channel_sessions' in the schema cache" } });
    await expect(
      registrarOrigemDaConexao(client, {
        organizationId: ORG,
        channelSessionId: SESSION,
        origem: ORIGEM_DO_TOKEN_MANUAL,
      }),
    ).resolves.toEqual({ gravada: false, motivo: "coluna_ausente" });
  });

  it("Another database failure becomes a reason, not an exception", async () => {
    const { client } = adminFake({ erro: { code: "42501", message: "permission denied" } });
    await expect(
      registrarOrigemDaConexao(client, {
        organizationId: ORG,
        channelSessionId: SESSION,
        origem: ORIGEM_DO_TOKEN_MANUAL,
      }),
    ).resolves.toEqual({ gravada: false, motivo: "falha" });
  });

  it("An invalid source never reaches the database", async () => {
    const { client, chamadas: callsLocal2 } = adminFake();
    const outcomeLocal = await registrarOrigemDaConexao(client, {
      organizationId: ORG,
      channelSessionId: SESSION,
      origem: "EAAG-token",
    });
    expect(outcomeLocal).toEqual({ gravada: false, motivo: "origem_invalida" });
    expect(callsLocal2).toHaveLength(0);
  });
});

describe("lerOrigemDaConexao — reading without leaking the row", () => {
  it("Reads Embedded Signup from the session", async () => {
    const { client, chamadas: callsLocal3 } = adminFake({
      linha: { meta_connection_origin: "embedded_signup", meta_token_encrypted: TOKEN_ENCRYPTED },
    });
    const readLocal = await lerOrigemDaConexao(client, { organizationId: ORG, channelSessionId: SESSION });

    expect(readLocal).toEqual({
      ok: true,
      origem: "embedded_signup",
      rotulo: "Meta Embedded Signup",
      inferida: false,
    });
    expect(Object.keys(readLocal).sort()).toEqual(["inferida", "ok", "origem", "rotulo"]);
    expect(JSON.stringify(readLocal)).not.toContain(TOKEN_ENCRYPTED);
    expect(callsLocal3[0]!.colunas).toBe("meta_connection_origin");
    expect(callsLocal3[0]!.filtros).toEqual([
      ["organization_id", ORG],
      ["id", SESSION],
    ]);
  });

  it("A pre-9328 session returns inferred manual", async () => {
    const { client } = adminFake({ linha: { meta_connection_origin: null } });
    await expect(
      lerOrigemDaConexao(client, { organizationId: ORG, channelSessionId: SESSION }),
    ).resolves.toEqual({
      ok: true,
      origem: "token_manual",
      rotulo: "token pasted by hand",
      inferida: true,
    });
  });

  it("A corrupted column value fails closed", async () => {
    const { client } = adminFake({ linha: { meta_connection_origin: "colado-no-sql" } });
    await expect(
      lerOrigemDaConexao(client, { organizationId: ORG, channelSessionId: SESSION }),
    ).resolves.toEqual({ ok: false, motivo: "origem_desconhecida" });
  });

  it("A missing column does not crash the channel screen", async () => {
    const { client } = adminFake({ erro: { code: "42703", message: "column does not exist" } });
    await expect(
      lerOrigemDaConexao(client, { organizationId: ORG, channelSessionId: SESSION }),
    ).resolves.toEqual({ ok: false, motivo: "coluna_ausente" });
  });
});
