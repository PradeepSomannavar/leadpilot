
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { organizationCurrency } from "@/lib/catalog/org-currency";
import { audit } from "@/lib/audit";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

import { wonDealOrderTicket, WON_DEAL_ORDER_TICKET_ORIGIN } from "./deal-won-service-order";


export const WON_DEAL_ORDER_TICKET_KEY = "financeiro.comanda-do-ganho.v1";


export const WON_DEAL_ORDER_TICKET_BINDING_KEY = "comanda_no_ganho";


export const MOEDA_PADRAO_DO_LEAD = "BRL";

const result = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: WON_DEAL_ORDER_TICKET_KEY,
  status,
  detail,
});

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

async function handle(row: EventRow): Promise<HandlerResult> {
  const leadId = text(row.payload.lead_id) ?? text(row.entity_id);
  if (!leadId) return result("skipped", "sem_negocio");

  const admin = createAdminClient();
  const { data: lead, error: errorRead } = await admin
    .from("crm_leads")
    .select("status, pipeline_id, contact_id, owner_user_id, value_cents, currency")
    .eq("id", leadId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (errorRead) return result("error", `negocio: ${errorRead.message}`);
  if (!lead) return result("skipped", "negocio_nao_encontrado");

  const dealLocal = lead as {
    status: string | null;
    pipeline_id: string | null;
    contact_id: string | null;
    owner_user_id: string | null;
    value_cents: number | string | null;
    currency: string | null;
  };


  if (dealLocal.status !== "won") return result("skipped", "negocio_nao_ganho");

  const pipelineId = text(dealLocal.pipeline_id);
  if (!pipelineId) return result("skipped", "sem_funil");

  const { data: pipeline, error: errorPipeline } = await admin
    .from("crm_pipelines")
    .select("name, vocabulary, settings")
    .eq("id", pipelineId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (errorPipeline) return result("error", `funil: ${errorPipeline.message}`);

  const rowOfPipeline = pipeline as { name?: unknown; vocabulary?: unknown; settings?: unknown } | null;
  const settings = rowOfPipeline?.settings;
  const enabled =
    settings !== null &&
    typeof settings === "object" &&
    (settings as Record<string, unknown>)[WON_DEAL_ORDER_TICKET_BINDING_KEY] === true;
  if (!enabled) return result("skipped", "comanda_no_ganho_desligada");


  if (!(await isModuleEnabled(admin, "financeiro"))) {
    return result("skipped", "modulo_financeiro_nao_instalado");
  }



  const vocabularyLocal = rowOfPipeline?.vocabulary as Record<string, unknown> | null | undefined;
  const description = [text(vocabularyLocal?.deal) ?? "Deal", text(rowOfPipeline?.name)]
    .filter(Boolean)
    .join(" · ");



  const currencyOfDeal = text(dealLocal.currency);
  const currencyDeclared = currencyOfDeal && currencyOfDeal !== MOEDA_PADRAO_DO_LEAD
    ? currencyOfDeal
    : null;
  if (currencyDeclared) {
    const currencyFromOrg = await organizationCurrency(admin, row.organization_id);
    if (currencyDeclared !== currencyFromOrg) {
      return result("skipped", `moeda_divergente:${currencyDeclared}!=${currencyFromOrg}`);
    }
  }

  const outcome = await wonDealOrderTicket(admin, {
    organizationId: row.organization_id,
    leadId,
    contactId: text(dealLocal.contact_id),
    // O valor SEMPRE do banco, nunca do payload: o payload é forjável (acima).
    valorCents: dealLocal.value_cents,
    descricao: description,


    userId: text(dealLocal.owner_user_id),
  });

  switch (outcome.estado) {
    case "criado":


      await audit({
        action: "comanda.aberta",
        organizationId: row.organization_id,
        resourceType: "sale",
        resourceId: outcome.comandaId,
        metadata: {
          origem: WON_DEAL_ORDER_TICKET_ORIGIN,
          number: outcome.numero,
          lead_id: leadId,
          value_cents: outcome.valorCents,
        },
      });
      return result("ok", `criado:${outcome.numero}`);
    case "ja_existia":
      return result("ok", "ja_existia");
    case "ignorado":
      return result("skipped", outcome.motivo);
    default:
      return result("error", outcome.erro);
  }
}

/** O consumidor de `lead.won`. */
export const wonDealOrderTicketHandler: EventHandler = {
  key: WON_DEAL_ORDER_TICKET_KEY,
  naOrgParada: "roda",
  events: ["lead.won"],
  handle,
};
