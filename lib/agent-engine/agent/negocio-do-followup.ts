
import type pg from 'pg';

import { camposDoFunil, camposPorEscopo } from '@/lib/leads/campos-do-funil';
import type { CustomFieldDef } from '@/lib/schemas/settings';


export const TETO_DA_DESCRICAO = 2000;

export interface NegocioDoFollowup {
  title: string | null;
  description: string | null;
  stage_name: string | null;
  custom_fields: Record<string, unknown> | null;
  pipeline_settings: Record<string, unknown> | null;
}

function textClean(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
}

function labelFromOption(field: CustomFieldDef, valueLocal: unknown): string {
  const option = field.options?.find((o) => o.value === valueLocal);
  return option ? option.label : String(valueLocal);
}


export function valorLegivel(fieldLocal: CustomFieldDef, valueLocal2: unknown): string | null {
  if (valueLocal2 === null || valueLocal2 === undefined) return null;
  if (fieldLocal.type === 'file') return null;
  if (fieldLocal.type === 'boolean') return valueLocal2 === true ? 'Yes' : valueLocal2 === false ? 'No' : null;
  if (Array.isArray(valueLocal2)) {
    const items = valueLocal2.filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
    return items.length === 0 ? null : items.map((v) => labelFromOption(fieldLocal, v)).join(', ');
  }
  if (typeof valueLocal2 === 'object') return null;
  if (fieldLocal.type === 'select' || fieldLocal.type === 'searchable_select') {
    return textClean(String(valueLocal2)) === null ? null : labelFromOption(fieldLocal, valueLocal2);
  }
  return textClean(String(valueLocal2));
}


export function blocoDoNegocio(deal: NegocioDoFollowup | null): string {
  if (!deal) return '';
  const rowsLocal: string[] = [];
  const titleLocal = textClean(deal.title);
  const stage = textClean(deal.stage_name);
  if (titleLocal) rowsLocal.push(`Title: ${titleLocal}`);
  if (stage) rowsLocal.push(`Etapa atual: ${stage}`);

  const custom = deal.custom_fields ?? {};
  const fieldsLocal = camposPorEscopo(camposDoFunil(deal.pipeline_settings), 'negocio');
  for (const fieldLocal2 of fieldsLocal) {
    const v = valorLegivel(fieldLocal2, custom[fieldLocal2.key]);
    if (v !== null) rowsLocal.push(`${fieldLocal2.label}: ${v}`);
  }

  const descriptionEntire = textClean(deal.description);
  if (descriptionEntire) {
    const descriptionLocal =
      descriptionEntire.length > TETO_DA_DESCRICAO
        ? `${descriptionEntire.slice(0, TETO_DA_DESCRICAO)}… (description cut off)`
        : descriptionEntire;
    rowsLocal.push('Description (team notes):', descriptionLocal);
  }



  if (rowsLocal.length === 0 || (rowsLocal.length === 1 && titleLocal)) return '';

  return [
    '## This contact\'s deal (CRM card)',
    'What the team recorded on the card. It\'s INTERNAL context: use it to personalize the message,',
    'without copying the notes or exposing details the customer shouldn\'t read. Don\'t make up what isn\'t here.',
    ...rowsLocal,
  ].join('\n');
}


export async function carregarBlocoDoNegocio(
  pool: Pick<pg.Pool, 'query'>,
  tenantId: string,
  contactId: string,
  log?: { warn: (msg: string, fields?: Record<string, unknown>) => void },
): Promise<string> {
  try {
    const { rows } = await pool.query<NegocioDoFollowup>(
      `select l.title, l.description, s.name as stage_name, l.custom_fields, p.settings as pipeline_settings
         from crm_leads l
         left join crm_stages s on s.id = l.stage_id and s.organization_id = l.organization_id
         left join crm_pipelines p on p.id = l.pipeline_id and p.organization_id = l.organization_id
        where l.organization_id = $1 and l.contact_id = $2
        order by l.updated_at desc
        limit 1`,
      [tenantId, contactId],
    );
    return blocoDoNegocio(rows?.[0] ?? null);
  } catch (err) {
    log?.warn('bloco do negócio fora do turno de follow-up — leitura falhou', {
      error: err instanceof Error ? err.message : String(err),
    });
    return '';
  }
}
