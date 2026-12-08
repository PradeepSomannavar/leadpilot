// lib/propostas/documento/montar-dados.ts
import { contactName } from "@/lib/contacts/rotulo-do-contato";
import { formatCents } from "@/lib/money";

export interface ProposalDataForDocument {
  briefing_json: unknown;
  total_cents: number;
  moeda: string;
  prazo_dias_uteis: number | null;
  valid_until: string | null;
  created_at: string;

  lead_id?: string | null;
}

export interface ContactForDocument {
  name: string | null;
  display_name: string | null;
}

function daysBetween(start: string, end: string): number {
  return Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86_400_000);
}


export const BLANK_LINE = "____/____/______";


export function buildDocumentData(
  proposal: ProposalDataForDocument,
  contact: ContactForDocument | null,
  deal?: Record<string, unknown> | null,
): Record<string, unknown> {
  const briefing =
    proposal.briefing_json && typeof proposal.briefing_json === "object" && !Array.isArray(proposal.briefing_json)
      ? (proposal.briefing_json as Record<string, unknown>)
      : {};
  const briefingClient = (
    briefing.client && typeof briefing.client === "object" ? briefing.client : {}
  ) as Record<string, unknown>;
  const briefingCommercialTerms = (
    briefing.commercial_terms && typeof briefing.commercial_terms === "object"
      ? briefing.commercial_terms
      : {}
  ) as Record<string, unknown>;

  const nameDisplayable = contactName(contact);
  const company = (briefingClient.company as string | undefined) ?? null;
  const nameOfBriefing = (briefingClient.name as string | undefined) ?? null;

  const data: Record<string, unknown> = {
    ...briefing,
    numero: null,
    client: {
      ...briefingClient,
      name: nameDisplayable ?? nameOfBriefing ?? null,
      company,
      company_or_name: company ?? nameDisplayable ?? nameOfBriefing ?? null,
    },
    investment: { total_formatted: formatCents(proposal.total_cents, proposal.moeda) },
    schedule: { estimated_days: proposal.prazo_dias_uteis },
    commercial_terms: {
      ...briefingCommercialTerms,
      validity_days: proposal.valid_until ? daysBetween(proposal.created_at, proposal.valid_until) : null,
    },
    approval: { date: BLANK_LINE },
  };



  if (deal && Object.keys(deal).length > 0) data.lead = deal;

  return data;
}
