import type pg from "pg";

import {
  ligarContatos,
  telefonesDaEmpresa,
  type CandidatoDaLista,
  type ContatoDaLista,
} from "@/lib/prospecting/exportar";

export const TETO_DA_LEITURA = 5_000;

type Database = Pick<pg.PoolClient, "query">;

export const SQL_LINHAS_DA_LISTA = `select p.status,p.attempted_at,p.phone,p.data,p.contact_id,
              (p.suppression_salt is not null) as suprimida,
              (v.last_inbound_at is not null) as respondeu
         from prospecting_candidates p
         left join conversations v on v.organization_id=p.organization_id and v.id=p.conversation_id
        where p.organization_id=$1 and p.campaign_id=$2
        order by p.created_at,p.id limit $3`;

export const SQL_CONTATOS_DA_LISTA = `select c.id,c.phone_number as telefone,c.is_blocked,c.is_personal,c.is_anonymized,c.consent
               from contacts c
              where c.organization_id=$1 and (c.id=any($2::uuid[]) or c.phone_number=any($3::text[]))
             union all
             select c.id,cp.phone_number as telefone,c.is_blocked,c.is_personal,c.is_anonymized,c.consent
               from contact_phones cp
               join contacts c on c.organization_id=cp.organization_id and c.id=cp.contact_id
              where cp.organization_id=$1 and c.organization_id=$1 and cp.phone_number=any($3::text[])`;

export async function lerListaDaCampanha(
  db: Database,
  org: string,
  campaignId: string,
  limit: number = TETO_DA_LEITURA,
): Promise<CandidatoDaLista[]> {
  const rowsLocal = (await db.query<CandidatoDaLista>(SQL_LINHAS_DA_LISTA, [org, campaignId, limit])).rows;
  const ids = [...new Set(rowsLocal.map((c) => c.contact_id).filter((x): x is string => !!x))];
  const phones = [...new Set(rowsLocal.flatMap(telefonesDaEmpresa))];
  const contacts =
    ids.length === 0 && phones.length === 0
      ? []
      : (await db.query<ContatoDaLista>(SQL_CONTATOS_DA_LISTA, [org, ids, phones])).rows;
  return ligarContatos(rowsLocal, contacts);
}
