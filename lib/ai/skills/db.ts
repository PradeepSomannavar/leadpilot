/**
 * Pool de Postgres compartilhado pelas rotas de skills instaláveis (import + install —
 * Fase 2 do épico harness). Nenhuma rota do app usava `pg` cru antes desta:
 */
import { createPool } from '@/lib/agent-engine/db/pool';
import { env } from '@/lib/env';
import type pg from 'pg';

let pool: pg.Pool | undefined;

export function getSkillsPool(): pg.Pool {
  if (!pool) pool = createPool(env.SUPABASE_DB_URL);
  return pool;
}
