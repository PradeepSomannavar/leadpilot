/** GET /api/v1/campaigns/:id/metrics — the campaign pipeline. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { progresso, taxasDaCampanha, type ContagemDaCampanha } from "@/lib/campanhas/metricas";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Maximum rows read per request. Above this, the response declares itself partial. */
const CAP = 20_000;
const PAGE_SIZE = 1000;

type RecipientRow = {
  id: string;
  status: string;
  eligibility_status: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  replied_at: string | null;
  opted_out_at: string | null;
};

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;

  const supabase = await createClient();
  const queryRecipients = () =>
    supabase
      .from("campaign_recipients")
      .select(
        "id, status, eligibility_status, sent_at, delivered_at, read_at, replied_at, opted_out_at",
      )
      .eq("organization_id", authz.org.orgId)
      .eq("campaign_id", id)
      .order("id", { ascending: true });

  const rows: RecipientRow[] = [];
  let cursor: string | null = null;
  let partial = false;
  while (rows.length < CAP) {
    let query = queryRecipients().limit(
      Math.min(PAGE_SIZE, CAP - rows.length),
    );
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query;
    if (error) return fail("internal_error", error.message, 500, { requestId });
    const batch = (data ?? []) as RecipientRow[];
    if (batch.length === 0) break;
    const lastId = batch[batch.length - 1]!.id;
    if (cursor && lastId <= cursor) {
      return fail("internal_error", "campaign_metrics_page_did_not_advance", 500, { requestId });
    }
    rows.push(...batch);
    cursor = lastId;
    if (rows.length === CAP) {
      // Same filter and read order. The probe is not included in the counts:
      // exactly 20,000 is not partial; one more row proves truncation.
      const { data: remaining, error: remainingError } = await queryRecipients()
        .gt("id", cursor)
        .limit(1);
      if (remainingError) return fail("internal_error", remainingError.message, 500, { requestId });
       partial = (remaining ?? []).length > 0;
    }
  }

  if (rows.length === 0) {
    // Zero rows may mean the campaign is not prepared OR belongs to another
    // organization. Both intentionally return the same response:
    const { data: exists } = await supabase
      .from("campaigns")
      .select("id")
      .eq("organization_id", authz.org.orgId)
      .eq("id", id)
      .maybeSingle();
    if (!exists) {
      return fail("campanha_nao_encontrada", t("Campaign not found."), 404, { requestId });
    }
  }

  const c: ContagemDaCampanha = {
    total: rows.length,
    elegiveis: rows.filter((l) => l.eligibility_status === "eligible").length,
    excluidos: rows.filter((l) => l.eligibility_status === "excluded").length,
    pendentes: rows.filter((l) => l.status === "pending").length,
    naFila: rows.filter((l) => l.status === "queued").length,
    enviando: rows.filter((l) => l.status === "sending").length,
    enviados: rows.filter((l) => l.sent_at !== null).length,
    entregues: rows.filter((l) => l.delivered_at !== null).length,
    lidos: rows.filter((l) => l.read_at !== null).length,
    responderam: rows.filter((l) => l.replied_at !== null).length,
    falharam: rows.filter((l) => l.status === "failed").length,
    cancelados: rows.filter((l) => l.status === "cancelled").length,
    optOut: rows.filter((l) => l.opted_out_at !== null).length,
  };

  return ok(
    {
      contagem: c,
      taxas: taxasDaCampanha(c),
      progresso: progresso(c),
      parcial: partial,
    },
    { requestId },
  );
}
