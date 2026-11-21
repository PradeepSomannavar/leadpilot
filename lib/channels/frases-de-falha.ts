/** O QUE DIZER À PESSOA quando o canal recusou a mensagem. */

/**
 * Exportada para a bolha da conversa poder escrever `t(FRASES_DE_FALHA[codigo])`:
 * é a forma que a cerca de i18n sabe resolver, e ela cobra o espanhol de cada frase.
 */
export const FRASES_DE_FALHA: Record<string, string> = {
  // Sessão do canal fora de WORKING — o número está desconectado.
  channel_session_not_working:
    "The chosen number isn't connected right now. Reconnect it in Connections — the message will go out on its own when it's back.",
  // Credencial do transporte ausente no ambiente da instalação.
  waha_not_configured: "The WhatsApp connection hasn't been configured in this installation yet.",
  meta_not_configured: "The WhatsApp connection hasn't been configured in this installation yet.",
  zernio_not_configured: "The WhatsApp connection hasn't been configured in this installation yet.",
  // Canal excluído da Central de Conexões (migration 0106).
  channel_archived:
    "This number was removed from the Connections Center. Choose another number in this automation.",
  missing_phone_number: "The contact has no phone number to receive the message.",
  // O transporte não respondeu, ou respondeu erro.
  waha_error: "We couldn't reach the WhatsApp service. Check that it's up and running.",
  meta_error: "WhatsApp Official refused to send it. Check the connection in Connections.",
  zernio_error: "The channel refused to send it. Check the connection in Connections.",
  // Falha do NOSSO Storage ao preparar a mídia — não é do canal.
  storage_sign_failed: "We couldn't prepare the file for sending.",
  // O watchdog desistiu de uma linha parada em `sending`: o canal pode ter
  // aceitado sem confirmar, então a frase não promete que não saiu.
  send_timeout: "WhatsApp didn't confirm the send in time. The message may have arrived.",
  // O canal aceitou a mensagem e DEPOIS devolveu erro no aviso de entrega
  // (ack = -1). A frase não promete que não saiu: o aparelho pode ter recebido.
  ack_error:
    "WhatsApp returned an error for this message after accepting it. It may have arrived; check the conversation before sending again.",
  // Canal desativado pelo operador (o envio é recusado antes de sair).
  channel_disabled: "This number is turned off. Turn it back on in Connections to send.",
  // Recusas assíncronas da plataforma oficial, gravadas pelo código numérico.
  "131026": "This number doesn't have WhatsApp.",
  "131047": "The 24-hour window has closed. Send an approved template or wait for the customer to write.",
};

/** `null` quando o código não tem tradução — e o `null` é deliberado: */
export function fraseDaFalhaDeCanal(codigo: string | null | undefined): string | null {
  if (!codigo) return null;
  return Object.hasOwn(FRASES_DE_FALHA, codigo) ? FRASES_DE_FALHA[codigo]! : null;
}
