
import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

import { caseEventLabel } from "@/lib/ai/case-copy";
import { lerContinuidadeHumana } from "@/lib/escalacao/continuidade";
import { instanteDoBanco } from "@/lib/tempo/agora";

import { messageBody, type MessageBodyRow } from "../../edge/crm/get-lead-context";
import type { ConversationUtterance, CaseEvent, CustomerServiceMemory } from "./contexto";

/** O caso, com o contato resolvido pela conversa (ids NUNCA vêm do body). */
export interface CaseForConversation {
  id: string;
  title: string;
  kind: string | null;
  summary: string;
  blocker: string;
  status: string;
  opened_at: string;
  agent_id: string | null;
  conversation_id: string;
  contact_id: string | null;
  context_snapshot: Record<string, unknown> | null;
}

export async function readCase(
  db: pg.Pool,
  organizationId: string,
  caseId: string,
): Promise<CaseForConversation | null> {
  const { rows } = await db.query<CaseForConversation>(
    `select ac.id, ac.title, ac.kind, ac.summary, ac.blocker, ac.status,
            ac.opened_at, ac.agent_id, ac.conversation_id, ac.context_snapshot,
            conv.contact_id
       from agent_cases ac
       join conversations conv
         on conv.id = ac.conversation_id and conv.organization_id = ac.organization_id
      where ac.organization_id = $1 and ac.id = $2`,
    [organizationId, caseId],
  );
  return rows[0] ?? null;
}

export async function readCaseEvents(
  db: pg.Pool,
  organizationId: string,
  caseId: string,
  limit = 30,
): Promise<CaseEvent[]> {
  const { rows } = await db.query<{
    kind: string;
    actor_kind: string;
    human_action: string | null;
    body: string | null;
    source: string | null;
    fora_da_fronteira: string | null;
    created_at: Date;
  }>(
    `select kind, actor_kind, human_action, body, metadata->>'source' as source,
            metadata->>'fora_da_fronteira' as fora_da_fronteira, created_at
       from agent_case_events
      where organization_id = $1 and case_id = $2
      order by created_at asc
      limit $3`,
    [organizationId, caseId, limit],
  );
  return rows.map((r) => ({


    rotulo: caseEventLabel({
      kind: r.kind,
      actor_kind: r.actor_kind,
      human_action: r.human_action,
      source: r.source,
      fora_da_fronteira: r.fora_da_fronteira,
    } as Parameters<typeof caseEventLabel>[0]),
    quando: new Date(r.created_at).toISOString(),
    corpo: r.body,
  }));
}


export async function readCaseConversation(
  db: pg.Pool,
  organizationId: string,
  input: {
    conversationId: string;
    serviceRevision: number | null;
    abertoEm: string;
    limite: number;

    verImagens: boolean;
  },
): Promise<{ origem: ConversationUtterance[]; depois: ConversationUtterance[] }> {
  const { rows } = await db.query<
    MessageBodyRow & { direction: string; sent_at: Date | null; depois_da_abertura: boolean }
  >(
    `select direction, type, body, media_url, media_storage_path, media_derived_text,
            sent_at, (sent_at > $5) as depois_da_abertura
       from messages
      where organization_id = $1
        and conversation_id = $2
        and direction in ('inbound','outbound')
        and (service_revision is not distinct from $3 or sent_at > $5)
      order by sent_at desc, id desc
      limit $4`,
    [organizationId, input.conversationId, input.serviceRevision, input.limite, input.abertoEm],
  );
  const utterances = rows.reverse().map((r) => ({
    de: (r.direction === "inbound" ? "cliente" : "nos") as ConversationUtterance["de"],
    quando: r.sent_at ? new Date(r.sent_at).toISOString() : input.abertoEm,


    texto: messageBody(r, input.verImagens),
    depois: r.depois_da_abertura,
  }));
  return {
    origem: utterances.filter((f) => !f.depois).map(({ depois: _d, ...f }) => f),
    depois: utterances.filter((f) => f.depois).map(({ depois: _d, ...f }) => f),
  };
}


export async function readCustomerServiceMemory(
  db: pg.Pool,
  organizationId: string,
  contactId: string,
  conversationId: string,
): Promise<CustomerServiceMemory | null> {
  const { rows } = await db.query<{
    commitments: unknown;
    objections: unknown;
    next_action: string | null;
    rolling_summary: string | null;
  }>(
    `select commitments, objections, next_action, rolling_summary
       from lead_checkpoints
      where organization_id = $1 and contact_id = $2 and conversation_id = $3
      order by seq desc
      limit 1`,
    [organizationId, contactId, conversationId],
  );
  const r = rows[0];
  if (r === undefined) return null;
  const list = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))) : [];
  return {
    compromissos: list(r.commitments),
    objecoes: list(r.objections),
    proximaAcao: r.next_action,
    resumo: r.rolling_summary,
  };
}


export async function readTeamDecisions(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<string> {
  const continuity = await lerContinuidadeHumana(admin, organizationId, conversationId);
  return continuity.resumo;
}


export function snapshotUtterances(
  snapshot: Record<string, unknown> | null,
  openIn: string,
): ConversationUtterance[] {
  const raw = snapshot?.last_messages;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((m): ConversationUtterance[] => {
    if (typeof m !== "object" || m === null) return [];
    const r = m as Record<string, unknown>;
    const texto = typeof r.body === "string" ? r.body : null;
    if (texto === null || texto.trim() === "") return [];
    return [
      {
        de: r.direction === "inbound" ? "cliente" : "nos",
        quando: instanteDoBanco(r.sent_at) ?? openIn,
        texto,
      },
    ];
  });
}
