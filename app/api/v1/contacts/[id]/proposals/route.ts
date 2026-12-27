/** GET /api/v1/contacts/[id]/proposals — what the AI heard and is still awaiting a decision. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export interface LiveProposal {
  id: string;
  campo: string;
  valor_proposto: string;
  valor_anterior: string | null;
  trecho: string | null;
  conversation_id: string | null;
  expires_at: string;
  proposed_at: string;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: contactId } = await ctx.params;

  // `viewer` because READING what is pending is information, not authority. The person
  // who decides needs `agent` — assigned in the decision route beside the effect.
  const guard = await requireRole("viewer", { requestId });
  if (!guard.ok) return guard.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_field_proposals")
    .select("id, field, proposed_value, previous_value, excerpt, conversation_id, expires_at, proposed_at")
    .eq("organization_id", guard.org.orgId)
    .eq("contact_id", contactId)
    .eq("status", "pending")
    .order("proposed_at", { ascending: true });

  if (error) return fail("internal_error", error.message, 500, { requestId });

  const items: LiveProposal[] = (data ?? []).map((row) => ({
    id: row.id,
    campo: row.field,
    valor_proposto: row.proposed_value,
    valor_anterior: row.previous_value,
    trecho: row.excerpt,
    conversation_id: row.conversation_id,
    expires_at: row.expires_at,
    proposed_at: row.proposed_at,
  }));

  return ok({ items }, { requestId });
}
