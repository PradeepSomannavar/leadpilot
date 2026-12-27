


export const SUBSCRIPTION_DISCONNECTED_KIND = "assinatura_desconectada" as const;


export const SUBSCRIPTION_NOTICE_TITLE =
  "The ChatGPT account disconnected — the AI stopped replying";


export interface OpenSubscriptionItem {
  id: string;
  body: string | null;
}


export interface SubscriptionStatus {

  conectada: boolean;

  recusa: string | null;
}

export type SubscriptionNoticeDecision =

  | { acao: "abrir"; titulo: string; corpo: string }
  /** Recusou de novo com o item aberto: atualiza o corpo, nunca um segundo. */
  | { acao: "atualizar"; item: OpenSubscriptionItem; titulo: string; corpo: string }
  /** O login voltou com o item aberto: fecha sozinho, com o motivo no corpo. */
  | { acao: "resolver"; item: OpenSubscriptionItem; corpo: string }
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


export function readableSubscriptionReason(refusal: string): string {
  const label = refusal.slice(refusal.lastIndexOf(":") + 1);
  return READABLE_REASON[label] ?? READABLE_REASON.desconhecido!;
}


export function subscriptionNoticeBody(refusal: string): string {
  return (
    `The ChatGPT account that serves this company was refused: ${readableSubscriptionReason(refusal)}.

Meanwhile, the AI doesn't reply to customers who write — the messages arrive and go unanswered. The subscription quota is NOT the problem.

To get back: reconnect the account in AI › Credentials. This warning closes itself when the login comes back.`
  );
}


export const SUBSCRIPTION_RESOLUTION_BODY =
  "Resolved by the system: the account's login was renewed and the AI is replying again.";


export function evaluateSubscriptionNotice(
  situation: SubscriptionStatus,
  item: OpenSubscriptionItem | null,
): SubscriptionNoticeDecision {
  if (situation.conectada) {
    if (!item) return { acao: "nada" };
    const previous = (item.body ?? "").trim();
    return {
      acao: "resolver",
      item,
      corpo:
        previous === ""
          ? SUBSCRIPTION_RESOLUTION_BODY
          : `${previous}\n\n${SUBSCRIPTION_RESOLUTION_BODY}`,
    };
  }
  if (situation.recusa === null) return { acao: "nada" };
  const body = subscriptionNoticeBody(situation.recusa);
  if (item) {
    return { acao: "atualizar", item, titulo: SUBSCRIPTION_NOTICE_TITLE, corpo: body };
  }
  return { acao: "abrir", titulo: SUBSCRIPTION_NOTICE_TITLE, corpo: body };
}
