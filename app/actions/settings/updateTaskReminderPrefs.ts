"use server";

/** SAVE THE TASK REMINDER PREFERENCE (#2529) — the half read by the cron job. */
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { invalidateUser } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import {
  PREFERENCE_KEY,
  readReminderPreference,
  reminderPreferenceSchema,
  type ReminderPreference,
} from "@/lib/tarefas/preferencia-de-lembrete";

/**
 * Codes, not sentences: the screen translates them (pt-BR/es), as with the other
 * settings actions.
 */
export type ErroDaPreferenciaDeLembrete =
  | "sessao"
  | "somente_leitura"
  | "validacao"
  | "falha";

export type RespostaDaPreferenciaDeLembrete =
  | { ok: true; preferencia: ReminderPreference }
  | { ok: false; erro: ErroDaPreferenciaDeLembrete };

export async function updateTaskReminderPrefs(
  input: ReminderPreference,
): Promise<RespostaDaPreferenciaDeLembrete> {
  // A Server Action is a public endpoint: the parameter type does not reach the
  // server, and the WhatsApp number is text that will be used to send a message.
  const parsed = reminderPreferenceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, erro: "validacao" };

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, erro: "sessao" };
  if (supportWriteError(authUser.support)) return { ok: false, erro: "somente_leitura" };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    data: { [PREFERENCE_KEY]: parsed.data },
  });
  // #3696: `getUser` is briefly cached; another session for the same user would read stale metadata.
  invalidateUser(authUser.id);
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
    // The NUMBER stays out of the audit log: it is personal contact data, and
    // installation admins can read the audit history.
    metadata: {
      task_due: parsed.data.task_due,
      task_overdue: parsed.data.task_overdue,
      antecedencia_min: parsed.data.antecedencia_min,
      whatsapp: parsed.data.whatsapp,
      whatsapp_numero_definido: Boolean(parsed.data.whatsapp_numero),
    },
  });

  revalidatePath("/app/settings/notifications");
  // `input` passed schema validation (same object, field by field):
  return { ok: true, preferencia: input };
}

/** What the screen shows on open — the saved preference, already normalized. */
export async function carregarTaskReminderPrefs(): Promise<{
  ok: boolean;
  preferencia: ReturnType<typeof readReminderPreference>;
}> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, preferencia: readReminderPreference(undefined) };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return {
    ok: true,
    preferencia: readReminderPreference(data.user?.user_metadata ?? undefined),
  };
}
