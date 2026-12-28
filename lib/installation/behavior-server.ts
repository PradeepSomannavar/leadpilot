
import { webhookSignatureEnforcementFloor } from "@/lib/channels/subscription-requirement";
import { normalizeBudgetKey } from "@/lib/agent-engine/edge/llm/budget";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { seedInstallationRow } from "@/lib/auth/registration-policy";

import {
  loadBehavior,
  invalidateBehavior,
  type InstallationBehavior,
  type PaymentDisclosure,
} from "./behavior";

const COLUMNS =
  "ai_budget, require_webhook_signature, payment_disclosure, semantic_promise";


export function installationFallback(): InstallationBehavior {
  return {
    orcamento_de_ia: normalizeBudgetKey(env.AI_BUDGET_ENFORCEMENT),
    exigir_assinatura_no_webhook: webhookSignatureEnforcementFloor(),
    divulgacao_de_pagamento: modeOfDisclosureOfEnv(env.DISCLOSURE_MODE),
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED !== "false",
  };
}

function modeOfDisclosureOfEnv(value: string | undefined): PaymentDisclosure {
  return (value ?? "").trim().toLowerCase() === "veto" ? "veto" : "inject";
}


export async function loadInstallationBehavior(): Promise<InstallationBehavior> {
  return loadBehavior(async () => {
    const { data, error } = await createAdminClient()
      .from("platform_settings")
      .select(COLUMNS)
      .eq("id", 1)




      .abortSignal(new AbortController().signal)
      .maybeSingle();



    if (error) throw new Error(`${error.code ?? "?"}: ${error.message}`);
    return data;
  }, installationFallback());
}


export async function saveInstallationBehavior(
  values: InstallationBehavior,
  actorUserId: string,
): Promise<boolean> {
  try {


    if (!(await seedInstallationRow())) return false;
    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert(
        {
          id: 1,
          ai_budget: values.orcamento_de_ia,
          require_webhook_signature: values.exigir_assinatura_no_webhook,
          payment_disclosure: values.divulgacao_de_pagamento,
          semantic_promise: values.promessa_semantica,
          updated_by: actorUserId,
        },
        { onConflict: "id" },
      );

    if (error) {
      logger.error("comportamento da instalação: não deu para gravar", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    invalidateBehavior();
    return true;
  } catch (error) {
    logger.error("comportamento da instalação: gravação falhou", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
