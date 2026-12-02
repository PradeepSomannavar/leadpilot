
import { z } from "zod";

import { sanitizarTextoDoLead } from "./sanitizar-texto-do-lead";


export const MOTORES_DA_PASSAGEM = ["engine", "crm"] as const;
export type MotorDaPassagem = (typeof MOTORES_DA_PASSAGEM)[number];


export const ORIGENS_DA_PASSAGEM = [
  "pedido_explicito",
  "opt_out_provavel",
  "ferramenta_do_modelo",
  "teto_de_gasto",
  "caso_escalado",
  "sentimento",
  "legado_pedido",
  "legado_juridico",
  "legado_etapa",
  "legado_confianca",
  "legado_teto",
  "mcp_externo",
  "runtime_nativo",
] as const;
export type OrigemDaPassagem = (typeof ORIGENS_DA_PASSAGEM)[number];


export const MOTIVOS_DA_PASSAGEM = [
  "requested_human",
  "suspected_optout",
  "orcamento_de_ia",
  "low_sentiment",
  "low_confidence",
  "critical_stage",
  "legal_mention",
  "refund_mention",
  "caso_escalado",


  "verificacao_manual",


  "restricao_comercial",
] as const;
export type MotivoDaPassagem = (typeof MOTIVOS_DA_PASSAGEM)[number];


export const MOTIVOS_DO_AVISO = [
  "na_fila_canal_fora",
  "falhou_no_envio",
  "sem_telefone",
  "pre_go_live",
  "canal_arquivado",
  "fora_da_janela",
] as const;
export type MotivoDoAviso = (typeof MOTIVOS_DO_AVISO)[number];


export const FRASE_DO_MOTIVO = {
  requested_human: "The client asked to speak with a person",
  suspected_optout: "The client appears to have asked to stop receiving messages",
  orcamento_de_ia: "The AI spending limit was reached — the client didn't ask for a person",
  low_sentiment: "The client showed irritation in the conversation",
  low_confidence: "The assistant wasn't confident enough to respond",
  critical_stage: "The deal reached a stage that requires a person",
  legal_mention: "The conversation touched on a legal matter",
  refund_mention: "The conversation touched on a refund",
  caso_escalado: "Someone on the team escalated a conversation",
  verificacao_manual: "An automated flow collected data and handed the conversation over for human review",
  restricao_comercial: "The pricing and negotiation lock blocked the reply",
} satisfies Record<MotivoDaPassagem, string>;


export const MARCA_DO_JEV = "(detected by Jev)";


export const MOTIVO_PERCEBIDO_PELO_JEV = `${FRASE_DO_MOTIVO.low_sentiment} ${MARCA_DO_JEV}`;


export const FRASE_DO_MOTIVO_DO_AVISO = {
  na_fila_canal_fora: "The message stayed queued because the channel is down",
  falhou_no_envio: "The channel rejected the alert message",
  sem_telefone: "The contact has no phone number on file",
  pre_go_live: "The number is still warming up and isn't sending messages",
  canal_arquivado: "This conversation's channel was archived",
  fora_da_janela: "We're outside the hours when this channel sends messages",
} satisfies Record<MotivoDoAviso, string>;


export const PISO_DO_BRIEFING =
  "No running summary yet (recent conversation) — open the conversation in the CRM for the full context.";


export const tentativaDaPassagemSchema = z.object({
  o_que: z.string().trim().min(1).max(280),
  desfecho: z.string().trim().min(1).max(280).optional(),
});
export type TentativaDaPassagem = z.infer<typeof tentativaDaPassagemSchema>;


export const tentativasDaPassagemSchema = z.array(tentativaDaPassagemSchema).max(10);




export interface DesfechoDoAvisoDaPassagem {
  avisado: boolean;

  motivoCodigo?: MotivoDoAviso | null;
}


export type DesfechoDoAvisoAoCliente =
  | { avisado: true }
  | { avisado: false; porque: string; motivoCodigo?: MotivoDoAviso };


export interface PassagemNova {
  organizationId: string;
  contactId: string;
  conversationId: string;

  casoId?: string | null;
  motor: MotorDaPassagem;
  origem: OrigemDaPassagem;
  motivoCodigo: MotivoDaPassagem;

  briefing: {
    body: string;
    title: string | null;
    notes: string | null;
    content: string | null;
    tentativas: readonly TentativaDaPassagem[];
  };

  aviso?: DesfechoDoAvisoDaPassagem | null;
}


const CAPS_FROM_HANDOFF = { title: 300, notes: 2000, content: 1200, body: 8000 } as const;


export interface LinhaDaPassagem {
  organization_id: string;
  contact_id: string;
  conversation_id: string;
  caso_id: string | null;
  motor: MotorDaPassagem;
  origem: OrigemDaPassagem;
  motivo_codigo: MotivoDaPassagem;
  title: string | null;
  body: string;
  notes: string | null;
  content: string | null;
  tentativas: TentativaDaPassagem[];
  cliente_avisado: boolean | null;
  aviso_motivo_codigo: MotivoDoAviso | null;
}


export function prepararLinhaDaPassagem(p: PassagemNova): LinhaDaPassagem {
  const attempts = tentativasDaPassagemSchema.parse(p.briefing.tentativas ?? []);
  const bodyLocal = p.briefing.body.trim();
  return {
    organization_id: p.organizationId,
    contact_id: p.contactId,
    conversation_id: p.conversationId,
    caso_id: p.casoId ?? null,
    motor: p.motor,
    origem: p.origem,
    motivo_codigo: p.motivoCodigo,
    title: sanitizarTextoDoLead(p.briefing.title, CAPS_FROM_HANDOFF.title),

    body: (bodyLocal === "" ? PISO_DO_BRIEFING : bodyLocal).slice(0, CAPS_FROM_HANDOFF.body),
    notes: sanitizarTextoDoLead(p.briefing.notes, CAPS_FROM_HANDOFF.notes),
    content: sanitizarTextoDoLead(p.briefing.content, CAPS_FROM_HANDOFF.content),
    tentativas: attempts,
    cliente_avisado: p.aviso == null ? null : p.aviso.avisado,
    aviso_motivo_codigo:
      p.aviso == null || p.aviso.avisado ? null : (p.aviso.motivoCodigo ?? null),
  };
}



const COLUMNS_FROM_HANDOFF = [
  "organization_id",
  "contact_id",
  "conversation_id",
  "caso_id",
  "motor",
  "origem",
  "motivo_codigo",
  "title",
  "body",
  "notes",
  "content",
  "tentativas",
  "cliente_avisado",
  "aviso_motivo_codigo",
] as const;


interface EnginePool {
  query(text: string, values?: readonly unknown[]): Promise<unknown>;
}

interface CrmClient {
  from(table: string): {
    insert(linha: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
  };
}

export type ResultadoDaPassagem = { gravada: true } | { gravada: false; erro: string };


export async function registrarPassagem(
  db: EnginePool | CrmClient,
  p: PassagemNova,
): Promise<ResultadoDaPassagem> {
  let linha: LinhaDaPassagem;
  try {
    linha = prepararLinhaDaPassagem(p);
  } catch (err) {


    return { gravada: false, erro: err instanceof Error ? err.message.slice(0, 200) : "payload_invalido" };
  }

  try {
    if (typeof (db as EnginePool).query === "function") {
      const valuesLocal = COLUMNS_FROM_HANDOFF.map((c) =>
        c === "tentativas" ? JSON.stringify(linha.tentativas) : linha[c],
      );
      await (db as EnginePool).query(
        `insert into passagens_de_atendimento (${COLUMNS_FROM_HANDOFF.join(", ")})
         values (${COLUMNS_FROM_HANDOFF.map((_, i) => `$${i + 1}`).join(", ")})`,
        valuesLocal,
      );
      return { gravada: true };
    }
    const { error } = await (db as CrmClient)
      .from("passagens_de_atendimento")
      .insert(linha as unknown as Record<string, unknown>);
    if (error) return { gravada: false, erro: error.message.slice(0, 200) };
    return { gravada: true };
  } catch (err) {
    return { gravada: false, erro: err instanceof Error ? err.message.slice(0, 200) : "erro_desconhecido" };
  }
}


export function corpoCurtoDoAviso(
  input: {
    motivoCodigo: MotivoDaPassagem;
    aviso?: DesfechoDoAvisoDaPassagem | null;
    percebidoPeloJev?: boolean;
  },
  translateText: (texto: string) => string,
): string {
  const motivo = translateText(FRASE_DO_MOTIVO[input.motivoCodigo]);
  const parts = [input.percebidoPeloJev === true ? `${motivo} ${translateText(MARCA_DO_JEV)}` : motivo];
  const linha = linhaDoAvisoAoCliente(input.aviso, translateText);
  if (linha !== null) parts.push(linha);
  parts.push(translateText("Open the conversation to see the context."));
  return parts.join(" · ");
}


export function linhaDoAvisoAoCliente(
  aviso: DesfechoDoAvisoDaPassagem | null | undefined,
  translateTextLocal: (texto: string) => string,
): string | null {
  if (aviso == null) return null;
  if (aviso.avisado) return translateTextLocal("The client HAS ALREADY been notified that a person will take over.");
  if (aviso.motivoCodigo === "na_fila_canal_fora") {
    return translateTextLocal("The alert stayed queued (the channel is down) — the client hasn't received it yet.");
  }
  const because =
    aviso.motivoCodigo == null
      ? translateTextLocal("unknown reason")
      : translateTextLocal(FRASE_DO_MOTIVO_DO_AVISO[aviso.motivoCodigo]);
  return `⚠️ ${translateTextLocal("The client was NOT notified")} (${because}) — ${translateTextLocal("they're waiting without knowing.")}`;
}


export function motivoCodigoDoTexto(texto: string | null | undefined): MotivoDaPassagem {
  const raw = (texto ?? "").trim();
  return (MOTIVOS_DA_PASSAGEM as readonly string[]).includes(raw)
    ? (raw as MotivoDaPassagem)
    : "low_confidence";
}
