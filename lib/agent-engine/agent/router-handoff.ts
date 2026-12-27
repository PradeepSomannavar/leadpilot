
import type pg from 'pg';

import { normalizeLanguage, type Idioma } from '@/lib/i18n/idiomas';
import { CONVERSATION_LANGUAGE } from '@/lib/prospecting/language';


export interface ReceivedHandoff {
  agenteAnteriorId: string;
  agenteAnteriorNome: string | null;
}


export async function turnOrganizationLanguage(
  db: Pick<pg.Pool, 'query'>,
  tenantId: string,
  log: { warn: (msg: string, fields?: Record<string, unknown>) => void },
): Promise<Idioma> {
  try {
    const { rows } = await db.query<{ locale: string | null }>(
      'select locale from organizations where id=$1',
      [tenantId],
    );
    return normalizeLanguage(rows[0]?.locale ?? null);
  } catch (err) {
    log.warn('passagem do roteador: locale da organização não lido — aviso sai em português', {
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
    return normalizeLanguage(null);
  }
}


export const HANDOFF_BLOCK_TITLE =
  '## Conversation handoff — this conversation JUST came to you';


export function buildRouterHandoffBlock(
  passagem: ReceivedHandoff | null | undefined,
  language: Idioma = 'en',
  customerNotified = false,
): string {
  if (!passagem) return '';
  const name = passagem.agenteAnteriorNome?.trim();
  const ofWho = name !== undefined && name !== '' ? `o agente "${name}"` : 'another agent';


  const situationOfCustomer = customerNotified
    ? 'The customer was ALREADY told about the switch by an automatic message from this number.'
    : 'The customer has NOT been told about the switch yet.';
  const firstInstruction = customerNotified
    ? "- DON'T introduce yourself again or repeat the switch notice: the customer already got it. Resume the conversation saying where things stand."
    : '- Introduce yourself to the customer by your name and say, in one sentence, that you\'ll continue the conversation.';
  return [
    HANDOFF_BLOCK_TITLE,
    `This number's router changed who handles this conversation: up to the previous message it was ${ofWho} replying, and now it's you. ${situationOfCustomer}`,
    '',
    firstInstruction,
    "- Continue from where the conversation is: DON'T start over, DON'T repeat questions the history already answers and don't ask again for details the customer already gave. What the previous agent agreed with the customer still applies.",
    `- Speak ${CONVERSATION_LANGUAGE[language]} — this organization's language.`,
  ].join('\n');
}




export const CUSTOMER_HANDOFF_SEQUENCE = -1;


export type HandoffSendOutcome =
  | 'sent'
  | 'already_sent'
  | 'queued'
  | 'blocked'
  | 'failed'
  | 'unavailable';


export interface AgentChangeRequiringNotice {

  outcome: string;

  textoConfigurado: string | null | undefined;

  agenteAnteriorId: string | null | undefined;

  agenteNovoId: string | null | undefined;
}

export type CustomerHandoffOutcome =
  | { enviado: true; desfecho: 'sent' | 'already_sent' }
  | {
      enviado: false;
      motivo:
        | 'nao_e_troca'
        | 'sem_texto'
        | 'mesmo_agente'
        | 'na_fila'
        | 'contato_bloqueado'
        | 'canal_falhou'
        | 'canal_indisponivel';
    };


export function customerHandoffText(change: AgentChangeRequiringNotice): string | null {
  if (change.outcome !== 'reclassified') return null;
  const text = change.textoConfigurado?.trim() ?? '';
  if (text === '') return null;
  const previous = change.agenteAnteriorId ?? null;
  const newValue = change.agenteNovoId ?? null;
  if (previous === null || newValue === null || previous === newValue) return null;
  return text;
}


export async function notifyCustomerOfAgentChange(
  deps: {
    enviar: (textLocal: string) => Promise<HandoffSendOutcome>;
    log: {
      info: (msg: string, fields?: Record<string, unknown>) => void;
      warn: (msg: string, fields?: Record<string, unknown>) => void;
    };
  },
  changeLocal: AgentChangeRequiringNotice,
): Promise<CustomerHandoffOutcome> {
  if (changeLocal.outcome !== 'reclassified') return { enviado: false, motivo: 'nao_e_troca' };
  const textLocal2 = customerHandoffText(changeLocal);
  if (textLocal2 === null) {
    const reason =
      (changeLocal.textoConfigurado?.trim() ?? '') === '' ? 'sem_texto' : 'mesmo_agente';
    return { enviado: false, motivo: reason };
  }

  try {
    const outcomeLocal = await deps.enviar(textLocal2);
    switch (outcomeLocal) {
      case 'sent':
      case 'already_sent':
        deps.log.info('passagem do roteador: cliente avisado da troca de agente', {
          desfecho: outcomeLocal,
          agente_anterior_id: changeLocal.agenteAnteriorId ?? null,
          agente_novo_id: changeLocal.agenteNovoId ?? null,
        });
        return { enviado: true, desfecho: outcomeLocal };
      case 'queued':


        deps.log.warn('passagem do roteador: aviso ao cliente ficou na fila', { desfecho: outcomeLocal });
        return { enviado: false, motivo: 'na_fila' };
      case 'blocked':
        return { enviado: false, motivo: 'contato_bloqueado' };
      case 'failed':
        return { enviado: false, motivo: 'canal_falhou' };
      case 'unavailable':
        return { enviado: false, motivo: 'canal_indisponivel' };
    }
  } catch (err) {
    deps.log.warn('passagem do roteador: aviso ao cliente falhou — o turno segue', {
      error: err instanceof Error ? err.message.slice(0, 200) : 'erro desconhecido',
    });
    return { enviado: false, motivo: 'canal_falhou' };
  }
}
