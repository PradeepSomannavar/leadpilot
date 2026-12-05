/** GET /api/v1/conversations/[id]/passagens — what the AI left for the next agent. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

/**
 * Row limit. A conversation with dozens of handoffs is pathological (each is
 * an entire back-and-forth episode), but "pathological" does not mean "impossible":
 */
const HANDOFF_LIMIT = 20;

/** The columns read by the UI. A single literal — supabase-js infers the row type from the string's TYPE. */
const COLUMNS =
  "id, origem, motivo_codigo, title, body, notes, content, tentativas, cliente_avisado, aviso_motivo_codigo, caso_id, criado_em, reconhecido_em, reconhecido_por";

interface RouteParameters {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParameters): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "passagens_de_atendimento" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;

  const supabase = await createClient();

  // Confirm existence FIRST: without this, a conversation from another
  // organization would return `[]` with 200, which reads as "this conversation had no handoff …
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const { data, error } = await supabase
    .from("passagens_de_atendimento")
    .select(COLUMNS)
    .eq("conversation_id", id)
    .eq("organization_id", org.orgId)
    .order("criado_em", { ascending: true })
    .limit(HANDOFF_LIMIT);

  if (error) {
    logger.error("[passagens] leitura falhou", {
      conversation_id: id,
      organization_id: org.orgId,
      error: error.message,
      requestId,
    });
    return fail("internal_error", t("Couldn't load the handoff's context."), 500, {
      requestId,
    });
  }

  const rows = data ?? [];
  const names = await nomesDosAtendentes(org.orgId, rows.map((row) => row.reconhecido_por));

  return ok(
    // `reconhecido_por` remains in the row even without a name: the ID is the
    // SOURCE OF TRUTH; the name is a courtesy.
    rows.map((row) => ({ ...row, reconhecido_por_nome: names.get(row.reconhecido_por ?? "") ?? null })),
    { requestId },
  );
}
