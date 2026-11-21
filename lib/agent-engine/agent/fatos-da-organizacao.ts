/** OS FATOS DA ORGANIZAÇÃO que o turno lê UMA vez: fuso e idioma. */

import { IDIOMA_PADRAO, type Idioma } from '@/lib/i18n/idiomas';
import { FUSO_PADRAO, fusoValido } from '@/lib/tempo/fusos';

import type { Queryable } from '../queue/queue';
import type { Logger } from '../obs/logger';
import { idiomaDoMotor } from './idioma-do-turno';

/** O que o turno precisa saber da linha da organização, lido de UMA vez. */
export interface FatosDaOrganizacao {
  /** Fuso IANA, sempre utilizável. */
  fuso: string;
  /** Idioma do atendimento; `pt-BR` quando o campo está vazio ou é desconhecido. */
  idioma: Idioma;
}

/** Fuso e idioma da organização, numa query só. */
export async function fatosDaOrganizacao(
  db: Queryable,
  organizationId: string,
  log?: Logger,
): Promise<FatosDaOrganizacao> {
  let bruto: { timezone: string | null; locale: string | null } | null = null;
  try {
    const { rows } = await db.query<{ timezone: string | null; locale: string | null }>(
      'select timezone, locale from organizations where id = $1',
      [organizationId],
    );
    bruto = rows[0] ?? null;
  } catch (err) {
    log?.warn('não consegui ler o fuso e o idioma da organização — o turno segue no padrão', {
      fuso_padrao: FUSO_PADRAO,
      idioma_padrao: IDIOMA_PADRAO,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
    return { fuso: FUSO_PADRAO, idioma: IDIOMA_PADRAO };
  }

  const tz = bruto?.timezone?.trim() ?? '';
  if (tz !== '' && fusoValido(tz)) return { fuso: tz, idioma: idiomaDoMotor(bruto?.locale ?? null) };

  log?.warn('fuso da organização inutilizável — o turno segue no padrão', {
    // O valor recusado vai ao log porque é ele que diz o que corrigir na tela.
    // Não é PII: é um código IANA de configuração, não dado de pessoa.
    fuso_recusado: tz,
    fuso_padrao: FUSO_PADRAO,
  });
  return { fuso: FUSO_PADRAO, idioma: idiomaDoMotor(bruto?.locale ?? null) };
}
