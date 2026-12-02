import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { valorDaInstalacao, type ValorDaInstalacao } from "@/lib/instalacao/config";

export const TOLERANCIA_PADRAO_DIAS = 7;
export const TOLERANCIA_MINIMA_DIAS = 5;
export const TOLERANCIA_MAXIMA_DIAS = 30;

function ofDatabase(v: ValorDaInstalacao): string | null {
  return v.fonte === "banco" ? v.valor : null;
}

export async function toleranciaDias(): Promise<number> {
  const raw = ofDatabase(await valorDaInstalacao("COBRANCA_TOLERANCIA_DIAS"));
  const days = raw === null ? Number.NaN : Number(raw);
  if (!Number.isInteger(days)) return TOLERANCIA_PADRAO_DIAS;
  return Math.min(TOLERANCIA_MAXIMA_DIAS, Math.max(TOLERANCIA_MINIMA_DIAS, days));
}

export async function provedorDaInstalacao(): Promise<ProvedorDeCobranca | null> {
  const rawLocal = ofDatabase(await valorDaInstalacao("COBRANCA_PROVEDOR"));
  return PROVEDORES_DE_COBRANCA.find((p) => p === rawLocal) ?? null;
}

export async function chaveDoProvedor(id: ProvedorDeCobranca): Promise<string | null> {
  return ofDatabase(id === "stripe" ? await valorDaInstalacao("STRIPE_SECRET_KEY") : await valorDaInstalacao("ASAAS_API_KEY"));
}

export async function segredoDoWebhook(id: ProvedorDeCobranca): Promise<string | null> {
  return ofDatabase(id === "stripe" ? await valorDaInstalacao("STRIPE_WEBHOOK_SECRET") : await valorDaInstalacao("ASAAS_WEBHOOK_TOKEN"));
}
