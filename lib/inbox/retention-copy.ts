/**
 * Tradução leiga (pt-br) dos vetos da cadeia before_send (Operação Visível F2-i).
 * Os códigos são contrato do engine (lib/agent-engine/guardrails/before-send.ts +
 * pacing/spinning/promise/disclosure) — a tela mostra POR QUE uma resposta do
 * assistente foi retida, sem jargão. Módulo puro: testável sem DOM.
 */

import { cidadeDoFuso } from "@/lib/tempo/fusos";

/** Contexto dos knobs efetivos do número — interpola janela/horário na copy. */
export interface RetentionContext {
  window_start_hour: number;
  window_end_hour: number;
  allow_sunday: boolean;
  timezone: string;
}

export type RetentionKind = "protection" | "compliance" | "quality" | "handoff";

export interface RetentionCopy {
  kind: RetentionKind;
  title: string;
  description: string;
}

const TITLES: Record<RetentionKind, string> = {
  protection: "Reply held back by number protection",
  compliance: "Reply blocked for compliance",
  quality: "Reply held for correction",
  // #3310: família própria porque as outras três mentem aqui. A resposta não foi
  // segurada por proteção do número, nem bloqueada por conformidade (nada de
  // LGPD aconteceu), nem retida para correção: o automático está PAUSADO porque
  // a conversa foi passada para a equipe.
  handoff: "Reply paused: the conversation is with the team",
};

/**
 * Copy por código de veto. Códigos de proteção (pacing/spinning) tranquilizam:
 * foi proteção anti-bloqueio, não erro. Conformidade (stop/LGPD) é definitivo.
 * Qualidade (promise/disclosure) explica que o assistente corrige sozinho.
 */
export function retentionCopy(
  code: string | null,
  ctx: RetentionContext,
  t: (texto: string) => string = (texto) => texto,
): RetentionCopy {
  // O fuso vai escrito: "22h" sem dizer DE ONDE foi o que escondeu, por meses,
  // uma janela avaliada em São Paulo numa operação de Manaus. É o fuso que o
  // motor usou (`fusoDaJanela`), nunca UTC.
  const janela = `${ctx.window_start_hour}h–${ctx.window_end_hour}h, ${t("hours for")} ${cidadeDoFuso(ctx.timezone)}${ctx.allow_sunday ? "" : `, ${t("no Sundays")}`}`;
  const make = (kind: RetentionKind, description: string): RetentionCopy => ({
    kind,
    title: t(TITLES[kind]),
    description,
  });

  switch (code) {
    case "outside_window":
      return make(
        "protection",
        `${t("Outside the sending window")} (${janela}). ${t("The reply is scheduled for the next time the window opens, at")} ${ctx.window_start_hour}h — ${t("this protects the number from being blocked by WhatsApp.")}`,
      );
    case "warmup_cap":
      return make(
        "protection",
        `${t("This number is still warming up and has reached its daily sending limit. Sending more would risk WhatsApp blocking it — it opens up again tomorrow, starting at")} ${ctx.window_start_hour}h.`,
      );
    case "daily_cap":
      return make(
        "protection",
        `${t("The number's daily sending limit has been reached — a protection against WhatsApp blocking it. It opens up again tomorrow, starting at")} ${ctx.window_start_hour}h.`,
      );
    case "mass_identical":
      return make(
        "protection",
        t(
          "The same message was being sent repeatedly in bulk from this number. The send was held back to vary the text so it doesn't look like a bot to WhatsApp.",
        ),
      );
    case "contato_bloqueado":
      return make(
        "compliance",
        t("The contact asked not to receive messages (opt-out). Nothing will be sent to them."),
      );
    case "atendimento_com_humano":
      // #3310: este código é o `force_human` SOZINHO — a conversa foi passada
      // para a equipe (ou alguém a pausou à mão), e o contato NÃO pediu para
      // sair. A frase tem de dizer as duas coisas que a equipe precisa: por que
      // o automático está calado e como trazê-lo de volta — senão sobra o
      // caminho mais caro, que é ler o cliente vivo como descadastrado.
      return make(
        "handoff",
        t(
          "Automatic support is paused because the conversation was handed to the team. Use “Return to automatic” for the AI to reply again.",
        ),
      );
    case "lgpd_anonymized":
      return make(
        "compliance",
        t("This contact has been anonymized (LGPD) — it's forbidden to send them any message."),
      );
    case "lgpd_missing_legal_basis":
      return make(
        "compliance",
        t(
          "There's no legal basis (LGPD) for the first prospecting contact with this lead. The team needs to sort out the record before reaching out.",
        ),
      );
    case "promise_out_of_table":
      return make(
        "quality",
        t(
          "The reply promised a price or condition outside the approved price list. The assistant was told to fix it before sending.",
        ),
      );
    case "promise_semantic":
      return make(
        "quality",
        t("The reply contained an unauthorized promise. The assistant was told to rewrite it before sending."),
      );
    case "disclosure_required":
      return make(
        "quality",
        t(
          "The first message to a new contact needs to identify itself as a virtual assistant. The assistant was told to fix it before sending.",
        ),
      );
    default:
      return make(
        "protection",
        `${t("A safety lock held back this reply")}${code ? ` (${t("code")} ${code})` : ""}. ${t("It wasn't sent to the contact.")}`,
      );
  }
}
