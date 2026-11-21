/** Cifra/decifra de secrets de webhooks (at-rest) — retrofit da spec §10. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

/** Cifra um secret. Retorna o bytea (formato hex "\x…" do PostgREST) ou null se a chave estiver ausente/erro. */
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

/** Decifra um secret cifrado (bytea hex ou hex puro de jsonb). null em falha. */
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

/**
 * Troca `config.secret` (plaintext, input do editor) por `config.secret_enc`
 * (hex cifrado) em ações call_webhook antes de gravar no jsonb da regra. …
 */
export async function encryptRuleActionSecrets(
  admin: SupabaseClient,
  actions: RuleActionInput[],
): Promise<RuleActionInput[] | null> {
  const out: RuleActionInput[] = [];
  for (const action of actions) {
    const cifrada = await cifrarAcao(admin, action);
    if (cifrada === null) return null;
    out.push(cifrada);
  }
  return out;
}

async function cifrarAcao(admin: SupabaseClient, action: RuleActionInput): Promise<RuleActionInput | null> {
  if (action.type === "call_webhook" && typeof action.config?.secret === "string" && action.config.secret) {
    const enc = await encryptWebhookSecret(admin, action.config.secret);
    if (enc === null) return null;
    const { secret: _plain, ...restConfig } = action.config;
    return { ...action, config: { ...restConfig, secret_enc: enc.replace(/^\\x/, "") } };
  }
  const { secret: _drop, ...restConfig } = action.config ?? {};
  if (action.type === "ai_decide" && Array.isArray(restConfig.opcoes)) {
    const opcoes: unknown[] = [];
    for (const opcao of restConfig.opcoes as Array<{ acao?: RuleActionInput }>) {
      if (!opcao?.acao) {
        opcoes.push(opcao);
        continue;
      }
      const acao = await cifrarAcao(admin, opcao.acao);
      if (acao === null) return null;
      opcoes.push({ ...opcao, acao });
    }
    return { ...action, config: { ...restConfig, opcoes } };
  }
  return { ...action, config: restConfig };
}
