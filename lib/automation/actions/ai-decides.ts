
import { getAction, registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import type { DecisionOption } from "@/lib/automation/decider";
import { isAiDecideEnabled } from "@/lib/automation/ai-org-decides";
import { decideAction } from "@/lib/agent-engine/agent/action-decision";
import { logger } from "@/lib/logger";
import { errorMessage } from "@/lib/automation/actions/error-readable";

const TYPE = "ai_decide";

interface RawOption {
  id?: unknown;
  rotulo?: unknown;
  acao?: { type?: unknown; config?: unknown } | null;
}


function readOptions(config: Record<string, unknown>): DecisionOption[] | null {
  const raw = config.opcoes;
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const options: DecisionOption[] = [];
  for (const item of raw as RawOption[]) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    const label = typeof item?.rotulo === "string" ? item.rotulo.trim() : "";
    const type = typeof item?.acao?.type === "string" ? item.acao.type : "";
    if (!id || !label || !type) return null;
    const configOfAction =
      item.acao?.config && typeof item.acao.config === "object"
        ? (item.acao.config as Record<string, unknown>)
        : {};
    options.push({ id, rotulo: label, acao: { type: type, config: configOfAction } });
  }
  if (new Set(options.map((o) => o.id)).size !== options.length) return null;
  return options;
}


function contactOfContext(ctx: ActionCtx): string | null {
  const contact = ctx.context.contact as { id?: unknown } | undefined;
  if (contact && typeof contact.id === "string") return contact.id;
  const lead = ctx.context.lead as { contact_id?: unknown } | undefined;
  return lead && typeof lead.contact_id === "string" ? lead.contact_id : null;
}


async function postponeUntil(ctx: ActionCtx, config: Record<string, unknown>): Promise<string | null> {


  if ((await isAiDecideEnabled(ctx.admin, ctx.organizationId)) === false) return null;
  const options = readOptions(config);
  if (!options) return null;
  for (const option of options) {
    const target = getAction(option.acao.type);
    if (!target?.postponeUntil) continue;
    const until = await target.postponeUntil(ctx, option.acao.config ?? {});
    if (until) return until;
  }
  return null;
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {


  const toggle = await isAiDecideEnabled(ctx.admin, ctx.organizationId);
  if (toggle !== true) {
    const reason = toggle === false ? "ai_decide_desligado_na_empresa" : "ai_decide_interruptor_ilegivel";
    return { type: TYPE, status: "skipped", detail: { reason } };
  }


  if (config.custo_de_token !== true) {
    return { type: TYPE, status: "skipped", detail: { reason: "custo_de_token_nao_registrado" } };
  }
  const instruction = typeof config.instrucao === "string" ? config.instrucao.trim() : "";
  const options = readOptions(config);
  if (!instruction || !options) {
    return { type: TYPE, status: "failed", error: "config_invalida", detail: { reason: "config_invalida" } };
  }



  let decisao: Awaited<ReturnType<typeof decideAction>>;
  try {
    decisao = await decideAction({
      tenantId: ctx.organizationId,
      leadId: contactOfContext(ctx),
      instrucao: instruction,
      opcoes: options,
      contexto: ctx.context,
    });
  } catch (err) {
    const cause = errorMessage(err);
    logger.error("[automation.ai_decide] a IA não conseguiu decidir", {
      organizationId: ctx.organizationId,
      ruleId: ctx.ruleId,
      causa: cause,
    });
    return { type: TYPE, status: "failed", error: cause };
  }



  if (!decisao.ok) {
    return { type: TYPE, status: "failed", error: decisao.motivo, detail: { reason: decisao.motivo } };
  }


  const option = options.find((o) => o.id === decisao.escolha);
  if (!option) {


    return { type: TYPE, status: "failed", error: "escolha_fora_do_conjunto", detail: { reason: "escolha_fora_do_conjunto" } };
  }
  const executor = option.acao.type === TYPE ? undefined : getAction(option.acao.type);
  if (!executor) {
    return {
      type: TYPE,
      status: "failed",
      error: "acao_alvo_desconhecida",
      detail: { reason: "acao_alvo_desconhecida", escolha: option.id },
    };
  }

  let result: ActionResultDetail;
  try {
    result = await executor.execute(ctx, option.acao.config ?? {});
  } catch (err) {
    return {
      type: TYPE,
      status: "failed",
      error: errorMessage(err),
      detail: { escolha: option.id, acao_alvo: option.acao.type },
    };
  }



  return {
    ...result,
    type: TYPE,
    detail: { ...(result.detail ?? {}), escolha: option.id, rotulo: option.rotulo, acao_alvo: option.acao.type },
  };
}

registerAction({ type: TYPE, postponeUntil, execute });
