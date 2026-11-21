/** A POSSE DO ATENDENTE SOBRE O CLIENTE — a régua ÚNICA do #3746. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { roleAtLeast } from "@/lib/auth/types";

/**
 * A recusa de quem não tem posse — a MESMA frase nas duas rotas, traduzida por
 * `traduzir` no idioma da sessão. Ela diz o que fazer, não só que falhou:
 */
export const MENSAGEM_FORA_DA_POSSE =
  "This customer isn't with you. Only the conversation's agent, the portfolio owner or a manager can do this; ask a manager to take over the customer.";

/** A carteira de um colega: a conversa não dá posse sobre ela (doc 250, 1-B). */
export const MENSAGEM_CARTEIRA_DE_OUTRO =
  "This customer is in another salesperson's portfolio. Only a manager can take a customer out of a colleague's portfolio.";

/** A falha de leitura da régua — nunca vira "não é seu": é "não deu para conferir". */
export const MENSAGEM_POSSE_NAO_CONFERIDA =
  "We couldn't check whether this customer is with you. Nothing was changed.";

/** O que o Atendente quer fazer — a carteira cobra mais que o follow-up (doc 250). */
export type AcaoDaPosse = "carteira" | "follow_up";

/** Por que a posse foi reconhecida — o motivo vai para o log/audit de quem chamar. */
export type MotivoDaPosse = "papel" | "conversa" | "carteira";

/** O que a régua responde. */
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

/** A RÉGUA, sem banco: papel + os dois fatos que decidem a posse. */
export function decidirPosse(p: {
  papel: string | null | undefined;
  acao: AcaoDaPosse;
  /** Alguma conversa do contato (ou a conversa em jogo) está atribuída ao ator? */
  donoDaConversa: boolean;
  /** O contato já está na carteira do ator? */
  contatoNaCarteira: boolean;
  /** O contato está na carteira de OUTRA pessoa (dono não nulo e não é o ator)? */
  carteiraDeOutro: boolean;
}): DecisaoDePosse {
  if (roleAtLeast(p.papel, "manager")) return { pode: true, motivo: "papel" };
  // O PISO também é da régua, e não só da rota: um `viewer` que "tem" o contato
  // não escreve nada — ele só lê.
  if (!roleAtLeast(p.papel, "agent")) return { pode: false, motivo: "fora_da_posse" };
  if (p.contatoNaCarteira) return { pode: true, motivo: "carteira" };
  if (p.donoDaConversa) {
    // Doc 250, 1-B: a conversa dá posse sobre a carteira só quando o cliente
    // ainda não tem dono. Tirar da carteira de um colega é do gerente.
    if (p.acao === "carteira" && p.carteiraDeOutro) {
      return { pode: false, motivo: "carteira_de_outro" };
    }
    return { pode: true, motivo: "conversa" };
  }
  return { pode: false, motivo: "fora_da_posse" };
}

/** A posse, apurada no banco e decidida pela régua pura. */
export async function conferirPosse(p: {
  db: SupabaseClient;
  organizationId: string;
  atorId: string;
  papel: string | null | undefined;
  acao: AcaoDaPosse;
  contactId: string;
  conversaId?: string | null;
}): Promise<DecisaoDePosse> {
  // Gerência não tem escopo de posse: as duas leituras abaixo só existem para
  // quem precisa provar que o cliente é dele.
  if (roleAtLeast(p.papel, "manager")) return { pode: true, motivo: "papel" };

  const consultaDaConversa = p.db
    .from("conversations")
    .select("id, assigned_to_user_id")
    .eq("organization_id", p.organizationId)
    .eq("contact_id", p.contactId);
  const conversas = p.conversaId
    ? consultaDaConversa.eq("id", p.conversaId)
    : consultaDaConversa;

  const [{ data: contato, error: erroDoContato }, { data: linhas, error: erroDaConversa }] =
    await Promise.all([
      p.db
        .from("contacts")
        .select("carteira_user_id")
        .eq("id", p.contactId)
        .eq("organization_id", p.organizationId)
        .maybeSingle(),
      conversas,
    ]);

  if (erroDoContato) return { pode: false, motivo: "nao_conferida" };
  if (!contato) return { pode: false, motivo: "contato_inexistente" };
  if (erroDaConversa) return { pode: false, motivo: "nao_conferida" };

  const conversasDoContato = (linhas ?? []) as Array<{ assigned_to_user_id?: string | null }>;
  // Pediram a posse de uma conversa ESPECÍFICA que não é deste contato/empresa:
  // isso é um id errado no payload, não uma recusa de permissão.
  if (p.conversaId && conversasDoContato.length === 0) {
    return { pode: false, motivo: "conversa_inexistente" };
  }

  const carteira = (contato as { carteira_user_id?: string | null }).carteira_user_id ?? null;
  return decidirPosse({
    papel: p.papel,
    acao: p.acao,
    donoDaConversa: conversasDoContato.some((c) => c.assigned_to_user_id === p.atorId),
    contatoNaCarteira: carteira === p.atorId,
    carteiraDeOutro: carteira !== null && carteira !== p.atorId,
  });
}

/** A recusa pronta para a rota devolver — status, código e frase no lugar único. */
export function respostaDaPosse(
  decisao: DecisaoDePosse,
  p: { traduzir: (texto: string) => string; requestId: string },
): NextResponse<ApiError> {
  if (decisao.pode) throw new Error("respostaDaPosse called with recognized ownership");

  switch (decisao.motivo) {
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
      // O MESMO código que a função do banco levanta neste caso (9077).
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
