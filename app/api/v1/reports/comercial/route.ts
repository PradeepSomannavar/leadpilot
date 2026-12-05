/**
 * GET /api/v1/reports/comercial — the two WON DEAL rankings shown on the
 * Revenue screen (#4280, PR #4295 by @webtecnica).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import {
  JANELA_MAXIMA_DIAS,
  janelaDoRelatorio,
  periodoPadrao,
  periodoPassaDoTeto,
} from "@/lib/relatorios/janela";
import {
  montarRelatorioComercial,
  type ContatoDoRelatorio,
  type NegocioBruto,
  type RespostaDoRelatorioComercial,
} from "@/lib/relatorios/comercial";
import { lerPaginado } from "@/lib/supabase/pagina";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Fallback currency when the organization has not declared one. */
const MOEDA_PADRAO = "BRL";

/** The contact name is included in the SAME query (embedded through the FK). */
const DEALS_SELECT =
  "id, status, value_cents, currency, contact_id, tags, closed_at, contacts!crm_leads_contact_id_fkey(id, display_name, name, phone_number)";

/**
 * Shape returned for the embedded contact resource. PostgREST types the
 * "many" side as a list even when `contact_id` is unique.
 */
interface DealWithContact extends NegocioBruto {
  contacts: ContatoDoRelatorio | ContatoDoRelatorio[] | null;
}

const querySchema = z.object({
  // `iso.date` validates the CALENDAR, not just the format: `2026-99-99` passed
  // the regex and became NaN days, bypassing the 366-day limit.
  de: z.iso.date({ message: "Invalid start date." }).optional(),
  ate: z.iso.date({ message: "Invalid end date." }).optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Minimum role `viewer`: this is read-only, and RLS restricts results by user.
  const authz = await requireRole("viewer", {
    requestId,
    resource: "reports",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  const { org } = authz;
  const t = (text: string) => translate(text, authz.user.idioma);

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    de: url.searchParams.get("de") ?? undefined,
    ate: url.searchParams.get("ate") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: t(i.message),
      })),
      requestId,
    });
  }

  // Use the ORGANIZATION time zone: two people from the same company must see
  // the same month, based on the company's local calendar.
  const tz = org.timezone ?? "UTC";
  const defaultWithoutParameter = !parsed.data.de && !parsed.data.ate;
  const padrao = periodoPadrao(new Date(), tz);
  const fromText = parsed.data.de ?? padrao.de;
  const untilText = parsed.data.ate ?? padrao.ate;

  if (fromText > untilText) {
    // An inverted range would return zero for everything, which reads as
    // "we sold nothing" — the most convincing wrong answer this report could give.
    return fail("validation_failed", t("The start date is after the end date."), 422, { requestId });
  }

  if (periodoPassaDoTeto(fromText, untilText)) {
    // Keep the number out of the sentence (the `t()` template is untranslated):
    // put the limit in `details`, which is data, and keep the message translatable.
    return fail("validation_failed", t("The period is longer than this report covers."), 422, {
      details: { maximo_dias: JANELA_MAXIMA_DIAS },
      requestId,
    });
  }

  const window = janelaDoRelatorio(fromText, untilText, tz);
  const supabase = await createClient();

  // ─── QUERY 1: wins in the date range (with embedded contact) ──────────────
  const leitura = await lerPaginado<DealWithContact>(async (start, end, includeCount) => {
    const { data, error, count } = await supabase
      .from("crm_leads")
      .select(DEALS_SELECT, includeCount ? { count: "exact" } : undefined)
      .eq("organization_id", org.orgId)
      .eq("status", "won")
      .gte("closed_at", window.from)
      .lt("closed_at", window.to)
      .order("closed_at", { ascending: false })
      .order("id", { ascending: true })
      .range(start, end);
    return {
      data: (data ?? []) as unknown as DealWithContact[],
      error,
      count: count ?? null,
    };
  });
  if (leitura.erro) {
    // Propagate the error: swallowing it would turn a read failure into "no sales".
    return fail("internal_error", leitura.erro, 500, { requestId });
  }

  // ─── QUERY 2: wins without a date (the declared missing-data count) ───────
  const withoutDate = await supabase
    .from("crm_leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.orgId)
    .eq("status", "won")
    .is("closed_at", null);
  if (withoutDate.error) return fail("internal_error", withoutDate.error.message, 500, { requestId });

  const deals = leitura.linhas;
  const contacts: Record<string, ContatoDoRelatorio | null> = {};
  for (const deal of deals) {
    if (!deal.contact_id) continue;
    const embutido = deal.contacts;
    contacts[deal.contact_id] = Array.isArray(embutido) ? (embutido[0] ?? null) : (embutido ?? null);
  }

  const report = montarRelatorioComercial({
    negocios: deals,
    moedaDaOrganizacao: org.currency?.trim() || MOEDA_PADRAO,
    janela: window,
    padrao: defaultWithoutParameter,
    semDataDeGanho: withoutDate.count ?? 0,
    truncado: leitura.truncado,
  });

  const body: RespostaDoRelatorioComercial = { ...report, contatos: contacts };
  return ok(body, { requestId });
}
