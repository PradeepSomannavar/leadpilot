
import type pg from "pg";

import { estadoDoAgente } from "@/lib/ai/agents/no-ar";

import { loadPublishedAgentConfigById, type PublishedAgentConfig } from "../agent-config";


export type MotivoDaPersonaPadrao = "sem_agente" | "arquivado" | "pausado" | "despublicado";

export type PersonaDaConversa =
  | { fonte: "agente_do_caso"; agente: PublishedAgentConfig; nome: string }
  | { fonte: "padrao_da_organizacao"; motivo: MotivoDaPersonaPadrao };


export interface FatosDoAgenteDoCaso {
  archived_at: string | null;
  paused_at: string | null;
  published_version_id: string | null;
}

export interface LeitorDaPersona {

  fatosDoAgente(agentId: string): Promise<FatosDoAgenteDoCaso | null>;
  carregarPublicado(agentId: string): Promise<PublishedAgentConfig | null>;
}

export async function resolverPersona(
  reader: LeitorDaPersona,
  agentId: string | null,
): Promise<PersonaDaConversa> {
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
export function leitorNoPool(db: pg.Pool, organizationId: string): LeitorDaPersona {
  return {
    async fatosDoAgente(agentId) {
      const { rows } = await db.query<FatosDoAgenteDoCaso>(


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
