import type { Queryable } from "../queue/queue";
import {
  readCustomerServiceWindow,
  msUntilWindowOpens,
  type CustomerServiceWindow,
} from "./customer-service-window";


export interface FollowUpWindow {
  start: string;
  end: string;
  weekdays: number[];
}

interface FollowupComJanela {
  send_window?: unknown;
}

const FOLLOWUP_CHOICE_FROM_DB: Record<string, string> = {
  defer: "adiar",
  send: "enviar",
  do_not_send: "nao_enviar",
};

/**
 * Converts the persisted `ai_agent_versions.followup` shape (English DB
 * keys/values) into the internal shape consumers expect. Legacy Portuguese
 * keys already present are preserved as-is.
 */
export function normalizeFollowupFromDb(followup: unknown): unknown {
  if (followup === null || typeof followup !== "object" || Array.isArray(followup)) {
    return followup;
  }
  const source = followup as Record<string, unknown>;
  if (!("when_appointment_exists" in source)) return followup;

  const out: Record<string, unknown> = { ...source };
  if (!("quando_ha_compromisso" in out)) {
    const raw = source.when_appointment_exists;
    out.quando_ha_compromisso =
      typeof raw === "string" && FOLLOWUP_CHOICE_FROM_DB[raw] !== undefined
        ? FOLLOWUP_CHOICE_FROM_DB[raw]
        : raw;
  }
  delete out.when_appointment_exists;
  return out;
}


export function readFollowUpWindow(
  followup: unknown,
  timezone: string,
): CustomerServiceWindow | null {
  if (typeof followup !== "object" || followup === null) return null;
  const janela = (followup as FollowupComJanela).send_window;
  if (typeof janela !== "object" || janela === null) return null;

  const { start, end, weekdays } = janela as {
    start?: unknown;
    end?: unknown;
    weekdays?: unknown;
  };



  return readCustomerServiceWindow({
    filters: {
      business_hours: { timezone, start, end, weekdays },
    },
  });
}


export function nextFollowUpOpening(
  followup: unknown,
  timezone: string,
  agora: Date,
): Date | null {
  const janela = readFollowUpWindow(followup, timezone);
  if (janela === null) return null;
  const wait = msUntilWindowOpens(janela, agora);
  return wait === null ? null : new Date(agora.getTime() + wait);
}


export async function enrollmentPublishedFollowUp(
  db: Queryable,
  organizationId: string,
  enrollmentId: string,
): Promise<unknown | null> {
  const { rows } = await db.query<{ followup: unknown | null }>(
    `select v.followup
       from followup_enrollments e
       left join ai_agents a
         on a.organization_id = e.organization_id
        and a.id = e.agent_id
       left join ai_agent_versions v
         on v.organization_id = e.organization_id
        and v.id = a.published_version_id
      where e.organization_id = $1
        and e.id = $2
      limit 1`,
    [organizationId, enrollmentId],
  );
  return normalizeFollowupFromDb(rows[0]?.followup ?? null);
}
