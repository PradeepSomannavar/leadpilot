import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";

export interface EstadoDoContato {
  contact_id: string;
  next_action: string | null;

  next_action_seq: number;
  updated_at: string;
}


export interface ProximaAcao {
  label: string;

  seq: number;
  proposed_at: string;
}



export interface PropostaAmbigua {
  contact_id: string;
  texto: string;

  candidateIds: string[];
}

export interface RoteamentoDeProximasAcoes {
  porLead: Map<string, ProximaAcao>;

  ambiguas: PropostaAmbigua[];
}

export function roteiaProximasAcoes(
  states: EstadoDoContato[],
  candidates: Array<LeadCandidate & { contact_id: string | null }>,
  opts: { defaultPipelineId?: string | null } = {},
): RoteamentoDeProximasAcoes {
  const byContact = new Map<string, Array<LeadCandidate & { contact_id: string | null }>>();
  for (const c of candidates) {
    if (!c.contact_id) continue;
    const list = byContact.get(c.contact_id);
    if (list) list.push(c);
    else byContact.set(c.contact_id, [c]);
  }

  const byLead = new Map<string, ProximaAcao>();
  const ambiguous: PropostaAmbigua[] = [];
  for (const state of states) {
    const text = state.next_action?.trim();
    if (!text) continue;

    const ofContact = byContact.get(state.contact_id);
    if (!ofContact || ofContact.length === 0) continue;

    const route = resolveActiveLeadForContact(ofContact, opts);
    if (!route.routed) {


      if (route.reason === "ambiguous_open_leads") {
        ambiguous.push({
          contact_id: state.contact_id,
          texto: text,
          candidateIds: route.candidateIds,
        });
      }
      continue;
    }

    byLead.set(route.leadId, {
      label: text,
      seq: state.next_action_seq,
      proposed_at: state.updated_at,
    });
  }
  return { porLead: byLead, ambiguas: ambiguous };
}
