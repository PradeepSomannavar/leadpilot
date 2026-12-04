import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";

import { sincronizar } from "./sincronizar";

const CONSUMER_KEY = "cobranca.sinal";
export const JANELA_DO_COALESCER_MS = 30_000;

const result = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
});

async function handle(row: EventRow): Promise<HandlerResult> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("cobranca_assinaturas")
    .select("relida_em")
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (error) return result("error", `reading the subscription failed: ${error.code ?? "sem_codigo"}`);
  if (!data) return result("skipped", "org_isenta");
  const reread = (data as { relida_em: string | null }).relida_em;
  const since = reread === null ? null : Date.parse(reread);
  if (since !== null && Date.now() - since < JANELA_DO_COALESCER_MS) {
    return { consumer_key: CONSUMER_KEY, status: "retry", retry_at: new Date(since + JANELA_DO_COALESCER_MS).toISOString(), detail: "coalescer" };
  }
  const r = await sincronizar(admin, row.organization_id);
  if (r.tipo === "falhou") {
    return r.transitorio
      ? result("error", `reading the provider failed: ${r.erro}`)
      : result("skipped", `leitura_nao_transitoria:${r.erro}`);
  }
  return result("ok", r.tipo);
}

export const cobrancaSinalHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "roda",
  events: ["cobranca.sinal"],
  handle,
};
