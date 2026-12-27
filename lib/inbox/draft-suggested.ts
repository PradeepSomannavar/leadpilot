
import type { SupabaseClient } from "@supabase/supabase-js";


export const MAX_TEXT_LENGTH = 4096;


export const DEFAULT_WINDOW_HOURS = 24;


export const MAX_WINDOW_HOURS = 720;

export type MotivoDeRecusa = "nao_encontrado" | "outra_conversa" | "usado" | "expirado";


export interface DraftNotice {
  conversationId: string;
  leitura: DraftRead;
}


export function ehUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}


export type DraftRead =
  | {
      estado: "sugerido";
      draftId: string;
      conversationId: string;
      texto: string;
      origem: string;
    }
  | { estado: "indisponivel"; motivo: MotivoDeRecusa };

export type CreationResult =
  | { ok: true; draftId: string; url: string }
  | { ok: false; motivo: "texto_invalido" | "origem_invalida" | "conversa_nao_encontrada" };


export function draftUrl(conversationId: string, draftId: string): string {
  return `/app/inbox?id=${conversationId}&rascunho=${draftId}`;
}

interface CreationInput {
  organizationId: string;
  conversationId: string;
  texto: string;
  origem: string;
  expiraEmHoras?: number;
  apiTokenId?: string | null;
}

/**
 * Cria o rascunho. A conversa é conferida COM o `organization_id` na mesma
 * consulta:
 */
export async function createDraft(
  db: SupabaseClient,
  entry: CreationInput,
): Promise<CreationResult> {
  const text = entry.texto.trim();
  if (text.length < 1 || text.length > MAX_TEXT_LENGTH) {
    return { ok: false, motivo: "texto_invalido" };
  }
  const source = entry.origem.trim();
  if (source.length < 1 || source.length > 64) {
    return { ok: false, motivo: "origem_invalida" };
  }

  const { data: conversation } = await db
    .from("conversations")
    .select("id")
    .eq("organization_id", entry.organizationId)
    .eq("id", entry.conversationId)
    .maybeSingle();
  if (!conversation) return { ok: false, motivo: "conversa_nao_encontrada" };

  const hours = entry.expiraEmHoras ?? DEFAULT_WINDOW_HOURS;
  const expires = new Date(Date.now() + hours * 3_600_000).toISOString();

  const { data, error } = await db
    .from("conversation_drafts")
    .insert({
      organization_id: entry.organizationId,
      conversation_id: entry.conversationId,
      body: text,
      source: source,
      created_by_api_token_id: entry.apiTokenId ?? null,
      expires_at: expires,
    })
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, motivo: "conversa_nao_encontrada" };
  }
  return { ok: true, draftId: data.id as string, url: draftUrl(entry.conversationId, data.id as string) };
}

interface ConsumptionInput {
  organizationId: string;
  conversationId: string;
  draftId: string;
  userId: string | null;
}


export async function consumeDraft(
  db: SupabaseClient,
  entry: ConsumptionInput,
): Promise<boolean> {
  const { data } = await db
    .from("conversation_drafts")
    .update({
      consumed_at: new Date().toISOString(),
      consumed_by_user_id: entry.userId,
    })
    .eq("organization_id", entry.organizationId)
    .eq("conversation_id", entry.conversationId)
    .eq("id", entry.draftId)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("id")
    .maybeSingle();

  return !!data;
}

interface ReadInput {
  organizationId: string;
  conversationId: string;
  draftId: string;
}


export async function readDraft(
  db: SupabaseClient,
  entry: ReadInput,
): Promise<DraftRead> {


  if (!ehUuid(entry.draftId) || !ehUuid(entry.conversationId)) {
    return { estado: "indisponivel", motivo: "nao_encontrado" };
  }

  const { data } = await db
    .from("conversation_drafts")
    .select("id, conversation_id, body, source, consumed_at, expires_at")
    .eq("organization_id", entry.organizationId)
    .eq("id", entry.draftId)
    .maybeSingle();

  if (!data) return { estado: "indisponivel", motivo: "nao_encontrado" };
  if (data.conversation_id !== entry.conversationId) {
    return { estado: "indisponivel", motivo: "outra_conversa" };
  }
  if (data.consumed_at) return { estado: "indisponivel", motivo: "usado" };
  if (new Date(data.expires_at).getTime() <= Date.now()) {
    return { estado: "indisponivel", motivo: "expirado" };
  }

  return {
    estado: "sugerido",
    draftId: data.id as string,
    conversationId: data.conversation_id as string,
    texto: data.body as string,
    origem: data.source as string,
  };
}
