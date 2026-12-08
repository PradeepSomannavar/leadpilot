
import type pg from "pg";


export type DealDb = Pick<pg.Pool, "query">;


export interface DealCandidate {
  id: string;
  titulo: string | null;
}


export type DealLink =
  | { tipo: "fixado"; leadId: string; titulo: string | null }
  | { tipo: "ambiguo"; candidatos: DealCandidate[] }
  | { tipo: "nenhum" };


export const LINK_EVENT = "roteiro_negocio";


const KEY_OF_LINK = "roteiro_negocio";


export function resolveDealLink(
  candidates: readonly DealCandidate[],
): DealLink {
  if (candidates.length === 0) return { tipo: "nenhum" };
  const unique = candidates[0]!;
  if (candidates.length === 1) return { tipo: "fixado", leadId: unique.id, titulo: unique.titulo };
  return { tipo: "ambiguo", candidatos: [...candidates] };
}


export async function readDealCandidates(
  db: DealDb,
  args: { organizationId: string; contactId: string },
): Promise<DealCandidate[]> {
  const { rows } = await db.query<{ id: string; title: string | null }>(
    `select id, title
       from crm_leads
      where organization_id = $1 and contact_id = $2 and status = 'open'
      order by created_at asc, id asc`,
    [args.organizationId, args.contactId],
  );
  return rows.map((r) => ({ id: r.id, titulo: r.title ?? null }));
}


export async function readPinnedDeal(
  db: DealDb,
  args: { organizationId: string; enrollmentId: string },
): Promise<string | null> {
  const { rows } = await db.query<{ lead_id: string | null }>(
    `select payload->>'lead_id' as lead_id
       from followup_enrollment_events
      where organization_id = $1 and enrollment_id = $2 and event_type = '${LINK_EVENT}'
      order by created_at asc, id asc
      limit 1`,
    [args.organizationId, args.enrollmentId],
  );
  const lead = rows[0]?.lead_id ?? null;
  return lead === null || lead === "" ? null : lead;
}


export async function pinScriptDeal(
  db: DealDb,
  args: { organizationId: string; enrollmentId: string; leadId: string },
): Promise<string> {
  const r = await db.query(
    `insert into followup_enrollment_events
        (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
     values ($1, $2, $3, $4, $5::jsonb, $6)
     on conflict do nothing`,
    [
      args.organizationId,
      args.enrollmentId,
      null,
      LINK_EVENT,
      JSON.stringify({ lead_id: args.leadId }),
      KEY_OF_LINK,
    ],
  );
  if ((r.rowCount ?? 0) > 0) return args.leadId;
  const existing = await readPinnedDeal(db, args);


  return existing ?? args.leadId;
}


export interface ScreenDeal {

  vinculo: DealCandidate | null;

  candidatos: DealCandidate[];

  escolha_pendente: boolean;
}


export function dealSummary(
  candidatesLocal: readonly DealCandidate[],
  linkId: string | null,
): ScreenDeal {
  const link =
    linkId === null
      ? null
      : (candidatesLocal.find((c) => c.id === linkId) ?? { id: linkId, titulo: null });
  return {
    vinculo: link,
    candidatos: [...candidatesLocal],
    escolha_pendente: link === null && candidatesLocal.length > 1,
  };
}
