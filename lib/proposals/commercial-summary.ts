// lib/proposals/commercial-summary.ts
import { formatCurrency } from "./currency";

export interface CommercialSummaryInput {
  tituloProjeto: string;
  totalCents: number;
  moeda: string;
  prazoDiasUteis: number | null;
  pagamento: string | null;

  validUntil: string | null;
  pricingStatus: "missing" | "catalog" | "manual" | "custom" | "approved";
}

function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}


export function generateCommercialSummary(entry: CommercialSummaryInput): string {
  const investment =
    entry.pricingStatus === "missing" ? "To be defined" : formatCurrency(entry.totalCents, entry.moeda);
  const deadline =
    entry.prazoDiasUteis !== null && entry.prazoDiasUteis > 0
      ? `${entry.prazoDiasUteis} business days`
      : "a combinar";
  const payment = entry.pagamento ?? "a combinar";
  const validity = entry.validUntil ? formatDate(entry.validUntil) : "a combinar";

  return [
    `Projeto: ${entry.tituloProjeto}`,
    `Investimento: ${investment}`,
    `Prazo: ${deadline}`,
    `Pagamento: ${payment}`,
    `Validade: ${validity}`,
  ].join("\n");
}
