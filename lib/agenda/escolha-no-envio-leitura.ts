import type { SupabaseClient } from "@supabase/supabase-js";

import { followupPublicadoDoEnrollment } from "@/lib/agent-engine/agent/janela-de-followup";
import type { Queryable } from "@/lib/agent-engine/queue/queue";
import { followupPublicadoSupabase } from "@/lib/followup/janela-de-disparo";
import { logger } from "@/lib/logger";

import { DEFAULT_CHOICE, readSendChoice, type SendChoice } from "./escolha-no-envio";


export async function flowChoice(
  admin: SupabaseClient,
  organizationId: string,
  enrollmentId: string,
): Promise<SendChoice> {
  try {
    const followup = await followupPublicadoSupabase(admin, organizationId, enrollmentId);
    return readSendChoice(followup);
  } catch (err) {
    logger.warn("[agenda] escolha do follow-up não lida; vale o padrão (adiar)", {
      organization_id: organizationId,
      enrollment_id: enrollmentId,
      error: err instanceof Error ? err.message : String(err),
    });
    return DEFAULT_CHOICE;
  }
}

export async function flowChoicePg(
  db: Queryable,
  organizationId: string,
  enrollmentId: string,
): Promise<SendChoice> {
  try {
    const followup = await followupPublicadoDoEnrollment(db, organizationId, enrollmentId);
    return readSendChoice(followup);
  } catch (err) {
    logger.warn("[agenda] escolha do follow-up não lida (pg); vale o padrão (adiar)", {
      organization_id: organizationId,
      enrollment_id: enrollmentId,
      error: err instanceof Error ? err.message : String(err),
    });
    return DEFAULT_CHOICE;
  }
}
