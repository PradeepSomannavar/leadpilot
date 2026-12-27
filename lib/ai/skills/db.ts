
import { createPool } from '@/lib/agent-engine/db/pool';
import { env } from '@/lib/env';
import type pg from 'pg';

let pool: pg.Pool | undefined;

export function getSkillsPool(): pg.Pool {
  if (!pool) pool = createPool(env.SUPABASE_DB_URL);
  return pool;
}
