/** A PASSAGEM AUTOMÁTICA DO ROTEADOR, DITA AO AGENTE QUE RECEBE A CONVERSA (#4363). */
import type pg from 'pg';

import { normalizarIdioma, type Idioma } from '@/lib/i18n/idiomas';
import { IDIOMA_DA_CONVERSA } from '@/lib/prospecting/idioma';

/** A troca que o turno resolveu: de qual agente a conversa veio. */
export interface PassagemRecebida {
  agenteAnteriorId: string;
  agenteAnteriorNome: string | null;
}

/**
 * O idioma da organização para o aviso da passagem. Lido SÓ quando houve troca —
 * conversa que não trocou de agente não paga a consulta.
 */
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

/** O cabeçalho do bloco — a régua dos testes e do turno, num lugar só. */
export const TITULO_DO_BLOCO_DE_PASSAGEM =
  '## Conversation handoff — this conversation JUST came to you';

/**
 * O bloco, ou '' quando NÃO houve troca (o controle positivo contra vacuidade:
 * sticky, classificação inicial e fallback não anunciam passagem nenhuma).
 */
export function montarBlocoDePassagemDoRoteador(
  passagem: PassagemRecebida | null | undefined,
  idioma: Idioma = 'en',
  clienteAvisado = false,
): string {
  if (!passagem) return '';
  const nome = passagem.agenteAnteriorNome?.trim();
  const deQuem = nome !== undefined && nome !== '' ? `o agente "${nome}"` : 'another agent';
  // #4363 — a OUTRA metade: quando o roteador tem frase de passagem ligada, o
  // cliente JÁ recebeu a mensagem antes deste turno (o turno a envia antes de …
  const situacaoDoCliente = clienteAvisado
    ? 'The customer was ALREADY told about the switch by an automatic message from this number.'
    : 'The customer has NOT been told about the switch yet.';
  const primeiraInstrucao = clienteAvisado
    ? "- DON'T introduce yourself again or repeat the switch notice: the customer already got it. Resume the conversation saying where things stand."
    : '- Introduce yourself to the customer by your name and say, in one sentence, that you\'ll continue the conversation.';
  return [
    TITULO_DO_BLOCO_DE_PASSAGEM,
    `This number's router changed who handles this conversation: up to the previous message it was ${deQuem} replying, and now it's you. ${situacaoDoCliente}`,
    '',
    primeiraInstrucao,
    "- Continue from where the conversation is: DON'T start over, DON'T repeat questions the history already answers and don't ask again for details the customer already gave. What the previous agent agreed with the customer still applies.",
    `- Speak ${IDIOMA_DA_CONVERSA[idioma]} — this organization's language.`,
  ].join('\n');
}

// A OUTRA METADE (#4363): a mensagem que o CLIENTE lê na troca automática

/** O `seq` deste aviso no ledger do job — ver o cabeçalho, e `SEQ_DO_AVISO`. */
export const SEQ_DA_PASSAGEM_AO_CLIENTE = -1;

/** O que a cadeia de envio devolveu, no vocabulário do `send_ledger`. */
export type DesfechoDoEnvioDaPassagem =
  | 'sent'
  | 'already_sent'
  | 'queued'
  | 'blocked'
  | 'failed'
  | 'unavailable';

/**
 * A troca que o turno resolveu, do ponto de vista de quem decide o aviso. Nada
 * de `TurnAgentResolution` aqui:
 */
export interface TrocaQuePedeAviso {
  /** O desfecho do roteamento neste turno (`reclassified` é o único que avisa). */
  outcome: string;
  /** `ai_routers.passagem_ao_cliente` — `null`/`''` = desligado. */
  textoConfigurado: string | null | undefined;
  /** O sticky que a conversa tinha antes do turno. */
  agenteAnteriorId: string | null | undefined;
  /** O agente que atende a partir deste turno. */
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

/** A frase a enviar — ou `null` quando NÃO há o que enviar. PURA de propósito: */
export function textoDaPassagemAoCliente(troca: TrocaQuePedeAviso): string | null {
  if (troca.outcome !== 'reclassified') return null;
  const texto = troca.textoConfigurado?.trim() ?? '';
  if (texto === '') return null;
  const anterior = troca.agenteAnteriorId ?? null;
  const novo = troca.agenteNovoId ?? null;
  if (anterior === null || novo === null || anterior === novo) return null;
  return texto;
}

/** Envia a frase ao cliente — no máximo UMA vez, e nunca lança: */
export async function avisarClienteDaTrocaDeAgente(
  deps: {
    enviar: (texto: string) => Promise<DesfechoDoEnvioDaPassagem>;
    log: {
      info: (msg: string, fields?: Record<string, unknown>) => void;
      warn: (msg: string, fields?: Record<string, unknown>) => void;
    };
  },
  troca: TrocaQuePedeAviso,
): Promise<DesfechoDaPassagemAoCliente> {
  if (troca.outcome !== 'reclassified') return { enviado: false, motivo: 'nao_e_troca' };
  const texto = textoDaPassagemAoCliente(troca);
  if (texto === null) {
    const motivo =
      (troca.textoConfigurado?.trim() ?? '') === '' ? 'sem_texto' : 'mesmo_agente';
    return { enviado: false, motivo };
  }

  try {
    const desfecho = await deps.enviar(texto);
    switch (desfecho) {
      case 'sent':
      case 'already_sent':
        deps.log.info('passagem do roteador: cliente avisado da troca de agente', {
          desfecho,
          agente_anterior_id: troca.agenteAnteriorId ?? null,
          agente_novo_id: troca.agenteNovoId ?? null,
        });
        return { enviado: true, desfecho };
      case 'queued':
        // Custódia do CRM, não entrega: a conversa abre igual, e quem atende
        // precisa saber que o cliente talvez não tenha lido nada.
        deps.log.warn('passagem do roteador: aviso ao cliente ficou na fila', { desfecho });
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
