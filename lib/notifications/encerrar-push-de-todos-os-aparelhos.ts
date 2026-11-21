import { createAdminClient } from "@/lib/supabase/admin";
import { auditForOrganizations } from "@/lib/audit";
import { logger } from "@/lib/logger";

/** Apaga TODAS as inscrições de push da pessoa, em todas as organizações. */
export async function encerrarPushDeTodosOsAparelhos(userId: string, requestId: string | null): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("push_subscriptions")
    .delete()
    .eq("user_id", userId)
    .select("organization_id");
  if (error) {
    logger.warn("push_subscriptions_signout_global_failed", { detail: error.message });
    return;
  }
  const linhas = data ?? [];
  if (linhas.length === 0) return;
  await auditForOrganizations(
    {
      action: "notification_prefs.push_subscription_removed",
      actorUserId: userId,
      requestId,
      resourceType: "push_subscription",
      bypassedRls: true,
      metadata: { channel: "web_push", escopo: "todos_os_aparelhos", removidas: linhas.length },
    },
    [...new Set(linhas.map((l) => l.organization_id))],
  );
}
