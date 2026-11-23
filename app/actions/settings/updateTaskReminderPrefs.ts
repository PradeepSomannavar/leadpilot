"use server";

/** GRAVAR A PREFERÊNCIA DE LEMBRETE DE TAREFA (#2529) — a metade que o cron lê. */
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import {
  CHAVE_DA_PREFERENCIA,
  lerPreferenciaDeLembrete,
  preferenciaDeLembreteSchema,
  type PreferenciaDeLembrete,
} from "@/lib/tarefas/preferencia-de-lembrete";

/**
 * Códigos, e não frases: a tela traduz (pt-BR/es) — a mesma régua das outras
 * actions de configuração.
 */
export type ErroDaPreferenciaDeLembrete =
  | "sessao"
  | "somente_leitura"
  | "validacao"
  | "falha";

export type RespostaDaPreferenciaDeLembrete =
  | { ok: true; preferencia: PreferenciaDeLembrete }
  | { ok: false; erro: ErroDaPreferenciaDeLembrete };

export async function updateTaskReminderPrefs(
  input: PreferenciaDeLembrete,
): Promise<RespostaDaPreferenciaDeLembrete> {
  // Server Action é endpoint público: o tipo do parâmetro não chega ao
  // servidor, e o número de WhatsApp é texto que vai parar num envio.
  const parsed = preferenciaDeLembreteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, erro: "validacao" };

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, erro: "sessao" };
  if (supportWriteError(authUser.support)) return { ok: false, erro: "somente_leitura" };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    data: { [CHAVE_DA_PREFERENCIA]: parsed.data },
  });
  // #3696: `getUser` is briefly cached; another session for the same user would read stale metadata.
  invalidarUsuario(authUser.id);
  if (error) {
    logger.error("[task-reminder-prefs] updateUser falhou", {
      user_id: authUser.id,
      error: error.message,
    });
    return { ok: false, erro: "falha" };
  }

  await audit({
    action: "user.task_reminder_prefs_updated",
    actorUserId: authUser.id,
    organizationId: null,
    resourceType: "user",
    resourceId: authUser.id,
    // O NÚMERO não entra no audit: é dado de contato da pessoa, e o audit é
    // histórico legível por quem administra a instalação.
    metadata: {
      task_due: parsed.data.task_due,
      task_overdue: parsed.data.task_overdue,
      antecedencia_min: parsed.data.antecedencia_min,
      whatsapp: parsed.data.whatsapp,
      whatsapp_numero_definido: Boolean(parsed.data.whatsapp_numero),
    },
  });

  revalidatePath("/app/settings/notifications");
  // `input` passou pela schema (mesmo objeto, campo a campo):
  return { ok: true, preferencia: input };
}

/** O que a tela mostra ao abrir — a preferência gravada, já normalizada. */
export async function carregarTaskReminderPrefs(): Promise<{
  ok: boolean;
  preferencia: ReturnType<typeof lerPreferenciaDeLembrete>;
}> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, preferencia: lerPreferenciaDeLembrete(undefined) };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return {
    ok: true,
    preferencia: lerPreferenciaDeLembrete(data.user?.user_metadata ?? undefined),
  };
}
