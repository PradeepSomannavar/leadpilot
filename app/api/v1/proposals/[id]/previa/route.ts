// app/api/v1/proposals/[id]/previa/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { sePropostasDesligadas } from "@/lib/propostas/porta";
import { montarPdfDaProposta, type PropostaParaPdf } from "@/lib/propostas/pdf-da-proposta";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** "SEE WHAT THE CUSTOMER RECEIVES" — the PDF that would be sent NOW, without sending it. */
export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  // Use the same permission as viewing the proposal (`GET /api/v1/proposals/[id]`).
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;
  const admin = createAdminClient();

  // `organization_id` comes from the cookie (trusted source), never the path.
  // A proposal from another organization gets the same "not found" response as a missing one.
  const { data } = await admin
    .from("crm_proposals")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return fail("not_found", t("Proposal not found."), 404, { requestId });

  // `numero`/`ano` are NOT generated here: the caller decides what goes in the
  // header. Sending passes the number it just allocated.
  const proposal = data as PropostaParaPdf & { numero: number | null; ano: number | null };
  const numero = proposal.numero ?? null;
  const year = proposal.ano ?? null;
  const result = await montarPdfDaProposta(admin, authz.org.orgId, proposal, {
    numero,
    ano: year,
    t,
    // A draft has no number yet: the preview says there is none where it would
    // appear, rather than showing `0000/0000` and looking ready to send.
    previa: numero === null,
    // The preview lets users see the proposal WHILE completing it.
    permitirPendencias: true,
  });
  // Without a confirmed template, use the SAME rejection as sending (C1).
  // The preview must not fall back to the legacy PDF, the defect C1 addresses.
  if (!result.ok) return fail("validation_failed", result.motivo, 422, { requestId });

  return comIdDaRequisicao(new Response(new Uint8Array(result.buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline; filename=previa-proposta.pdf",
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
    },
  }), requestId);
}
