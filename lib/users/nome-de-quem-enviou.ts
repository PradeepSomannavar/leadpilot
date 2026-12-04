import type { SupabaseClient } from "@supabase/supabase-js";

import { isServiceRoleConfigured } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Message } from "@/lib/types/messaging";

import { nomesDosAtendentes, nomesDosAtendentesCom } from "./nome-do-atendente";

const LABELED_AS_PERSON: ReadonlySet<string> = new Set(["user", "crm"]);

export function mereceNomeDeQuemEnviou(
  m: Pick<Message, "direction" | "sent_via" | "sent_by_user_id">,
): boolean {
  return (
    m.direction === "outbound" &&
    LABELED_AS_PERSON.has(m.sent_via) &&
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
  messages: readonly T[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const ids = messages.filter(mereceNomeDeQuemEnviou).map((m) => m.sent_by_user_id as string);
  if (ids.length === 0) return out;

  const names = await nomesDosAtendentesCom(admin, orgId, ids);
  for (const m of messages) {
    if (!mereceNomeDeQuemEnviou(m)) continue;
    out.set(m.id, names.get(m.sent_by_user_id as string) ?? null);
  }
  return out;
}

export async function comNomeDeQuemEnviou<
  T extends Pick<Message, "sent_via" | "sent_by_user_id" | "direction">,
>(messagesLocal: T[], orgId: string): Promise<Array<T & { sent_by_user_name: string | null }>> {
  const ids = messagesLocal.filter(mereceNomeDeQuemEnviou).map((m) => m.sent_by_user_id);

  const members = ids.length > 0 ? await membersOfOrganization(orgId, ids) : [];
  const namesLocal =
    members.length > 0 ? await nomesDosAtendentes(orgId, members) : new Map<string, string | null>();

  return messagesLocal.map((m) => ({
    ...m,
    sent_by_user_name:
      mereceNomeDeQuemEnviou(m) && m.sent_by_user_id
        ? (namesLocal.get(m.sent_by_user_id) ?? null)
        : null,
  }));
}

async function membersOfOrganization(
  orgId: string,
  ids: Array<string | null>,
): Promise<string[]> {
  if (!isServiceRoleConfigured()) return [];
  const uniqueItems = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const { data, error } = await createAdminClient()
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", orgId)
    .in("user_id", uniqueItems);
  if (error) {
    logger.warn("[nome-de-quem-enviou] conferência de membros falhou", { erro: error.message });
    return [];
  }
  return [...new Set((data ?? []).map((r: { user_id: string }) => r.user_id))];
}
