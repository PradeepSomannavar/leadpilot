import type { Queryable } from "../queue/queue";
import {
  lerJanelaDeAtendimento,
  msAteAJanelaAbrir,
  type JanelaDeAtendimento,
} from "./janela-de-atendimento";


export interface JanelaDeFollowup {
  start: string;
  end: string;
  weekdays: number[];
}

interface FollowupComJanela {
  send_window?: unknown;
}


export function lerJanelaDeFollowup(
  followup: unknown,
  timezone: string,
): JanelaDeAtendimento | null {
  if (typeof followup !== "object" || followup === null) return null;
  const janela = (followup as FollowupComJanela).send_window;
  if (typeof janela !== "object" || janela === null) return null;

  const { start, end, weekdays } = janela as {
    start?: unknown;
    end?: unknown;
    weekdays?: unknown;
  };



  return lerJanelaDeAtendimento({
    filters: {
      business_hours: { timezone, start, end, weekdays },
    },
  });
}


export function proximaAberturaDoFollowup(
  followup: unknown,
  timezone: string,
  agora: Date,
): Date | null {
  const janela = lerJanelaDeFollowup(followup, timezone);
  if (janela === null) return null;
  const wait = msAteAJanelaAbrir(janela, agora);
  return wait === null ? null : new Date(agora.getTime() + wait);
}


export async function followupPublicadoDoEnrollment(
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
