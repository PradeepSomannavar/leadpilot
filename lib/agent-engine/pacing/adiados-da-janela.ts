/** O TURNO ADIADO PELA JANELA NÃO PODE CONTINUAR DORMINDO DEPOIS QUE ELA ABRE. */
import type { Logger } from '../obs/logger';
import type { Queryable } from '../queue/queue';

import { janelaDeEnvioAberta } from './engine';
import { loadChannelKnobs } from './store';

/** Chave do rastro no `payload` do job. */
export const CHAVE_ADIADO_POR_JANELA = 'adiado_por_janela';

export interface AdiadoPorJanela {
  /** Qual janela o turno leu: `resposta` lê `resposta*` (0495), `disparo` lê `window*`. */
  tipo: 'resposta' | 'disparo';
  /** Instante para o qual o job foi adiado — a abertura calculada pelo motor. */
  abertura: string;
  /** Janela que causou o adiamento (`7h-22h`), para ler no log sem reconstruir. */
  janela: string;
}

/** Rastro a colar no payload do job ADIADO (vira `payloadPatch` do `rescheduleJob`). */
export function adiadoPorJanela(info: AdiadoPorJanela): Record<string, unknown> {
  return { [CHAVE_ADIADO_POR_JANELA]: info };
}

/** Este payload é de um job adiado pela janela de RESPOSTA? */
export function adiadoPelaJanelaDeResposta(payload: unknown): boolean {
  if (payload === null || typeof payload !== 'object') return false;
  const rastro = (payload as Record<string, unknown>)[CHAVE_ADIADO_POR_JANELA];
  if (rastro === null || typeof rastro !== 'object') return false;
  return (rastro as Record<string, unknown>).tipo === 'resposta';
}

/** Predicado SQL comum aos DOIS acordamentos, literal para o teste travar: */
const PREDICADO_ADIADO_PELA_JANELA_DE_RESPOSTA = `status = 'pending'
     and run_after > now()
     and not (payload ? 'held_run_after')
     and payload -> 'adiado_por_janela' ->> 'tipo' = 'resposta'`;

/** A janela de RESPOSTA está aberta AGORA para esta conexão? */
export async function janelaDeRespostaAberta(
  db: Queryable,
  alvo: { organizationId: string; channelSessionId: string; agora?: Date; log?: Logger },
): Promise<boolean> {
  try {
    const { knobs } = await loadChannelKnobs(db, alvo.organizationId, alvo.channelSessionId, alvo.log);
    return janelaDeEnvioAberta(alvo.agora ?? new Date(), knobs, true);
  } catch (err) {
    alvo.log?.warn('adiados da janela: leitura da janela de resposta falhou — mantendo o comportamento de hoje', {
      organization_id: alvo.organizationId,
      channel_session_id: alvo.channelSessionId,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
    });
    return false;
  }
}

/**
 * Acorda UM job adiado pela janela de resposta (caminho do drain, quando ele
 * recusa a carona da rajada).
 */
export async function soltarAdiadoPelaJanela(db: Queryable, jobId: string): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    `update job_queue
        set run_after = now()
      where id = $1
        and ${PREDICADO_ADIADO_PELA_JANELA_DE_RESPOSTA}
      returning id`,
    [jobId],
  );
  return rows.length > 0;
}

/**
 * Reavalia TODOS os turnos adiados de uma conexão depois que a janela de
 * resposta mudou (`PUT /api/v1/ai/pacing`) — a mudança não pode ser lida só no …
 */
export async function soltarAdiadosDaSessao(
  db: Queryable,
  alvo: { organizationId: string; channelSessionId: string; agora?: Date; log?: Logger },
): Promise<number> {
  const agora = alvo.agora ?? new Date();
  if (!(await janelaDeRespostaAberta(db, { ...alvo, agora }))) return 0;
  const { rowCount } = await db.query(
    `update job_queue
        set run_after = now()
      where organization_id = $1
        and payload ->> 'channel_session_id' = $2
        and ${PREDICADO_ADIADO_PELA_JANELA_DE_RESPOSTA}`,
    [alvo.organizationId, alvo.channelSessionId],
  );
  return rowCount ?? 0;
}
