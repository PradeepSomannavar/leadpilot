/** As duas regras que a tela de sugestão de resposta erra quando ficam soltas. */

/** Os estados que uma sugestão pode ter, iguais aos de `ai_reply_drafts`. */
export type StatusDaSugestao =
  | "generating"
  | "pending"
  | "approved"
  | "sending"
  | "sent"
  | "dismissed"
  | "stale"
  | "failed";

/** Uma sugestão nestes estados não tem mais nada a oferecer a quem atende. */
const SEM_NADA_A_OFERECER: ReadonlySet<string> = new Set<StatusDaSugestao>([
  "dismissed",
  "stale",
  "sent",
]);

/**
 * Qual sugestão o painel mostra — ou nenhuma, e aí ele volta ao estado neutro
 * (o título genérico e o botão "Sugerir resposta").
 */
export function sugestaoParaMostrar<T extends { status: string }>(
  sugestoes: readonly T[] | undefined,
): T | undefined {
  const maisRecente = sugestoes?.[0];
  if (!maisRecente) return undefined;
  return SEM_NADA_A_OFERECER.has(maisRecente.status) ? undefined : maisRecente;
}

/** O que a tela diz quando a geração falha, e com que código. */
export interface MotivoDaFalha {
  readonly codigo: string;
  /** Em português; quem chama passa pelo `t()` para o idioma de quem lê. */
  readonly texto: string;
  /**
   * `true` quando a causa é conhecida e acionável — quem lê sabe o que fazer.
   * `false` quando caímos no genérico, e aí só o registro no servidor ajuda.
   */
  readonly acionavel: boolean;
  /**
   * Só nos vetos de ENVIO: a causa numa frase curta, sem instrução e sem ponto
   * final.
   */
  readonly causa?: string;
}

/** Traduz a exceção de `generateReplyDraft` na frase que quem atende lê. */
export function motivoDaFalha(erro: unknown): MotivoDaFalha {
  const marca = erro instanceof Error ? erro.message : String(erro ?? "");
  if (marca === "reply_no_agent")
    return {
      codigo: "reply_no_agent",
      texto:
        "No published agent handles this channel. Publish a version of the agent in AI › Agents.",
      acionavel: true,
    };
  if (marca === "reply_context_unavailable")
    return {
      codigo: "reply_context_unavailable",
      texto:
        "Can't suggest a reply in this conversation: the contact opted out of messages, was anonymized, or the history couldn't be read.",
      acionavel: true,
    };
  return {
    codigo: "reply_unavailable",
    texto:
      "Couldn't generate the suggestion. The reason was logged on the server with the identifier below.",
    acionavel: false,
  };
}

/** O que a tela diz quando um VETO da prévia barrou a sugestão (issue #2975). */
export function motivoDoVeto(codigo: string | null | undefined): MotivoDaFalha | null {
  switch (codigo) {
    case "contato_bloqueado":
      return {
        codigo,
        causa: "the contact asked not to receive messages (opt-out)",
        acionavel: false,
        texto:
          "The contact asked not to receive messages (opt-out): automatic sending is blocked. Nothing to send.",
      };
    case "atendimento_com_humano":
      // #3310: NÃO é opt-out. A conversa foi passada para a equipe (ou alguém a
      // pausou à mão) e o contato não pediu para sair — dizer "descadastrado" …
      return {
        codigo,
        causa: "the conversation was with the team, with automatic replies paused",
        acionavel: true,
        texto:
          "The conversation is with the team: automated support is paused. Use “Return to automation” for the AI to start replying again.",
      };
    case "lgpd_anonymized":
      return {
        codigo,
        causa: "the contact has been anonymized (LGPD)",
        acionavel: false,
        texto: "This contact has been anonymized (LGPD) — sending messages to them is forbidden.",
      };
    case "lgpd_missing_legal_basis":
      return {
        codigo,
        causa: "no legal basis (LGPD) was recorded for the first contact with this lead",
        acionavel: true,
        texto:
          "There is no registered legal basis (LGPD) for the first contact with this lead. The team must regularize the record before reaching out.",
      };
    case "promise_out_of_table":
      return {
        codigo,
        causa: "it promised a price or condition outside the approved table",
        acionavel: true,
        texto:
          "The reply promised a price or condition outside the approved table. Adjust the promises table or regenerate without the promise.",
      };
    case "promise_semantic":
      return {
        codigo,
        causa: "it contained a promise the system did not record",
        acionavel: true,
        texto:
          "The reply contained a promise the system did not record (e.g., a callback). Schedule the follow-up or regenerate without promising.",
      };
    case "case_promise_without_case":
    // #2916 — o mesmo efeito para quem opera; o código separado serve ao trace e ao fail-safe.
    case "followup_promise_without_followup":
      return {
        codigo,
        causa: "it promised to get back to the customer without scheduling the follow-up in the CRM",
        acionavel: true,
        texto:
          "The reply promised to get back to the customer but left no scheduled follow-up in the CRM. Schedule it or regenerate without the promise.",
      };
    case "internal_vocabulary_leak":
      return {
        codigo,
        causa: "it used an internal term that must not reach the customer",
        acionavel: true,
        texto:
          "The reply used an internal term that must not reach the customer. Regenerate — if it repeats, adjust the agent's text.",
      };
    case "clinical_claim":
      return {
        codigo,
        causa: "it made a clinical claim, and the clinical claims layer is on",
        acionavel: true,
        texto:
          "The reply made a clinical claim, and the clinical-claims layer is enabled for this organization. Regenerate without that passage.",
      };
    case "agenda_stall_sem_ferramenta":
      return {
        codigo,
        causa: "it depended on a time slot, and the agent has no scheduling tool enabled",
        acionavel: true,
        texto:
          "The reply would depend on a time slot, but the agent has no scheduling tool enabled. Enable it on the agent or regenerate without a time.",
      };
    case "registro_afirmado_sem_efeito":
      return {
        codigo,
        causa: "said the customer's interest was recorded, but nothing was saved in this turn",
        acionavel: true,
        texto:
          "The reply said the customer's interest was recorded, but the recording tool didn't save anything this turn. Nothing was sent — turn on deal creation in the agent or generate again with the actual recording.",
      };
    case "disclosure_required":
      return {
        codigo,
        causa: "it did not introduce itself as a virtual assistant in the first message to a new contact",
        acionavel: true,
        texto:
          "The first message to a new contact must introduce itself as a virtual assistant. Adjust the disclosure template and regenerate.",
      };
    case "messaging_window_closed":
      return {
        codigo,
        causa: "the 24-hour window with this contact was closed",
        acionavel: true,
        texto:
          "The 24-hour window with this contact has closed: the channel rejects free text. Reply with an approved template or wait for the contact to write again.",
      };
    case "factual_claim_contradicted":
      return {
        codigo,
        causa: "it stated a fact that the reference material CONTRADICTS",
        acionavel: true,
        texto:
          "The reply stated a fact that the reference material CONTRADICTS. Nothing was sent — check the knowledge base and regenerate.",
      };
    case "factual_claim_unsupported":
      return {
        codigo,
        causa: "it stated a fact not supported by the reference material",
        acionavel: true,
        texto:
          "The reply stated a fact with no support in the reference material. Nothing was sent — check the knowledge base and regenerate.",
      };
    case "produto_nao_encontrado":
      return {
        codigo,
        causa: "it was going to show a product that was not found in the catalog",
        acionavel: true,
        texto:
          "The reply was going to show a product that was not found in the catalog. Check the product and regenerate.",
      };
    case "unknown_preview_tool":
      return {
        codigo,
        acionavel: true,
        texto:
          "The suggestion tried to use an action the preview does not recognize. Regenerate; if it repeats, review the tools enabled on the agent.",
      };
    case "generation_failed":
      return {
        codigo,
        acionavel: true,
        texto:
          "Suggestion generation failed, or the conversation context could not be assembled. Try again; if it repeats, the reason was logged on the server.",
      };
    case "max_steps_exhausted":
      return {
        codigo,
        acionavel: true,
        texto:
          "The agent used up the configured step cap on lookups and finished without proposing a reply. Nothing was sent. Generate it again; if it repeats, raise \"Actions per conversation\" on the agent or reduce what it needs to look up before replying.",
      };
    case "output_truncated":
      return {
        codigo,
        acionavel: true,
        texto:
          "Generating the suggestion was cut off at the reply length limit and stopped before proposing anything. Nothing was sent to the customer. Generate it again; if it repeats, reduce what the agent needs to write at once or raise the provider's output token cap.",
      };
    case "no_candidate":
      // A prévia terminou sem nenhum send_message aceito e SEM causa de parada
      // (#3093):
      return {
        codigo,
        acionavel: true,
        texto:
          "The agent decided not to reply: it finished without proposing a reply and without any obstacle along the way. If you expected one, generate it again; otherwise, there's nothing to send.",
      };
    default:
      return null;
  }
}

/**
 * Os códigos que `motivoDoVeto` conhece — exportado para o teste varrer TODOS
 * (um case novo sem par no teste deixa de ser silencioso) e para quem quiser …
 */
export const CODIGOS_DE_VETO_CONHECIDOS: readonly string[] = [
  "contato_bloqueado",
  "atendimento_com_humano",
  "lgpd_anonymized",
  "lgpd_missing_legal_basis",
  "promise_out_of_table",
  "promise_semantic",
  "case_promise_without_case",
  "followup_promise_without_followup",
  "internal_vocabulary_leak",
  "clinical_claim",
  "agenda_stall_sem_ferramenta",
  "registro_afirmado_sem_efeito",
  "disclosure_required",
  "messaging_window_closed",
  "factual_claim_contradicted",
  "factual_claim_unsupported",
  "produto_nao_encontrado",
  "unknown_preview_tool",
  "generation_failed",
  // #3093 — a parada da geração deixou de se chamar `no_candidate`: estes dois
  // são o truncamento (`finish_reason = 'length'`) e o teto de `max_steps`.
  "output_truncated",
  "max_steps_exhausted",
  "no_candidate",
];

/** O rascunho tem algo a OFERECER a quem atende? */
export function temOfertaAoAtendente(
  body: string,
  propostas: readonly unknown[] | null | undefined,
  codigoDoImpedimento: string | null | undefined,
): boolean {
  return (
    body.trim() !== "" ||
    ((propostas?.length ?? 0) > 0 &&
      (codigoDoImpedimento == null || codigoDoImpedimento === "no_candidate"))
  );
}
