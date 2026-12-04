
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type pg from 'pg';

import { validatePlaybookLayerContent } from './playbook';


export const PLATFORM_PLAYBOOK_PATH = path.join(
  process.cwd(),
  'lib',
  'agent-engine',
  'playbooks',
  'platform.md',
);

export async function seedPlatformPlaybook(
  pool: pg.Pool,
  opts?: { filePath?: string },
): Promise<'seeded' | 'kept'> {
  const client = await pool.connect();


  let errorInTransaction: Error | undefined;
  try {
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtext('playbook_platform_seed'))");
    const existing = await client.query(
      `select 1 from playbook_pointers where organization_id is null and layer = 'platform' limit 1`,
    );
    if ((existing.rowCount ?? 0) > 0) {
      await client.query('commit');
      return 'kept';
    }


    const content = readFileSync(opts?.filePath ?? PLATFORM_PLAYBOOK_PATH, 'utf8');
    validatePlaybookLayerContent(content);
    const { rows } = await client.query<{ id: string }>(
      `insert into playbook_versions (organization_id, layer, content)
       values (null, 'platform', $1)
       returning id`,
      [content],
    );
    const versionId = rows[0]?.id;
    if (versionId === undefined) {
      throw new Error('seed: insert into playbook_versions didn\'t return a row');
    }
    await client.query(
      `insert into playbook_pointers (organization_id, layer, version_id)
       values (null, 'platform', $1)`,
      [versionId],
    );
    await client.query('commit');
    return 'seeded';
  } catch (err) {
    errorInTransaction = err instanceof Error ? err : new Error(String(err));
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release(errorInTransaction);
  }
}
