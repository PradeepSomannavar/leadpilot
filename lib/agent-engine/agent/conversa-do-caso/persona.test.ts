import { describe, expect, it, vi } from "vitest";

import type { PublishedAgentConfig } from "../agent-config";
import { resolvePersona, type CaseAgentFacts, type PersonaReader } from "./persona";

const AGENT = { agentName: "Clara", agentId: "a-1" } as unknown as PublishedAgentConfig;

function reader(
  facts: CaseAgentFacts | null,
  published: PublishedAgentConfig | null = AGENT,
): PersonaReader & { carregarPublicado: ReturnType<typeof vi.fn> } {
  return {
    fatosDoAgente: vi.fn().mockResolvedValue(facts),
    carregarPublicado: vi.fn().mockResolvedValue(published),
  };
}

const IN_LIVE: CaseAgentFacts = {
  archived_at: null,
  paused_at: null,
  published_version_id: "v-1",
};

describe("resolverPersona — who answers about the case", () => {
  it("live agent → the CASE persona answers", () => {


    return expect(resolvePersona(reader(IN_LIVE), "a-1")).resolves.toEqual({
      fonte: "agente_do_caso",
      agente: AGENT,
      nome: "Clara",
    });
  });

  it("null `agent_id` → `sem_agente`, without querying the database", async () => {

    // `on delete set null`.
    const l = reader(IN_LIVE);
    await expect(resolvePersona(l, null)).resolves.toEqual({
      fonte: "padrao_da_organizacao",
      motivo: "sem_agente",
    });
    expect(l.carregarPublicado).not.toHaveBeenCalled();
  });

  it("missing agent row → `sem_agente`, not `despublicado`", () => {


    return expect(resolvePersona(reader(null), "a-1")).resolves.toEqual({
      fonte: "padrao_da_organizacao",
      motivo: "sem_agente",
    });
  });

  it("archived → `arquivado`", () => {
    return expect(
      resolvePersona(reader({ ...IN_LIVE, archived_at: "2026-01-01T00:00:00Z" }), "a-1"),
    ).resolves.toEqual({ fonte: "padrao_da_organizacao", motivo: "arquivado" });
  });

  it("PAUSED → `pausado`, without calling `loadPublishedAgentConfigById`", async () => {
    const l = reader({ ...IN_LIVE, paused_at: "2026-02-02T00:00:00Z" });
    await expect(resolvePersona(l, "a-1")).resolves.toEqual({
      fonte: "padrao_da_organizacao",
      motivo: "pausado",
    });
    expect(l.carregarPublicado).not.toHaveBeenCalled();
  });

  it("no published version → `despublicado`, NOT `pausado`", async () => {
    const l = reader({ ...IN_LIVE, published_version_id: null });
    await expect(resolvePersona(l, "a-1")).resolves.toEqual({
      fonte: "padrao_da_organizacao",
      motivo: "despublicado",
    });
    expect(l.carregarPublicado).not.toHaveBeenCalled();
  });

  it("live agent whose version disappears between reads → `despublicado`", () => {


    return expect(resolvePersona(reader(IN_LIVE, null), "a-1")).resolves.toEqual({
      fonte: "padrao_da_organizacao",
      motivo: "despublicado",
    });
  });
});
