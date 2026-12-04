

import { IDIOMA_PADRAO, type Idioma } from '@/lib/i18n/idiomas';
import { FUSO_PADRAO, fusoValido } from '@/lib/tempo/fusos';

import type { Queryable } from '../queue/queue';
import type { Logger } from '../obs/logger';
import { engineLanguage } from './idioma-do-turno';


export interface OrganizationFacts {

  fuso: string;

  idioma: Idioma;
}


export async function organizationFacts(
  db: Queryable,
  organizationId: string,
  log?: Logger,
): Promise<OrganizationFacts> {
  let raw: { timezone: string | null; locale: string | null } | null = null;
  try {
    const { rows } = await db.query<{ timezone: string | null; locale: string | null }>(
      'select timezone, locale from organizations where id = $1',
      [organizationId],
    );
    raw = rows[0] ?? null;
  } catch (err) {
    log?.warn('não consegui ler o fuso e o idioma da organização — o turno segue no padrão', {
      fuso_padrao: FUSO_PADRAO,
      idioma_padrao: IDIOMA_PADRAO,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
    return { fuso: FUSO_PADRAO, idioma: IDIOMA_PADRAO };
  }

  const tz = raw?.timezone?.trim() ?? '';
  if (tz !== '' && fusoValido(tz)) return { fuso: tz, idioma: engineLanguage(raw?.locale ?? null) };

  log?.warn('fuso da organização inutilizável — o turno segue no padrão', {
    // O valor recusado vai ao log porque é ele que diz o que corrigir na tela.
    // Não é PII: é um código IANA de configuração, não dado de pessoa.
    fuso_recusado: tz,
    fuso_padrao: FUSO_PADRAO,
  });
  return { fuso: FUSO_PADRAO, idioma: engineLanguage(raw?.locale ?? null) };
}
