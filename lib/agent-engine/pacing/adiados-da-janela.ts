
import type { Logger } from '../obs/logger';
import type { Queryable } from '../queue/queue';

import { janelaDeEnvioAberta } from './engine';
import { loadChannelKnobs } from './store';


export const CHAVE_ADIADO_POR_JANELA = 'adiado_por_janela';

export interface AdiadoPorJanela {

  tipo: 'resposta' | 'disparo';

  abertura: string;

  janela: string;
}


export function adiadoPorJanela(info: AdiadoPorJanela): Record<string, unknown> {
  return { [CHAVE_ADIADO_POR_JANELA]: info };
}


export function adiadoPelaJanelaDeResposta(payload: unknown): boolean {
  if (payload === null || typeof payload !== 'object') return false;
  const trace = (payload as Record<string, unknown>)[CHAVE_ADIADO_POR_JANELA];
  if (trace === null || typeof trace !== 'object') return false;
  return (trace as Record<string, unknown>).tipo === 'resposta';
}


const DEFERRED_BY_REPLY_WINDOW_PREDICATE = `status = 'pending'
     and run_after > now()
     and not (payload ? 'held_run_after')
     and payload -> 'adiado_por_janela' ->> 'tipo' = 'resposta'`;


export async function janelaDeRespostaAberta(
  db: Queryable,
  target: { organizationId: string; channelSessionId: string; agora?: Date; log?: Logger },
): Promise<boolean> {
  try {
    const { knobs } = await loadChannelKnobs(db, target.organizationId, target.channelSessionId, target.log);
    return janelaDeEnvioAberta(target.agora ?? new Date(), knobs, true);
  } catch (err) {
    target.log?.warn('adiados da janela: leitura da janela de resposta falhou — mantendo o comportamento de hoje', {
      organization_id: target.organizationId,
      channel_session_id: target.channelSessionId,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
    });
    return false;
  }
}


export async function soltarAdiadoPelaJanela(db: Queryable, jobId: string): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    `update job_queue
        set run_after = now()
      where id = $1
        and ${DEFERRED_BY_REPLY_WINDOW_PREDICATE}
      returning id`,
    [jobId],
  );
  return rows.length > 0;
}


export async function soltarAdiadosDaSessao(
  db: Queryable,
  target: { organizationId: string; channelSessionId: string; agora?: Date; log?: Logger },
): Promise<number> {
  const now = target.agora ?? new Date();
  if (!(await janelaDeRespostaAberta(db, { ...target, agora: now }))) return 0;
  const { rowCount } = await db.query(
    `update job_queue
        set run_after = now()
      where organization_id = $1
        and payload ->> 'channel_session_id' = $2
        and ${DEFERRED_BY_REPLY_WINDOW_PREDICATE}`,
    [target.organizationId, target.channelSessionId],
  );
  return rowCount ?? 0;
}
