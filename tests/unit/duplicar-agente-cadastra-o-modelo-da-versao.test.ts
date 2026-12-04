import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/pontos/provedores-oferecidos", () => ({
  MENSAGEM_PROVEDOR_DESLIGADO: "provedor desligado",
  provedorDesligadoNaInstalacao: async () => false,
}));

import { duplicateAgentWithVersion, modeloDoCadastroDaCopia } from "@/lib/ai/agents/duplicate";
import { modeloEmVigor } from "@/app/app/ai/agents/_components/AgentCard";
import type { AgentRow } from "@/hooks/ai/useAgent";

const origin = { model: "anthropic/claude-sonnet-4-6" };

describe("duplicate agent — the copy record says the model of the copied version", () => {
  it("uses the version provider/model, not the old origin registration", () => {
    expect(modeloDoCadastroDaCopia(origin, { provider: "openai", model: "gpt-5.1" })).toBe(
      "openai/gpt-5.1",
    );
  });

  it("the copy card (no published version) announces the version model", () => {
    const model = modeloDoCadastroDaCopia(origin, { provider: "openai", model: "gpt-5.1" });
    const copy = { model, versao_publicada: null } as unknown as AgentRow;
    expect(modeloEmVigor(copy)).toBe("openai · gpt-5.1");
  });

  it("without version (or version without provider/model) maintains the origin registration", () => {
    expect(modeloDoCadastroDaCopia(origin, null)).toBe(origin.model);
    expect(modeloDoCadastroDaCopia(origin, { provider: "openai", model: "" })).toBe(origin.model);
    expect(modeloDoCadastroDaCopia(origin, { provider: null, model: "gpt-5.1" })).toBe(origin.model);
  });
});

function databaseOfLie(origin: { agente: Record<string, unknown>; versao: Record<string, unknown> }) {
  const inserted: Record<string, Record<string, unknown>[]> = {};
  const from = (table: string) => {
    let modo: "ler" | "inserir" = "ler";
    let columns = "";
    let row: Record<string, unknown> = {};
    const q = {
      select: (c?: string) => {
        if (modo === "ler") columns = c ?? "";
        return q;
      },
      eq: () => q,
      order: () => q,
      limit: () => q,
      update: () => q,
      insert: (l: Record<string, unknown>) => {
        modo = "inserir";
        row = { id: `${table}-novo`, ...l };
        (inserted[table] ??= []).push(l);
        return q;
      },
      maybeSingle: async () => ({
        data: table === "ai_agents" ? origin.agente : origin.versao,
        error: null,
      }),
      single: async () => ({ data: row, error: null }),

      then: (ok: (v: unknown) => unknown) =>
        ok({ data: modo === "ler" && columns === "name" ? [{ name: origin.agente.name }] : null, error: null }),
    };
    return q;
  };
  return { admin: { from } as unknown as SupabaseClient, inseridos: inserted };
}

describe("duplicate agent — RECORDING uses the version template", () => {
  it("the line inserted in ai_agents takes provider/model from the copied version", async () => {
    const { admin, inseridos: inserted } = databaseOfLie({
      agente: { id: "a1", name: "Sales", kind: "mcp_agent", model: "anthropic/claude-sonnet-4-6" },
      versao: { id: "v1", provider: "openai", model: "gpt-5.1", status: "draft" },
    });

    const r = await duplicateAgentWithVersion(admin, {
      orgId: "org-1",
      agentId: "a1",
      actorUserId: "u1",
      requireVersion: true,
    });

    expect(r.ok).toBe(true);
    expect(inserted.ai_agents?.[0]?.name).toBe("Sales (copy)");
    expect(inserted.ai_agents?.[0]?.model).toBe("openai/gpt-5.1");
    expect(inserted.ai_agent_versions?.[0]?.model).toBe("gpt-5.1");
  });
});
