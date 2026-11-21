/** Rascunho sugerido por integração (issue #1611) — as regras num lugar só. */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Mesmo teto do envio (`sendMessageSchema`). O CHECK da migration espelha isto. */
export const TEXTO_MAXIMO = 4096;

/** Janela da issue: 24h, contando da criação. */
export const JANELA_PADRAO_HORAS = 24;

/** Máximo aceito em `expira_em_horas` (30 dias) — acima disso é descuido. */
export const JANELA_MAXIMA_HORAS = 720;

export type MotivoDeRecusa = "nao_encontrado" | "outra_conversa" | "usado" | "expirado";

/** O que a caixa de entrada recebe, JUNTO da conversa a que pertence. */
export interface AvisoDeRascunho {
  conversationId: string;
  leitura: LeituraDoRascunho;
}

/** Forma canônica de UUID v4. Fora disto a coluna nem recebe a consulta. */
export function ehUuid(valor: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
}

/** O que a caixa de entrada recebe. Dois estados, e os dois são AVISO: */
export type LeituraDoRascunho =
  | {
      estado: "sugerido";
      draftId: string;
      conversationId: string;
      texto: string;
      origem: string;
    }
  | { estado: "indisponivel"; motivo: MotivoDeRecusa };

export type ResultadoDaCriacao =
  | { ok: true; draftId: string; url: string }
  | { ok: false; motivo: "texto_invalido" | "origem_invalida" | "conversa_nao_encontrada" };

/**
 * O link que a integração recebe. Os DOIS parâmetros porque `?rascunho=` sem
 * `?id=` não diz de qual conversa o texto é — e a régua de leitura recusa …
 */
export function urlDoRascunho(conversationId: string, draftId: string): string {
  return `/app/inbox?id=${conversationId}&rascunho=${draftId}`;
}

interface EntradaDeCriacao {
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
export async function criarRascunho(
  db: SupabaseClient,
  entrada: EntradaDeCriacao,
): Promise<ResultadoDaCriacao> {
  const texto = entrada.texto.trim();
  if (texto.length < 1 || texto.length > TEXTO_MAXIMO) {
    return { ok: false, motivo: "texto_invalido" };
  }
  const origem = entrada.origem.trim();
  if (origem.length < 1 || origem.length > 64) {
    return { ok: false, motivo: "origem_invalida" };
  }

  const { data: conversa } = await db
    .from("conversations")
    .select("id")
    .eq("organization_id", entrada.organizationId)
    .eq("id", entrada.conversationId)
    .maybeSingle();
  if (!conversa) return { ok: false, motivo: "conversa_nao_encontrada" };

  const horas = entrada.expiraEmHoras ?? JANELA_PADRAO_HORAS;
  const expira = new Date(Date.now() + horas * 3_600_000).toISOString();

  const { data, error } = await db
    .from("conversation_drafts")
    .insert({
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      body: texto,
      source: origem,
      created_by_api_token_id: entrada.apiTokenId ?? null,
      expires_at: expira,
    })
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, motivo: "conversa_nao_encontrada" };
  }
  return { ok: true, draftId: data.id as string, url: urlDoRascunho(entrada.conversationId, data.id as string) };
}

interface EntradaDeConsumo {
  organizationId: string;
  conversationId: string;
  draftId: string;
  userId: string | null;
}

/** Marca o rascunho como usado, com quem o usou. */
export async function consumirRascunho(
  db: SupabaseClient,
  entrada: EntradaDeConsumo,
): Promise<boolean> {
  const { data } = await db
    .from("conversation_drafts")
    .update({
      consumed_at: new Date().toISOString(),
      consumed_by_user_id: entrada.userId,
    })
    .eq("organization_id", entrada.organizationId)
    .eq("conversation_id", entrada.conversationId)
    .eq("id", entrada.draftId)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("id")
    .maybeSingle();

  return !!data;
}

interface EntradaDeLeitura {
  organizationId: string;
  conversationId: string;
  draftId: string;
}

/** Lê o rascunho para a caixa de entrada e decide o que a tela mostra. */
export async function lerRascunho(
  db: SupabaseClient,
  entrada: EntradaDeLeitura,
): Promise<LeituraDoRascunho> {
  // UUID malformado não vai ao banco: a coluna `uuid` devolveria erro de
  // sintaxe, e uma URL digitada à mão não precisa pagar uma consulta para …
  if (!ehUuid(entrada.draftId) || !ehUuid(entrada.conversationId)) {
    return { estado: "indisponivel", motivo: "nao_encontrado" };
  }

  const { data } = await db
    .from("conversation_drafts")
    .select("id, conversation_id, body, source, consumed_at, expires_at")
    .eq("organization_id", entrada.organizationId)
    .eq("id", entrada.draftId)
    .maybeSingle();

  if (!data) return { estado: "indisponivel", motivo: "nao_encontrado" };
  if (data.conversation_id !== entrada.conversationId) {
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
