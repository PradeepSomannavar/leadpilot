import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { registrarChamadaDeIa } from "@/lib/ai/usage/registrar-chamada";
import { logger } from "@/lib/logger";

const ORG = "11111111-1111-4111-8111-111111111111";

function recordingAdmin(response: { error: { message: string } | null } = { error: null }) {
  const rows: Array<{ tabela: string; row: Record<string, unknown> }> = [];
  const admin = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        rows.push({ tabela: table, row });
        return response;
      },
    }),
  };
  return { admin: admin as never, linhas: rows };
}

beforeEach(() => vi.clearAllMocks());

describe("registrarChamadaDeIa", () => {
  it("writes llm_calls using logInvocation columns", async () => {
    const { admin, linhas: rows } = recordingAdmin();
    await registrarChamadaDeIa(admin, {
      organization_id: ORG,
      agent_id: "",
      purpose: "visao_de_imagem",
      model: "openai/gpt-4o-mini",
      input_tokens: 120.4,
      output_tokens: 30,
      cost_cents: 0.25,
      latency_ms: 812.6,
    });
    expect(rows).toEqual([
      {
        tabela: "llm_calls",
        row: {
          organization_id: ORG,

          agent_id: null,
          contact_id: null,
          purpose: "visao_de_imagem",

          provider: "openai",
          model: "openai/gpt-4o-mini",
          input_tokens: 120,
          output_tokens: 30,
          cost_cents: 0.25,
          latency_ms: 813,
          status: "ok",
          error_code: null,
          error_message: null,
        },
      },
    ]);
  });

  it("a failure becomes error status with the engine canonical code", async () => {
    const { admin, linhas: rows } = recordingAdmin();
    await registrarChamadaDeIa(admin, {
      organization_id: ORG,
      purpose: "transcricao_de_audio",
      provider: "openai",
      model: "whisper-1",
      input_tokens: 0,
      output_tokens: 0,
      cost_cents: 0,
      latency_ms: 10,
      erro: { message: "Incorrect API key provided", status: 401 },
    });
    const row = rows[0]!.row;
    expect(row.status).toBe("erro");
    expect(row.error_message).toBe("Incorrect API key provided");
    expect(typeof row.error_code).toBe("string");
    expect(row.error_code).not.toBe("");
  });

  it("a database-rejected insert logs without throwing", async () => {
    const { admin } = recordingAdmin({ error: { message: "violates check" } });
    await expect(
      registrarChamadaDeIa(admin, {
        organization_id: ORG,
        purpose: "visao_de_imagem",
        model: "x",
        input_tokens: 0,
        output_tokens: 0,
        cost_cents: null,
        latency_ms: 0,
      }),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("a throwing admin does not propagate", async () => {
    const admin = {
      from: () => {
        throw new Error("sem banco");
      },
    } as never;
    await expect(
      registrarChamadaDeIa(admin, {
        organization_id: ORG,
        purpose: "visao_de_imagem",
        model: "x",
        input_tokens: 0,
        output_tokens: 0,
        cost_cents: null,
        latency_ms: 0,
      }),
    ).resolves.toBeUndefined();
  });
});
