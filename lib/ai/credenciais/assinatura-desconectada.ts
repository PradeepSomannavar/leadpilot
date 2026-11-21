/** A ASSINATURA DESCONECTADA NÃO FICA DESCONECTADA EM SILÊNCIO (#3371, fatia 2). */

/** O kind em `agent_inbox_items` (vocabulário fechado por CHECK, migration 9027). */
export const KIND_ASSINATURA_DESCONECTADA = "assinatura_desconectada" as const;

/** O título do item. Diz a CONSEQUÊNCIA para quem atende, não o token. */
export const TITULO_DO_AVISO_DE_ASSINATURA =
  "The ChatGPT account disconnected — the AI stopped replying";

/** O item aberto desta organização, se houver — um incidente = um item. */
export interface ItemDaAssinaturaAberto {
  id: string;
  body: string | null;
}

/** O que a decisão precisa saber. Nada de token, nada de mensagem do provedor. */
export interface SituacaoDaAssinatura {
  /**
   * O login voltou? `true` = a credencial renovou (ou foi reconectada), e o
   * aviso fecha sozinho. `false` = houve recusa.
   */
  conectada: boolean;
  /**
   * O motivo da recusa, no vocabulário da fatia 3 (`refresh_token_revoked`,
   * `invalid_grant`, `token_expired`, `fetch_failed`, `timeout`, `recusado` …
   */
  recusa: string | null;
}

export type DecisaoDoAvisoDaAssinatura =
  /** Recusou e não havia item: nasce um. */
  | { acao: "abrir"; titulo: string; corpo: string }
  /** Recusou de novo com o item aberto: atualiza o corpo, nunca um segundo. */
  | { acao: "atualizar"; item: ItemDaAssinaturaAberto; titulo: string; corpo: string }
  /** O login voltou com o item aberto: fecha sozinho, com o motivo no corpo. */
  | { acao: "resolver"; item: ItemDaAssinaturaAberto; corpo: string }
  /** Nada a fazer: sem item e sem recusa, ou já resolvido. */
  | { acao: "nada" };

/**
 * O motivo cru vira frase. Sem isto o corpo do aviso mostraria
 * `refresh_token_revoked` para o dono do negócio — que decide entre reconectar …
 */
const MOTIVO_LEGIVEL: Record<string, string> = {
  refresh_token_revoked:
    "OpenAI revoked the account's access — someone disconnected, or the token was changed outside of here",
  invalid_grant: "OpenAI refused the login renewal request",
  token_expired: "the login expired and the renewal wasn't accepted",
  fetch_failed: "couldn't reach OpenAI to renew the login",
  timeout: "OpenAI didn't respond in time to renew the login",
  recusado: "OpenAI refused the login renewal",
  desconhecido: "the login renewal failed for no identified reason",
};

/** A frase do motivo; um motivo fora do vocabulário não vira jargão na tela. */
export function motivoLegivelDaAssinatura(recusa: string): string {
  const rotulo = recusa.slice(recusa.lastIndexOf(":") + 1);
  return MOTIVO_LEGIVEL[rotulo] ?? MOTIVO_LEGIVEL.desconhecido!;
}

/**
 * O corpo do aviso que PEDE a reconexão. Sem data e sem token: o corpo é lido
 * por qualquer pessoa da equipe, e a linha do item já carrega o horário.
 */
export function corpoDoAvisoDeAssinatura(recusa: string): string {
  return (
    `The ChatGPT account that serves this company was refused: ${motivoLegivelDaAssinatura(recusa)}.

Meanwhile, the AI doesn't reply to customers who write — the messages arrive and go unanswered. The subscription quota is NOT the problem.

To get back: reconnect the account in AI › Credentials. This warning closes itself when the login comes back.`
  );
}

/** A frase do fechamento, para "o login voltou" não ficar igual a "alguém fechou". */
export const CORPO_DA_RESOLUCAO_DA_ASSINATURA =
  "Resolved by the system: the account's login was renewed and the AI is replying again.";

/** A decisão, para UMA organização, num instante. */
export function avaliarAvisoDaAssinatura(
  situacao: SituacaoDaAssinatura,
  item: ItemDaAssinaturaAberto | null,
): DecisaoDoAvisoDaAssinatura {
  if (situacao.conectada) {
    if (!item) return { acao: "nada" };
    const anterior = (item.body ?? "").trim();
    return {
      acao: "resolver",
      item,
      corpo:
        anterior === ""
          ? CORPO_DA_RESOLUCAO_DA_ASSINATURA
          : `${anterior}\n\n${CORPO_DA_RESOLUCAO_DA_ASSINATURA}`,
    };
  }
  if (situacao.recusa === null) return { acao: "nada" };
  const corpo = corpoDoAvisoDeAssinatura(situacao.recusa);
  if (item) {
    return { acao: "atualizar", item, titulo: TITULO_DO_AVISO_DE_ASSINATURA, corpo };
  }
  return { acao: "abrir", titulo: TITULO_DO_AVISO_DE_ASSINATURA, corpo };
}
