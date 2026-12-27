

import { organizationFacts } from './organization-facts';

import type { Queryable } from '../queue/queue';
import type { Logger } from '../obs/logger';

export { organizationFacts, type OrganizationFacts } from './organization-facts';


export async function organizationTimeZone(
  db: Queryable,
  organizationId: string,
  log?: Logger,
): Promise<string> {
  return (await organizationFacts(db, organizationId, log)).fuso;
}
