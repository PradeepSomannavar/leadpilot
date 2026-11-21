/**
 * Ação `set_lead_date_field` — a data do atendimento vira um campo de DATA do
 * negócio (issue #3727).
 */
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { audit } from "@/lib/audit";
import { diaLocal, fusoDaOrganizacao } from "@/lib/automation/cron-de-data";
import { camposDeDataDoNegocio } from "@/lib/leads/campos-do-funil";
import { negocioAbertoDoContato } from "@/lib/leads/negocio-aberto-do-contato";
import { logger } from "@/lib/logger";

const TIPO = "set_lead_date_field";

type ComTexto = { [chave: string]: unknown };

/** String aparada, ou `""` — o `jsonb` do contexto não promete tipo nenhum. */
function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

/** O fuso que vale para a organização. */
async function fusoDaOrganizacaoDa(ctx: ActionCtx): Promise<string> {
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
    return fusoDaOrganizacao(null);
  }
  return fusoDaOrganizacao((data as { timezone?: string | null } | null)?.timezone);
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const pipelineId = texto(config.pipeline_id);
  const campo = texto(config.campo);
  if (!pipelineId || !campo) {
    return { type: TIPO, status: "skipped", detail: { reason: "missing_config" } };
  }

  // Sem compromisso no contexto a ação não tem o que gravar. Recusar é melhor
  // que gravar "hoje":
  const compromisso = ctx.context.appointment as ComTexto | undefined;
  const inicio = texto(compromisso?.starts_at);
  if (!inicio) {
    return { type: TIPO, status: "skipped", detail: { reason: "sem_compromisso" } };
  }
  const instante = Date.parse(inicio);
  if (Number.isNaN(instante)) {
    return { type: TIPO, status: "skipped", detail: { reason: "data_do_compromisso_ilegivel" } };
  }

  const fuso = await fusoDaOrganizacaoDa(ctx);
  let data: string;
  try {
    data = diaLocal(new Date(instante), fuso);
  } catch {
    // `partesNoFuso` lança em fuso inexistente (o campo digitado errado em
    // Configurações).
    logger.warn("[automation.set-lead-date-field] fuso inválido — usando o padrão", {
      organization_id: ctx.organizationId,
      rule_id: ctx.ruleId,
      fuso,
    });
    data = diaLocal(new Date(instante), fusoDaOrganizacao(null));
  }

  // ─── Qual negócio ───────────────────────────────────────────────────────
  const lead = ctx.context.lead as ComTexto | undefined;
  const leadDoEvento =
    texto(lead?.id) && texto(lead?.pipeline_id) === pipelineId ? texto(lead?.id) : "";
  const contatoDoEvento =
    texto((ctx.context.contact as ComTexto | undefined)?.id) ||
    texto(lead?.contact_id) ||
    texto(compromisso?.contact_id);

  let leadId = leadDoEvento;
  if (!leadId) {
    if (!contatoDoEvento) {
      return { type: TIPO, status: "skipped", detail: { reason: "sem_contato" } };
    }
    const aberto = await negocioAbertoDoContato(
      ctx.admin,
      ctx.organizationId,
      contatoDoEvento,
      pipelineId,
    );
    if (!aberto) {
      return { type: TIPO, status: "skipped", detail: { reason: "sem_negocio_aberto" } };
    }
    leadId = aberto.id;
  }

  // ─── O campo tem de ser DATA do NEGÓCIO neste funil ──────────────────────
  const { data: funil, error: erroFunil } = await ctx.admin
    .from("crm_pipelines")
    .select("settings")
    .eq("id", pipelineId)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle();
  if (erroFunil) {
    return { type: TIPO, status: "failed", error: erroFunil.message };
  }
  const settings = (funil as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
  if (!camposDeDataDoNegocio(settings).some((definicao) => definicao.key === campo)) {
    return { type: TIPO, status: "skipped", detail: { reason: "campo_nao_e_data" } };
  }

  // ─── A escrita ──────────────────────────────────────────────────────────
  const { data: gravado, error } = await ctx.admin.rpc("fn_lead_anotar_campos", {
    p_org: ctx.organizationId,
    p_lead: leadId,
    p_campos: { [campo]: data },
  });
  if (error) {
    return { type: TIPO, status: "failed", error: error.message };
  }
  // Nulo = negócio inexistente OU de outra organização: nada foi lido, nada foi
  // gravado, e a ação não anuncia alteração que não houve.
  if (gravado === null || gravado === undefined) {
    return { type: TIPO, status: "skipped", detail: { reason: "sem_negocio" } };
  }

  // Muta o card, então audita — o DoD do repo pede audit em mutação relevante, e
  // este caminho não passa pelo `updateLeadHandler`, que é quem audita o PATCH.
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
      campos: { [campo]: data },
      data_do_compromisso: inicio,
    },
  });

  return {
    type: TIPO,
    status: "success",
    detail: { lead_id: leadId, campo, data },
  };
}

registerAction({ type: TIPO, execute });
