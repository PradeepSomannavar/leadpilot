
export const FAILURE_PHRASES: Record<string, string> = {
  channel_session_not_working:
    "The chosen number isn't connected right now. Reconnect it in Connections — the message will go out on its own when it's back.",
  waha_not_configured: "The WhatsApp connection hasn't been configured in this installation yet.",
  meta_not_configured: "The WhatsApp connection hasn't been configured in this installation yet.",
  zernio_not_configured: "The WhatsApp connection hasn't been configured in this installation yet.",
  channel_archived:
    "This number was removed from the Connections Center. Choose another number in this automation.",
  missing_phone_number: "The contact has no phone number to receive the message.",
  waha_error: "We couldn't reach the WhatsApp service. Check that it's up and running.",
  meta_error: "WhatsApp Official refused to send it. Check the connection in Connections.",
  zernio_error: "The channel refused to send it. Check the connection in Connections.",
  storage_sign_failed: "We couldn't prepare the file for sending.",
  send_timeout: "WhatsApp didn't confirm the send in time. The message may have arrived.",
  ack_error:
    "WhatsApp returned an error for this message after accepting it. It may have arrived; check the conversation before sending again.",
  channel_disabled: "This number is turned off. Turn it back on in Connections to send.",
  "131026": "This number doesn't have WhatsApp.",
  "131047": "The 24-hour window has closed. Send an approved template or wait for the customer to write.",
};

export function channelFailurePhrase(code: string | null | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(FAILURE_PHRASES, code) ? FAILURE_PHRASES[code]! : null;
}
