/** O CASO ABERTO APARECE NA CENTRAL NA HORA — e sai quando fecha. */
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

const CONSUMER_KEY = "escalacao.caso-na-central";
const ESPERA_MS = 5 * 60 * 1000;

const resultado = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
});

const tentarDeNovo = (detail: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status: "retry",
  retry_at: new Date(Date.now() + ESPERA_MS).toISOString(),
  detail,
});

async function abrir(row: EventRow, caseId: string): Promise<HandlerResult> {
  const admin = createAdminClient();

  // O caso pode ter mudado antes de o evento ser drenado: se ele já não espera
  // uma pessoa (fechou, ou a pessoa já pediu algo ao cliente), avisar é ruído …
  const { data: caso, error } = await admin
    .from("agent_cases")
    .select("status")
    .eq("organization_id", row.organization_id)
    .eq("id", caseId)
    .maybeSingle();
  if (error) return tentarDeNovo(`reading the case failed: ${error.message}`);
  const status = (caso as { status?: string } | null)?.status;
  if (status !== "awaiting_human") return resultado("skipped", "caso_nao_espera_pessoa");

  // Um aviso aberto por caso: o mesmo evento reprocessado não empilha itens.
  const { data: jaAberto, error: erroDaBusca } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", row.organization_id)
    .eq("kind", "other")
    .eq("ref_kind", "agent_case")
    .eq("ref_id", caseId)
    .in("status", ["open", "ack"])
    .limit(1);
  if (erroDaBusca) return tentarDeNovo(`looking up open notification failed: ${erroDaBusca.message}`);
  if ((jaAberto ?? []).length > 0) return resultado("skipped", "aviso_ja_aberto");

  // Idioma da organização; leitura que falha não derruba o aviso (sai em
  // português, como o resto da Central sem idioma).
  const { data: org } = await admin
    .from("organizations")
    .select("locale")
    .eq("id", row.organization_id)
    .maybeSingle();
  const idioma = normalizarIdioma((org as { locale?: string | null } | null)?.locale);

  const { error: erroDoInsert } = await admin.from("agent_inbox_items").insert({
    organization_id: row.organization_id,
    kind: "other",
    // `warn` e não `critical`, como o `case_stale`: há um cliente esperando,
    // mas nada quebrou.
    severity: "warn",
    title: traduzir("The AI asked the team for help", idioma),
    body: traduzir("Open the case to reply. The AI keeps assisting the client in the meantime.", idioma),
    ref_kind: "agent_case",
    ref_id: caseId,
  });
  if (erroDoInsert) return tentarDeNovo(`notification didn't reach the Hub: ${erroDoInsert.message}`);
  return resultado("ok", "aviso_aberto");
}

async function fechar(row: EventRow, caseId: string): Promise<HandlerResult> {
  const { data, error } = await createAdminClient()
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: new Date().toISOString() })
    .eq("organization_id", row.organization_id)
    .eq("kind", "other")
    .eq("ref_kind", "agent_case")
    .eq("ref_id", caseId)
    .in("status", ["open", "ack"])
    .select("id");
  if (error) return tentarDeNovo(`notification didn't leave the Hub: ${error.message}`);
  const fechados = (data ?? []).length;
  return resultado(fechados > 0 ? "ok" : "skipped", fechados > 0 ? "aviso_resolvido" : "sem_aviso_aberto");
}

async function handle(row: EventRow): Promise<HandlerResult> {
  const caseId =
    (typeof row.payload?.case_id === "string" ? row.payload.case_id : null) ?? row.entity_id;
  if (!caseId) return resultado("skipped", "sem_caso");
  return row.event_type === "ai.case_opened" ? abrir(row, caseId) : fechar(row, caseId);
}

export const casoNaCentralHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "roda",
  events: ["ai.case_opened", "ai.case_closed"],
  handle,
};
