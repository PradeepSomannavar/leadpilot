import type { LeadStatus } from "@/lib/types/leads";


export interface LeadCandidate {
  id: string;

  organization_id: string;
  pipeline_id: string;
  status: LeadStatus;

  last_activity_at: string | null;
  created_at: string;

  via?: "principal" | "relacionado";
}

export type ActiveLeadResolution =
  | { routed: true; leadId: string }
  | {
      routed: false;

      reason: "no_open_lead" | "ambiguous_open_leads";
      candidateIds: string[];
    };


export function resolveActiveLeadForContact(
  candidates: LeadCandidate[],
  opts: { defaultPipelineId?: string | null } = {},
): ActiveLeadResolution {
  assertSameOrg(candidates);
  const allOpenItems = withoutRepeat(candidates.filter((c) => c.status === "open"));
  const asPrimary = allOpenItems.filter((c) => c.via !== "relacionado");
  const openItems = asPrimary.length > 0 ? asPrimary : allOpenItems;

  if (openItems.length === 0) {
    return { routed: false, reason: "no_open_lead", candidateIds: [] };
  }



  if (openItems.length === 1) {
    return { routed: true, leadId: openItems[0]!.id };
  }

  const inDefault = opts.defaultPipelineId
    ? openItems.filter((c) => c.pipeline_id === opts.defaultPipelineId)
    : [];
  const pool = inDefault.length > 0 ? inDefault : openItems;

  if (pool.length === 1) {
    return { routed: true, leadId: pool[0]!.id };
  }

  const sorted = [...pool].sort((a, b) => activity(b) - activity(a));
  const top = activity(sorted[0]!);
  const tied = sorted.filter((c) => activity(c) === top);

  if (tied.length > 1) {


    return {
      routed: false,
      reason: "ambiguous_open_leads",
      candidateIds: tied.map((c) => c.id),
    };
  }

  return { routed: true, leadId: sorted[0]!.id };
}

/**
 * A lista JÁ tem de vir filtrada por `organization_id` — esta função é pura e
 * não consulta o banco, então não consegue verificar tenancy sozinha.
 */
function assertSameOrg(candidates: LeadCandidate[]): void {
  if (candidates.length < 2) return;
  const orgs = new Set(candidates.map((c) => c.organization_id));
  if (orgs.size > 1) {
    throw new Error(
      `resolveActiveLeadForContact: candidates from ${orgs.size} different organizations (${[...orgs].join(", ")}). The list has to come filtered by organization_id.`,
    );
  }
}


function withoutRepeat(candidates: LeadCandidate[]): LeadCandidate[] {
  const byId = new Map<string, LeadCandidate>();
  for (const c of candidates) {
    const seen = byId.get(c.id);
    if (!seen || (seen.via === "relacionado" && c.via !== "relacionado")) byId.set(c.id, c);
  }
  return [...byId.values()];
}


function activity(lead: LeadCandidate): number {
  const iso = lead.last_activity_at ?? lead.created_at;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : 0;
}
