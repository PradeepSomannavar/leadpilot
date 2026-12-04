
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { roleAtLeast } from "@/lib/auth/types";


export const MENSAGEM_FORA_DA_POSSE =
  "This customer isn't with you. Only the conversation's agent, the portfolio owner or a manager can do this; ask a manager to take over the customer.";


export const MENSAGEM_CARTEIRA_DE_OUTRO =
  "This customer is in another salesperson's portfolio. Only a manager can take a customer out of a colleague's portfolio.";


export const MENSAGEM_POSSE_NAO_CONFERIDA =
  "We couldn't check whether this customer is with you. Nothing was changed.";


export type AcaoDaPosse = "carteira" | "follow_up";


export type MotivoDaPosse = "papel" | "conversa" | "carteira";


export type DecisaoDePosse =
  | { pode: true; motivo: MotivoDaPosse }
  | {
      pode: false;
      motivo:
        | "fora_da_posse"
        | "carteira_de_outro"
        | "contato_inexistente"
        | "conversa_inexistente"
        | "nao_conferida";
    };


export function decidirPosse(p: {
  papel: string | null | undefined;
  acao: AcaoDaPosse;

  donoDaConversa: boolean;

  contatoNaCarteira: boolean;

  carteiraDeOutro: boolean;
}): DecisaoDePosse {
  if (roleAtLeast(p.papel, "manager")) return { pode: true, motivo: "papel" };


  if (!roleAtLeast(p.papel, "agent")) return { pode: false, motivo: "fora_da_posse" };
  if (p.contatoNaCarteira) return { pode: true, motivo: "carteira" };
  if (p.donoDaConversa) {


    if (p.acao === "carteira" && p.carteiraDeOutro) {
      return { pode: false, motivo: "carteira_de_outro" };
    }
    return { pode: true, motivo: "conversa" };
  }
  return { pode: false, motivo: "fora_da_posse" };
}


export async function conferirPosse(p: {
  db: SupabaseClient;
  organizationId: string;
  atorId: string;
  papel: string | null | undefined;
  acao: AcaoDaPosse;
  contactId: string;
  conversaId?: string | null;
}): Promise<DecisaoDePosse> {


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
  return decidirPosse({
    papel: p.papel,
    acao: p.acao,
    donoDaConversa: conversationsOfContact.some((c) => c.assigned_to_user_id === p.atorId),
    contatoNaCarteira: portfolio === p.atorId,
    carteiraDeOutro: portfolio !== null && portfolio !== p.atorId,
  });
}


export function respostaDaPosse(
  decision: DecisaoDePosse,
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

      return fail("carteira_permissao_negada", p.traduzir(MENSAGEM_CARTEIRA_DE_OUTRO), 403, {
        requestId: p.requestId,
      });
    case "nao_conferida":
      return fail("posse_nao_conferida", p.traduzir(MENSAGEM_POSSE_NAO_CONFERIDA), 500, {
        requestId: p.requestId,
      });
    default:
      return fail("fora_da_posse", p.traduzir(MENSAGEM_FORA_DA_POSSE), 403, {
        requestId: p.requestId,
      });
  }
}
