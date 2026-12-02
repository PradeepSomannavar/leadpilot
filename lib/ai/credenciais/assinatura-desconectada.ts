


export const KIND_ASSINATURA_DESCONECTADA = "assinatura_desconectada" as const;


export const TITULO_DO_AVISO_DE_ASSINATURA =
  "The ChatGPT account disconnected — the AI stopped replying";


export interface ItemDaAssinaturaAberto {
  id: string;
  body: string | null;
}


export interface SituacaoDaAssinatura {

  conectada: boolean;

  recusa: string | null;
}

export type DecisaoDoAvisoDaAssinatura =

  | { acao: "abrir"; titulo: string; corpo: string }
  /** Recusou de novo com o item aberto: atualiza o corpo, nunca um segundo. */
  | { acao: "atualizar"; item: ItemDaAssinaturaAberto; titulo: string; corpo: string }
  /** O login voltou com o item aberto: fecha sozinho, com o motivo no corpo. */
  | { acao: "resolver"; item: ItemDaAssinaturaAberto; corpo: string }
  /** Nada a fazer: sem item e sem recusa, ou já resolvido. */
  | { acao: "nada" };


const READABLE_REASON: Record<string, string> = {
  refresh_token_revoked:
    "OpenAI revoked the account's access — someone disconnected, or the token was changed outside of here",
  invalid_grant: "OpenAI refused the login renewal request",
  token_expired: "the login expired and the renewal wasn't accepted",
  fetch_failed: "couldn't reach OpenAI to renew the login",
  timeout: "OpenAI didn't respond in time to renew the login",
  recusado: "OpenAI refused the login renewal",
  desconhecido: "the login renewal failed for no identified reason",
};


export function motivoLegivelDaAssinatura(refusal: string): string {
  const label = refusal.slice(refusal.lastIndexOf(":") + 1);
  return READABLE_REASON[label] ?? READABLE_REASON.desconhecido!;
}


export function corpoDoAvisoDeAssinatura(refusal: string): string {
  return (
    `The ChatGPT account that serves this company was refused: ${motivoLegivelDaAssinatura(refusal)}.

Meanwhile, the AI doesn't reply to customers who write — the messages arrive and go unanswered. The subscription quota is NOT the problem.

To get back: reconnect the account in AI › Credentials. This warning closes itself when the login comes back.`
  );
}


export const CORPO_DA_RESOLUCAO_DA_ASSINATURA =
  "Resolved by the system: the account's login was renewed and the AI is replying again.";


export function avaliarAvisoDaAssinatura(
  situation: SituacaoDaAssinatura,
  item: ItemDaAssinaturaAberto | null,
): DecisaoDoAvisoDaAssinatura {
  if (situation.conectada) {
    if (!item) return { acao: "nada" };
    const previous = (item.body ?? "").trim();
    return {
      acao: "resolver",
      item,
      corpo:
        previous === ""
          ? CORPO_DA_RESOLUCAO_DA_ASSINATURA
          : `${previous}\n\n${CORPO_DA_RESOLUCAO_DA_ASSINATURA}`,
    };
  }
  if (situation.recusa === null) return { acao: "nada" };
  const body = corpoDoAvisoDeAssinatura(situation.recusa);
  if (item) {
    return { acao: "atualizar", item, titulo: TITULO_DO_AVISO_DE_ASSINATURA, corpo: body };
  }
  return { acao: "abrir", titulo: TITULO_DO_AVISO_DE_ASSINATURA, corpo: body };
}
