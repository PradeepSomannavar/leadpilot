
import type pg from "pg";

import {
  decidirElegibilidade,
  montarEstadoDeElegibilidade,
  type DecisaoDaConversa,
} from "./gate";

interface EligibilityRow {
  channel_metadata: Record<string, unknown> | null;
  force_human: boolean;
  ai_opt_out: boolean;
  assignee_kind: string | null;

  conversation_metadata: unknown;
  bot_silenced_until: Date | string | null;
  ai_authorized_at: Date | string | null;
  phone_number: string | null;
  org_status: string | null;

  contact_tags: string[] | null;

  org_settings: unknown;
}


export async function decidirElegibilidadeDaConversa(
  pool: pg.Pool,
  input: { organizationId: string; conversationId: string; agora: Date; ttlMs: number },
): Promise<DecisaoDaConversa | null> {
  const { rows } = await pool.query<EligibilityRow>(
    `select
       cs.metadata                  as channel_metadata,
       ct.force_human               as force_human,
       ct.ai_opt_out                as ai_opt_out,
       cv.assignee_kind             as assignee_kind,
       cv.metadata                  as conversation_metadata,
       cv.bot_silenced_until        as bot_silenced_until,
       ct.ai_authorized_at          as ai_authorized_at,
       ct.phone_number              as phone_number,
       ct.tags                      as contact_tags,
       o.status                     as org_status,
       o.settings                   as org_settings
     from conversations cv
     join organizations o on o.id = cv.organization_id
     join contacts ct
       on ct.id = cv.contact_id and ct.organization_id = cv.organization_id
     join channel_sessions cs
       on cs.id = cv.channel_session_id and cs.organization_id = cv.organization_id
     where cv.organization_id = $1 and cv.id = $2`,
    [input.organizationId, input.conversationId],
  );
  const r = rows[0];
  if (r === undefined) return null;

  const estado = montarEstadoDeElegibilidade({
    orgStatus: r.org_status,
    canalDesativado: r.channel_metadata?.disabled,
    aiGate: r.channel_metadata?.ai_gate,
    aiGateMode: r.channel_metadata?.ai_gate_mode,
    aiTestPhoneNumbers: r.channel_metadata?.ai_test_phone_numbers,
    contactPhoneNumber: r.phone_number,
    forceHuman: r.force_human,
    contactTags: r.contact_tags,
    orgSettings: r.org_settings,
    aiOptOut: r.ai_opt_out,
    assigneeKind: r.assignee_kind,
    metadataDaConversa: r.conversation_metadata,
    botSilencedUntil: r.bot_silenced_until,
    aiAuthorizedAt: r.ai_authorized_at,
    agora: input.agora,
    ttlMs: input.ttlMs,
  });


  return { ...decidirElegibilidade(estado), contatoDaEquipe: estado.contatoDaEquipe };
}
