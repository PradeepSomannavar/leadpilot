
import type { SupabaseClient } from "@supabase/supabase-js";

import { loadTeamSummary, leadFromContext } from "../event-summary";
import type { ActionCtx, ActionExecutor, ActionResultDetail } from "../types";
import { registerAction } from "@/lib/automation/actions";
import type { NoticeTemplate } from "@/lib/escalation/notice-template";

const TYPE = "notify_team";


interface ConfigNotifyTeam {
  canal?: string;
}


interface TeamNumber {
  channel_session_id: string;
  telefone_destino: string;

  modelo_id: string | null;
}


interface TeamChannel {
  id: string;
  status: string;
  archived_at: string | null;
  provider: string;

  metadata: unknown;
}

type Admin = SupabaseClient;


async function numberOfTeam(admin: Admin, organizationId: string): Promise<TeamNumber | null> {
  const { data } = await admin
    .from("case_notice_settings")
    .select("channel_session_id, telefone_destino:destination_phone, ligado:enabled, modelo_id:template_id")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (data === null) return null;
  const row = data as {
    channel_session_id: string | null;
    telefone_destino: string | null;
    ligado: boolean | null;
    modelo_id?: string | null;
  };
  if (row.ligado !== true) return null;
  if (typeof row.channel_session_id !== "string" || row.channel_session_id === "") return null;
  if (typeof row.telefone_destino !== "string" || row.telefone_destino === "") return null;
  return {
    channel_session_id: row.channel_session_id,
    telefone_destino: row.telefone_destino,
    modelo_id: row.modelo_id ?? null,
  };
}


async function channelOfTeam(
  admin: Admin,
  organizationId: string,
  channelId: string,
): Promise<TeamChannel | null> {
  const { data } = await admin
    .from("channel_sessions")
    .select("id, status, archived_at, provider, metadata")
    .eq("organization_id", organizationId)
    .eq("id", channelId)
    .maybeSingle();
  if (data === null) return null;
  const row = data as {
    id?: string;
    status?: string | null;
    archived_at?: string | null;
    provider?: string | null;
    metadata?: unknown;
  };
  const off =
    typeof row.metadata === "object" &&
    row.metadata !== null &&
    (row.metadata as { disabled?: unknown }).disabled === true;
  return {
    id: typeof row.id === "string" ? row.id : channelId,
    status: typeof row.status === "string" ? row.status : "",
    archived_at: typeof row.archived_at === "string" ? row.archived_at : null,
    provider: typeof row.provider === "string" ? row.provider : "",
    metadata: off ? row.metadata : null,
  };
}


async function reasonOfBlockOfChannel(
  channel: TeamChannel,
  template: NoticeTemplate | null,
): Promise<string | null> {
  if (channel.archived_at !== null) return "canal_arquivado";
  if (channel.status !== "WORKING") return "canal_pausado";
  if (channel.metadata !== null) return "canal_desligado";
  if (channel.provider === "") return "canal_sem_provedor";
  if (!(await acceptsTextFree(channel)) && template === null) return "canal_nao_aceita_texto_livre";
  return null;
}

async function acceptsTextFree(channel: TeamChannel): Promise<boolean> {
  const { capabilitiesOf } = await import("@/lib/channels/capabilities");
  return capabilitiesOf(channel.provider as never).freeformOutsideWindow;
}


async function templateIfChannelRequires(
  admin: Admin,
  organizationId: string,
  channel: TeamChannel,
  number: TeamNumber,
): Promise<NoticeTemplate | null> {
  if (channel.provider === "" || number.modelo_id === null) return null;
  if (await acceptsTextFree(channel)) return null;
  const { loadNoticeTemplate: loadTemplateOfNotice } = await import("@/lib/escalation/notice-template");
  const assessment = await loadTemplateOfNotice(admin, {
    organizationId,
    channelSessionId: channel.id,
    modeloId: number.modelo_id,
  });
  return assessment.ok ? assessment.modelo : null;
}

function emptySummary(motivo: string): ActionResultDetail {
  return { type: TYPE, status: "skipped", detail: { reason: motivo } };
}


async function sendsByWhatsApp(
  ctx: ActionCtx,
  summary: string,
): Promise<ActionResultDetail> {
  const number = await numberOfTeam(ctx.admin, ctx.organizationId);
  if (number === null) {

    return { type: TYPE, status: "skipped", detail: { reason: "sem_numero_de_aviso_cadastrado" } };
  }
  const channel = await channelOfTeam(ctx.admin, ctx.organizationId, number.channel_session_id);
  if (channel === null) {
    return { type: TYPE, status: "skipped", detail: { reason: "canal_da_equipe_nao_encontrado" } };
  }
  const template = await templateIfChannelRequires(ctx.admin, ctx.organizationId, channel, number);
  const bloqueio = await reasonOfBlockOfChannel(channel, template);
  if (bloqueio !== null) {
    return { type: TYPE, status: "skipped", detail: { reason: bloqueio } };
  }

  const { createNoticeTransport: createNoticeTransport } = await import("@/lib/escalation/notice-on-support.handler");
  const transport = await createNoticeTransport(ctx.admin as never);
  if (!(await transport.configurado(ctx.organizationId, channel as never))) {
    return { type: TYPE, status: "skipped", detail: { reason: "canal_sem_chave" } };
  }
  const destination = await transport.resolveDestino(ctx.organizationId, channel as never, number.telefone_destino);
  if (destination === null) {
    return { type: TYPE, status: "failed", detail: { reason: "telefone_da_equipe_invalido" } };
  }

  const now = new Date();


  try {
    if (template) {
      await transport.envia(ctx.organizationId, channel as never, destination, summary, { modelo: template });
    } else {
      await transport.envia(ctx.organizationId, channel as never, destination, summary);
    }
  } catch (err) {
    return {
      type: TYPE,
      status: "failed",
      detail: { reason: "whatsapp_falhou", error: String(err instanceof Error ? err.message : err) },
    };
  }



  const { createChannelPacing: createPacingOfChannel } = await import("@/lib/agent-engine/pacing/ledger-supabase");
  await (await createPacingOfChannel(ctx.admin)).registraEnvio(ctx.organizationId, channel.id, now);

  return {
    type: TYPE,
    status: "success",
    detail: { reason: "whatsapp_enviado", canal: "whatsapp", ...(template ? { modelo: template.name } : {}) },
  };
}


async function decideWait(ctx: ActionCtx): Promise<string | null> {
  const number = await numberOfTeam(ctx.admin, ctx.organizationId);
  if (number === null) return null;
  const channel = await channelOfTeam(ctx.admin, ctx.organizationId, number.channel_session_id);
  if (channel === null) return null;
  const template = await templateIfChannelRequires(ctx.admin, ctx.organizationId, channel, number);
  if ((await reasonOfBlockOfChannel(channel, template)) !== null) return null;
  const { createChannelPacing: createPacingOfChannel } = await import("@/lib/agent-engine/pacing/ledger-supabase");
  const pacing = await createPacingOfChannel(ctx.admin);
  const decision = await pacing.decide(ctx.organizationId, channel.id, new Date());
  if (decision.liberado) return null;
  return decision.liberaEm.toISOString();
}


function channelUnknown(config: Record<string, unknown>): boolean {
  const raw = (config as ConfigNotifyTeam).canal;
  return raw !== undefined && raw !== "whatsapp";
}

export async function executeNotifyTeam(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  if (channelUnknown(config)) {
    return { type: TYPE, status: "failed", detail: { reason: "canal_nao_suportado" } };
  }

  const lead = leadFromContext(ctx.context.lead);
  if (lead === null) return emptySummary("sem_negocio_no_evento");

  const summary = await loadTeamSummary({
    admin: ctx.admin,
    organizationId: ctx.organizationId,
    regra: ctx.ruleName,
    contexto: ctx.context,
  });


  if (summary === null || summary.trim() === "") return emptySummary("sem_resumo_para_enviar");

  return sendsByWhatsApp(ctx, summary);
}


const executor: ActionExecutor = {
  type: TYPE,
  postponeUntil: decideWait,
  execute: executeNotifyTeam,
};

registerAction(executor);
