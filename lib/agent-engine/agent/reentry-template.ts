/**
 * Templates de re-entrada versionados (F3-04; blueprint 1.3) — artefato do harness
 * carregado por PONTEIRO, espelhando a disciplina do playbook (F2-07;
 */
import { createHash } from 'node:crypto';

import type pg from 'pg';

export interface ReentryTemplateVersionRow {
  id: string;
  organization_id: string;
  variants: string[];
  created_at: Date;
}

export interface LoadedReentryTemplate {
  versionId: string;
  variants: string[];
}

/** Forma da versão: >= 1 variante, nenhuma em branco (cada variante é copy pt-br pronta para envio). */
export function validateVariants(variants: string[]): void {
  if (variants.length === 0) {
    throw new Error('re-entry template needs at least one variant');
  }
  for (const v of variants) {
    if (v.trim().length === 0) {
      throw new Error('blank re-entry template variant — each variant is copy ready to send');
    }
  }
}

/** Publica uma versão nova (imutável desde o INSERT — o trigger do banco veta UPDATE). */
export async function insertReentryTemplateVersion(
  db: pg.Pool,
  input: { tenantId: string; variants: string[] },
): Promise<ReentryTemplateVersionRow> {
  validateVariants(input.variants);
  const { rows } = await db.query<ReentryTemplateVersionRow>(
    `insert into reentry_template_versions (organization_id, variants)
     values ($1, $2)
     returning *`,
    [input.tenantId, input.variants],
  );
  const row = rows[0];
  if (row === undefined) {
    throw new Error('insert em reentry_template_versions não devolveu linha');
  }
  return row;
}

/**
 * Move o ponteiro do tenant para uma versão — é O deploy e O rollback (segundos, sem
 * restart). O tenant vem DA VERSÃO no próprio SQL (fonte confiável):
 */
export async function setReentryTemplatePointer(
  db: pg.Pool,
  input: { tenantId: string; versionId: string },
): Promise<void> {
  const { rowCount } = await db.query(
    `insert into reentry_template_pointers (organization_id, version_id)
     select v.organization_id, v.id
     from reentry_template_versions v
     where v.id = $1 and v.organization_id = $2
     on conflict (organization_id) do update
       set version_id = excluded.version_id, updated_at = now()`,
    [input.versionId, input.tenantId],
  );
  if (rowCount === 0) {
    throw new Error('re-entry template version not found for the tenant — pointer not moved');
  }
}

/**
 * Resolve o ponteiro do tenant → variantes ativas. Chamada no disparo de CADA
 * follow-up determinístico — sem cache de processo, de propósito:
 */
export async function loadReentryTemplate(db: pg.Pool, tenantId: string): Promise<LoadedReentryTemplate | null> {
  const { rows } = await db.query<{ version_id: string; variants: string[] }>(
    `select v.id as version_id, v.variants
     from reentry_template_pointers p
     join reentry_template_versions v on v.id = p.version_id
     where p.organization_id = $1`,
    [tenantId],
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  return { versionId: row.version_id, variants: row.variants };
}

/**
 * Variante DETERMINÍSTICA por lead: sha256(lead_id) → uint32 → módulo nº de variantes.
 * Mesmo lead ⇒ sempre a mesma variante;
 */
export function pickReentryVariant(leadId: string, variants: string[]): string {
  if (variants.length === 0) {
    throw new Error('no variants to choose from — empty re-entry template');
  }
  const digest = createHash('sha256').update(leadId).digest();
  const index = digest.readUInt32BE(0) % variants.length;
  return variants[index]!;
}
