/** QUEM RESPONDE a pergunta da equipe sobre um caso — e por quê. */
import type pg from "pg";

import { estadoDoAgente } from "@/lib/ai/agents/no-ar";

import { loadPublishedAgentConfigById, type PublishedAgentConfig } from "../agent-config";

/** Por que a persona do agente do caso não pôde ser usada. */
export type MotivoDaPersonaPadrao = "sem_agente" | "arquivado" | "pausado" | "despublicado";

export type PersonaDaConversa =
  | { fonte: "agente_do_caso"; agente: PublishedAgentConfig; nome: string }
  | { fonte: "padrao_da_organizacao"; motivo: MotivoDaPersonaPadrao };

/** Só o que esta resolução precisa do banco — é o que o teste injeta. */
export interface FatosDoAgenteDoCaso {
  archived_at: string | null;
  paused_at: string | null;
  published_version_id: string | null;
}

export interface LeitorDaPersona {
  /** `null` quando a linha do agente não existe mais na organização. */
  fatosDoAgente(agentId: string): Promise<FatosDoAgenteDoCaso | null>;
  carregarPublicado(agentId: string): Promise<PublishedAgentConfig | null>;
}

export async function resolverPersona(
  leitor: LeitorDaPersona,
  agentId: string | null,
): Promise<PersonaDaConversa> {
  if (agentId === null) return { fonte: "padrao_da_organizacao", motivo: "sem_agente" };

  const fatos = await leitor.fatosDoAgente(agentId);
  // Linha ausente é o mesmo desfecho de `agent_id` nulo para quem lê a tela: não
  // há agente daquele caso.
  if (fatos === null) return { fonte: "padrao_da_organizacao", motivo: "sem_agente" };

  const estado = estadoDoAgente({
    archived_at: fatos.archived_at,
    paused_at: fatos.paused_at,
    published_version_id: fatos.published_version_id,
  });
  if (estado === "arquivado") return { fonte: "padrao_da_organizacao", motivo: "arquivado" };
  if (estado !== "no_ar") {
    // O desempate que `estadoDoAgente` não faz (ver o cabeçalho).
    return {
      fonte: "padrao_da_organizacao",
      motivo: fatos.paused_at !== null ? "pausado" : "despublicado",
    };
  }

  const agente = await leitor.carregarPublicado(agentId);
  // Corrida entre as duas leituras (alguém despublicou no meio), ou um clone
  // cuja versão publicada sumiu. Falhar ABERTO na informação:
  if (agente === null) return { fonte: "padrao_da_organizacao", motivo: "despublicado" };

  return { fonte: "agente_do_caso", agente, nome: agente.agentName };
}

/** O leitor de produção — `pg.Pool`, org explícita, ids nunca do body. */
export function leitorNoPool(db: pg.Pool, organizationId: string): LeitorDaPersona {
  return {
    async fatosDoAgente(agentId) {
      const { rows } = await db.query<FatosDoAgenteDoCaso>(
        // As TRÊS colunas, sempre. `paused_at` é obrigatório no tipo de
        // `FatosDoAgente` justamente porque uma consulta que a esquecesse …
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
