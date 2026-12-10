
import type { ActionCtx } from "@/lib/automation/types";
import { recordedRejection } from "@/lib/lgpd/rejection-recorded";

export type BlockReason = "no_contact" | "contact_blocked" | "no_phone" | "consent_declined";

export interface ContactEligibleForSend {
  id: string;
  phone_number: string;
}

interface ContextContact {
  id: string;
  is_blocked?: boolean;
  phone_number?: string | null;
  consent?: unknown;
}

export type GuardResult =
  | { ok: true; contact: ContactEligibleForSend }
  | { ok: false; reason: BlockReason };


export function checkContactGuards(
  ctx: Pick<ActionCtx, "context"> & Partial<ActionCtx>,
): GuardResult {
  const contact = ctx.context.contact as ContextContact | undefined;
  if (!contact) return { ok: false, reason: "no_contact" };
  if (contact.is_blocked) return { ok: false, reason: "contact_blocked" };
  if (!contact.phone_number) return { ok: false, reason: "no_phone" };


  if (recordedRejection(contact.consent)) return { ok: false, reason: "consent_declined" };
  return { ok: true, contact: { id: contact.id, phone_number: contact.phone_number } };
}
