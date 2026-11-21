import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";

/** Uma linha de `lead_state` que interessa ao board. */
export interface EstadoDoContato {
  contact_id: string;
  next_action: string | null;
  /** Identidade da proposta (migration 0073) — muda a cada escrita. */
  next_action_seq: number;
  updated_at: string;
}

/** O que o card precisa saber sobre a próxima ação proposta. */
export interface ProximaAcao {
  label: string;
  /** QUAL proposta o humano está vendo — não o texto dela. */
  seq: number;
  proposed_at: string;
}

/** De qual LEAD é a próxima ação que o agente escreveu para um CONTATO. */
/** Proposta que não achou dono — precisa de gente, não de palpite. */
export interface PropostaAmbigua {
  contact_id: string;
  texto: string;
  /** Os negócios abertos entre os quais a proposta ficaria — o humano escolhe. */
  candidateIds: string[];
}

export interface RoteamentoDeProximasAcoes {
  porLead: Map<string, ProximaAcao>;
  /** NÃO ADIVINHAR NÃO PODE VIRAR NÃO AVISAR. */
  ambiguas: PropostaAmbigua[];
}

export function roteiaProximasAcoes(
  estados: EstadoDoContato[],
  candidatos: Array<LeadCandidate & { contact_id: string | null }>,
  opts: { defaultPipelineId?: string | null } = {},
): RoteamentoDeProximasAcoes {
  const porContato = new Map<string, Array<LeadCandidate & { contact_id: string | null }>>();
  for (const c of candidatos) {
    if (!c.contact_id) continue;
    const lista = porContato.get(c.contact_id);
    if (lista) lista.push(c);
    else porContato.set(c.contact_id, [c]);
  }

  const porLead = new Map<string, ProximaAcao>();
  const ambiguas: PropostaAmbigua[] = [];
  for (const estado of estados) {
    const texto = estado.next_action?.trim();
    if (!texto) continue; // sem proposta não há slot — o card fica NORMAL.

    const doContato = porContato.get(estado.contact_id);
    if (!doContato || doContato.length === 0) continue;

    const rota = resolveActiveLeadForContact(doContato, opts);
    if (!rota.routed) {
      // Não aparece em card nenhum — mas SAI da invisibilidade pela caixa.
      // `no_open_lead` fica de fora desta lista de propósito:
      if (rota.reason === "ambiguous_open_leads") {
        ambiguas.push({
          contact_id: estado.contact_id,
          texto,
          candidateIds: rota.candidateIds,
        });
      }
      continue;
    }

    porLead.set(rota.leadId, {
      label: texto,
      seq: estado.next_action_seq,
      proposed_at: estado.updated_at,
    });
  }
  return { porLead, ambiguas };
}
