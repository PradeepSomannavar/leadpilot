import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

export async function encryptWebhookSecret(
  admin: SupabaseClient,
  plaintext: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc("fn_encrypt_oauth", { plaintext });
  if (error || !data) {
    logger.warn("[webhooks.secrets] encrypt falhou (GUC app.nuvemshop_oauth_key ausente?)", {
      error: error?.message ?? "empty",
    });
    return null;
  }
  return data as string;
}

export async function decryptWebhookSecret(
  admin: SupabaseClient,
  ciphertext: string,
): Promise<string | null> {
  const normalized = ciphertext.startsWith("\\x") ? ciphertext : `\\x${ciphertext}`;
  const { data, error } = await admin.rpc("fn_decrypt_oauth", { ciphertext: normalized });
  if (error || !data) return null;
  return data as string;
}

export interface RuleActionInput {
  type: string;
  config?: Record<string, unknown>;
}

export async function encryptRuleActionSecrets(
  admin: SupabaseClient,
  actions: RuleActionInput[],
): Promise<RuleActionInput[] | null> {
  const out: RuleActionInput[] = [];
  for (const action of actions) {
    const encrypted = await encryptAction(admin, action);
    if (encrypted === null) return null;
    out.push(encrypted);
  }
  return out;
}

async function encryptAction(admin: SupabaseClient, action: RuleActionInput): Promise<RuleActionInput | null> {
  if (action.type === "call_webhook" && typeof action.config?.secret === "string" && action.config.secret) {
    const enc = await encryptWebhookSecret(admin, action.config.secret);
    if (enc === null) return null;
    const { secret: _plain, ...restConfig } = action.config;
    return { ...action, config: { ...restConfig, secret_enc: enc.replace(/^\\x/, "") } };
  }
  const { secret: _drop, ...restConfig } = action.config ?? {};
  if (action.type === "ai_decide" && Array.isArray(restConfig.opcoes)) {
    const options: unknown[] = [];
    for (const option of restConfig.opcoes as Array<{ acao?: RuleActionInput }>) {
      if (!option?.acao) {
        options.push(option);
        continue;
      }
      const actionLocal = await encryptAction(admin, option.acao);
      if (actionLocal === null) return null;
      options.push({ ...option, acao: actionLocal });
    }
    return { ...action, config: { ...restConfig, opcoes: options } };
  }
  return { ...action, config: restConfig };
}
