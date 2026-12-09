
import {
  FRASE_DO_MOTIVO,
  NOTICE_REASON_PHRASE,
  JEV_PERCEIVED_REASON,
  MIN_BRIEFING_LENGTH,
  handoffAttemptSchema,
  type RecordedHandoffReason,
  type NoticeReason,
  type HandoffSource,
  type HandoffAttempt,
} from "./passagem";
import { ANONYMIZED_LABEL } from "./texto-do-aviso";


export interface ConversationHandoff {
  id: string;
  origem: HandoffSource;
  motivo_codigo: RecordedHandoffReason;
  title: string | null;
  body: string;
  notes: string | null;
  content: string | null;
  tentativas: unknown;
  cliente_avisado: boolean | null;
  aviso_motivo_codigo: NoticeReason | null;
  caso_id: string | null;
  criado_em: string;
  reconhecido_em: string | null;
  reconhecido_por: string | null;

  reconhecido_por_nome?: string | null;
}


export interface Viewer {
  usuarioId: string;

  donoId: string | null;

  donoNome: string | null;
}


export type CardAction =
  | { tipo: "assumir_e_responder" }
  | { tipo: "abrir_contato" }
  | { tipo: "avisa_quem_atende"; donoNome: string | null }
  | { tipo: "nenhuma" };

export interface HandoffCard {
  id: string;

  criadoEm: string;
  estado: "aberta" | "reconhecida" | "devolvida";

  anonimizada: boolean;

  optOut: boolean;

  recolhido: boolean;

  titulo: string;
  motivo: string;

  percebidoPeloJev: boolean;

  clienteQuer: string | null;

  resumo: string | null;

  semContexto: boolean;

  falaDoCliente: string | null;

  textoDeQuemPassou: string | null;
  tentativas: HandoffAttempt[];

  aviso: { avisado: boolean; frase: string | null } | null;

  assumidaPor: string | null;
  acao: CardAction;
}


function text(value: string | null | undefined): string | null {
  const clean = (value ?? "").trim();
  return clean === "" ? null : clean;
}


function attemptsReadable(raw: unknown): HandoffAttempt[] {
  if (!Array.isArray(raw)) return [];
  const good: HandoffAttempt[] = [];
  for (const item of raw) {
    const r = handoffAttemptSchema.safeParse(item);
    if (r.success) good.push(r.data);
  }
  return good;
}

function stateOf(p: ConversationHandoff): HandoffCard["estado"] {
  if (p.reconhecido_em === null) return "aberta";
  return p.reconhecido_por === null ? "devolvida" : "reconhecida";
}


function wasAnonymized(p: ConversationHandoff): boolean {
  return p.body.trimStart().startsWith(ANONYMIZED_LABEL);
}

function actionOf(input: {
  estado: HandoffCard["estado"];
  anonimizada: boolean;
  optOut: boolean;
  ultima: boolean;
  quem: Viewer;
}): CardAction {
  const { estado: state, anonimizada: anonymized, optOut, ultima: last, quem: who } = input;


  if (anonymized || state !== "aberta" || !last) return { tipo: "nenhuma" };
  if (optOut) return { tipo: "abrir_contato" };
  if (who.donoId === null) return { tipo: "assumir_e_responder" };
  if (who.donoId === who.usuarioId) return { tipo: "nenhuma" };
  return { tipo: "avisa_quem_atende", donoNome: who.donoNome };
}

const TITLE_DEFAULT = "Why the AI handed this to you";
const TITLE_OPT_OUT = "The client may have asked to stop receiving messages";


export function buildHandoffCards(
  handoffs: readonly ConversationHandoff[],
  whoLocal: Viewer,
): HandoffCard[] {
  const ordered = [...handoffs].sort(
    (a, b) => new Date(a.criado_em).getTime() - new Date(b.criado_em).getTime(),
  );

  return ordered.map((p, i) => {
    const lastLocal = i === ordered.length - 1;
    const anonymizedLocal = wasAnonymized(p);
    const optOut = p.motivo_codigo === "suspected_optout";
    const stateLocal = stateOf(p);
    const bodyLocal = text(p.body);
    const withoutContext = anonymizedLocal || bodyLocal === null || bodyLocal === MIN_BRIEFING_LENGTH.trim();

    return {
      id: p.id,
      criadoEm: p.criado_em,
      estado: stateLocal,
      anonimizada: anonymizedLocal,
      optOut,
      recolhido: !lastLocal,
      titulo: optOut ? TITLE_OPT_OUT : TITLE_DEFAULT,
      motivo: FRASE_DO_MOTIVO[p.motivo_codigo],


      percebidoPeloJev:
        !anonymizedLocal && p.motivo_codigo === "low_sentiment" && p.body.includes(JEV_PERCEIVED_REASON),
      clienteQuer: anonymizedLocal ? null : text(p.title),
      resumo: withoutContext ? null : bodyLocal,
      semContexto: withoutContext,
      falaDoCliente: anonymizedLocal ? null : text(p.notes),
      textoDeQuemPassou: anonymizedLocal ? null : text(p.content),
      tentativas: anonymizedLocal ? [] : attemptsReadable(p.tentativas),
      aviso:
        anonymizedLocal || p.cliente_avisado === null
          ? null
          : {
              avisado: p.cliente_avisado,
              frase: p.cliente_avisado
                ? null
                : p.aviso_motivo_codigo === null
                  ? null
                  : NOTICE_REASON_PHRASE[p.aviso_motivo_codigo],
            },
      assumidaPor: stateLocal === "reconhecida" ? (p.reconhecido_por_nome ?? null) : null,
      acao: actionOf({ estado: stateLocal, anonimizada: anonymizedLocal, optOut, ultima: lastLocal, quem: whoLocal }),
    };
  });
}
