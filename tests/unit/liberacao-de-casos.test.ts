import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const errorOfLog = vi.fn();
vi.mock("@/lib/logger", () => ({ logger: { error: (...args: unknown[]) => errorOfLog(...args) } }));

import {
  avisoDeVazioDeCasos,
  lerLiberacaoDeCasos,
  LIBERACAO_INDEFINIDA,
} from "@/lib/ai/cases/liberacao-de-casos";

function customerFalse(tables: Record<string, { data: unknown; error: { message: string } | null }>) {
  return {
    from(table: string) {
      let answer = tables[table] ?? { data: [], error: null };
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: (column: string, value: unknown) => {
          if (Array.isArray(answer.data)) {
            answer = {
              ...answer,
              data: answer.data.filter((row) => (row as Record<string, unknown>)[column] === value),
            };
          }
          return chain;
        },
        then: (resolve: (value: unknown) => void) => resolve(answer),
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

function agent(id: string, published: string | null = null, archived = false) {
  return { id, published_version_id: published, archived_at: archived ? "2026-01-01T00:00:00Z" : null };
}

function version(id: string, agentId: string, status: string, enabled: boolean) {
  return { id, agent_id: agentId, status, cases_enabled: enabled };
}

const ADMIN = { podeVerAgente: true, podeEditar: true };
const MANAGER = { podeVerAgente: true, podeEditar: false };
const ATTENDANT = { podeVerAgente: false, podeEditar: false };

describe("readLiberacaoDeCasos — who can open a case in this organization", () => {
  it("a published agent with the key turned on is enough: the queue can receive if", async () => {
    const client = customerFalse({
      ai_agents: { data: [agent("a1", "v1"), agent("a2", "v2")], error: null },
      ai_agent_versions: {
        data: [version("v1", "a1", "published", false), version("v2", "a2", "published", true)],
        error: null,
      },
    });

    const release = await lerLiberacaoDeCasos(client, "org-1");

    expect(release.estado).toBe("ligada");

    expect(avisoDeVazioDeCasos(release, ADMIN)).toBeNull();
  });

  it("all off: Off, with the single agent as the direct link target", async () => {
    const client = customerFalse({
      ai_agents: { data: [agent("a1", "v1")], error: null },
      ai_agent_versions: { data: [version("v1", "a1", "published", false)], error: null },
    });

    const release = await lerLiberacaoDeCasos(client, "org-1");
    const notice = avisoDeVazioDeCasos(release, ADMIN);

    expect(release).toMatchObject({ estado: "desligada", rascunhoLigado: false, agenteUnicoId: "a1", agentes: 1 });
    expect(notice).toEqual({
      motivo: "chave_desligada",
      href: "/app/ai/agents/a1#cases_enabled",
      alvo: "agente",
      podeEditar: true,
    });
  });

  it("multiple agents disconnected: link goes to the list, not a handpicked one", async () => {
    const client = customerFalse({
      ai_agents: { data: [agent("a1", "v1"), agent("a2", "v2")], error: null },
      ai_agent_versions: {
        data: [version("v1", "a1", "published", false), version("v2", "a2", "published", false)],
        error: null,
      },
    });

    const notice = avisoDeVazioDeCasos(await lerLiberacaoDeCasos(client, "org-1"), ADMIN);

    expect(notice).toMatchObject({ motivo: "chave_desligada", alvo: "lista", href: "/app/ai/agents" });
  });

  it("only connected in the DRAFT: it remains to be published (advice other than 'turn on the key')", async () => {
    const client = customerFalse({
      ai_agents: { data: [agent("a1", "v1")], error: null },
      ai_agent_versions: {
        data: [version("v1", "a1", "published", false), version("v2", "a1", "draft", true)],
        error: null,
      },
    });

    const release = await lerLiberacaoDeCasos(client, "org-1");

    expect(release.estado).toBe("desligada");
    expect(release.rascunhoLigado).toBe(true);
    expect(avisoDeVazioDeCasos(release, ADMIN)?.motivo).toBe("falta_publicar");
  });

  it("archived agent does not count: neither his published nor his draft", async () => {
    const client = customerFalse({
      ai_agents: { data: [agent("a1", "v1", true), agent("a2", "v2")], error: null },
      ai_agent_versions: {
        data: [version("v1", "a1", "published", true), version("v2", "a2", "published", false)],
        error: null,
      },
    });

    const release = await lerLiberacaoDeCasos(client, "org-1");

    expect(release.estado).toBe("desligada");
    expect(release.agenteUnicoId).toBe("a2");
  });

  it("agentless organization: own motive, instead of accusing a key that doesn't exist", async () => {
    const client = customerFalse({
      ai_agents: { data: [], error: null },
      ai_agent_versions: { data: [], error: null },
    });

    const notice = avisoDeVazioDeCasos(await lerLiberacaoDeCasos(client, "org-1"), ADMIN);

    expect(notice?.motivo).toBe("sem_agente");
  });

  it("reading error does not become an accusation: undefined, no warning and trace in the log", async () => {
    errorOfLog.mockClear();
    const client = customerFalse({
      ai_agents: { data: null, error: { message: "relation does not exist" } },
    });

    const release = await lerLiberacaoDeCasos(client, "org-1");

    expect(release).toEqual(LIBERACAO_INDEFINIDA);
    expect(avisoDeVazioDeCasos(release, ADMIN)).toBeNull();
    expect(errorOfLog).toHaveBeenCalledTimes(1);
  });

  it("paper without access to the agent's screen does not receive a link (it would be 403 disguised as help)", async () => {
    const client = customerFalse({
      ai_agents: { data: [agent("a1", "v1")], error: null },
      ai_agent_versions: { data: [version("v1", "a1", "published", false)], error: null },
    });

    const release = await lerLiberacaoDeCasos(client, "org-1");

    expect(avisoDeVazioDeCasos(release, ATTENDANT)).toMatchObject({ href: null, podeEditar: false });
    expect(avisoDeVazioDeCasos(release, MANAGER)).toMatchObject({
      href: "/app/ai/agents/a1#cases_enabled",
      podeEditar: false,
    });
  });
});
