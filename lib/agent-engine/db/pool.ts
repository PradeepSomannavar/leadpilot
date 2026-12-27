
import pg from 'pg';

import { createLogger } from '../obs/logger';

export const QUERY_TIMEOUT_MS = 60_000;
const KEEPALIVE_INITIAL_DELAY_MS = 10_000;

export function createPool(
  databaseUrl: string,
  onError?: (err: Error) => void,
): pg.Pool {


  const raw = process.env.DB_POOL_MAX;
  const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
  const max = Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max,
    query_timeout: QUERY_TIMEOUT_MS,
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEPALIVE_INITIAL_DELAY_MS,
  });
  const handler =
    onError ??
    ((err: Error): void => {
      const error = (err.message.split('\n', 1)[0] ?? '').slice(0, 300);
      createLogger().error('pool: connection dropped — recreated on next use', { error });
    });
  pool.on('connect', (client) => client.on('error', handler));
  pool.on('error', () => undefined);
  return pool;
}
