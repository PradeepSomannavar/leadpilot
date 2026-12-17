import type { SupabaseClient } from "@supabase/supabase-js";

import { readSubscriptionDashboard, type DashboardData } from "@/lib/billing/dashboard";
import { logger } from "@/lib/logger";
import type { SuspensionType } from "@/lib/organization/operante";

export function hubDisplayContent(o: {
  administra: boolean;
  tipo: SuspensionType | null;
  cobrancaLigada: boolean;
  temAssinatura: boolean;
}): "pagamento" | "contato" | "avise_o_admin" {
  if (!o.administra) return "avise_o_admin";
  return o.tipo === "cobranca" && o.cobrancaLigada && o.temAssinatura ? "pagamento" : "contato";
}

export async function readHubDashboard(admin: SupabaseClient, orgId: string): Promise<DashboardData | null> {
  try {
    return await readSubscriptionDashboard(admin, orgId);
  } catch (e) {
    logger.error("cobranca: painel do hub ilegível; o hub segue sem o botão de pagar", {
      organizationId: orgId,
      erro: e instanceof Error ? e.name : "desconhecido",
    });
    return null;
  }
}
