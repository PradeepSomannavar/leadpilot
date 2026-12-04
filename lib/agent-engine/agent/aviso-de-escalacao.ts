import type {JobClaim} from "../queue/claim";

import type pg from 'pg';

import { expectativaDeAtendimento } from '@/lib/escalacao/disponibilidade';
import { deriveLgpdFromContact } from '../guardrails/lgpd/legal-basis';
import { textoDoAviso, type MotivoDoAviso } from '@/lib/escalacao/aviso-ao-lead';


import type {
  DesfechoDoAvisoAoCliente,
  MotivoDoAviso as CodigoDeAvisoNaoEntregue,
} from '@/lib/escalacao/passagem';

import type { ChannelAdapter } from '../channel-adapter';
import { runBeforeSend, type SendType } from '../guardrails/before-send';
import type { LgpdInput } from '../guardrails/lgpd/legal-basis';
import type { Logger } from '../obs/logger';


export const NOTICE_SEQUENCE = 0;


const CODE_OF_VETO: Readonly<Record<string, CodigoDeAvisoNaoEntregue>> = {
  messaging_window_closed: 'fora_da_janela',
  pre_go_live: 'pre_go_live',
  pre_go_live_indisponivel: 'pre_go_live',
  channel_archived: 'canal_arquivado',
  missing_phone_number: 'sem_telefone',
};


export type NoticeOutcome = DesfechoDoAvisoAoCliente;

export interface EscalationNoticeIds {
  jobClaim?:JobClaim;
  tenantId: string;
  leadId: string;
  conversationId: string;
  channelSessionId: string;
  jobId: string;
}

export interface EscalationNoticeOptions {
  motivo: MotivoDoAviso;
  channel: ChannelAdapter;

  /** `contacts.is_blocked` lido no contexto deste turno (fonte confiável). */
  optedOutThisTurn: boolean;
  now: Date;
  log: Logger;
  lgpd?: LgpdInput;
  agentId?: string | null;

  fraseConfigurada?: string | null;
  disclosureMode?: 'inject' | 'veto';
  sleep?: (ms: number) => Promise<void>;

  origem?: SendType;
}


export async function notifyLeadOfEscalation(
  pool: pg.Pool,
  ids: EscalationNoticeIds,
  opts: EscalationNoticeOptions,
): Promise<NoticeOutcome> {
  let body: string;


  let language: string | null = null;
  try {
    const { rows } = await pool.query<{ locale: string | null }>(
      'select locale from organizations where id = $1',
      [ids.tenantId],
    );
    language = rows[0]?.locale ?? null;
  } catch {
    language = null;
  }
  try {
    const { quem: who } = await expectativaDeAtendimento(pool, ids.tenantId, opts.now);
    body = textoDoAviso(opts.motivo, who, ids.leadId, language, opts.fraseConfigurada ?? null);
  } catch (err) {


    opts.log.warn('aviso de escalação: disponibilidade não lida, usando a frase conservadora', {
      error: err instanceof Error ? err.message.slice(0, 120) : 'erro desconhecido',
    });
    body = textoDoAviso(opts.motivo, null, ids.leadId, language, opts.fraseConfigurada ?? null);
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

      resposta: opts.origem !== 'disparo',


      enforceSpinning: false,


      enforceCommercialRestriction: false,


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
          seq: NOTICE_SEQUENCE,
          conversationId: ids.conversationId,
          body: finalBody,
        }),
    });

    if (chain.status === 'vetoed') {
      opts.log.info('aviso de escalação vetado pela cadeia — a passagem acontece assim mesmo', {
        code: chain.code,
      });
      const codeLocal = CODE_OF_VETO[chain.code];
      return {
        avisado: false,
        // O código REAL do gate: `contato_bloqueado` (opt-out) e
        // `atendimento_com_humano` (a conversa foi passada para a equipe) são …
        porque: chain.code,
        ...(codeLocal !== undefined ? { motivoCodigo: codeLocal } : {}),
      };
    }

    const outcome = chain.outcome;
    switch (outcome.kind) {
      case 'sent':
      case 'already_sent':
        opts.log.info('lead avisado antes da passagem para humano', { kind: outcome.kind });
        return { avisado: true };
      case 'queued':


        opts.log.info('aviso ao lead ficou na fila — o cliente ainda não recebeu', {
          kind: outcome.kind,
        });
        return { avisado: false, porque: 'na_fila_canal_fora', motivoCodigo: 'na_fila_canal_fora' };
      case 'blocked':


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



export async function notifyLeadAfterLoadingContact(
  pool: pg.Pool,
  ids: EscalationNoticeIds,
  opts: Omit<EscalationNoticeOptions, 'optedOutThisTurn' | 'lgpd'>,
): Promise<NoticeOutcome> {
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
  return notifyLeadOfEscalation(pool, ids, {
    ...opts,
    optedOutThisTurn,
    ...(lgpd !== undefined ? { lgpd } : {}),
  });
}
