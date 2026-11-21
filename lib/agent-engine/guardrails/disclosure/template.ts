/**
 * Template de disclosure "assistente virtual" versionado com carga por ponteiro (F4-05;
 * blueprint 5.7 — disclosure by design; CLAUDE.md regra dura nº 10).
 */
import type pg from 'pg';
import type { Queryable } from '../../queue/queue';

/** Modo do gate quando a 1ª mensagem sai sem disclosure (knob, DISCLOSURE_MODE). */
export type DisclosureMode = 'inject' | 'veto';

export interface LoadedDisclosureTemplate {
  /** texto pt-br do disclosure (injetado no modo inject, exigido do modelo no modo veto). */
  body: string;
  /** versão ativa no momento da carga (auditoria/telemetria). */
  versionId: string;
}

/** Publica uma versão nova (imutável desde o INSERT — o trigger do banco veta UPDATE). */
export async function insertDisclosureTemplateVersion(
  db: pg.Pool,
  input: { tenantId: string; body: string },
): Promise<{ id: string }> {
  const body = input.body.trim();
  if (body.length === 0) throw new Error('empty disclosure template: enter the disclosure text');
  const { rows } = await db.query<{ id: string }>(
    `insert into disclosure_template_versions (organization_id, body) values ($1, $2) returning id`,
    [input.tenantId, body],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('insert em disclosure_template_versions não devolveu linha');
  return row;
}

/**
 * Move o ponteiro da org para uma versão — é O deploy e O rollback (sem restart). A
 * org vem DA VERSÃO no próprio SQL (fonte confiável):
 */
export async function setDisclosureTemplatePointer(
  db: pg.Pool,
  input: { tenantId: string; versionId: string },
): Promise<void> {
  const { rowCount } = await db.query(
    `insert into disclosure_template_pointers (organization_id, version_id)
     select v.organization_id, v.id
     from disclosure_template_versions v
     where v.id = $1 and v.organization_id = $2
     on conflict (organization_id) do update
       set version_id = excluded.version_id, updated_at = now()`,
    [input.versionId, input.tenantId],
  );
  if (rowCount === 0) {
    throw new Error('disclosure template version not found for the org — pointer not moved');
  }
}

/**
 * Resolve o ponteiro da org. Chamada sob o lock de cada tentativa de envio (sem cache de
 * processo): ponteiro movido = próxima tentativa já vê a versão nova.
 */
export async function loadDisclosureTemplate(db: Queryable, tenantId: string): Promise<LoadedDisclosureTemplate | null> {
  const { rows } = await db.query<{ version_id: string; body: string }>(
    `select v.id as version_id, v.body
     from disclosure_template_pointers p
     join disclosure_template_versions v on v.id = p.version_id
     where p.organization_id = $1`,
    [tenantId],
  );
  const row = rows[0];
  if (row === undefined) return null;
  return { body: row.body, versionId: row.version_id };
}

/**
 * "PRIMEIRO outbound ao contato": envios `accepted` prévios (send_ledger, F2-06) deste
 * contato. 0 → é o primeiro (o disclosure precisa estar na mensagem).
 */
export async function countPriorAcceptedSends(db: Queryable, tenantId: string, leadId: string): Promise<number> {
  const { rows } = await db.query<{ existe: boolean }>(
    `select exists(
       select 1 from send_ledger
       where organization_id = $1 and contact_id = $2 and status = 'accepted'
     ) as existe`,
    [tenantId, leadId],
  );
  return rows[0]?.existe ? 1 : 0;
}

/**
 * O corpo candidato JÁ contém o disclosure? Match por substring normalizada (lowercase +
 * colapso de espaços): no modo veto o modelo cola o template ensinado (casa);
 */
export function bodyContainsDisclosure(body: string, template: string): boolean {
  return normalize(body).includes(normalize(template));
}

/** Prepend do disclosure ao corpo (modo inject) — o disclosure abre a 1ª mensagem. */
export function prependDisclosure(body: string, template: string): string {
  return `${template.trim()}\n\n${body}`;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}
