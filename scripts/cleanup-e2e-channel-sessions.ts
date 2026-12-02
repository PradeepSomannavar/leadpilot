import { createClient } from "@supabase/supabase-js";

import { anunciarDestino, credenciaisSupabaseDeTeste, destinoEhLocal } from "./lib/env-de-teste";
import { NOMES_DE_SESSAO_E2E } from "../lib/channels/sessoes-e2e";

interface CleanupOptions {
  allowRemote?: boolean;
}

export async function limparSessoesDeCanalE2E(
  options: CleanupOptions = {},
): Promise<{ removidas: number }> {
  const credenciais = credenciaisSupabaseDeTeste();
  anunciarDestino("cleanup-e2e-channel-sessions", credenciais);

  if (!destinoEhLocal(credenciais.url) && !options.allowRemote) {
    throw new Error(
      `cleanup-e2e-channel-sessions recusou Supabase remoto (${credenciais.url}). ` +
        "O teardown automático só limpa o E2E local. Para remover resíduo antigo de uma instalação, rode de propósito com --allow-remote.",
    );
  }

  const admin = createClient(credenciais.url, credenciais.serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: sessions, error: searchError } = await admin
    .from("channel_sessions")
    .select("id, organization_id, waha_session_name")
    .in("waha_session_name", [...NOMES_DE_SESSAO_E2E]);

  if (searchError) throw new Error(`listar channel_sessions E2E: ${searchError.message}`);
  const ids = (sessions ?? []).map((s) => s.id as string);
  if (ids.length === 0) return { removidas: 0 };

  const { error: conversationsError } = await admin
    .from("conversations")
    .delete()
    .in("channel_session_id", ids);
  if (conversationsError) throw new Error(`apagar conversations E2E: ${conversationsError.message}`);

  const { error: healthError } = await admin
    .from("channel_session_health")
    .delete()
    .in("channel_session_id", ids);
  if (healthError) throw new Error(`apagar channel_session_health E2E: ${healthError.message}`);

  const { error: sessionsError } = await admin.from("channel_sessions").delete().in("id", ids);
  if (sessionsError) throw new Error(`apagar channel_sessions E2E: ${sessionsError.message}`);

  return { removidas: ids.length };
}

async function main(): Promise<void> {
  const allowRemote = process.argv.includes("--allow-remote");
  const result = await limparSessoesDeCanalE2E({ allowRemote });
  console.info(`✅ Sessões de canal E2E removidas: ${result.removidas}`);
}



if (require.main === module) {
  main().catch((err) => {
    console.error("❌ Limpeza de sessões E2E falhou:", err);
    process.exit(1);
  });
}
