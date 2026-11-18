import { z } from "zod";
import { assertCurrentServiceBoundary, parseServiceBoundary, type ServiceBoundary, type CurrentServiceBoundary } from "@/lib/atendimento/fronteira";

export const meetingStateSchema = z.enum([
  "not_requested",
  "pending",
  "ready",
  "failed",
  "cancelled",
]);
export const meetingErrors = {
  google_failure: "Google couldn't create the link. Try creating it again.",
  unsupported: "This calendar doesn't allow Google Meet. Check the account settings.",
  unknown: "The link hasn't been confirmed yet. Try checking again.",
  invalid: "Google didn't return a valid video link. Check again.",
} as const;
export const conferenceSchema = z
  .object({
    createRequest: z
      .object({
        requestId: z.string().optional(),
        status: z.object({ statusCode: z.enum(["pending", "success", "failure"]) }).optional(),
      })
      .optional(),
    conferenceSolution: z.object({ key: z.object({ type: z.string() }) }).optional(),
    entryPoints: z
      .array(z.object({ entryPointType: z.string(), uri: z.string().optional() }))
      .optional(),
  })
  .passthrough();
/** URL retornada, nunca derivada de conferenceId/htmlLink; credencial fica só no appointment. */
export function meetVideoUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "meet.google.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      /^\/[a-z0-9-]+\/?$/i.test(url.pathname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export type MeetingObservation = {
  state: "pending" | "ready" | "failed";
  received: boolean;
  url: string | null;
  error: keyof typeof meetingErrors | null;
};
export function observeMeeting(
  event: { conferenceData?: unknown; hangoutLink?: unknown },
  requestId: string,
  adopt = false,
): MeetingObservation | null {
  const parsed = conferenceSchema.safeParse(event.conferenceData);
  if (!parsed.success)
    return event.conferenceData
      ? { state: "failed", received: false, url: null, error: "invalid" }
      : null;
  const c = parsed.data;
  const received = c.createRequest?.requestId === requestId;
  if (!received && !adopt) return null;
  const status = c.createRequest?.status?.statusCode;
  // Failure antigo permite uma nova intenção explícita; uma criação alheia
  // ainda pending é incerta e não pode ser substituída por outro pedido.
  if (!received && status === "failure") return null;
  if (!received && status === "pending")
    return { state: "failed", received: false, url: null, error: "unknown" };
  if (received && status === "failure")
    return { state: "failed", received: true, url: null, error: "google_failure" };
  if (received && status === "pending")
    return { state: "pending", received: true, url: null, error: null };
  if (c.conferenceSolution?.key.type !== "hangoutsMeet")
    return { state: "failed", received, url: null, error: "invalid" };
  const url =
    meetVideoUrl(c.entryPoints?.find((p) => p.entryPointType === "video")?.uri) ??
    meetVideoUrl(event.hangoutLink);
  return url
    ? { state: "ready", received, url, error: null }
    : { state: "failed", received, url: null, error: "invalid" };
}
export const meetingDeliverySchema = z.object({
  state: z.enum(["none", "waiting_for_link", "queued", "sent", "blocked", "stale", "failed"]),
  generation: z.uuid().optional(),
  error: z.string().nullable().optional(),
  service_boundary: z
    .custom<ServiceBoundary>((value) => parseServiceBoundary(value) !== null)
    .optional(),
  authorized_by: z.object({ kind: z.enum(["user", "ai_agent"]), id: z.string() }).optional(),
  source_operation_id: z.uuid().optional(),
  channel_session_id: z.uuid().optional(),
  settled_at: z.string().optional(),
});

/** DTO revela somente se a intenção antiga ainda pertence ao atendimento atual. */
export function meetingAuthorizationCurrent(expected: ServiceBoundary | null, current: CurrentServiceBoundary | null): boolean {
  try { assertCurrentServiceBoundary(expected, current); return true; } catch { return false; }
}
export const meetingDeliveryErrors: Record<string, string> = {
  opt_out: "The contact blocked messages. Sending remains blocked; respect that choice.",
  lgpd: "The contact's data doesn't allow sending. Check their status and legal basis in the record.",
  channel: "The channel was archived or changed. Choose a conversation in an available channel.",
  access_or_stale: "The requester's access or the conversation changed. Check who's responsible and choose an available conversation.",
  force_human: "The contact is in human support. The person in charge can authorize this link with the send button, without turning on AI.",
  conversa_silenciada: "AI is muted in this conversation. The person in charge can authorize only this link with the send button.",
  conversa_de_humano: "This conversation is assigned to a person. The person in charge can authorize only this link with the send button.",
  sem_autorizacao: "The contact isn't authorized for automatic support. The person in charge can authorize only this link with the send button.",
  autorizacao_expirada: "The automatic support authorization expired. The person in charge can authorize only this link with the send button.",
  ai_opt_out: "The contact is marked as always human support. The person in charge can send this link with the send button, without turning on the AI.",
  limits: "Sending hit a channel window or limit. Wait for it to clear before trying again.",
  guardrail: "A sending rule blocked the message. Check the notice in the Notification center before trying again.",
};
