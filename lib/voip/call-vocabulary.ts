/**
 * Vocabulário de voice_calls (provider='sip') / phone_numbers — fonte da
 * verdade em TypeScript pro invariante …
 */

export type CallDirection = "outbound" | "inbound";

/** Vocabulário da API (GET /api/v1/calls) — derivado, não é 1:1 com uma coluna. Ver mapStatusParaApi. */
export type CallStatus =
  | "ringing"
  | "in_progress"
  | "completed"
  | "no_answer"
  | "busy"
  | "failed"
  | "canceled";

export type CallHandledBy = "human" | "ai" | "ai_then_human";

export type PhoneNumberRoutingMode = "ai" | "human" | "ai_then_human";

export type AiAgentChannel = "whatsapp" | "voice";
