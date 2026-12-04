
import type pg from 'pg';

import { instanteDoBanco } from '@/lib/tempo/agora';

import { insertInboxItem } from '../db/repository';
import type { Logger } from '../obs/logger';
import type { Gate, GateContext, GateVerdict } from '../guardrails/before-send';

type Queryable = Pick<pg.Pool, 'query'>;

const MS_BY_MINUTE = 60_000;


export const CODIGO_DO_TETO_DE_RESPOSTAS = 'teto_de_respostas';


export const TETO_DE_RESPOSTAS_PADRAO = 20;


export const JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO = 60;

export interface TetoDeRespostasKnobs {

  porConversa: number;

  janelaMinutos: number;
}


export interface TetoDeRespostasArmado extends TetoDeRespostasKnobs {
  conversationId: string;
}


export interface RespostasDaConversa extends TetoDeRespostasKnobs {

  naJanela: number | null;

  maisAntigaEm: Date | null;
}


export function knobsDoTetoDeRespostas(
  partial?: Partial<TetoDeRespostasKnobs> | null,
): TetoDeRespostasKnobs {
  const n = partial?.porConversa;
  const w = partial?.janelaMinutos;
  return {
    porConversa:
      typeof n === 'number' && Number.isFinite(n) && n >= 1
        ? Math.floor(n)
        : TETO_DE_RESPOSTAS_PADRAO,
    janelaMinutos:
      typeof w === 'number' && Number.isFinite(w) && w >= 1
        ? Math.floor(w)
        : JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
  };
}


export async function contarRespostasAutomaticas(
  db: Queryable,
  input: {
    organizationId: string;
    conversationId: string;
    now: Date;
    janelaMinutos: number;
  },
): Promise<{ naJanela: number; maisAntigaEm: Date | null } | null> {
  const since = new Date(input.now.getTime() - input.janelaMinutos * MS_BY_MINUTE);
  try {
    const { rows } = await db.query<{ na_janela: number; mais_antiga: Date | string | null }>(
      `select count(*)::int as na_janela, min(m.sent_at) as mais_antiga
         from messages m
        where m.organization_id = $1
          and m.conversation_id = $2
          and m.direction = 'outbound'
          and m.sent_via = 'ai'
          and m.status <> 'failed'
          and m.sent_at >= $3`,
      [input.organizationId, input.conversationId, since],
    );
    const row = rows[0];
    const raw = row?.mais_antiga ?? null;


    const moreOldest = instanteDoBanco(raw);
    return {
      naJanela: row?.na_janela ?? 0,
      maisAntigaEm: moreOldest === null ? null : new Date(moreOldest),
    };
  } catch {
    return null;
  }
}


export async function carregarRespostasDaConversa(
  db: Queryable,
  input: {
    organizationId: string;
    armado: TetoDeRespostasArmado;
    now: Date;
    log?: Logger;
  },
): Promise<RespostasDaConversa> {
  const { porConversa: byConversation, janelaMinutos: windowMinutes } = knobsDoTetoDeRespostas(input.armado);
  const count = await contarRespostasAutomaticas(db, {
    organizationId: input.organizationId,
    conversationId: input.armado.conversationId,
    now: input.now,
    janelaMinutos: windowMinutes,
  });
  if (count === null) {


    input.log?.warn('teto de respostas por conversa: contagem não lida — envio segue', {
      conversation_id: input.armado.conversationId,
    });
    return { porConversa: byConversation, janelaMinutos: windowMinutes, naJanela: null, maisAntigaEm: null };
  }
  return { porConversa: byConversation, janelaMinutos: windowMinutes, ...count };
}


export const tetoDeRespostasGate: Gate = {
  name: 'teto_de_respostas',
  evaluate(ctx: GateContext): GateVerdict {
    const state = ctx.tetoDeRespostas;
    if (state === undefined) return { pass: true };
    if (state.naJanela === null) return { pass: true, skipped: 'nao_conferido' };
    if (state.naJanela < state.porConversa) return { pass: true };


    const nextAllowedAt =
      state.maisAntigaEm === null
        ? undefined
        : new Date(state.maisAntigaEm.getTime() + state.janelaMinutos * MS_BY_MINUTE);

    return {
      pass: false,
      code: CODIGO_DO_TETO_DE_RESPOSTAS,

      reason:
        `this conversation has already received ${state.naJanela} automatic reply(ies) in ${state.janelaMinutos} min (cap: ${state.porConversa}). Don't rewrite the message — the limit is on quantity, not content. End the turn and leave the conversation to a person.`,
      detail: {
        na_janela: state.naJanela,
        teto: state.porConversa,
        janela_minutos: state.janelaMinutos,
      },
      ...(nextAllowedAt !== undefined ? { nextAllowedAt } : {}),
    };
  },
};


export const TITULO_DO_AVISO_DO_TETO_DE_RESPOSTAS =
  'The AI stopped replying to this conversation: too many replies in a short time';


export async function avisarEquipeDoTetoDeRespostas(
  db: Queryable,
  input: {
    organizationId: string;
    conversationId: string;
    porConversa: number;
    janelaMinutos: number;
    log?: Logger;
  },
): Promise<void> {
  try {
    await insertInboxItem(
      db,
      input.organizationId,
      {
        kind: 'other',
        severity: 'warn',
        title: TITULO_DO_AVISO_DO_TETO_DE_RESPOSTAS,
        body:
          `The AI has already sent ${input.porConversa} replies in this conversation in ${input.janelaMinutos} min and stopped replying. Check whether the other side is a bot (automated support) or a customer. If it's a customer, take over the conversation.`,
        refKind: 'conversation',
        refId: input.conversationId,
      },
      'kind_ref_e_titulo',
    );
  } catch (err) {
    input.log?.warn('teto de respostas por conversa: aviso na Central não gravado', {
      conversation_id: input.conversationId,
      err: err instanceof Error ? err.message : String(err),
    });
  }
}
