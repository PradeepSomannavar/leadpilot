import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { metaLeadActivation, leadCreatedAfterActivation } from "@/lib/conversions/ativacao-lead-meta";
import { readMetaLeadSubmittedProof } from "@/lib/leads/prova-meta-lead-submitted";
import { readCredential } from "@/lib/plataformas-de-anuncio/credenciais";
import { transportFor } from "@/lib/plataformas-de-anuncio/registry";
import { createAdminClient } from "@/lib/supabase/admin";

const KEY = "conversoes.nascimento_meta";
const WAIT_MS = 5 * 60 * 1000;

async function checkActivation(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  createdIn: string,
): Promise<"liberado" | "desativado" | "anterior" | "indisponivel"> {
  const { data, error } = await admin
    .from("organizations")
    .select("meta_lead_birth_enabled_at")
    .eq("id", orgId)
    .maybeSingle();
  if (error) return "indisponivel";
  const rowLocal = data as unknown as { meta_lead_birth_enabled_at?: unknown } | null;
  if (!rowLocal || metaLeadActivation(rowLocal.meta_lead_birth_enabled_at) === null) return "desativado";
  return leadCreatedAfterActivation(rowLocal.meta_lead_birth_enabled_at, createdIn)
    ? "liberado"
    : "anterior";
}

function result(status: HandlerResult["status"], detail?: string): HandlerResult {
  return { consumer_key: KEY, status, detail };
}
function retry(detail: string): HandlerResult {
  return {
    consumer_key: KEY,
    status: "retry",
    retry_at: new Date(Date.now() + WAIT_MS).toISOString(),
    detail,
  };
}

async function handle(row: EventRow): Promise<HandlerResult> {
  if (row.entity_kind !== "crm_lead" || !row.entity_id)
    return result("skipped", "entidade_invalida");
  if (
    row.event_type === "ad_conversion.retry_requested" &&
    row.payload.event_name !== "LeadSubmitted"
  )
    return result("skipped", "outro_evento");
  if (row.event_type !== "lead.created" && row.event_type !== "ad_conversion.retry_requested")
    return result("skipped", "outro_evento");

  const admin = createAdminClient();
  try {
    const { data: lead, error: leadError } = await admin
      .from("crm_leads")
      .select("id,contact_id,created_at,source_metadata")
      .eq("organization_id", row.organization_id)
      .eq("id", row.entity_id)
      .maybeSingle();
    if (leadError) return retry("leitura_do_lead");
    if (!lead) return result("skipped", "lead_inexistente");
    const proof = readMetaLeadSubmittedProof(lead.source_metadata);
    if (!proof) return result("skipped", "sem_prova_causal");
    if (!lead.contact_id) return result("skipped", "sem_contato");

    const { data: clickCurrent, error: clickError } = await admin
      .from("meta_ctwa_click_dispatches")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("ctwa_clid", proof.ctwa_clid)
      .maybeSingle();
    if (clickError) return retry("leitura_do_clique");
    if (clickCurrent) return result("skipped", "clique_assumido_pelo_novo_consumidor");

    const activation = await checkActivation(admin, row.organization_id, lead.created_at);
    if (activation === "indisponivel") return retry("leitura_da_ativacao");
    if (activation === "desativado") return result("skipped", "lead_submitted_desativado");
    if (activation === "anterior") return result("skipped", "anterior_ativacao");

    const { data: message, error: messageError } = await admin
      .from("messages")
      .select("direction,contact_id,conversation_id,created_at,metadata")
      .eq("organization_id", row.organization_id)
      .eq("id", proof.message_id)
      .maybeSingle();
    if (messageError) return retry("leitura_da_mensagem");
    const anchor = (message?.metadata as Record<string, unknown> | null)?.meta_ctwa_message_v1;
    if (
      !message ||
      message.direction !== "inbound" ||
      message.contact_id !== lead.contact_id ||
      message.conversation_id !== proof.conversation_id ||
      Date.parse(message.created_at) !== Date.parse(proof.captured_at) ||
      !anchor ||
      typeof anchor !== "object" ||
      (anchor as Record<string, unknown>).platform !== "meta_ads" ||
      (anchor as Record<string, unknown>).source_type !== "ad" ||
      (anchor as Record<string, unknown>).ctwa_clid !== proof.ctwa_clid
    )
      return result("skipped", "prova_nao_confere_com_mensagem");

    const { data: contact, error: contactError } = await admin
      .from("contacts")
      .select("phone_number")
      .eq("organization_id", row.organization_id)
      .eq("id", lead.contact_id)
      .maybeSingle();
    if (contactError) return retry("leitura_do_contato");

    const { data: claim, error: claimError } = await admin.rpc("fn_claim_meta_lead_submitted", {
      p_org: row.organization_id,
      p_lead: lead.id,
    });
    if (claimError) return retry("claim_indisponivel");
    const ownership = claim as { acquired?: boolean; token?: string; status?: string } | null;
    if (!ownership?.acquired || !ownership.token) {
      if (ownership?.status === "busy") return retry("lease_vigente");
      if (ownership?.status === "invalid_ledger") return result("error", "ledger_invalido");
      return result("skipped", ownership?.status === "sent" ? "ja_enviada" : "sem_prova_causal");
    }

    const complete = async (
      status: "sent" | "skipped" | "error",
      reason: string | null,
      detail: string | null,
    ): Promise<HandlerResult> => {
      const { data, error } = await admin.rpc("fn_settle_meta_lead_submitted", {
        p_org: row.organization_id,
        p_lead: lead.id,
        p_token: ownership.token,
        p_status: status,
        p_reason: reason,
        p_detail: detail,
      });
      if (error || data !== true) return retry("settlement_indisponivel");
      return result(
        status === "sent" ? "ok" : status === "error" ? "error" : "skipped",
        reason ?? undefined,
      );
    };

    const credential = await readCredential(admin, row.organization_id, "meta_ads", {
      exigirAcaoDeVenda: false,
    });
    if (!credential.ok) {
      if (credential.motivo === "leitura_indisponivel") {
        const settled = await complete("skipped", "nova_tentativa_agendada", credential.motivo);
        return settled.status === "skipped" ? retry(credential.motivo) : settled;
      }
      return await complete("skipped", credential.motivo, null);
    }
    const transport = transportFor("meta_ads");
    if (!transport) return await complete("skipped", "plataforma_sem_transporte", null);

    const stillActive = await checkActivation(admin, row.organization_id, lead.created_at);
    if (stillActive === "indisponivel") {
      const settled = await complete("skipped", "nova_tentativa_agendada", "leitura_da_ativacao");
      return settled.status === "skipped" ? retry("leitura_da_ativacao") : settled;
    }
    if (stillActive !== "liberado")
      return await complete(
        "skipped",
        stillActive === "anterior" ? "anterior_ativacao" : "lead_submitted_desativado",
        null,
      );

    const sending = await transport.enviar(credential.credencial, {
      organizationId: row.organization_id,
      leadId: lead.id,
      evento: "LeadSubmitted",
      eventoNaPlataforma: "LeadSubmitted",
      eventoId: `${lead.id}:LeadSubmitted`,
      ocorridoEm: new Date(lead.created_at),
      cliqueDeOrigem: proof.ctwa_clid,
      telefone: contact?.phone_number ?? null,
      valorCentavos: null,
      moeda: "",
    });
    if (sending.tipo === "transitorio" || sending.tipo === "processando") {
      const reasonLocal =
        sending.tipo === "processando" ? "aguardando_processamento" : "nova_tentativa_agendada";
      const settled = await complete("skipped", reasonLocal, sending.detalhe);
      return settled.status === "skipped" ? retry(reasonLocal) : settled;
    }
    if (sending.tipo === "permanente")
      return await complete("error", "recusado_pela_plataforma", sending.detalhe);
    return await complete(
      credential.credencial.testEventCode ? "skipped" : "sent",
      credential.credencial.testEventCode ? "evento_de_teste" : null,
      null,
    );
  } catch {
    return retry("falha_no_processamento");
  }
}

export const metaLeadCreationConversionHandler: EventHandler = {
  key: KEY,
  naOrgParada: "pula",
  events: ["lead.created", "ad_conversion.retry_requested"],
  handle,
};
