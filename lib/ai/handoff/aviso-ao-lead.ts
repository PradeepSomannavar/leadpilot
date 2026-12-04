import type { ServiceBoundary } from "@/lib/atendimento/fronteira";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import {
  motivoDoAviso,
  textoDoAviso,
  type MotivoDoAviso as MotivoDaFrase,
} from "@/lib/escalacao/aviso-ao-lead";
import { comecaComPalavraDeSaida } from "@/lib/opt-out/deteccao";
import { lerFraseDoAvisoConfigurada } from "@/lib/escalacao/frase-do-aviso-configurada";
import { carregarRosterDeAtendimento, podeAssumirAgora } from "@/lib/escalacao/atendentes";


import type {
  DesfechoDoAvisoAoCliente,
  MotivoDoAviso as MotivoDoAvisoDaPassagem,
  OrigemDaPassagem,
} from "@/lib/escalacao/passagem";
import type { QuemPodeAssumir } from "@/lib/escalacao/disponibilidade";
import { logger } from "@/lib/logger";


const NOTIFICATION_ACTOR = "handoff-orchestrator";


const NOTIFICATION_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface AvisoDoCrmInput {
  serviceBoundary?: ServiceBoundary;
  organizationId: string;
  conversationId: string;

  contactId: string;

  reason: string;

  origem?: OrigemDaPassagem;
}


const DELIVERED_STATUS = new Set(["sent", "delivered", "read"]);


export type DesfechoDoAvisoDoCrm = DesfechoDoAvisoAoCliente;


const ERROR_CODE: Readonly<Record<string, MotivoDoAvisoDaPassagem>> = {
  pre_go_live: "pre_go_live",
  pre_go_live_indisponivel: "pre_go_live",
  channel_archived: "canal_arquivado",
  missing_phone_number: "sem_telefone",
};


export async function avisarLeadDoCrm(
  admin: SupabaseClient,
  input: AvisoDoCrmInput,
): Promise<DesfechoDoAvisoDoCrm> {
  try {
    // ═══ DUAS GUARDAS ANTES DE QUALQUER TEXTO ═══
    const { data: utterances, error: speechError } = await admin
      .from("messages")
      .select("metadata, created_at, status")
      .eq("organization_id", input.organizationId)
      .eq("conversation_id", input.conversationId)
      .eq("direction", "outbound")
      .eq("sent_via", "ai")
      .order("created_at", { ascending: false })
      .limit(20);
    if (speechError) {
      logger.warn("[handoff-orchestrator] falas da IA não lidas — aviso não enviado", {
        conversation_id: input.conversationId,
        error: speechError.message.slice(0, 200),
      });
      return { avisado: false, porque: "falas_da_ia_nao_lidas" };
    }
    const rows = (utterances ?? []) as {
      metadata: Record<string, unknown> | null;
      created_at: string;
      status: string | null;
    }[];
    const aiAlreadySpoke = rows.some((m) => m.metadata?.aviso_de_escalacao !== true);
    if (!aiAlreadySpoke && input.origem !== "mcp_externo") {
      return { avisado: false, porque: "ia_nunca_falou_nesta_conversa" };
    }


    const cutoff = Date.now() - NOTIFICATION_WINDOW_MS;
    const recentWarnings = rows.filter(
      (m) =>
        m.metadata?.aviso_de_escalacao === true &&
        m.status !== "failed" &&
        new Date(m.created_at).getTime() > cutoff,
    );


    if (recentWarnings.some((m) => DELIVERED_STATUS.has(m.status ?? ""))) return { avisado: true };
    if (recentWarnings.length > 0) {
      return {
        avisado: false,
        porque: "aviso_ja_enviado_na_janela",
        motivoCodigo: "na_fila_canal_fora",
      };
    }



    let language: string | null = null;
    try {
      const { data: org } = await admin
        .from("organizations")
        .select("locale")
        .eq("id", input.organizationId)
        .maybeSingle();
      language = (org as { locale?: string | null } | null)?.locale ?? null;
    } catch {
      language = null;
    }
    const body = textoDoAviso(
      await phraseReason(admin, input),
      await eligibleAssignees(admin, input.organizationId),
      input.contactId,
      language,


      await agentPhrase(admin, input),
    );
    const message = await sendMessageHandler(
      admin,
      {
        organization_id: input.organizationId,
        serviceBoundary: input.serviceBoundary,
        actor: { type: "ai_agent", id: NOTIFICATION_ACTOR, role: "manager" },
        requestId: `handoff-aviso-${input.conversationId}`,
      },
      {
        conversation_id: input.conversationId,
        type: "text",
        body,


        metadata: { aviso_de_escalacao: true, handoff_reason: input.reason },
      },
    );
    if (message.status === "sent") return { avisado: true };
    if (message.status === "queued") {


      return {
        avisado: false,
        porque: "na_fila_canal_fora",
        motivoCodigo: "na_fila_canal_fora",
      };
    }
    const code = ERROR_CODE[message.error_code ?? ""] ?? "falhou_no_envio";
    return { avisado: false, porque: message.error_code ?? "falhou_no_envio", motivoCodigo: code };
  } catch (err) {
    // PII fora do log: só o motivo da falha.
    const because = err instanceof Error ? err.name : "erro_desconhecido";
    logger.warn("[handoff-orchestrator] aviso ao lead não saiu", {
      conversation_id: input.conversationId,
      error: err instanceof Error ? err.message.slice(0, 200) : String(err),
    });
    return { avisado: false, porque: because };
  }
}



async function agentPhrase(
  admin: SupabaseClient,
  input: AvisoDoCrmInput,
): Promise<string | null> {
  try {
    const { data: conversation } = await admin
      .from("conversations")
      .select("active_ai_agent_id")
      .eq("organization_id", input.organizationId)
      .eq("id", input.conversationId)
      .maybeSingle();
    const agentId = (conversation as { active_ai_agent_id?: string | null } | null)?.active_ai_agent_id;
    if (!agentId) return null;
    const { data: agent } = await admin
      .from("ai_agents")
      .select("config")
      .eq("organization_id", input.organizationId)
      .eq("id", agentId)
      .maybeSingle();
    return lerFraseDoAvisoConfigurada((agent as { config?: unknown } | null)?.config);
  } catch {
    return null;
  }
}


async function phraseReason(
  admin: SupabaseClient,
  input: AvisoDoCrmInput,
): Promise<MotivoDaFrase> {
  const recorded = motivoDoAviso(input.reason);
  if (recorded !== "outro") return recorded;
  try {
    const { data } = await admin
      .from("messages")
      .select("body")
      .eq("organization_id", input.organizationId)
      .eq("conversation_id", input.conversationId)
      .eq("direction", "inbound")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const last = (data as { body?: string | null } | null)?.body ?? null;
    return comecaComPalavraDeSaida(last) ? "suspeita_de_opt_out" : recorded;
  } catch {
    return recorded;
  }
}


async function eligibleAssignees(
  admin: SupabaseClient,
  organizationId: string,
): Promise<QuemPodeAssumir | null> {
  try {
    const now = new Date();
    const roster = await carregarRosterDeAtendimento(admin, organizationId, now);
    return {
      total: roster.length,
      disponiveis: roster.filter((a) => podeAssumirAgora(a, now)).length,
    };
  } catch (err) {
    logger.warn("[handoff-orchestrator] disponibilidade não lida — aviso sem prazo", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message.slice(0, 200) : String(err),
    });
    return null;
  }
}
