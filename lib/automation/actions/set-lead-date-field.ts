
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { audit } from "@/lib/audit";
import { localDay, organizationTimeZone } from "@/lib/automation/cron-de-data";
import { camposDeDataDoNegocio } from "@/lib/leads/campos-do-funil";
import { negocioAbertoDoContato } from "@/lib/leads/negocio-aberto-do-contato";
import { logger } from "@/lib/logger";

const TYPE = "set_lead_date_field";

type WithText = { [key: string]: unknown };


function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}


async function timezoneOfOrganization(ctx: ActionCtx): Promise<string> {
  const { data, error } = await ctx.admin
    .from("organizations")
    .select("timezone")
    .eq("id", ctx.organizationId)
    .maybeSingle();
  if (error) {
    logger.warn("[automation.set-lead-date-field] fuso da organização ilegível — usando o padrão", {
      organization_id: ctx.organizationId,
      rule_id: ctx.ruleId,
      error: error.message,
    });
    return organizationTimeZone(null);
  }
  return organizationTimeZone((data as { timezone?: string | null } | null)?.timezone);
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const pipelineId = text(config.pipeline_id);
  const field = text(config.campo);
  if (!pipelineId || !field) {
    return { type: TYPE, status: "skipped", detail: { reason: "missing_config" } };
  }



  const appointment = ctx.context.appointment as WithText | undefined;
  const start = text(appointment?.starts_at);
  if (!start) {
    return { type: TYPE, status: "skipped", detail: { reason: "sem_compromisso" } };
  }
  const instant = Date.parse(start);
  if (Number.isNaN(instant)) {
    return { type: TYPE, status: "skipped", detail: { reason: "data_do_compromisso_ilegivel" } };
  }

  const timezone = await timezoneOfOrganization(ctx);
  let data: string;
  try {
    data = localDay(new Date(instant), timezone);
  } catch {


    logger.warn("[automation.set-lead-date-field] fuso inválido — usando o padrão", {
      organization_id: ctx.organizationId,
      rule_id: ctx.ruleId,
      fuso: timezone,
    });
    data = localDay(new Date(instant), organizationTimeZone(null));
  }


  const lead = ctx.context.lead as WithText | undefined;
  const leadOfEvent =
    text(lead?.id) && text(lead?.pipeline_id) === pipelineId ? text(lead?.id) : "";
  const contactOfEvent =
    text((ctx.context.contact as WithText | undefined)?.id) ||
    text(lead?.contact_id) ||
    text(appointment?.contact_id);

  let leadId = leadOfEvent;
  if (!leadId) {
    if (!contactOfEvent) {
      return { type: TYPE, status: "skipped", detail: { reason: "sem_contato" } };
    }
    const open = await negocioAbertoDoContato(
      ctx.admin,
      ctx.organizationId,
      contactOfEvent,
      pipelineId,
    );
    if (!open) {
      return { type: TYPE, status: "skipped", detail: { reason: "sem_negocio_aberto" } };
    }
    leadId = open.id;
  }


  const { data: pipeline, error: errorPipeline } = await ctx.admin
    .from("crm_pipelines")
    .select("settings")
    .eq("id", pipelineId)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle();
  if (errorPipeline) {
    return { type: TYPE, status: "failed", error: errorPipeline.message };
  }
  const settings = (pipeline as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
  if (!camposDeDataDoNegocio(settings).some((definition) => definition.key === field)) {
    return { type: TYPE, status: "skipped", detail: { reason: "campo_nao_e_data" } };
  }


  const { data: stored, error } = await ctx.admin.rpc("fn_lead_anotar_campos", {
    p_org: ctx.organizationId,
    p_lead: leadId,
    p_campos: { [field]: data },
  });
  if (error) {
    return { type: TYPE, status: "failed", error: error.message };
  }


  if (stored === null || stored === undefined) {
    return { type: TYPE, status: "skipped", detail: { reason: "sem_negocio" } };
  }



  await audit({
    action: "lead.updated",
    organizationId: ctx.organizationId,
    resourceType: "crm_lead",
    resourceId: leadId,
    requestId: ctx.requestId,
    metadata: {
      origem: "automacao",
      regra_id: ctx.ruleId,
      regra: ctx.ruleName,
      campos: { [field]: data },
      data_do_compromisso: start,
    },
  });

  return {
    type: TYPE,
    status: "success",
    detail: { lead_id: leadId, campo: field, data },
  };
}

registerAction({ type: TYPE, execute });
