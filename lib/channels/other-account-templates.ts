import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { recordNotice } from "./zernio/notices";

export const TEMPLATES_REMOVED_NOTICE = "The previous account's templates left this connection";
export const TEMPLATES_RETAINED_NOTICE = "The previous account's templates are still on this connection";

const KIND = "channel_template_review" as const;

function bodyOfThatLeft(howMany: number): string {
  const oThatLeft =
    howMany === 1
      ? "1 template from the previous account left"
      : `${howMany} templates from the previous account left`;
  return (
    `This connection moved to another account, and ${oThatLeft}: the platform would refuse them when sending. Whoever used one of them was left without a template. Sync the current account's templates and choose again in the team notification, the Calendar reminder and the follow-up steps.`
  );
}

const BODY_OF_THAT_REMAINED =
  "This connection moved to another account, but the previous one's templates couldn't leave: they stay in the list and the platform refuses them when sending. If there's an active Calendar service without hours or without a valid professional, fix it first: while it's like that, the database refuses the cleanup. Then click Sync. The warning closes when the cleanup goes through.";

async function notify(admin: SupabaseClient, organizationId: string, title: string, body: string) {
  try {
    await recordNotice(admin, organizationId, { kind: KIND, severity: "warn", title, body });
  } catch (err) {
    logger.warn("[channels.modelos] aviso na Central não foi aberto", {
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function clearOtherAccountTemplates(
  admin: SupabaseClient,
  target: { organizationId: string; sessionId: string; accountId: string },
): Promise<number> {
  let deletedItems: number;
  try {
    const { error, count } = await admin
      .from("meta_templates")
      .delete({ count: "exact" })
      .eq("organization_id", target.organizationId)
      .eq("channel_session_id", target.sessionId)
      .neq("waba_id", target.accountId);
    if (error) throw new Error(error.message);
    deletedItems = count ?? 0;
  } catch (err) {
    logger.warn("[channels.modelos] modelos de outra conta não foram limpos", {
      session_id: target.sessionId,
      detail: err instanceof Error ? err.message : String(err),
    });
    await notify(admin, target.organizationId, TEMPLATES_RETAINED_NOTICE, BODY_OF_THAT_REMAINED);
    return 0;
  }

  try {
    const { error } = await admin
      .from("agent_inbox_items")
      .update({ status: "resolved", resolved_at: new Date().toISOString() })
      .eq("organization_id", target.organizationId)
      .eq("kind", KIND)
      .eq("title", TEMPLATES_RETAINED_NOTICE)
      .eq("status", "open");
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.warn("[channels.modelos] aviso da limpeza não foi fechado", {
      session_id: target.sessionId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  if (deletedItems > 0) {
    await notify(admin, target.organizationId, TEMPLATES_REMOVED_NOTICE, bodyOfThatLeft(deletedItems));
  }
  return deletedItems;
}
