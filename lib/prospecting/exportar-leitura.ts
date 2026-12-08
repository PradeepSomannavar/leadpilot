import type pg from "pg";

import {
  linkContacts,
  companyPhones,
  type ListCandidate,
  type ListContact,
} from "@/lib/prospecting/exportar";

export const READ_CAP = 5_000;

type Database = Pick<pg.PoolClient, "query">;

export const SQL_LIST_ROWS = `select p.status,p.attempted_at,p.phone,p.data,p.contact_id,
              (p.suppression_salt is not null) as suprimida,
              (v.last_inbound_at is not null) as respondeu
         from prospecting_candidates p
         left join conversations v on v.organization_id=p.organization_id and v.id=p.conversation_id
        where p.organization_id=$1 and p.campaign_id=$2
        order by p.created_at,p.id limit $3`;

export const SQL_LIST_CONTACTS = `select c.id,c.phone_number as telefone,c.is_blocked,c.is_personal,c.is_anonymized,c.consent
               from contacts c
              where c.organization_id=$1 and (c.id=any($2::uuid[]) or c.phone_number=any($3::text[]))
             union all
             select c.id,cp.phone_number as telefone,c.is_blocked,c.is_personal,c.is_anonymized,c.consent
               from contact_phones cp
               join contacts c on c.organization_id=cp.organization_id and c.id=cp.contact_id
              where cp.organization_id=$1 and c.organization_id=$1 and cp.phone_number=any($3::text[])`;

export async function readCampaignList(
  db: Database,
  org: string,
  campaignId: string,
  limit: number = READ_CAP,
): Promise<ListCandidate[]> {
  const rowsLocal = (await db.query<ListCandidate>(SQL_LIST_ROWS, [org, campaignId, limit])).rows;
  const ids = [...new Set(rowsLocal.map((c) => c.contact_id).filter((x): x is string => !!x))];
  const phones = [...new Set(rowsLocal.flatMap(companyPhones))];
  const contacts =
    ids.length === 0 && phones.length === 0
      ? []
      : (await db.query<ListContact>(SQL_LIST_CONTACTS, [org, ids, phones])).rows;
  return linkContacts(rowsLocal, contacts);
}
