// lib/propostas/prontidao-da-proposta.ts
import { calcularProntidao, type Prontidao } from "./prontidao";

export interface PropostaParaProntidao {
  contact_id: string | null;
  titulo: string | null;
  pricing_status: "missing" | "catalog" | "manual" | "custom" | "approved";
  prazo_dias_uteis: number | null;
  pagamento: string | null;
  valid_until: string | null;
  /** Pode vir `null` (proposta anterior a este plano) ou `{}` (briefing vazio). */
  briefing_json: unknown;
}

function hasScope(briefingJson: unknown): boolean {
  if (briefingJson === null || typeof briefingJson !== "object" || Array.isArray(briefingJson)) return false;
  const scope = (briefingJson as Record<string, unknown>).escopo;
  return typeof scope === "string" && scope.trim().length > 0;
}


export function montarEntradaDeProntidao(proposal: PropostaParaProntidao, hasItemsWithPrice: boolean): Prontidao {
  return calcularProntidao({
    temContato: proposal.contact_id !== null,
    temEscopo: hasScope(proposal.briefing_json),
    temPrazo: proposal.prazo_dias_uteis !== null && proposal.prazo_dias_uteis > 0,
    temPrecoDefinido: proposal.pricing_status !== "missing",
    temPagamento: proposal.pagamento !== null && proposal.pagamento.trim().length > 0,
    temValidade: proposal.valid_until !== null,
    temConteudoCompleto: hasItemsWithPrice,
  });
}
