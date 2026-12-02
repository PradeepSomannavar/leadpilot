

import { fatosDaOrganizacao } from './fatos-da-organizacao';

import type { Queryable } from '../queue/queue';
import type { Logger } from '../obs/logger';

export { fatosDaOrganizacao, type FatosDaOrganizacao } from './fatos-da-organizacao';


export async function fusoDaOrganizacao(
  db: Queryable,
  organizationId: string,
  log?: Logger,
): Promise<string> {
  return (await fatosDaOrganizacao(db, organizationId, log)).fuso;
}
