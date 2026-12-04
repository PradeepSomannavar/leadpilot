
import type pg from "pg";

import { estadoDoAgente } from "@/lib/ai/agents/no-ar";

import { loadPublishedAgentConfigById, type PublishedAgentConfig } from "../agent-config";


export type DefaultPersonaReason = "sem_agente" | "arquivado" | "pausado" | "despublicado";

export type ConversationPersona =
  | { fonte: "agente_do_caso"; agente: PublishedAgentConfig; nome: string }
  | { fonte: "padrao_da_organizacao"; motivo: DefaultPersonaReason };


export interface CaseAgentFacts {
  archived_at: string | null;
  paused_at: string | null;
  published_version_id: string | null;
}

export interface PersonaReader {

  fatosDoAgente(agentId: string): Promise<CaseAgentFacts | null>;
  carregarPublicado(agentId: string): Promise<PublishedAgentConfig | null>;
}

export async function resolvePersona(
  reader: PersonaReader,
  agentId: string | null,
): Promise<ConversationPersona> {
  if (agentId === null) return { fonte: "padrao_da_organizacao", motivo: "sem_agente" };

  const facts = await reader.fatosDoAgente(agentId);


  if (facts === null) return { fonte: "padrao_da_organizacao", motivo: "sem_agente" };

  const state = estadoDoAgente({
    archived_at: facts.archived_at,
    paused_at: facts.paused_at,
    published_version_id: facts.published_version_id,
  });
  if (state === "arquivado") return { fonte: "padrao_da_organizacao", motivo: "arquivado" };
  if (state !== "no_ar") {

    return {
      fonte: "padrao_da_organizacao",
      motivo: facts.paused_at !== null ? "pausado" : "despublicado",
    };
  }

  const agent = await reader.carregarPublicado(agentId);


  if (agent === null) return { fonte: "padrao_da_organizacao", motivo: "despublicado" };

  return { fonte: "agente_do_caso", agente: agent, nome: agent.agentName };
}

/** O leitor de produção — `pg.Pool`, org explícita, ids nunca do body. */
export function poolReader(db: pg.Pool, organizationId: string): PersonaReader {
  return {
    async fatosDoAgente(agentId) {
      const { rows } = await db.query<CaseAgentFacts>(


        `select archived_at, paused_at, published_version_id
           from ai_agents where organization_id = $1 and id = $2`,
        [organizationId, agentId],
      );
      return rows[0] ?? null;
    },
    carregarPublicado(agentId) {
      return loadPublishedAgentConfigById(db, organizationId, agentId);
    },
  };
}
