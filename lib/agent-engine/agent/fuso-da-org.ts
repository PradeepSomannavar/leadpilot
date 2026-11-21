/** O FUSO DA ORGANIZAÇÃO — de onde o turno tira "que horas são aqui". */

import { fatosDaOrganizacao } from './fatos-da-organizacao';

import type { Queryable } from '../queue/queue';
import type { Logger } from '../obs/logger';

export { fatosDaOrganizacao, type FatosDaOrganizacao } from './fatos-da-organizacao';

/** O fuso IANA da organização, sempre utilizável. */
export async function fusoDaOrganizacao(
  db: Queryable,
  organizationId: string,
  log?: Logger,
): Promise<string> {
  return (await fatosDaOrganizacao(db, organizationId, log)).fuso;
}
