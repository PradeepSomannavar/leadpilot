/**
 * A régua de QUEM vê o CONTEÚDO de uma mensagem apagada ("apagar para todos")
 * na bolha da Inbox, e o marcador que diz quem apagou.
 */
export type DirecaoDaMensagem = "inbound" | "outbound";

/** O texto de uma mensagem apagada aparece na bolha da Inbox? */
export function textoDaApagadaApareceNaInbox(direction: DirecaoDaMensagem): boolean {
  return direction === "outbound";
}

/** O marcador da bolha, pela mesma direção — a frase diz QUEM apagou. */
export function marcadorDaApagada(direction: DirecaoDaMensagem): string {
  return direction === "inbound"
    ? "This message was deleted by the contact"
    : "This message was deleted by the agent";
}
