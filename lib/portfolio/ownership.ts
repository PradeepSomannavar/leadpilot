
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { roleAtLeast } from "@/lib/auth/types";


export const OUTSIDE_OWNERSHIP_MESSAGE =
  "This customer isn't with you. Only the conversation's agent, the portfolio owner or a manager can do this; ask a manager to take over the customer.";


export const ANOTHER_PORTFOLIO_MESSAGE =
  "This customer is in another salesperson's portfolio. Only a manager can take a customer out of a colleague's portfolio.";


export const OWNERSHIP_NOT_VERIFIED_MESSAGE =
  "We couldn't check whether this customer is with you. Nothing was changed.";


export type OwnershipAction = "carteira" | "follow_up";


export type OwnershipReason = "papel" | "conversa" | "carteira";


export type OwnershipDecision =
  | { pode: true; motivo: OwnershipReason }
  | {
      pode: false;
      motivo:
        | "outside_ownership"
        | "carteira_de_outro"
        | "contato_inexistente"
        | "conversa_inexistente"
        | "nao_conferida";
    };


export function decideOwnership(p: {
  papel: string | null | undefined;
  acao: OwnershipAction;

  donoDaConversa: boolean;

  contatoNaCarteira: boolean;

  carteiraDeOutro: boolean;
}): OwnershipDecision {
  if (roleAtLeast(p.papel, "manager")) return { pode: true, motivo: "papel" };


  if (!roleAtLeast(p.papel, "agent")) return { pode: false, motivo: "outside_ownership" };
  if (p.contatoNaCarteira) return { pode: true, motivo: "carteira" };
  if (p.donoDaConversa) {


    if (p.acao === "carteira" && p.carteiraDeOutro) {
      return { pode: false, motivo: "carteira_de_outro" };
    }
    return { pode: true, motivo: "conversa" };
  }
  return { pode: false, motivo: "outside_ownership" };
}


export async function verifyOwnership(p: {
  db: SupabaseClient;
  organizationId: string;
  atorId: string;
  papel: string | null | undefined;
  acao: OwnershipAction;
  contactId: string;
  conversaId?: string | null;
}): Promise<OwnershipDecision> {


  if (roleAtLeast(p.papel, "manager")) return { pode: true, motivo: "papel" };

  const queryOfConversation = p.db
    .from("conversations")
    .select("id, assigned_to_user_id")
    .eq("organization_id", p.organizationId)
    .eq("contact_id", p.contactId);
  const conversations = p.conversaId
    ? queryOfConversation.eq("id", p.conversaId)
    : queryOfConversation;

  const [{ data: contact, error: errorOfContact }, { data: rows, error: errorOfConversation }] =
    await Promise.all([
      p.db
        .from("contacts")
        .select("carteira_user_id")
        .eq("id", p.contactId)
        .eq("organization_id", p.organizationId)
        .maybeSingle(),
      conversations,
    ]);

  if (errorOfContact) return { pode: false, motivo: "nao_conferida" };
  if (!contact) return { pode: false, motivo: "contato_inexistente" };
  if (errorOfConversation) return { pode: false, motivo: "nao_conferida" };

  const conversationsOfContact = (rows ?? []) as Array<{ assigned_to_user_id?: string | null }>;


  if (p.conversaId && conversationsOfContact.length === 0) {
    return { pode: false, motivo: "conversa_inexistente" };
  }

  const portfolio = (contact as { carteira_user_id?: string | null }).carteira_user_id ?? null;
  return decideOwnership({
    papel: p.papel,
    acao: p.acao,
    donoDaConversa: conversationsOfContact.some((c) => c.assigned_to_user_id === p.atorId),
    contatoNaCarteira: portfolio === p.atorId,
    carteiraDeOutro: portfolio !== null && portfolio !== p.atorId,
  });
}


export function ownershipResponse(
  decision: OwnershipDecision,
  p: { traduzir: (text: string) => string; requestId: string },
): NextResponse<ApiError> {
  if (decision.pode) throw new Error("respostaDaPosse called with recognized ownership");

  switch (decision.motivo) {
    case "contato_inexistente":
      return fail("contact_not_found", p.traduzir("Contact not found in this company."), 404, {
        requestId: p.requestId,
      });
    case "conversa_inexistente":
      return fail(
        "conversation_not_found",
        p.traduzir("Conversation not found for this contact."),
        404,
        { requestId: p.requestId },
      );
    case "carteira_de_outro":

      return fail("portfolio_permission_denied", p.traduzir(ANOTHER_PORTFOLIO_MESSAGE), 403, {
        requestId: p.requestId,
      });
    case "nao_conferida":
      return fail("ownership_not_verified", p.traduzir(OWNERSHIP_NOT_VERIFIED_MESSAGE), 500, {
        requestId: p.requestId,
      });
    default:
      return fail("outside_ownership", p.traduzir(OUTSIDE_OWNERSHIP_MESSAGE), 403, {
        requestId: p.requestId,
      });
  }
}
