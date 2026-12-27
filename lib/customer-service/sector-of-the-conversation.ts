
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";


export const CHAVE_DA_ORIGEM_DO_SETOR = "setor_origem";


export type DepartmentOrigin = "manual" | "ia" | "automacao";


const CLOSED_STATUSES = ["closed", "archived"] as const;


const QUEUED_STATUS = ["open", "pending"] as const;


export type DepartmentRejection =
  | "conversa_nao_encontrada"
  | "setor_inexistente"
  | "conversa_encerrada"
  | "setor_manual_preservado"
  /** Só a rota humana limpa a fila; IA e automação não gravam nulo. */
  | "limpeza_nao_permitida"
  /** Não `modulo_desligado`: esse código já é do módulo Fluxos de atendimento
   *  no mapa da aba Atividade, e a frase dele falaria do módulo errado. */
  | "setores_desligados"
  | "falha_ao_gravar";

export type DepartmentResult =
  | {
      ok: true;

      de: string | null;
      para: string | null;

      mudou: boolean;

      redistribuiu: boolean;
    }
  | { ok: false; motivo: DepartmentRejection; mensagem: string };


export interface DepartmentActor {
  tipo: "user" | "ai_agent" | "automacao" | "api_token";
  userId?: string | null;
  apiTokenId?: string | null;

  id?: string | null;
}

export interface DepartmentInput {

  db: SupabaseClient;

  admin?: SupabaseClient;
  organizationId: string;
  conversationId: string;

  sectorId: string | null;
  origem: DepartmentOrigin;

  sobrescreverSetorManual?: boolean;
  ator: DepartmentActor;
  requestId?: string | null;

  moduloJaConferido?: boolean;
}


interface SectorConversation {
  id: string;
  status: string | null;
  assigned_to_user_id: string | null;
  sector_id: string | null;
  metadata: unknown;
}


export function recordedOrigin(conversation: {
  sector_id: string | null;
  metadata: unknown;
}): DepartmentOrigin | null {
  const metadata =
    conversation.metadata && typeof conversation.metadata === "object"
      ? (conversation.metadata as Record<string, unknown>)
      : {};
  const brand = metadata[CHAVE_DA_ORIGEM_DO_SETOR];
  if (brand === "manual" || brand === "ia" || brand === "automacao") return brand;
  return conversation.sector_id ? "manual" : null;
}


export function canOverrideManualDepartment(
  conversation: { sector_id: string | null; metadata: unknown },
  origin: DepartmentOrigin,
  overwriteManualSector: boolean,
): boolean {
  if (origin === "manual") return true;
  if (overwriteManualSector) return true;
  if (!conversation.sector_id) return true;
  return recordedOrigin(conversation) !== "manual";
}


function auditMetadata(
  input: DepartmentInput,
  fromValue: string | null,
  toValue: string | null,
  redistributed: boolean,
  hasChanged: boolean,
): Record<string, unknown> {
  return {
    de: fromValue,
    para: toValue,
    redistribuiu: redistributed,
    mudou: hasChanged,
    origem: input.origem,
    actor_type: input.ator.tipo,
    ...(input.ator.id ? { actor_id: input.ator.id } : {}),
  };
}


export async function setConversationDepartment(input: DepartmentInput): Promise<DepartmentResult> {
  const { db, organizationId, conversationId, sectorId, origem: origin } = input;
  const admin = input.admin ?? db;

  if (!input.moduloJaConferido) {


    if (!(await isModuleEnabled(admin, "setores"))) {
      return { ok: false, motivo: "setores_desligados", mensagem: "Departments are turned off on this installation." };
    }
  }

  // A conversa TEM de ser desta organização: o `organization_id` vem da fonte
  // confiável do chamador (sessão/contexto), nunca do payload que a IA escreve. …
  const { data: rawConversation, error: conversationError } = await db
    .from("conversations")
    .select("id, status, assigned_to_user_id, sector_id, metadata")
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (conversationError) {
    return { ok: false, motivo: "falha_ao_gravar", mensagem: conversationError.message };
  }
  if (!rawConversation) {
    return { ok: false, motivo: "conversa_nao_encontrada", mensagem: "Conversation not found." };
  }
  const conversation = rawConversation as SectorConversation;

  if (CLOSED_STATUSES.includes(conversation.status as (typeof CLOSED_STATUSES)[number])) {


    return {
      ok: false,
      motivo: "conversa_encerrada",
      mensagem: "The conversation is closed and no longer accepts a department.",
    };
  }



  if (sectorId === null) {


    if (origin !== "manual") {
      return {
        ok: false,
        motivo: "limpeza_nao_permitida",
        mensagem: "Provide an existing department: the AI and automation don't clear the conversation's department.",
      };
    }
  } else {
    const { data: sector, error: sectorError } = await admin
      .from("attendant_sectors")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", sectorId)
      .maybeSingle();
    if (sectorError) {
      return { ok: false, motivo: "falha_ao_gravar", mensagem: sectorError.message };
    }
    if (!sector) {
      return { ok: false, motivo: "setor_inexistente", mensagem: "Department doesn't exist in this organization." };
    }
  }

  const fromValue = conversation.sector_id ?? null;
  const hasChanged = fromValue !== sectorId;



  const auditLocal = (redistributed: boolean) =>
    audit({
      action: "conversation.sector_changed",
      actorUserId: input.ator.userId ?? null,
      actorApiTokenId: input.ator.apiTokenId ?? null,
      organizationId,
      resourceType: "conversation",
      resourceId: conversationId,
      requestId: input.requestId ?? null,
      metadata: auditMetadata(input, fromValue, sectorId, redistributed, hasChanged),
    });

  if (!hasChanged) {
    if (origin === "manual") await auditLocal(false);
    return { ok: true, de: fromValue, para: sectorId, mudou: false, redistribuiu: false };
  }

  if (!canOverrideManualDepartment(conversation, origin, input.sobrescreverSetorManual === true)) {
    return {
      ok: false,
      motivo: "setor_manual_preservado",
      mensagem:
        "This conversation's department was set by a person and isn't overwritten automatically.",
    };
  }



  const metadata =
    conversation.metadata && typeof conversation.metadata === "object"
      ? (conversation.metadata as Record<string, unknown>)
      : {};
  const { data: updated, error: updateError } = await db
    .from("conversations")
    .update({ sector_id: sectorId, metadata: { ...metadata, [CHAVE_DA_ORIGEM_DO_SETOR]: origin } })
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .select("id, sector_id, assigned_to_user_id, status")
    .maybeSingle();
  if (updateError) {
    return { ok: false, motivo: "falha_ao_gravar", mensagem: updateError.message };
  }
  if (!updated) {


    return { ok: false, motivo: "falha_ao_gravar", mensagem: "No row was updated." };
  }



  let redistributed = false;
  if (!updated.assigned_to_user_id && QUEUED_STATUS.includes(String(updated.status) as (typeof QUEUED_STATUS)[number])) {
    const { error: queueError } = await admin.rpc("fn_request_channel_routing", {
      p_org: organizationId,
      p_conversation: conversationId,
    });
    if (queueError) {


      logger.error("conversation.sector: fn_request_channel_routing falhou", {
        message: queueError.message,
      });
    } else {
      redistributed = true;
    }
  }



  await auditLocal(redistributed);

  return { ok: true, de: fromValue, para: sectorId, mudou: true, redistribuiu: redistributed };
}
