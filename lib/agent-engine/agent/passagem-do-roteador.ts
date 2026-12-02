
import type pg from 'pg';

import { normalizarIdioma, type Idioma } from '@/lib/i18n/idiomas';
import { IDIOMA_DA_CONVERSA } from '@/lib/prospecting/idioma';


export interface PassagemRecebida {
  agenteAnteriorId: string;
  agenteAnteriorNome: string | null;
}


export async function idiomaDaOrganizacaoDoTurno(
  db: Pick<pg.Pool, 'query'>,
  tenantId: string,
  log: { warn: (msg: string, fields?: Record<string, unknown>) => void },
): Promise<Idioma> {
  try {
    const { rows } = await db.query<{ locale: string | null }>(
      'select locale from organizations where id=$1',
      [tenantId],
    );
    return normalizarIdioma(rows[0]?.locale ?? null);
  } catch (err) {
    log.warn('passagem do roteador: locale da organização não lido — aviso sai em português', {
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
    return normalizarIdioma(null);
  }
}


export const TITULO_DO_BLOCO_DE_PASSAGEM =
  '## Conversation handoff — this conversation JUST came to you';


export function montarBlocoDePassagemDoRoteador(
  passagem: PassagemRecebida | null | undefined,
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
    TITULO_DO_BLOCO_DE_PASSAGEM,
    `This number's router changed who handles this conversation: up to the previous message it was ${ofWho} replying, and now it's you. ${situationOfCustomer}`,
    '',
    firstInstruction,
    "- Continue from where the conversation is: DON'T start over, DON'T repeat questions the history already answers and don't ask again for details the customer already gave. What the previous agent agreed with the customer still applies.",
    `- Speak ${IDIOMA_DA_CONVERSA[language]} — this organization's language.`,
  ].join('\n');
}




export const SEQ_DA_PASSAGEM_AO_CLIENTE = -1;


export type DesfechoDoEnvioDaPassagem =
  | 'sent'
  | 'already_sent'
  | 'queued'
  | 'blocked'
  | 'failed'
  | 'unavailable';


export interface TrocaQuePedeAviso {

  outcome: string;

  textoConfigurado: string | null | undefined;

  agenteAnteriorId: string | null | undefined;

  agenteNovoId: string | null | undefined;
}

export type DesfechoDaPassagemAoCliente =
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


export function textoDaPassagemAoCliente(change: TrocaQuePedeAviso): string | null {
  if (change.outcome !== 'reclassified') return null;
  const text = change.textoConfigurado?.trim() ?? '';
  if (text === '') return null;
  const previous = change.agenteAnteriorId ?? null;
  const newValue = change.agenteNovoId ?? null;
  if (previous === null || newValue === null || previous === newValue) return null;
  return text;
}


export async function avisarClienteDaTrocaDeAgente(
  deps: {
    enviar: (textLocal: string) => Promise<DesfechoDoEnvioDaPassagem>;
    log: {
      info: (msg: string, fields?: Record<string, unknown>) => void;
      warn: (msg: string, fields?: Record<string, unknown>) => void;
    };
  },
  changeLocal: TrocaQuePedeAviso,
): Promise<DesfechoDaPassagemAoCliente> {
  if (changeLocal.outcome !== 'reclassified') return { enviado: false, motivo: 'nao_e_troca' };
  const textLocal2 = textoDaPassagemAoCliente(changeLocal);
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
