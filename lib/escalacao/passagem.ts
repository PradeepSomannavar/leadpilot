/** O VOCABULÁRIO DA PASSAGEM IA → HUMANO, E A FRASE QUE UMA PESSOA LÊ. */
import { z } from "zod";

import { sanitizarTextoDoLead } from "./sanitizar-texto-do-lead";

/** Qual dos dois motores passou a conversa. */
export const MOTORES_DA_PASSAGEM = ["engine", "crm"] as const;
export type MotorDaPassagem = (typeof MOTORES_DA_PASSAGEM)[number];

/** POR ONDE a passagem entrou — o caminho de código, não a razão humana. */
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

/** POR QUE a conversa saiu do automático. É o que vira frase na tela. */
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
  // Um fluxo DETERMINÍSTICO coletou dados (campo a campo) e passou para
  // verificação humana.
  "verificacao_manual",
  // A trava de valores e negociação barrou a resposta da IA (Spec 34). Distinto de
  // `low_confidence` porque o assistente não "teve pouca confiança":
  "restricao_comercial",
] as const;
export type MotivoDaPassagem = (typeof MOTIVOS_DA_PASSAGEM)[number];

/** POR QUE o cliente não foi avisado — vocabulário FECHADO, não texto livre. */
export const MOTIVOS_DO_AVISO = [
  "na_fila_canal_fora",
  "falhou_no_envio",
  "sem_telefone",
  "pre_go_live",
  "canal_arquivado",
  "fora_da_janela",
] as const;
export type MotivoDoAviso = (typeof MOTIVOS_DO_AVISO)[number];

/** A frase em PORTUGUÊS de cada motivo. A chave do dicionário É o texto pt. */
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

/**
 * Quem percebeu a irritação foi o Jev (D11). Entra só no que a EQUIPE lê — o
 * resumo da passagem e o aviso da Central —, nunca no que vai para o
 */
export const MARCA_DO_JEV = "(detected by Jev)";

/**
 * A frase do motivo com a marca, exatamente como o briefing a grava no `body`
 * da passagem (`briefing-da-passagem.ts`).
 */
export const MOTIVO_PERCEBIDO_PELO_JEV = `${FRASE_DO_MOTIVO.low_sentiment} ${MARCA_DO_JEV}`;

/** A frase em português de cada motivo de o cliente NÃO ter sido avisado. */
export const FRASE_DO_MOTIVO_DO_AVISO = {
  na_fila_canal_fora: "The message stayed queued because the channel is down",
  falhou_no_envio: "The channel rejected the alert message",
  sem_telefone: "The contact has no phone number on file",
  pre_go_live: "The number is still warming up and isn't sending messages",
  canal_arquivado: "This conversation's channel was archived",
  fora_da_janela: "We're outside the hours when this channel sends messages",
} satisfies Record<MotivoDoAviso, string>;

/** O TEXTO QUE SAI QUANDO NÃO HÁ CONTEXTO NENHUM. Uma frase, uma fonte. */
export const PISO_DO_BRIEFING =
  "No running summary yet (recent conversation) — open the conversation in the CRM for the full context.";

/**
 * Uma tentativa da IA, do jeito que o cartão a mostra: o que ela fez e no que
 * deu. `desfecho` é opcional porque a ferramenta pode declarar só a ação.
 */
export const tentativaDaPassagemSchema = z.object({
  o_que: z.string().trim().min(1).max(280),
  desfecho: z.string().trim().min(1).max(280).optional(),
});
export type TentativaDaPassagem = z.infer<typeof tentativaDaPassagemSchema>;

/**
 * A lista inteira. É ESTE schema que `registrarPassagem` (no fim do arquivo) aplica
 * antes do insert — o CHECK do banco garante só que o valor é um array, porque …
 */
export const tentativasDaPassagemSchema = z.array(tentativaDaPassagemSchema).max(10);

/* A ESCRITA DA LINHA — a onda dos call sites (migration 0293) */

/** O desfecho do aviso ao cliente, no vocabulário que a LINHA guarda. */
export interface DesfechoDoAvisoDaPassagem {
  avisado: boolean;
  /** Por que NÃO foi avisado. Ignorado quando `avisado` é `true`. */
  motivoCodigo?: MotivoDoAviso | null;
}

/** O MESMO desfecho, do jeito que os dois EMISSORES do aviso o devolvem. */
export type DesfechoDoAvisoAoCliente =
  | { avisado: true }
  | { avisado: false; porque: string; motivoCodigo?: MotivoDoAviso };

/** Os fatos de UMA passagem, do jeito que a linha os guarda. */
export interface PassagemNova {
  organizationId: string;
  contactId: string;
  conversationId: string;
  /** Só quando a passagem nasceu do "Não consigo → escalar" de um caso. */
  casoId?: string | null;
  motor: MotorDaPassagem;
  origem: OrigemDaPassagem;
  motivoCodigo: MotivoDaPassagem;
  /** O que `montarBriefingDaPassagem` devolveu — a montagem é dela, não daqui. */
  briefing: {
    body: string;
    title: string | null;
    notes: string | null;
    content: string | null;
    tentativas: readonly TentativaDaPassagem[];
  };
  /** Ausente = ninguém tentou avisar o cliente. */
  aviso?: DesfechoDoAvisoDaPassagem | null;
}

/**
 * Tetos por coluna. Não são zelo: `title`/`notes`/`content` vêm do MODELO ou de
 * um agente MCP externo, e uma linha sem teto vira uma página de texto dentro da …
 */
const TETOS_DA_PASSAGEM = { title: 300, notes: 2000, content: 1200, body: 8000 } as const;

/** A linha, pronta para o INSERT. As chaves são as colunas, de propósito. */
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

/** Valida e higieniza — PURA, e é ela que os dois motores compartilham. */
export function prepararLinhaDaPassagem(p: PassagemNova): LinhaDaPassagem {
  const tentativas = tentativasDaPassagemSchema.parse(p.briefing.tentativas ?? []);
  const corpo = p.briefing.body.trim();
  return {
    organization_id: p.organizationId,
    contact_id: p.contactId,
    conversation_id: p.conversationId,
    caso_id: p.casoId ?? null,
    motor: p.motor,
    origem: p.origem,
    motivo_codigo: p.motivoCodigo,
    title: sanitizarTextoDoLead(p.briefing.title, TETOS_DA_PASSAGEM.title),
    // `body` é `not null` na coluna: montagem vazia vira o piso, nunca `''`.
    body: (corpo === "" ? PISO_DO_BRIEFING : corpo).slice(0, TETOS_DA_PASSAGEM.body),
    notes: sanitizarTextoDoLead(p.briefing.notes, TETOS_DA_PASSAGEM.notes),
    content: sanitizarTextoDoLead(p.briefing.content, TETOS_DA_PASSAGEM.content),
    tentativas,
    cliente_avisado: p.aviso == null ? null : p.aviso.avisado,
    aviso_motivo_codigo:
      p.aviso == null || p.aviso.avisado ? null : (p.aviso.motivoCodigo ?? null),
  };
}


/** As colunas do INSERT, na ordem dos `$n`. Uma lista, dois motores. */
const COLUNAS_DA_PASSAGEM = [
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

/** O mínimo de `pg.Pool` que a escrita usa. Tipado aqui para não arrastar `pg`. */
interface PoolDoMotor {
  query(text: string, values?: readonly unknown[]): Promise<unknown>;
}
/** O mínimo de `supabase-js` que a escrita usa. */
interface ClienteDoCrm {
  from(tabela: string): {
    insert(linha: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
  };
}

export type ResultadoDaPassagem = { gravada: true } | { gravada: false; erro: string };

/**
 * GRAVA A PASSAGEM. Uma passagem = uma linha. **Sem dedup**: é o fato, e dois
 * fatos seguidos são dois fatos.
 */
export async function registrarPassagem(
  db: PoolDoMotor | ClienteDoCrm,
  p: PassagemNova,
): Promise<ResultadoDaPassagem> {
  let linha: LinhaDaPassagem;
  try {
    linha = prepararLinhaDaPassagem(p);
  } catch (err) {
    // Payload que o modelo escreveu fora do schema. Não é erro de banco, e
    // também não pode derrubar a passagem.
    return { gravada: false, erro: err instanceof Error ? err.message.slice(0, 200) : "payload_invalido" };
  }

  try {
    if (typeof (db as PoolDoMotor).query === "function") {
      const valores = COLUNAS_DA_PASSAGEM.map((c) =>
        c === "tentativas" ? JSON.stringify(linha.tentativas) : linha[c],
      );
      await (db as PoolDoMotor).query(
        `insert into passagens_de_atendimento (${COLUNAS_DA_PASSAGEM.join(", ")})
         values (${COLUNAS_DA_PASSAGEM.map((_, i) => `$${i + 1}`).join(", ")})`,
        valores,
      );
      return { gravada: true };
    }
    const { error } = await (db as ClienteDoCrm)
      .from("passagens_de_atendimento")
      .insert(linha as unknown as Record<string, unknown>);
    if (error) return { gravada: false, erro: error.message.slice(0, 200) };
    return { gravada: true };
  } catch (err) {
    return { gravada: false, erro: err instanceof Error ? err.message.slice(0, 200) : "erro_desconhecido" };
  }
}

/** O CORPO CURTO do aviso da Central — o que uma pessoa lê na lista de avisos. */
export function corpoCurtoDoAviso(
  entrada: {
    motivoCodigo: MotivoDaPassagem;
    aviso?: DesfechoDoAvisoDaPassagem | null;
    percebidoPeloJev?: boolean;
  },
  traduzirTexto: (texto: string) => string,
): string {
  const motivo = traduzirTexto(FRASE_DO_MOTIVO[entrada.motivoCodigo]);
  const partes = [entrada.percebidoPeloJev === true ? `${motivo} ${traduzirTexto(MARCA_DO_JEV)}` : motivo];
  const linha = linhaDoAvisoAoCliente(entrada.aviso, traduzirTexto);
  if (linha !== null) partes.push(linha);
  partes.push(traduzirTexto("Open the conversation to see the context."));
  return partes.join(" · ");
}

/**
 * "Essa pessoa sabe que estou vindo?" — a pergunta que muda a primeira frase
 * que o atendente digita.
 */
export function linhaDoAvisoAoCliente(
  aviso: DesfechoDoAvisoDaPassagem | null | undefined,
  traduzirTexto: (texto: string) => string,
): string | null {
  if (aviso == null) return null;
  if (aviso.avisado) return traduzirTexto("The client HAS ALREADY been notified that a person will take over.");
  if (aviso.motivoCodigo === "na_fila_canal_fora") {
    return traduzirTexto("The alert stayed queued (the channel is down) — the client hasn't received it yet.");
  }
  const porque =
    aviso.motivoCodigo == null
      ? traduzirTexto("unknown reason")
      : traduzirTexto(FRASE_DO_MOTIVO_DO_AVISO[aviso.motivoCodigo]);
  return `⚠️ ${traduzirTexto("The client was NOT notified")} (${porque}) — ${traduzirTexto("they're waiting without knowing.")}`;
}

/**
 * O texto livre que um agente externo mandou como `reason` vira um código do
 * nosso vocabulário quando corresponde a um; senão, `low_confidence`.
 */
export function motivoCodigoDoTexto(texto: string | null | undefined): MotivoDaPassagem {
  const bruto = (texto ?? "").trim();
  return (MOTIVOS_DA_PASSAGEM as readonly string[]).includes(bruto)
    ? (bruto as MotivoDaPassagem)
    : "low_confidence";
}
