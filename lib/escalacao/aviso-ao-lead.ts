/** A FRASE QUE O CLIENTE LÊ QUANDO A IA SAI DE CAMPO. */

import { createHash } from "node:crypto";

import { normalizarFraseDoAviso } from "./frase-do-aviso-configurada";
import type { QuemPodeAssumir } from "./disponibilidade";

/**
 * Por que a IA está saindo de campo. É o mesmo vocabulário de
 * `conversations.last_handoff_reason` — `HandoffReason` do orquestrador do CRM e …
 */
export type MotivoDoAviso =
  /** O cliente pediu uma pessoa, com todas as letras. */
  | "pediu_humano"
  /** Suspeita de que o cliente pediu para parar de receber mensagens. */
  | "suspeita_de_opt_out"
  /** O teto de gasto com IA parou o atendimento automático. */
  | "orcamento_de_ia"
  /** O sistema decidiu escalar (sentimento, baixa confiança, etapa, termo jurídico…). */
  | "outro";

/**
 * Traduz o `last_handoff_reason` gravado no banco para o motivo que muda a frase.
 * Aceita `string` porque a coluna é vocabulário ABERTO — ver `MotivoDoAviso`.
 */
export function motivoDoAviso(reason: string): MotivoDoAviso {
  if (reason === "requested_human") return "pediu_humano";
  if (reason === "suspected_optout") return "suspeita_de_opt_out";
  if (reason === "orcamento_de_ia") return "orcamento_de_ia";
  return "outro";
}

/** ═══ POR QUE HÁ VARIANTES, E POR QUE ELAS SÃO SORTEADAS PELO LEAD ═══ */

/** Aberturas por motivo. O índice sai do hash do lead — ver o bloco acima. */
const ABERTURAS: Record<MotivoDoAviso, readonly string[]> = {
  // Quem pediu para parar não quer ouvir sobre atendente. Confirma o que ele
  // pediu, diz que uma pessoa vai conferir, e para.
  suspeita_de_opt_out: [
    "Got it. I'll stop sending you automatic messages here.",
    "Sure, noted: I won't send anything automatic to this number anymore.",
    "Ok! I'm stopping this channel's automatic messages right now.",
  ],
  pediu_humano: [
    "Of course! I'm already calling someone from the team to talk to you.",
    "No problem. I just asked a person from the team to take it from here.",
    "Perfect. I passed your conversation to a human agent just now.",
  ],
  orcamento_de_ia: [
    "I'll pass your conversation to a person from the team.",
    "From here on, someone from the team will continue with you.",
    "I'm transferring this conversation to a human agent.",
  ],
  outro: [
    "This is better handled by a person. I've already called the team.",
    "I left this with a person from the team, who will take it from here.",
    "I'll ask someone from the team to help you with this.",
  ],
};

/** Fechos por estado da equipe. Mesmo sorteio, mesma razão. */
const FECHOS = {
  /** Ninguém configurado, ou leitura falhou: NADA de prazo. */
  sem_equipe: [
    "Your request was recorded and the team will reply as soon as possible.",
    "I noted everything down; we'll get back to you as soon as we can.",
    "I've already recorded it here, and someone will reply at the first opportunity.",
  ],
  /** Tem equipe, ninguém elegível agora: nada de prazo curto. */
  fora_de_expediente: [
    "Nobody is available right now, but your request was recorded.",
    "Nobody is free right now; I left your request noted for the team.",
    "There's no agent available at this moment; your conversation is in the queue.",
  ],
  /** Há gente elegível: pode convidar a aguardar. */
  com_equipe: [
    "Just wait a moment here in the conversation.",
    "Stay here and someone will reply shortly.",
    "Please wait just a moment in this conversation.",
  ],
} as const;

/**
 * OS MESMOS avisos em espanhol. O cliente lê a frase no idioma da ORGANIZAÇÃO
 * (`organizations.locale`) — a conversa com ele acontece nesse idioma, e um …
 */
const ABERTURAS_ES: Record<MotivoDoAviso, readonly string[]> = {
  suspeita_de_opt_out: [
    "Understood. I'll stop sending you automatic messages here.",
    "Done, noted: no more automatic messages will be sent to this number.",
    "Ok! I'm stopping this channel's automatic messages right now.",
  ],
  pediu_humano: [
    "Of course! I'm already calling someone from the team to continue with you.",
    "No problem: I just let a person from the team know so they can take it from here.",
    "Perfect. I passed your conversation to a person from the team.",
  ],
  orcamento_de_ia: [
    "I'll pass your conversation to a person from the team.",
    "From here on, someone from the team will help you.",
    "I'm transferring this conversation to a person from the team.",
  ],
  outro: [
    "A person from the team can handle this better. I've already let them know.",
    "I've already asked someone from the team to look at it with you.",
    "I'll ask someone from the team for help so they can look at it with you.",
  ],
};

const FECHOS_ES = {
  sem_equipe: [
    "Your request was recorded and the team will reply as soon as possible.",
    "I noted everything down; we'll reply as soon as we can.",
    "It's already recorded, and someone will reply at the first opportunity.",
  ],
  fora_de_expediente: [
    "Nobody is available right now, but your request was recorded.",
    "Nobody is free right now; I left your request noted for the team.",
    "There's no one available at this moment: your conversation is in the queue.",
  ],
  com_equipe: [
    "Just wait a moment here in the conversation.",
    "Stay here and someone will reply shortly.",
    "Please wait a moment in this conversation.",
  ],
} as const;

/**
 * OS MESMOS avisos em turco, pela mesma razão do espanhol: o cliente de uma
 * organização em `tr` conversa em turco, e o aviso em português no meio da …
 */
const ABERTURAS_TR: Record<MotivoDoAviso, readonly string[]> = {
  suspeita_de_opt_out: [
    "Anladım. Buradan size otomatik mesaj göndermeyi bırakıyorum.",
    "Tamam, not ettim: bu numaraya artık otomatik mesaj gönderilmeyecek.",
    "Peki! Bu kanaldaki otomatik gönderimleri hemen durduruyorum.",
  ],
  pediu_humano: [
    "Of course! I'm calling someone from our team to talk to you.",
    "No problem. I let someone from the team know so they can continue from here.",
    "Certainly. I've just passed your conversation to a member of our team.",
  ],
  orcamento_de_ia: [
    "Görüşmenizi ekibimizden birine aktarıyorum.",
    "Bundan sonra sizinle ekibimizden biri ilgilenecek.",
    "I'm passing this conversation to a member of our team.",
  ],
  outro: [
    "A member of our team can handle this better. I've let the team know.",
    "Bunu ekibimizden birinin sizinle birlikte görmesini rica ettim.",
    "I'm asking someone from the team for help so they can look after this for you.",
  ],
};

const FECHOS_TR = {
  sem_equipe: [
    "Talebiniz kaydedildi, ekibimiz en kısa sürede yanıt verecek.",
    "Her şeyi not ettim; size en kısa zamanda dönüş yapacağız.",
    "Kaydınızı aldım, ilk fırsatta biri size yanıt verecek.",
  ],
  fora_de_expediente: [
    "Şu anda müsait kimse yok, ancak talebiniz kaydedildi.",
    "Şu an boşta kimse yok; talebinizi ekip için not ettim.",
    "There's no team member available right now; your conversation has been queued.",
  ],
  com_equipe: [
    "Konuşmada kısa bir süre beklemeniz yeterli.",
    "Burada kalın, birazdan size yanıt verilecek.",
    "Lütfen bu konuşmada biraz bekleyin.",
  ],
} as const;

interface TextosDoAviso {
  aberturas: Record<MotivoDoAviso, readonly string[]>;
  fechos: { sem_equipe: readonly string[]; fora_de_expediente: readonly string[]; com_equipe: readonly string[] };
  fechoDoOptOut: string;
}

const TEXTOS: Record<"pt" | "es" | "tr", TextosDoAviso> = {
  pt: {
    aberturas: ABERTURAS,
    fechos: FECHOS,
    fechoDoOptOut: "I forwarded your request to a person from the team to confirm.",
  },
  es: {
    aberturas: ABERTURAS_ES,
    fechos: FECHOS_ES,
    fechoDoOptOut: "I passed your request to a person from the team so they can confirm it.",
  },
  tr: {
    aberturas: ABERTURAS_TR,
    fechos: FECHOS_TR,
    fechoDoOptOut: "I forwarded your request to someone from our team to confirm.",
  },
};

/**
 * `organizations.locale` → o conjunto de frases. Idioma sem frases próprias (ou
 * ausente) segue em português, que é o comportamento de antes desta tabela.
 */
function textosDoIdioma(idioma: string | null | undefined): TextosDoAviso {
  const codigo = (idioma ?? "").trim().toLowerCase();
  if (codigo.startsWith("es")) return TEXTOS.es;
  if (codigo.startsWith("tr")) return TEXTOS.tr;
  return TEXTOS.pt;
}

/** Variante DETERMINÍSTICA por lead: sha256(lead_id) → uint32 → módulo. */
function variante<T>(leadId: string, opcoes: readonly T[]): T {
  const digest = createHash("sha256").update(leadId).digest();
  return opcoes[digest.readUInt32BE(0) % opcoes.length]!;
}

/** O que o cliente lê. Uma frase, sem jargão, sem prometer o que não se cumpre. */
export function textoDoAviso(
  motivo: MotivoDoAviso,
  quem: QuemPodeAssumir | null,
  leadId: string,
  idioma: string | null = null,
  fraseConfigurada: string | null = null,
): string {
  const configurada = fraseConfigurada === null ? null : normalizarFraseDoAviso(fraseConfigurada);
  // A frase do tenant fala de passagem ("já chamei o time"); quem pediu para
  // PARAR precisa ler a confirmação de saída, então o opt-out nunca a usa.
  if (configurada !== null && motivo !== "suspeita_de_opt_out") return configurada;
  const textos = textosDoIdioma(idioma);
  const abertura = variante(leadId, textos.aberturas[motivo]);

  if (motivo === "suspeita_de_opt_out") {
    // Sem fecho de expediente: quem pediu para parar não está esperando
    // atendimento, então "aguarde um instante" seria a resposta errada à …
    return `${abertura} ${textos.fechoDoOptOut}`;
  }

  const fecho =
    quem === null || quem.total === 0
      ? variante(leadId, textos.fechos.sem_equipe)
      : quem.disponiveis === 0
        ? variante(leadId, textos.fechos.fora_de_expediente)
        : variante(leadId, textos.fechos.com_equipe);

  return `${abertura} ${fecho}`;
}
