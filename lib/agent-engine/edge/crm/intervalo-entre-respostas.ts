/** Intervalo mínimo entre respostas da IA — "a pausa" configurável por agente. */
import type pg from 'pg';

/** Teto do intervalo (10 min): ninguém deixa o atendimento mudo sem querer. */
export const TETO_INTERVALO_ENTRE_RESPOSTAS_MS = 600_000;

/**
 * Intervalo EFETIVO de um agente. `null`/`undefined`/inválido = 0 (sem
 * intervalo);
 */
export function intervaloEfetivo(configurado: number | null | undefined): number {
  if (configurado === null || configurado === undefined || !Number.isFinite(configurado)) return 0;
  return Math.min(Math.max(0, Math.floor(configurado)), TETO_INTERVALO_ENTRE_RESPOSTAS_MS);
}

/**
 * O `run_after` do próximo turno, respeitando o intervalo. `undefined` = job
 * imediato (nenhuma espera pedida por ninguém).
 */
export function runAfterComIntervalo(
  runAfter: Date | undefined,
  ultimaRespostaEm: Date | null,
  intervaloMs: number,
  agora: number = Date.now(),
): Date | undefined {
  if (intervaloMs <= 0 || ultimaRespostaEm === null) return runAfter;
  const liberaEm = ultimaRespostaEm.getTime() + intervaloMs;
  // Já passou do intervalo: nada a adiar.
  if (liberaEm <= agora) return runAfter;
  // A rajada já pede uma espera maior que o intervalo: ela vence.
  if (runAfter !== undefined && runAfter.getTime() >= liberaEm) return runAfter;
  return new Date(liberaEm);
}

/** Quando a IA respondeu pela última vez nesta conversa; `null` = nunca. */
export async function ultimaRespostaDaIa(
  pool: pg.Pool,
  alvo: { organizationId: string; conversationId: string },
): Promise<Date | null> {
  const { rows } = await pool.query<{ em: Date | string | null }>(
    `select max(created_at) as em from messages
      where organization_id = $1 and conversation_id = $2
        and direction = 'outbound' and sent_via = 'ai'
        and status <> 'failed'`,
    [alvo.organizationId, alvo.conversationId],
  );
  const em = rows[0]?.em;
  return em === null || em === undefined ? null : new Date(em);
}
