import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { metaLeadActivation, leadCreatedAfterActivation } from "./ativacao-lead-meta";
import { readCredential } from "@/lib/plataformas-de-anuncio/credenciais";
import { transportFor } from "@/lib/plataformas-de-anuncio/registry";
import { createAdminClient } from "@/lib/supabase/admin";

const KEY = "conversoes.clique_meta";
const WAIT_MS = 5 * 60 * 1000;
const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

const result = (status: HandlerResult["status"], detail: string): HandlerResult => ({
  consumer_key: KEY,
  status,
  detail,
});
const retry = (detail: string): HandlerResult => ({
  ...result("retry", detail),
  retry_at: new Date(Date.now() + WAIT_MS).toISOString(),
});

async function handle(row: EventRow): Promise<HandlerResult> {
  const fromMessage = row.event_type === "message.received";
  const fromRetry = row.event_type === "ad_conversion.click_retry_requested";
  if (!fromMessage && !fromRetry) return result("skipped", "outro_evento");
  const messageId = row.payload.message_id;
  const clickId = row.payload.click_id;
  if (
    fromMessage &&
    (row.entity_kind !== "message" ||
      row.entity_id !== messageId ||
      typeof messageId !== "string" ||
      !uuid.test(messageId))
  )
    return result("skipped", "sem_mensagem");
  if (
    fromRetry &&
    (row.entity_kind !== "meta_ctwa_click" ||
      typeof clickId !== "string" ||
      !uuid.test(clickId) ||
      row.entity_id !== clickId)
  )
    return result("skipped", "sem_clique");

  const admin = createAdminClient();
  try {
    const { data: click, error: clickError } = await admin
      .from("meta_ctwa_click_dispatches")
      .select(
        "id,contact_id,first_message_id,ctwa_clid,captured_at,activation_at_capture,status,event_id",
      )
      .eq("organization_id", row.organization_id)
      .eq(fromMessage ? "first_message_id" : "id", fromMessage ? messageId : clickId)
      .maybeSingle();
    if (clickError) return retry("leitura_do_clique");
    if (!click) return result("skipped", fromMessage ? "sem_clique_novo" : "clique_inexistente");
    if (click.status === "sent") return result("skipped", "ja_enviada");
    if (
      !click.activation_at_capture ||
      !leadCreatedAfterActivation(click.activation_at_capture, click.captured_at)
    )
      return result("skipped", "lead_submitted_desativado_no_clique");
    if (click.event_id !== `${click.id}:LeadSubmitted`)
      return result("error", "identidade_do_clique_invalida");

    const checkActivation = async (): Promise<"liberado" | "desativado" | "indisponivel"> => {
      const { data: org, error } = await admin
        .from("organizations")
        .select("meta_lead_birth_enabled_at")
        .eq("id", row.organization_id)
        .maybeSingle();
      if (error) return "indisponivel";
      const current = (org as { meta_lead_birth_enabled_at?: unknown } | null)
        ?.meta_lead_birth_enabled_at;
      return metaLeadActivation(current) !== null &&
        metaLeadActivation(current) === metaLeadActivation(click.activation_at_capture)
        ? "liberado"
        : "desativado";
    };
    const { data: claim, error: claimError } = await admin.rpc("fn_claim_meta_ctwa_click", {
      p_org: row.organization_id,
      p_click: click.id,
    });
    if (claimError) return retry("claim_indisponivel");
    const ownership = claim as { acquired?: boolean; token?: string; status?: string } | null;
    if (!ownership?.acquired || !ownership.token) {
      if (ownership?.status === "busy") return retry("lease_vigente");
      if (ownership?.status === "sent") return result("skipped", "ja_enviada");
      if (ownership?.status === "legacy_sent")
        return result("skipped", "lead_submitted_legado_enviado");
      return result("error", ownership?.status ?? "claim_recusado");
    }

    const complete = async (
      status: "sent" | "skipped" | "error",
      reason: string | null,
      detail: string | null,
    ): Promise<HandlerResult> => {
      const { data, error } = await admin.rpc("fn_settle_meta_ctwa_click", {
        p_org: row.organization_id,
        p_click: click.id,
        p_token: ownership.token,
        p_status: status,
        p_reason: reason,
        p_detail: detail,
      });
      if (error || data !== true) return retry("settlement_indisponivel");
      return result(
        status === "sent" ? "ok" : status === "error" ? "error" : "skipped",
        reason ?? "enviado",
      );
    };

    const activation = await checkActivation();
    if (activation === "indisponivel") {
      const settled = await complete("skipped", "nova_tentativa_agendada", "leitura_da_ativacao");
      return settled.status === "skipped" ? retry("leitura_da_ativacao") : settled;
    }
    if (activation === "desativado")
      return await complete("skipped", "lead_submitted_desativado", null);

    const { data: contact, error: contactError } = await admin
      .from("contacts")
      .select("phone_number")
      .eq("organization_id", row.organization_id)
      .eq("id", click.contact_id)
      .maybeSingle();
    if (contactError) return retry("leitura_do_contato");
    if (!contact) return await complete("skipped", "contato_excluido", null);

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

    const stillActive = await checkActivation();
    if (stillActive === "indisponivel") {
      const settled = await complete("skipped", "nova_tentativa_agendada", "leitura_da_ativacao");
      return settled.status === "skipped" ? retry("leitura_da_ativacao") : settled;
    }
    if (stillActive !== "liberado")
      return await complete("skipped", "lead_submitted_desativado", null);

    const sending = await transport.enviar(credential.credencial, {
      organizationId: row.organization_id,
      leadId: null,
      evento: "LeadSubmitted",
      eventoNaPlataforma: "LeadSubmitted",
      eventoId: click.event_id,
      ocorridoEm: new Date(click.captured_at),
      cliqueDeOrigem: click.ctwa_clid,
      telefone: contact.phone_number,
      valorCentavos: null,
      moeda: "",
    });
    if (sending.tipo === "transitorio" || sending.tipo === "processando") {
      const reason =
        sending.tipo === "processando" ? "aguardando_processamento" : "nova_tentativa_agendada";
      const settled = await complete("skipped", reason, sending.detalhe);
      return settled.status === "skipped" ? retry(reason) : settled;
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

export const metaClickConversionHandler: EventHandler = {
  key: KEY,
  naOrgParada: "pula",
  events: ["message.received", "ad_conversion.click_retry_requested"],
  handle,
};
