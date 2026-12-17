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
  return rows[0]?.followup ?? null;
}
