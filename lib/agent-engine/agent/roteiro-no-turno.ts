
import type { Logger } from '../obs/logger';
import type { LeituraDaResposta, MensagemDoContexto, PerguntaDoFluxo } from './flow-validate';
import type { EndFinish } from '@/lib/followup/graph-schema';
import {
  carregarEstadoDeAtendimento,
  escolherFluxoDoTurno,
  iniciarFluxoDeAtendimento,
  lerLoteParaORoteiro,
  processarInboundDoFluxo,
  reivindicarMensagemDoRoteiro,
  registrarEventoDoRoteiro,
  renderBlocoDeAtendimento,
  type BancoDoRoteiro,
  type EstadoDeAtendimento,
  type MensagemDoLote,
} from '@/lib/followup/atendimento';
import { perguntaSaiuNosTextos, textoDaPergunta } from '@/lib/followup/captura-do-fluxo';

export interface RoteiroDoTurno {
  estado: EstadoDeAtendimento;

  finalizacao?: EndFinish;

  bloco: string;

  skills: string[];
  iniciadoNesteTurno: boolean;
}

export type ValidarResposta = (args: {
  perguntas: readonly PerguntaDoFluxo[];
  preenchidos: readonly {
    key: string;
    label: string;
    valor: string;
    type?: PerguntaDoFluxo['type'];
    options?: string[] | undefined;
  }[];
  esgotados?: readonly PerguntaDoFluxo[];
  mensagens: readonly MensagemDoContexto[];
  textoAtual?: string | null;
  perguntaAtual?: string | null;
}) => Promise<LeituraDaResposta>;

export interface DepsDoRoteiro {
  pool: BancoDoRoteiro;
  moduloLigado: () => Promise<boolean>;
  validar: ValidarResposta;
  log: Logger;
}

export interface TurnoDoRoteiro {
  organizationId: string;
  contactId: string;
  conversationId: string | null;

  texto: string | null;
  messageId: string | null;

  flowPointerDoRoteador: string | null;

  mensagens: readonly MensagemDoContexto[];
}

function errorShort(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 160);
}

function build(state: EstadoDeAtendimento, started: boolean, completion?: EndFinish): RoteiroDoTurno {
  return {
    estado: state,
    ...(completion !== undefined ? { finalizacao: completion } : {}),
    bloco: renderBlocoDeAtendimento(state, completion),
    skills: [
      ...state.situacao.skills,
      ...(completion?.tipo === 'skill' ? [completion.skill_name] : []),
    ],
    iniciadoNesteTurno: started,
  };
}


export async function prepararRoteiroDoTurno(
  deps: DepsDoRoteiro,
  t: TurnoDoRoteiro,
): Promise<RoteiroDoTurno | null> {
  if (!(await deps.moduloLigado())) return null;

  let stateLocal: EstadoDeAtendimento | null;
  let startedLocal = false;


  let batch: MensagemDoLote[] | null = null;
  const textOf = (messages: readonly MensagemDoLote[]): string | null => {
    const readable = messages.flatMap((m) => (m.texto === null ? [] : [m.texto]));
    return readable.length === 0 ? null : readable.join('\n');
  };
  let text = t.texto;
  try {
    if (t.messageId !== null && t.conversationId !== null) {
      batch = await lerLoteParaORoteiro(deps.pool, {
        organizationId: t.organizationId,
        conversationId: t.conversationId,
        messageId: t.messageId,
      });
      text = textOf(batch);
    }
    stateLocal = await carregarEstadoDeAtendimento(deps.pool, {
      organizationId: t.organizationId,
      contactId: t.contactId,
    });
    if (stateLocal === null) {

      let target: string | null = t.flowPointerDoRoteador;
      let origin: "roteador" | "gatilho" | "etapa" = "roteador";
      if (target === null) {
        const byPortOfEngine = await escolherFluxoDoTurno(deps.pool, {
          organizationId: t.organizationId,
          contactId: t.contactId,
          texto: text,
        });
        if (byPortOfEngine !== null) {
          target = byPortOfEngine.id;
          origin = byPortOfEngine.origem;
        }
      }
      if (target !== null) {
        await iniciarFluxoDeAtendimento(deps.pool, {
          organizationId: t.organizationId,
          contactId: t.contactId,
          flowPointerId: target,
          conversationId: t.conversationId,
          origem: origin,
        });
        stateLocal = await carregarEstadoDeAtendimento(deps.pool, {
          organizationId: t.organizationId,
          contactId: t.contactId,
        });
        startedLocal = stateLocal !== null;
      }
    }
  } catch (err) {
    deps.log.warn('roteiro: não consegui carregar ou começar o roteiro — o turno segue sem ele', {
      error: errorShort(err),
    });
    return null;
  }
  if (stateLocal === null) return null;
  if (t.messageId === null) return build(stateLocal, startedLocal);

  const current = stateLocal;
  const messagesOfBatch = batch ?? [{ id: t.messageId, texto: text }];
  try {


    const newValue: MensagemDoLote[] = [];
    for (const m of messagesOfBatch) {
      const firstTime = await reivindicarMensagemDoRoteiro(deps.pool, {
        organizationId: t.organizationId,
        enrollmentId: current.enrollment.id,
        messageId: m.id,
      });
      if (firstTime) newValue.push(m);
    }
    if (newValue.length === 0) return build(current, startedLocal);
    text = textOf(newValue);


    if (text === null) {
      deps.log.info('roteiro: mensagem sem texto legível (mídia) — não conta como resposta nem como tentativa', {
        enrollment_id: current.enrollment.id,
      });
      return build(current, startedLocal);
    }


    const firstPending = current.situacao.pendentes[0]?.config.key;
    const questionCurrent =
      !startedLocal && firstPending !== undefined && current.perguntasFeitas.has(firstPending)
        ? firstPending
        : null;

    const questions: PerguntaDoFluxo[] = current.situacao.pendentes.map((n) => ({
      key: n.config.key,
      label: n.config.label,
      type: n.config.type,
      ...(n.config.options !== undefined ? { options: n.config.options } : {}),
      ...(n.config.question !== undefined ? { question: n.config.question } : {}),
    }));

    const filled = current.checklist.passos.flatMap((p) =>
      p.kind === 'collect' && p.node.config.permite_correcao && current.valores[p.node.config.key] !== undefined
        ? [
            {
              key: p.node.config.key,
              label: p.node.config.label,
              valor: current.valores[p.node.config.key]!,
              type: p.node.config.type,
              ...(p.node.config.options !== undefined ? { options: p.node.config.options } : {}),
            },
          ]
        : [],
    );


    const exhausted: PerguntaDoFluxo[] = current.situacao.esgotadas.map((n) => ({
      key: n.config.key,
      label: n.config.label,
      type: n.config.type,
      ...(n.config.options !== undefined ? { options: n.config.options } : {}),
      ...(n.config.question !== undefined ? { question: n.config.question } : {}),
    }));

    let validations: Array<{ campo: string; valor: string }> | undefined;
    if (questions.length > 0 || filled.length > 0 || exhausted.length > 0) {
      const read = await deps.validar({
        perguntas: questions,
        preenchidos: filled,
        esgotados: exhausted,
        mensagens: t.mensagens,
        textoAtual: text,
        perguntaAtual: questionCurrent,
      });
      if (read.resultado === 'respondeu') validations = read.respostas;

      deps.log.info('roteiro: leitura do validador', {
        enrollment_id: current.enrollment.id,
        pendentes: questions.map((p) => p.key),
        resultado: read.resultado,
        campos: validations?.map((v) => v.campo) ?? [],
      });
    }



    const hasValidation = validations !== undefined && validations.length > 0;
    if (startedLocal && !hasValidation) return build(current, startedLocal);

    const r = await processarInboundDoFluxo(deps.pool, {
      organizationId: t.organizationId,
      estado: current,
      texto: text,

      messageId: null,
      ...(validations !== undefined ? { validacoes: validations } : {}),
    });
    if (!r.concluiu) return build(r.estado, startedLocal);



    const next = await carregarEstadoDeAtendimento(deps.pool, {
      organizationId: t.organizationId,
      contactId: t.contactId,
    });
    if (next !== null && next.enrollment.id !== r.estado.enrollment.id) {
      return build(next, true);
    }
    return build(r.estado, startedLocal, r.finalizacao ?? r.estado.checklist.fim.config.ao_finalizar);
  } catch (err) {
    deps.log.warn('roteiro: não consegui processar a mensagem no roteiro — o turno segue', {
      enrollment_id: current.enrollment.id,
      error: errorShort(err),
    });
    return build(current, startedLocal);
  }
}


export function perguntaDoRoteiroPodeSair(args: {

  turnoDescartado: boolean;

  seq: number;

  maxSendsPerTurn: number;
}): boolean {
  if (args.turnoDescartado) return false;
  return args.seq < args.maxSendsPerTurn;
}


export async function garantirPerguntaDoRoteiro(
  deps: { pool: BancoDoRoteiro; log: Logger },
  t: {
    organizationId: string;
    roteiro: RoteiroDoTurno;
    corposEnviados: readonly string[];
    enviar: (textLocal: string) => Promise<boolean>;
  },
): Promise<void> {
  const { estado: stateLocal2 } = t.roteiro;
  const pending = stateLocal2.situacao.pendentes[0];
  if (pending === undefined) return;
  const cfg = pending.config;
  const questionLocal = textoDaPergunta({
    key: cfg.key,
    label: cfg.label,
    type: cfg.type,
    ...(cfg.options !== undefined ? { options: cfg.options } : {}),
    ...(cfg.question !== undefined ? { question: cfg.question } : {}),
  });
  try {
    let originLocal: 'modelo' | 'motor' | null = null;
    if (perguntaSaiuNosTextos(questionLocal, t.corposEnviados)) originLocal = 'modelo';
    else if (await t.enviar(questionLocal)) originLocal = 'motor';
    if (originLocal === null) return;
    await registrarEventoDoRoteiro(deps.pool, {
      organizationId: t.organizationId,
      enrollmentId: stateLocal2.enrollment.id,
      tipo: 'roteiro_pergunta_feita',
      nodeId: pending.id,
      payload: { campo: cfg.key, origem: originLocal },
    });
  } catch (err) {
    deps.log.warn('roteiro: a trava da pergunta falhou — o turno segue', {
      enrollment_id: stateLocal2.enrollment.id,
      error: errorShort(err),
    });
  }
}
