/** TETO DE RESPOSTAS AUTOMÁTICAS POR CONVERSA NUMA JANELA (#4590). */
import type pg from 'pg';

import { instanteDoBanco } from '@/lib/tempo/agora';

import { insertInboxItem } from '../db/repository';
import type { Logger } from '../obs/logger';
import type { Gate, GateContext, GateVerdict } from '../guardrails/before-send';

type Queryable = Pick<pg.Pool, 'query'>;

const MS_POR_MINUTO = 60_000;

/** Código do veto — rótulo fechado: vai ao modelo, ao log e a `before_send_traces`. */
export const CODIGO_DO_TETO_DE_RESPOSTAS = 'teto_de_respostas';

/** N padrão — mensagens da IA por conversa dentro da janela. */
export const TETO_DE_RESPOSTAS_PADRAO = 20;

/** W padrão — largura da janela, em minutos (1 h). */
export const JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO = 60;

export interface TetoDeRespostasKnobs {
  /** N — quantas respostas automáticas cabem na janela, por conversa. */
  porConversa: number;
  /** W — largura da janela, em minutos. */
  janelaMinutos: number;
}

/**
 * O que o turno arma: os dois números e a CONVERSA. Carregar o id junto não é
 * conveniência — é o que impede meio-argumento (contagem armada sem saber de …
 */
export interface TetoDeRespostasArmado extends TetoDeRespostasKnobs {
  conversationId: string;
}

/** O que os gates enxergam — ver `GateContext.tetoDeRespostas`. */
export interface RespostasDaConversa extends TetoDeRespostasKnobs {
  /**
   * Quantas respostas a IA já mandou nesta conversa dentro da janela.
   * `null` = a leitura falhou (o gate passa, com o motivo no trace).
   */
  naJanela: number | null;
  /** Carimbo da resposta mais antiga AINDA dentro da janela — base do `nextAllowedAt`. */
  maisAntigaEm: Date | null;
}

/**
 * Os knobs com os defaults deste arquivo. Número inválido (zero, negativo, NaN
 * vindo de um env digitado à mão) cai no padrão:
 */
export function knobsDoTetoDeRespostas(
  parcial?: Partial<TetoDeRespostasKnobs> | null,
): TetoDeRespostasKnobs {
  const n = parcial?.porConversa;
  const w = parcial?.janelaMinutos;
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

/** Conta as respostas automáticas desta conversa na janela que termina em `now`. */
export async function contarRespostasAutomaticas(
  db: Queryable,
  input: {
    organizationId: string;
    conversationId: string;
    now: Date;
    janelaMinutos: number;
  },
): Promise<{ naJanela: number; maisAntigaEm: Date | null } | null> {
  const desde = new Date(input.now.getTime() - input.janelaMinutos * MS_POR_MINUTO);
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
      [input.organizationId, input.conversationId, desde],
    );
    const linha = rows[0];
    const bruto = linha?.mais_antiga ?? null;
    // `min(m.sent_at)` chega em DUAS formas, como toda coluna de data lida do
    // banco:
    const maisAntiga = instanteDoBanco(bruto);
    return {
      naJanela: linha?.na_janela ?? 0,
      maisAntigaEm: maisAntiga === null ? null : new Date(maisAntiga),
    };
  } catch {
    return null;
  }
}

/**
 * A leitura do turno, já no formato do contexto dos gates. `undefined` = o
 * chamador NÃO armou o teto (follow-up, resposta aprovada, template):
 */
export async function carregarRespostasDaConversa(
  db: Queryable,
  input: {
    organizationId: string;
    armado: TetoDeRespostasArmado;
    now: Date;
    log?: Logger;
  },
): Promise<RespostasDaConversa> {
  const { porConversa, janelaMinutos } = knobsDoTetoDeRespostas(input.armado);
  const contagem = await contarRespostasAutomaticas(db, {
    organizationId: input.organizationId,
    conversationId: input.armado.conversationId,
    now: input.now,
    janelaMinutos,
  });
  if (contagem === null) {
    // Uma linha por envio é caro num número movimentado; o evento é raro (banco
    // fora/DDL) e sem ele o "por que não barrou" ficaria invisível.
    input.log?.warn('teto de respostas por conversa: contagem não lida — envio segue', {
      conversation_id: input.armado.conversationId,
    });
    return { porConversa, janelaMinutos, naJanela: null, maisAntigaEm: null };
  }
  return { porConversa, janelaMinutos, ...contagem };
}

/**
 * O GATE. Puro/síncrono como os irmãos da cadeia: a contagem chega pronta no
 * contexto (lida sob o lock do número por `carregarRespostasDaConversa`).
 */
export const tetoDeRespostasGate: Gate = {
  name: 'teto_de_respostas',
  evaluate(ctx: GateContext): GateVerdict {
    const estado = ctx.tetoDeRespostas;
    if (estado === undefined) return { pass: true };
    if (estado.naJanela === null) return { pass: true, skipped: 'nao_conferido' };
    if (estado.naJanela < estado.porConversa) return { pass: true };

    // O carimbo da mais antiga + a janela é quando a conta volta a caber.
    const nextAllowedAt =
      estado.maisAntigaEm === null
        ? undefined
        : new Date(estado.maisAntigaEm.getTime() + estado.janelaMinutos * MS_POR_MINUTO);

    return {
      pass: false,
      code: CODIGO_DO_TETO_DE_RESPOSTAS,
      // Texto de GENTE e do MODELO: diz o número, a janela e o que fazer.
      reason:
        `this conversation has already received ${estado.naJanela} automatic reply(ies) in ${estado.janelaMinutos} min (cap: ${estado.porConversa}). Don't rewrite the message — the limit is on quantity, not content. End the turn and leave the conversation to a person.`,
      detail: {
        na_janela: estado.naJanela,
        teto: estado.porConversa,
        janela_minutos: estado.janelaMinutos,
      },
      ...(nextAllowedAt !== undefined ? { nextAllowedAt } : {}),
    };
  },
};

/** Título FIXO: é parte da chave do dedupe (`kind_ref_e_titulo`) — mudar o texto reabre avisos. */
export const TITULO_DO_AVISO_DO_TETO_DE_RESPOSTAS =
  'The AI stopped replying to this conversation: too many replies in a short time';

/** Avisa a equipe na Central que o teto vetou uma resposta nesta conversa. */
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
