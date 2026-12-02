
import type pg from 'pg';

import { FATOS_VAZIOS, montarFatosDoCrm, type LeituraDosFatosDoCrm } from '@/lib/leads/fatos-do-crm-no-prompt';



export * from '@/lib/leads/fatos-do-crm-no-prompt';


export async function carregarFatosDoCrmDoContato(
  db: Pick<pg.Pool, 'query'>,
  organizationId: string,
  contactId: string,
): Promise<LeituraDosFatosDoCrm> {
  try {
    const { rows } = await db.query<{ tags: unknown; funil: string | null; etapa: string | null }>(
      `select c.tags,
              p.name as funil,
              s.name as etapa
         from contacts c
         left join crm_leads l
                on l.organization_id = c.organization_id
               and l.contact_id = c.id
               and l.status = 'open'
         left join crm_pipelines p
                on p.id = l.pipeline_id
               and p.organization_id = l.organization_id
         left join crm_stages s
                on s.id = l.stage_id
               and s.organization_id = l.organization_id
        where c.organization_id = $1
          and c.id = $2
        order by p.name, s.name`,
      [organizationId, contactId],
    );
    const first = rows[0];
    if (first === undefined) return { fatos: FATOS_VAZIOS, motivo: 'contato_inexistente' };
    const tagsLocal = Array.isArray(first.tags) ? first.tags : [];
    return { fatos: montarFatosDoCrm(rows, tagsLocal), motivo: null };
  } catch {
    // O erro em si não é registrado aqui: quem chama tem o logger do turno e

    return { fatos: FATOS_VAZIOS, motivo: 'falha_na_leitura' };
  }
}
