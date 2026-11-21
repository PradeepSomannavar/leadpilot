import type {JobClaim} from "../queue/claim";
/** O ENVIO do aviso de que a IA está saindo de campo — lado do MOTOR (`pg`). */
import type pg from 'pg';

import { expectativaDeAtendimento } from '@/lib/escalacao/disponibilidade';
import { deriveLgpdFromContact } from '../guardrails/lgpd/legal-basis';
import { textoDoAviso, type MotivoDoAviso } from '@/lib/escalacao/aviso-ao-lead';
// Dois `MotivoDoAviso` no repositório, e eles respondem perguntas DIFERENTES: o
// de cima é "que frase o cliente lê";
import type {
  DesfechoDoAvisoAoCliente,
  MotivoDoAviso as CodigoDeAvisoNaoEntregue,
} from '@/lib/escalacao/passagem';

import type { ChannelAdapter } from '../channel-adapter';
import { runBeforeSend, type TipoDeEnvio } from '../guardrails/before-send';
import type { LgpdInput } from '../guardrails/lgpd/legal-basis';
import type { Logger } from '../obs/logger';

/** `seq` do aviso no ledger de envio. Ver o cabeçalho: o turno usa 1..n. */
export const SEQ_DO_AVISO = 0;

/** Os vetos da cadeia que TÊM par no vocabulário fechado da passagem. */
const CODIGO_DO_VETO: Readonly<Record<string, CodigoDeAvisoNaoEntregue>> = {
  messaging_window_closed: 'fora_da_janela',
  pre_go_live: 'pre_go_live',
  pre_go_live_indisponivel: 'pre_go_live',
  channel_archived: 'canal_arquivado',
  missing_phone_number: 'sem_telefone',
};

/** O que aconteceu com o aviso — vai ao log e ao aviso da Central, nunca ao lead. */
export type DesfechoDoAviso = DesfechoDoAvisoAoCliente;

export interface AvisoDeEscalacaoIds {
  jobClaim?:JobClaim;
  tenantId: string;
  leadId: string;
  conversationId: string;
  channelSessionId: string;
  jobId: string;
}

export interface AvisoDeEscalacaoOpts {
  motivo: MotivoDoAviso;
  channel: ChannelAdapter;
  /** `contacts.is_blocked` lido no contexto deste turno (fonte confiável). */
  optedOutThisTurn: boolean;
  now: Date;
  log: Logger;
  lgpd?: LgpdInput;
  agentId?: string | null;
  /**
   * A frase própria do tenant (#3725) — `ai_agents.config.aviso_de_handoff`.
   * `null`/ausente = o padrão do produto (`textoDoAviso`).
   */
  fraseConfigurada?: string | null;
  disclosureMode?: 'inject' | 'veto';
  sleep?: (ms: number) => Promise<void>;
  /** O TIPO do envio que este aviso É (#2112, coluna `before_send_traces.tipo_envio`). */
  origem?: TipoDeEnvio;
}

/**
 * Avisa o lead de que uma pessoa vai assumir. NUNCA lança: um erro aqui não pode
 * impedir a passagem que ele antecede — o cliente sem aviso é ruim, o cliente …
 */
export async function avisarLeadDaEscalacao(
  pool: pg.Pool,
  ids: AvisoDeEscalacaoIds,
  opts: AvisoDeEscalacaoOpts,
): Promise<DesfechoDoAviso> {
  let body: string;
  // O aviso sai no idioma da ORGANIZAÇÃO (ver `textoDoAviso`). Leitura que
  // falha não impede o aviso: cai no português, como antes.
  let idioma: string | null = null;
  try {
    const { rows } = await pool.query<{ locale: string | null }>(
      'select locale from organizations where id = $1',
      [ids.tenantId],
    );
    idioma = rows[0]?.locale ?? null;
  } catch {
    idioma = null;
  }
  try {
    const { quem } = await expectativaDeAtendimento(pool, ids.tenantId, opts.now);
    body = textoDoAviso(opts.motivo, quem, ids.leadId, idioma, opts.fraseConfigurada ?? null);
  } catch (err) {
    // `expectativaDeAtendimento` já tem rede própria; se ainda assim quebrar,
    // a frase conservadora (sem prazo) é a certa — nunca a ausência de frase.
    opts.log.warn('aviso de escalação: disponibilidade não lida, usando a frase conservadora', {
      error: err instanceof Error ? err.message.slice(0, 120) : 'erro desconhecido',
    });
    body = textoDoAviso(opts.motivo, null, ids.leadId, idioma, opts.fraseConfigurada ?? null);
  }

  try {
    const chain = await runBeforeSend({
      pool,
      log: opts.log,
      tenantId: ids.tenantId,
      leadId: ids.leadId,
      jobId: ids.jobId,
      channelSessionId: ids.channelSessionId,
      body,
      optedOutThisTurn: opts.optedOutThisTurn,
      // O TIPO do envio decide qual janela o gate avalia (#2112):
      resposta: opts.origem !== 'disparo',
      // Ver `GateContext.spinningEnforced`: com o gate armado, a terceira pessoa
      // a ser escalada na mesma janela do número receberia silêncio — pelo …
      enforceSpinning: false,
      // Texto fixo deste arquivo, não da IA: a restrição comercial (#2877) não o
      // julga.
      enforceCommercialRestriction: false,
      // Mesmo débito declarado no caminho do agente e no da re-entrada: o
      // daily_message_limit do CRM ainda não é lido no runtime.
      crmDailyLimit: null,
      now: opts.now,
      ...(opts.sleep !== undefined ? { sleep: opts.sleep } : {}),
      ...(opts.lgpd !== undefined ? { lgpd: opts.lgpd } : {}),
      ...(opts.agentId !== undefined ? { agentId: opts.agentId } : {}),
      ...(opts.disclosureMode !== undefined ? { disclosureMode: opts.disclosureMode } : {}),
      send: (finalBody) =>
        opts.channel.send({
          tenantId: ids.tenantId,
          leadId: ids.leadId,
          jobId: ids.jobId,
          jobClaim:ids.jobClaim,
          seq: SEQ_DO_AVISO,
          conversationId: ids.conversationId,
          body: finalBody,
        }),
    });

    if (chain.status === 'vetoed') {
      opts.log.info('aviso de escalação vetado pela cadeia — a passagem acontece assim mesmo', {
        code: chain.code,
      });
      const codigo = CODIGO_DO_VETO[chain.code];
      return {
        avisado: false,
        // O código REAL do gate: `contato_bloqueado` (opt-out) e
        // `atendimento_com_humano` (a conversa foi passada para a equipe) são …
        porque: chain.code,
        ...(codigo !== undefined ? { motivoCodigo: codigo } : {}),
      };
    }

    const outcome = chain.outcome;
    switch (outcome.kind) {
      case 'sent':
      case 'already_sent':
        opts.log.info('lead avisado antes da passagem para humano', { kind: outcome.kind });
        return { avisado: true };
      case 'queued':
        // ⚠️ ESTE RAMO MUDOU, e a versão anterior está escrita aqui de propósito:
        // ela devolvia `{ avisado:
        opts.log.info('aviso ao lead ficou na fila — o cliente ainda não recebeu', {
          kind: outcome.kind,
        });
        return { avisado: false, porque: 'na_fila_canal_fora', motivoCodigo: 'na_fila_canal_fora' };
      case 'blocked':
        // Sem `motivoCodigo`: o vocabulário fechado da passagem não tem um par
        // para "o contato está bloqueado", e inventar um seria escrever na tela …
        return { avisado: false, porque: 'contato_bloqueado' };
      case 'failed':
        return { avisado: false, porque: 'canal_falhou', motivoCodigo: 'falhou_no_envio' };
      case 'unavailable':
        return { avisado: false, porque: 'canal_indisponivel', motivoCodigo: 'falhou_no_envio' };
    }
  } catch (err) {
    opts.log.warn('aviso de escalação falhou — a passagem acontece assim mesmo', {
      error: err instanceof Error ? err.message.slice(0, 200) : 'erro desconhecido',
    });
    return { avisado: false, porque: 'erro_no_envio' };
  }
}


/** A mesma coisa, para quem NÃO tem o contexto do turno na mão. */
export async function avisarLeadLendoOContato(
  pool: pg.Pool,
  ids: AvisoDeEscalacaoIds,
  opts: Omit<AvisoDeEscalacaoOpts, 'optedOutThisTurn' | 'lgpd'>,
): Promise<DesfechoDoAviso> {
  let optedOutThisTurn = false;
  let lgpd: LgpdInput | undefined;
  try {
    const { rows } = await pool.query<{
      is_blocked: boolean;
      is_anonymized: boolean;
      source: string | null;
      consent: Record<string, unknown> | null;
    }>(
      'select is_blocked, is_anonymized, source, consent from contacts where organization_id = $1 and id = $2',
      [ids.tenantId, ids.leadId],
    );
    const c = rows[0];
    if (c !== undefined) {
      optedOutThisTurn = c.is_blocked === true;
      // isProspecting=false: isto responde a alguém que JÁ está numa conversa —
      // mesma leitura de `get-lead-context.ts`.
      lgpd = deriveLgpdFromContact(
        { source: c.source, consent: c.consent, is_anonymized: c.is_anonymized },
        false,
      );
    }
  } catch (err) {
    // Sem a leitura, o `stopGate` ainda lê as travas DIRETO da fonte sob o lock
    // (`readStopFlags`) — o que se perde é só o gate de LGPD, e perder o aviso …
    opts.log.warn('aviso de escalação: contato não lido, seguindo com o que a cadeia lê sozinha', {
      error: err instanceof Error ? err.message.slice(0, 120) : 'erro desconhecido',
    });
  }
  return avisarLeadDaEscalacao(pool, ids, {
    ...opts,
    optedOutThisTurn,
    ...(lgpd !== undefined ? { lgpd } : {}),
  });
}
