import type { Lead, OwnerKind } from "@/lib/types/leads";


export interface OwnerDisplay {
  kind: OwnerKind;
  name: string | null;

  agentVersion: number | null;

  foraDaEquipe?: true;
}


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


    return {
      kind: "user",


      name: lead.owner_user_name ?? ownerNames?.get(lead.owner_user_id) ?? null,
      agentVersion: null,
      ...(lead.owner_user_removed ? { foraDaEquipe: true as const } : {}),
    };
  }

  return { kind: null, name: null, agentVersion: null };
}


export function mergeResponseIntoCard(card: Lead, response: Partial<Lead>): Lead {
  const merged: Lead = { ...card, ...response };
  if ("owner_user_id" in response && response.owner_user_id !== card.owner_user_id) {
    delete merged.owner_user_name;
    delete merged.owner_user_removed;
  }
  return merged;
}
