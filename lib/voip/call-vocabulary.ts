
export type CallDirection = "outbound" | "inbound";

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
