/**
 * O NOME DE QUEM DA EQUIPE ENVIOU (#4031) — o que faz o balão dizer
 * "Atendente · Andreia" em vez de "Atendente".
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { isServiceRoleConfigured } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Message } from "@/lib/types/messaging";

import { nomesDosAtendentes, nomesDosAtendentesCom } from "./nome-do-atendente";

/**
 * Os valores de `sent_via` que o balão rotula como PESSOA. É a mesma lista do
 * ramo `senderLabel` em `MessageBubble.tsx` (`user` e `crm`, o default da …
 */
const ROTULADAS_COMO_PESSOA: ReadonlySet<string> = new Set(["user", "crm"]);

/** Esta linha pede NOME de gente? A régua é UMA e mora aqui. */
export function mereceNomeDeQuemEnviou(
  m: Pick<Message, "direction" | "sent_via" | "sent_by_user_id">,
): boolean {
  return (
    m.direction === "outbound" &&
    ROTULADAS_COMO_PESSOA.has(m.sent_via) &&
    Boolean(m.sent_by_user_id)
  );
}

export type MensagemComNomeDeQuemEnviou = Message & {
  /** `null` = não resolvido (sem service role, usuário removido, linha sem id). */
  sent_by_user_name: string | null;
};

/** O nome por ID DE MENSAGEM, para quem já tem o admin client na mão (#4077). */
export async function nomesDeQuemEnviouCom<
  T extends Pick<Message, "id" | "sent_via" | "sent_by_user_id" | "direction">,
>(
  admin: SupabaseClient,
  orgId: string,
  mensagens: readonly T[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const ids = mensagens.filter(mereceNomeDeQuemEnviou).map((m) => m.sent_by_user_id as string);
  if (ids.length === 0) return out;

  const nomes = await nomesDosAtendentesCom(admin, orgId, ids);
  for (const m of mensagens) {
    if (!mereceNomeDeQuemEnviou(m)) continue;
    out.set(m.id, nomes.get(m.sent_by_user_id as string) ?? null);
  }
  return out;
}

/** Acrescenta `sent_by_user_name` às mensagens de UMA página. */
export async function comNomeDeQuemEnviou<
  T extends Pick<Message, "sent_via" | "sent_by_user_id" | "direction">,
>(mensagens: T[], orgId: string): Promise<Array<T & { sent_by_user_name: string | null }>> {
  const ids = mensagens.filter(mereceNomeDeQuemEnviou).map((m) => m.sent_by_user_id);

  const membros = ids.length > 0 ? await membrosDaOrganizacao(orgId, ids) : [];
  const nomes =
    membros.length > 0 ? await nomesDosAtendentes(orgId, membros) : new Map<string, string | null>();

  return mensagens.map((m) => ({
    ...m,
    sent_by_user_name:
      mereceNomeDeQuemEnviou(m) && m.sent_by_user_id
        ? (nomes.get(m.sent_by_user_id) ?? null)
        : null,
  }));
}

/** Dos ids recebidos, só os que são (ou foram) membros de `orgId`. */
async function membrosDaOrganizacao(
  orgId: string,
  ids: Array<string | null>,
): Promise<string[]> {
  if (!isServiceRoleConfigured()) return [];
  const unicos = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const { data, error } = await createAdminClient()
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", orgId)
    .in("user_id", unicos);
  if (error) {
    logger.warn("[nome-de-quem-enviou] conferência de membros falhou", { erro: error.message });
    return [];
  }
  return [...new Set((data ?? []).map((r: { user_id: string }) => r.user_id))];
}
