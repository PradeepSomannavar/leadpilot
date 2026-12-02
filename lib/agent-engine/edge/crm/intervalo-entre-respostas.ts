
import type pg from 'pg';


export const TETO_INTERVALO_ENTRE_RESPOSTAS_MS = 600_000;


export function intervaloEfetivo(configured: number | null | undefined): number {
  if (configured === null || configured === undefined || !Number.isFinite(configured)) return 0;
  return Math.min(Math.max(0, Math.floor(configured)), TETO_INTERVALO_ENTRE_RESPOSTAS_MS);
}


export function runAfterComIntervalo(
  runAfter: Date | undefined,
  lastReplyAt: Date | null,
  intervalMs: number,
  now: number = Date.now(),
): Date | undefined {
  if (intervalMs <= 0 || lastReplyAt === null) return runAfter;
  const releaseAt = lastReplyAt.getTime() + intervalMs;

  if (releaseAt <= now) return runAfter;

  if (runAfter !== undefined && runAfter.getTime() >= releaseAt) return runAfter;
  return new Date(releaseAt);
}


export async function ultimaRespostaDaIa(
  pool: pg.Pool,
  target: { organizationId: string; conversationId: string },
): Promise<Date | null> {
  const { rows } = await pool.query<{ em: Date | string | null }>(
    `select max(created_at) as em from messages
      where organization_id = $1 and conversation_id = $2
        and direction = 'outbound' and sent_via = 'ai'
        and status <> 'failed'`,
    [target.organizationId, target.conversationId],
  );
  const inValue = rows[0]?.em;
  return inValue === null || inValue === undefined ? null : new Date(inValue);
}
