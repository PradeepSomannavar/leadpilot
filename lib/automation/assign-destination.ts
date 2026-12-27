


export type DestinationCandidate =
  | "responsavel_da_conversa"
  | "responsavel_do_negocio"
  | "dono_da_carteira";


export type DestinationReason =
  | DestinationCandidate
  | "fixo"
  | "fallback_fixo"
  | "rodizio"
  | "fallback_rodizio"
  | "sem_destino";


export type DiscardReason = "ausente" | "id_invalido" | "recusado";

export type DestinationLink = DestinationCandidate | "pessoa_fixa" | "fallback_fixo";


export type Discard = { elo: DestinationLink; motivo: DiscardReason };

export type ResolvedDestination = {

  user_id: string | null;
  motivo: DestinationReason;
  descartes: Discard[];
};


export type DestinationDeal = { owner_user_id?: unknown; owner_kind?: unknown } | null | undefined;

export type DestinationContact = { carteira_user_id?: unknown } | null | undefined;

export type DestinationConversation =
  | { assigned_to_user_id?: unknown; assignee_kind?: unknown }
  | null
  | undefined;

export type DestinationConfig = Record<string, unknown> | null | undefined;


const ID_OF_USER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CANDIDATES: readonly string[] = [
  "responsavel_da_conversa",
  "responsavel_do_negocio",
  "dono_da_carteira",
];


function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}


function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}


function dealAssignee(deal: DestinationDeal): unknown {
  const row = record(deal);
  if (!row) return null;
  return text(row.owner_kind) === "agent" ? null : row.owner_user_id;
}


function conversationAssignee(conversation: DestinationConversation): unknown {
  const row = record(conversation);
  if (!row) return null;
  return text(row.assignee_kind) === "agent" ? null : row.assigned_to_user_id;
}


function ownerOfPortfolio(contact: DestinationContact): unknown {
  return record(contact)?.carteira_user_id ?? null;
}


export function resolveAssignmentDestination(
  deal: DestinationDeal,
  contact: DestinationContact,
  config: DestinationConfig,
  refused: readonly string[] = [],

  conversation: DestinationConversation = null,
): ResolvedDestination {
  const discarded: Discard[] = [];
  const refusedLocal = new Set(refused);
  const ofConfig = record(config);


  const accept = (link: DestinationLink, value: unknown): string | null => {


    const empty = value === null || value === undefined || (typeof value === "string" && value.trim() === "");
    if (empty) {
      discarded.push({ elo: link, motivo: "ausente" });
      return null;
    }
    const id = text(value);
    if (id === null || !ID_OF_USER.test(id)) {
      discarded.push({ elo: link, motivo: "id_invalido" });
      return null;
    }
    if (refusedLocal.has(id)) {
      discarded.push({ elo: link, motivo: "recusado" });
      return null;
    }
    return id;
  };

  const mode = text(ofConfig?.modo) ?? "fixo";


  if (mode === "fixo") {
    const id = accept("pessoa_fixa", ofConfig?.user_id);
    return id
      ? { user_id: id, motivo: "fixo", descartes: discarded }
      : { user_id: null, motivo: "sem_destino", descartes: discarded };
  }


  if (mode === "rodizio") return { user_id: null, motivo: "rodizio", descartes: discarded };

  if (mode === "destino") {
    const requests = Array.isArray(ofConfig?.destinos) ? ofConfig!.destinos : [];
    for (const request of requests) {


      if (typeof request !== "string" || !CANDIDATES.includes(request)) continue;
      const link = request as DestinationCandidate;
      const value =
        link === "responsavel_da_conversa"
          ? conversationAssignee(conversation)
          : link === "responsavel_do_negocio"
            ? dealAssignee(deal)
            : ownerOfPortfolio(contact);
      const id = accept(link, value);
      if (id) return { user_id: id, motivo: link, descartes: discarded };
    }

    const fallback = record(ofConfig?.fallback);
    const modeOfFallback = text(fallback?.modo);
    if (modeOfFallback === "rodizio") return { user_id: null, motivo: "fallback_rodizio", descartes: discarded };
    if (modeOfFallback === "fixo") {
      const id = accept("fallback_fixo", fallback?.user_id);
      if (id) return { user_id: id, motivo: "fallback_fixo", descartes: discarded };
    }
    return { user_id: null, motivo: "sem_destino", descartes: discarded };
  }


  return { user_id: null, motivo: "sem_destino", descartes: discarded };
}
