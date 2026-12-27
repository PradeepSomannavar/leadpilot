import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";

import { ApiTokenError, McpAuthError, resolveApiToken, validateBearerToken } from "./auth";

const TOKEN_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const ORG_ID = "bbbbbbbb-2222-4222-8222-222222222222";
const CREATOR_ID = "cccccccc-3333-4333-8333-333333333333";

const PLAINTEXT = "dsk_abcd_segredoquenaovaipralugarnenhum";
/** O que a coluna `token_hash` (bytea) guarda: `\x` + sha256 hex do plaintext. */
const HASH_EXPECTED = `\\x${createHash("sha256").update(PLAINTEXT).digest("hex")}`;

const IN_FUTURE = new Date(Date.now() + 3_600_000).toISOString();
const IN_PAST = "2020-01-01T00:00:00.000Z";

interface RowOfToken {
  id: string;
  organization_id: string;
  scopes: unknown;
  revoked_at: string | null;
  expires_at: string | null;
  created_by: string;
  organizations: { status: string };
}

function rowLive(patch: Partial<RowOfToken> = {}): RowOfToken {
  return {
    id: TOKEN_ID,
    organization_id: ORG_ID,
    scopes: ["mcp:read", "mcp:write"],
    revoked_at: null,
    expires_at: null,
    created_by: CREATOR_ID,
    organizations: { status: "active" },
    ...patch,
  };
}

interface Registration {

  colunas: string[];
  filtros: Array<[string, unknown]>;
  updates: Array<Record<string, unknown>>;

  filtrosDeUpdate: Array<[string, unknown]>;
  idsAtualizados: unknown[];
}

type Response = { data: RowOfToken | null; error: { message: string } | null };

function adminOfTokens(response: Response, reg: Registration) {
  return {
    from: (table: string) => {
      if (table !== "api_tokens") throw new Error(`tabela inesperada: ${table}`);
      return {
        select: (columns: string) => {
          reg.colunas.push(columns);
          const c: Record<string, unknown> = {};
          c.eq = (column: string, value: unknown) => {
            reg.filtros.push([column, value]);
            return c;
          };
          c.maybeSingle = async () => response;
          return c;
        },
        update: (values: Record<string, unknown>) => {
          reg.updates.push(values);
          const c: Record<string, unknown> = {};
          c.eq = (column: string, value: unknown) => {
            reg.filtrosDeUpdate.push([column, value]);
            if (column === "id") reg.idsAtualizados.push(value);
            return c;
          };
          c.then = (resolve: (v: unknown) => unknown) => resolve({ error: null });
          return c;
        },
      };
    },
  };
}

function arm(response: Response): Registration {
  const reg: Registration = { colunas: [], filtros: [], updates: [], filtrosDeUpdate: [], idsAtualizados: [] };
  vi.mocked(createAdminClient).mockReturnValue(adminOfTokens(response, reg) as never);
  return reg;
}

const found = (row: RowOfToken): Response => ({ data: row, error: null });
const notFound: Response = { data: null, error: null };
const failed: Response = { data: null, error: { message: "connection reset" } };

/** O `reason` de `ApiTokenError`, ou explode dizendo que não houve recusa. */
async function reasonOf(plaintext: string): Promise<ApiTokenError["reason"]> {
  try {
    await resolveApiToken(plaintext);
  } catch (err) {
    if (err instanceof ApiTokenError) return err.reason;
    throw err;
  }
  throw new Error("resolveApiToken devolveu um token onde a recusa era esperada");
}


async function refusalMcp(authHeader: string | null) {
  try {
    await validateBearerToken(authHeader);
  } catch (err) {
    if (err instanceof McpAuthError) {
      return { mcpCode: err.mcpCode, httpStatus: err.httpStatus, message: err.message };
    }
    throw err;
  }
  throw new Error("validateBearerToken autenticou onde a recusa era esperada");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveApiToken — the cinco reasons of rejection", () => {
  it("token that nãthe começthe with `dsk_` é `malformed`, and the database nem é open", async () => {
    arm(found(rowLive()));

    expect(await reasonOf("Bearer-sem-prefixo")).toBe("malformed");
    expect(
      createAdminClient,
      "um plaintext de formato errado chegou a abrir conexão e consultar `api_tokens` — o curto-circuito de formato deixou de existir",
    ).not.toHaveBeenCalled();
  });

  it("hash that nãthe casa with row none é `not_found`", async () => {
    arm(notFound);
    expect(await reasonOf(PLAINTEXT)).toBe("not_found");
  });

  it("token with `revoked_at` é `revoked`", async () => {
    arm(found(rowLive({ revoked_at: "2026-09-01T10:00:00.000Z" })));
    expect(await reasonOf(PLAINTEXT)).toBe("revoked");
  });

  it("token with `expires_at` in the passado é `expired`", async () => {
    arm(found(rowLive({ expires_at: IN_PAST })));
    expect(await reasonOf(PLAINTEXT)).toBe("expired");
  });

  it("token live of organizaçãthe suspended é `org_suspended` and nãthe registra uso", async () => {
    const reg = arm(found(rowLive({ organizations: { status: "suspended" } })));
    expect(await reasonOf(PLAINTEXT)).toBe("org_suspended");
    expect(reg.updates).toEqual([]);
    expect(reg.colunas.join(",")).toContain("organizations!inner(status)");
  });

  it("error of the database é `lookup_failed` — failure of infra NÃthe é token inválido", async () => {
    arm(failed);

    // um banco fora do ar passa a ser reportado ao cliente como token ruim.
    expect(await reasonOf(PLAINTEXT)).toBe("lookup_failed");
  });
});

describe("resolveApiToken — the caminho feliz (par of vacuidade of the cases acima)", () => {
  it("token live resolve, with id, org, scopes and quem provisionou", async () => {
    arm(found(rowLive()));

    const r = await resolveApiToken(PLAINTEXT);

    expect(
      r,
      "nem o token vivo resolve: a sonda recusa tudo, e os cinco casos acima estão verdes pelo motivo errado",
    ).toEqual({
      id: TOKEN_ID,
      organizationId: ORG_ID,
      scopes: ["mcp:read", "mcp:write"],
      createdBy: CREATOR_ID,
    });
  });

  it("`expires_at` in the futuro nãthe expira — senãthe `expired` passaria by acidente", async () => {
    arm(found(rowLive({ expires_at: IN_FUTURE })));
    await expect(resolveApiToken(PLAINTEXT)).resolves.toMatchObject({ id: TOKEN_ID });
  });

  it("busca by the HASH, NEVER by the plaintext, and pede `created_by`", async () => {
    const reg = arm(found(rowLive()));

    await resolveApiToken(PLAINTEXT);

    expect(reg.filtros).toEqual([["token_hash", HASH_EXPECTED]]);


    expect(
      JSON.stringify(reg.filtros),
      "o plaintext do token apareceu no filtro da consulta — o segredo passou a viajar para o banco em claro",
    ).not.toContain(PLAINTEXT);
    expect(
      reg.colunas.join(","),
      "`created_by` saiu do select: quem consome o núcleo perde o dado de quem provisionou o token",
    ).toContain("created_by");
  });

  it("registra `last_used_at` of the token that passou", async () => {
    const reg = arm(found(rowLive()));

    await resolveApiToken(PLAINTEXT);

    expect(reg.updates).toHaveLength(1);
    expect(Object.keys(reg.updates[0]!)).toEqual(["last_used_at"]);
    expect(reg.idsAtualizados, "o update de uso não foi filtrado pelo id do token").toEqual([
      TOKEN_ID,
    ]);
    expect(
      reg.filtrosDeUpdate,
      "o update de uso não foi amarrado à organização do token (R3: cadeia por chave carrega o tenant)",
    ).toEqual([
      ["organization_id", ORG_ID],
      ["id", TOKEN_ID],
    ]);
  });

  it("token REVOGADO nãthe registra uso — the validaçãthe vem before of the efeito", async () => {
    const reg = arm(found(rowLive({ revoked_at: "2026-09-01T10:00:00.000Z" })));

    await reasonOf(PLAINTEXT);

    expect(
      reg.updates,
      "um token recusado atualizou `last_used_at`: o efeito colateral subiu para antes das validações",
    ).toEqual([]);
  });
});

const TABLE_OF_TRANSLATION: Array<{
  caso: string;
  header: string | null;
  resposta: Response;
  mcpCode: number;
  httpStatus: number;
  message: string;
}> = [
  {
    caso: "sem header Authorization",
    header: null,
    resposta: found(rowLive()),
    mcpCode: -32001,
    httpStatus: 401,
    message: "Missing or malformed Authorization header.",
  },
  {
    caso: "header sem `Bearer`",
    header: "Token dsk_qualquer",
    resposta: found(rowLive()),
    mcpCode: -32001,
    httpStatus: 401,
    message: "Missing or malformed Authorization header.",
  },
  {
    caso: "bearer sem prefixo `dsk_` (malformed)",
    header: "Bearer chave_de_outro_produto",
    resposta: found(rowLive()),
    mcpCode: -32001,
    httpStatus: 401,
    message: "Invalid token format.",
  },
  {
    caso: "hash sem linha (not_found)",
    header: `Bearer ${PLAINTEXT}`,
    resposta: notFound,
    mcpCode: -32001,
    httpStatus: 401,
    message: "Token not recognized.",
  },
  {
    caso: "token revogado (revoked)",
    header: `Bearer ${PLAINTEXT}`,
    resposta: found(rowLive({ revoked_at: "2026-09-01T10:00:00.000Z" })),
    mcpCode: -32001,
    httpStatus: 401,
    message: "Token revoked.",
  },
  {
    caso: "token expirado (expired)",
    header: `Bearer ${PLAINTEXT}`,
    resposta: found(rowLive({ expires_at: IN_PAST })),
    mcpCode: -32001,
    httpStatus: 401,
    message: "Token expired.",
  },
  {
    caso: "token vivo de organização suspensa (org_suspended)",
    header: `Bearer ${PLAINTEXT}`,
    resposta: found(rowLive({ organizations: { status: "suspended" } })),
    mcpCode: -32002,
    httpStatus: 403,
    message: "Organization suspended.",
  },
  {
    caso: "banco falhou (lookup_failed) — o ÚNICO 500 da tabela",
    header: `Bearer ${PLAINTEXT}`,
    resposta: failed,
    mcpCode: -32603,
    httpStatus: 500,
    message: "Token lookup failed: connection reset",
  },
];

describe("validateBearerToken — the traduçãthe for MCP nãthe mudou", () => {
  for (const row of TABLE_OF_TRANSLATION) {
    it(`${row.caso} → ${row.mcpCode} / HTTP ${row.httpStatus}`, async () => {
      arm(row.resposta);

      expect(await refusalMcp(row.header)).toEqual({
        mcpCode: row.mcpCode,
        httpStatus: row.httpStatus,
        message: row.message,
      });
    });
  }

  it("the token válido continues devolvendo the same `McpAuthResult`", async () => {
    arm(found(rowLive()));

    const r = await validateBearerToken(`Bearer ${PLAINTEXT}`);

    expect(r).toEqual({
      organizationId: ORG_ID,
      role: "agent",
      // `api_token`, NUNCA `user` — ver `lib/mcp/auth-actor.test.ts`, que é o

      actor: { type: "api_token", id: TOKEN_ID, role: "agent" },
      apiTokenId: TOKEN_ID,
      scopes: ["mcp:read", "mcp:write"],
    });
  });

  it("`role:` and `actor:ai_agent` nos scopes continuam chegando to the ator", async () => {
    arm(found(rowLive({ scopes: ["mcp:write", "role:manager", "actor:ai_agent"] })));

    const r = await validateBearerToken(`Bearer ${PLAINTEXT}`);

    expect(r.role).toBe("manager");
    expect(r.actor).toEqual({
      type: "ai_agent",
      id: TOKEN_ID,
      role: "manager",
      api_token_id: TOKEN_ID,
    });
  });

  it("scopes with lixo continuam filtrados the strings", async () => {
    arm(found(rowLive({ scopes: ["mcp:read", 42, null, { a: 1 }] })));
    await expect(validateBearerToken(`Bearer ${PLAINTEXT}`)).resolves.toMatchObject({
      scopes: ["mcp:read"],
    });
  });

  // Decisão do dono (30/09): a ferramenta de privacidade atende empresa suspensa.

  it("with `permiteOrgSuspensa`, token of org suspended autentica marcado `orgSuspensa`", async () => {
    arm(found(rowLive({ organizations: { status: "suspended" } })));
    const r = await validateBearerToken(`Bearer ${PLAINTEXT}`, { permiteOrgSuspensa: true });
    expect(r).toMatchObject({ organizationId: ORG_ID, orgSuspensa: true });
  });

  it("with `permiteOrgSuspensa`, org that opera nãthe ganha the marca", async () => {
    arm(found(rowLive()));
    const r = await validateBearerToken(`Bearer ${PLAINTEXT}`, { permiteOrgSuspensa: true });
    expect(r).not.toHaveProperty("orgSuspensa");
  });

  it("error that NÃthe é `ApiTokenError` sobe inteiro, without virar rejection of auth", async () => {
    vi.mocked(createAdminClient).mockImplementation(() => {
      throw new TypeError("SUPABASE_SERVICE_ROLE_KEY ausente");
    });

    const error = await validateBearerToken(`Bearer ${PLAINTEXT}`).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TypeError);
    expect(
      error,
      "um erro de infraestrutura foi convertido em recusa de autenticação — o 500 desapareceu e virou 401",
    ).not.toBeInstanceOf(McpAuthError);
  });
});
