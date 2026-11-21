import type { Lead, OwnerKind } from "@/lib/types/leads";

/** O que o card precisa saber sobre o dono para desenhá-lo. */
export interface OwnerDisplay {
  kind: OwnerKind;
  name: string | null;
  /** Versão publicada do agente HOJE — resolvida na exibição, nunca no lead. */
  agentVersion: number | null;
  /** Só presente (`true`) quando o responsável humano saiu da equipe. */
  foraDaEquipe?: true;
}

/** Resolve o dono do negócio (0070) para exibição: humano, agente ou ninguém. */
export function resolveLeadOwner(
  lead: Pick<
    Lead,
    | "owner_kind"
    | "owner_user_id"
    | "owner_agent_id"
    | "owner_agent"
    | "owner_user_name"
    | "owner_user_removed"
  >,
  ownerNames: Map<string, string | null> | undefined,
): OwnerDisplay {
  if (lead.owner_kind === "ai" && lead.owner_agent_id) {
    return {
      kind: "ai",
      name: lead.owner_agent?.name ?? null,
      agentVersion: lead.owner_agent?.version_number ?? null,
    };
  }

  if (lead.owner_user_id) {
    // Cobre owner_kind='user' e também bancos anteriores à 0070 (escrita legada
    // sem owner_kind): o dono humano aparece sem depender do backfill.
    return {
      kind: "user",
      // O nome que vem NO PAYLOAD vence: foi resolvido no servidor, do mesmo
      // quadro (`owner_user_name`, #3945), sem depender de a tela ter carregado …
      name: lead.owner_user_name ?? ownerNames?.get(lead.owner_user_id) ?? null,
      agentVersion: null,
      ...(lead.owner_user_removed ? { foraDaEquipe: true as const } : {}),
    };
  }

  return { kind: null, name: null, agentVersion: null };
}

/**
 * Funde a resposta de uma mutação no card do cache do quadro. A resposta é a
 * linha do banco e não traz `owner_user_name`:
 */
export function fundeRespostaNoCard(card: Lead, resposta: Partial<Lead>): Lead {
  const fundido: Lead = { ...card, ...resposta };
  if ("owner_user_id" in resposta && resposta.owner_user_id !== card.owner_user_id) {
    delete fundido.owner_user_name;
    delete fundido.owner_user_removed;
  }
  return fundido;
}
