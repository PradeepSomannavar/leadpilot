/**
 * PATCH /api/v1/contacts/[id]/carteira — adds or removes the customer from a
 * salesperson's portfolio (issue #2591, rule 1/5).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import type { Actor } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { qualifiedOwner } from "@/lib/portfolio/owner";
import { verifyOwnership, OUTSIDE_OWNERSHIP_MESSAGE, ownershipResponse } from "@/lib/portfolio/ownership";
import { recordControlChange } from "@/lib/inbox/command-activity";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  /** `null` removes the customer from the portfolio (returns to the normal flow with no owner). */
  dono_user_id: z.string().uuid().nullable(),
  origem: z.enum(["manual", "importacao", "atribuicao_automatica"]).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

interface Rejection {
  status: number;
  code: string;
  /** Canonical message in pt-BR; `traduzir` handles the session language. */
  mensagem: string;
}

/** Fixed pt-BR messages, translated in the response — never in English. */
function mapRpcRejection(error: { code?: string; message?: string } | null): Rejection {
  const rawMessage = error?.message ?? "";
  if (rawMessage.includes("carteira_permissao_negada")) {
    // This role cannot manage portfolios (`viewer`; the route already requires
    // `agent`+, so this is a second safety net). Human agents do NOT reach this branch:
    return {
      status: 403,
      code: "carteira_permissao_negada",
      mensagem: "Your role doesn't allow changing the customer's portfolio.",
    };
  }
  if (rawMessage.includes("carteira_fora_da_posse")) {
    // The database function checked ownership and refused. Use the same message
    // as the route so the human agent doesn't get two explanations for the …
    return {
      status: 403,
      code: "fora_da_posse",
      mensagem: OUTSIDE_OWNERSHIP_MESSAGE,
    };
  }
  if (rawMessage.includes("carteira_dono_invalido")) {
    return {
      status: 422,
      code: "carteira_dono_invalido",
      mensagem:
        "The owner must be an active member of this company with an agent, manager, or administrator role. Read-only members, and members who left the team, cannot own a portfolio.",
    };
  }
  if (rawMessage.includes("carteira_contato_nao_encontrado") || rawMessage.includes("carteira_contato_de_outra")) {
    return {
      status: 404,
      code: "contact_not_found",
      mensagem: "Contact not found in this company.",
    };
  }
  if (rawMessage.includes("carteira_origem_invalida") || rawMessage.includes("carteira_parametro_invalido")) {
    return {
      status: 422,
      code: "validation_failed",
      mensagem: "The portfolio source is not valid.",
    };
  }
  return {
    status: 500,
    code: "carteira_nao_salva",
    mensagem: "Could not save the client's portfolio.",
  };
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();

  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  // Minimum role: `agent`+. The ownership check below decides who can change THIS
  // customer; role alone can't tell "my customer" from "the customer of …
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const { id: contactId } = await ctx.params;
  const t = (text: string) => translate(text, authz.user.idioma);

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }
  const owner = parsed.data.dono_user_id;
  const source = parsed.data.origem ?? "manual";

  const supabase = await createClient();

  // Previous value for audit and change detection: read using the session and org.
  const { data: contact, error: readError } = await supabase
    .from("contacts")
    .select("id, portfolio_user_id")
    .eq("id", contactId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) {
    return fail("contact_not_found", t("Contact not found in this company."), 404, { requestId });
  }
  const previousOwner = (contact as { portfolio_user_id?: string | null } | null)?.portfolio_user_id ?? null;

  // #3746 — Check OWNERSHIP here, not in the UI. An `agent` can change a customer
  // in their own portfolio, or an UNOWNED customer whose conversation is with …
  const admin = createAdminClient();
  const ownership = await verifyOwnership({
    acao: "carteira",
    db: admin,
    organizationId: orgId,
    atorId: authz.user.id,
    papel: authz.org.role,
    contactId,
  });
  if (!ownership.pode) return ownershipResponse(ownership, { traduzir: t, requestId });

  // #3732: the number each conversation for this contact used BEFORE the change.
  const previousNumbers = await contactConversations(admin, orgId, contactId);

  const SOURCE_TO_DB: Record<string, string> = {
    importacao: "import",
    atribuicao_automatica: "automatic_assignment",
  };
  const { error } = await admin.rpc("fn_set_customer_portfolio", {
    p_org: orgId,
    p_actor: authz.user.id,
    p_contact: contactId,
    p_dono: owner,
    p_origem: SOURCE_TO_DB[source] ?? source,
  });
  if (error) {
    const rejection = mapRpcRejection(error);
    return fail(rejection.code, t(rejection.mensagem), rejection.status, { requestId });
  }

  if (owner !== null) {
    await recordChangedNumbers({
      supabase,
      admin,
      organizationId: orgId,
      contactId,
      antes: previousNumbers,
      ator: { type: "user", id: authz.user.id, role: authz.org.role },
    });
  }

  await audit({
    action: "contact.carteira_changed",
    resourceType: "contact",
    resourceId: contactId,
    requestId,
    metadata: {
      antes: previousOwner ?? null,
      depois: owner ?? null,
      origem: owner === null ? null : source,
      adotados: owner !== null, // The RPC adopts unowned open deals in the same transaction.
    },
  });

  return ok({ contact_id: contactId, carteira_user_id: owner ?? null }, { requestId });
}

/** GET /api/v1/contacts/[id]/carteira — the CURRENT owner, for the UI (#2591). */
export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const { id: contactId } = await ctx.params;
  const t = (text: string) => translate(text, authz.user.idioma);

  const supabase = await createClient();
  // Both `.eq` checks (id + session organization_id) are required:
  const { data: contact, error } = await supabase
    .from("contacts")
    .select("carteira_user_id")
    .eq("id", contactId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error || !contact) {
    return fail("contact_not_found", t("Contact not found in this company."), 404, { requestId });
  }

  const owner = (contact as { carteira_user_id?: string | null }).carteira_user_id ?? null;
  // If the membership read fails, treat it as "doesn't count" (the banner/card
  // shows an inactive owner), rather than breaking the whole contact record.
  const admin = createAdminClient();
  let qualified = false;
  if (owner) {
    try {
      qualified = await qualifiedOwner(admin, orgId, owner);
    } catch {
      qualified = false;
    }
  }

  // #3746 — The SERVER reports permission using the same rules as PATCH.
  const ownership = await verifyOwnership({
    acao: "carteira",
    db: admin,
    organizationId: orgId,
    atorId: authz.user.id,
    papel: authz.org.role,
    contactId,
  });

  return ok(
    { contact_id: contactId, dono_user_id: owner, qualificado: qualified, pode_alterar: ownership.pode },
    { requestId },
  );
}

/** The number each contact conversation uses — the snapshot used for comparison. */
interface ConversationNumber {
  id: string;
  channel_session_id: string | null;
  assigned_to_user_name: string | null;
}

/** Read with the ADMIN client, filtered by the organization from the cookie: */
async function contactConversations(
  admin: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<ConversationNumber[]> {
  const { data, error } = await admin
    .from("conversations")
    .select("id, channel_session_id, assigned_to_user_name")
    .eq("organization_id", orgId)
    .eq("contact_id", contactId);
  if (error || !data) return [];
  return data as ConversationNumber[];
}

/** #3732 — a number changed by a portfolio transfer is added to the timeline. */
async function recordChangedNumbers(p: {
  supabase: SupabaseClient;
  admin: SupabaseClient;
  organizationId: string;
  contactId: string;
  antes: ConversationNumber[];
  ator: Actor;
}): Promise<void> {
  const currentNumbers = await contactConversations(p.admin, p.organizationId, p.contactId);
  if (currentNumbers.length === 0) return;
  const previousById = new Map(p.antes.map((c) => [c.id, c.channel_session_id]));

  for (const conversation of currentNumbers) {
    if (!previousById.has(conversation.id)) continue;
    const previousNumber = previousById.get(conversation.id) ?? null;
    if (previousNumber === conversation.channel_session_id) continue;
    await recordControlChange({
      supabase: p.supabase,
      organizationId: p.organizationId,
      conversationId: conversation.id,
      contactId: p.contactId,
      tipo: "conversation_transferred",
      actor: p.ator,
      motivo: `Continues through ${conversation.assigned_to_user_name?.trim() || "another agent"}'s number`,
      payload: { numero_anterior: previousNumber, numero_novo: conversation.channel_session_id },
    });
  }
}
