import { BILLING_PROVIDERS, type BillingProvider } from "@/lib/cobranca/vocabulario";
import { valorDaInstalacao, type ValorDaInstalacao } from "@/lib/instalacao/config";

export const DEFAULT_GRACE_PERIOD_DAYS = 7;
export const MIN_GRACE_PERIOD_DAYS = 5;
export const MAX_GRACE_PERIOD_DAYS = 30;

function ofDatabase(v: ValorDaInstalacao): string | null {
  return v.fonte === "banco" ? v.valor : null;
}

export async function gracePeriodDays(): Promise<number> {
  const raw = ofDatabase(await valorDaInstalacao("COBRANCA_TOLERANCIA_DIAS"));
  const days = raw === null ? Number.NaN : Number(raw);
  if (!Number.isInteger(days)) return DEFAULT_GRACE_PERIOD_DAYS;
  return Math.min(MAX_GRACE_PERIOD_DAYS, Math.max(MIN_GRACE_PERIOD_DAYS, days));
}

export async function installationProvider(): Promise<BillingProvider | null> {
  const rawLocal = ofDatabase(await valorDaInstalacao("COBRANCA_PROVEDOR"));
  return BILLING_PROVIDERS.find((p) => p === rawLocal) ?? null;
}

export async function providerKey(id: BillingProvider): Promise<string | null> {
  return ofDatabase(id === "stripe" ? await valorDaInstalacao("STRIPE_SECRET_KEY") : await valorDaInstalacao("ASAAS_API_KEY"));
}

export async function webhookSecret(id: BillingProvider): Promise<string | null> {
  return ofDatabase(id === "stripe" ? await valorDaInstalacao("STRIPE_WEBHOOK_SECRET") : await valorDaInstalacao("ASAAS_WEBHOOK_TOKEN"));
}
