/**
 * GET /api/v1/admin/tenants/export — the installation inventory as CSV
 * (issue #2777).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import type { AdminTenantRow } from "@/hooks/useAdminTenants";
import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { falhaDaEscritaDePlatformAdmin, requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { normalizarIdioma, parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

import { querySchema, listarTenants } from "../_lista";
import { csvDosTenants, nomeDoArquivo } from "./_csv";

export const dynamic = "force-dynamic";

/** Maximum `querySchema` page size — the same limit accepted by the listing. */
const PAGE_SIZE = 100;
/** Same limit as the audit export: fits in the CRM server process memory. */
const EXPORT_LIMIT = 10_000;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  let adminCtx: Awaited<ReturnType<typeof requirePlatformAdmin>>;
  try {
    adminCtx = await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  // Exporter's language: preference saved in the profile, with `Accept-Language`
  // as a hint — the same resolution as `idiomaDoVisitante`, without `next/headers` …
  const preferredLocale = adminCtx.user.user_metadata?.locale;
  const idioma = normalizarIdioma(
    typeof preferredLocale === "string" ? preferredLocale : parseAcceptLanguage(req.headers.get("accept-language")),
  );
  const t = (searchText: string) => traduzir(searchText, idioma);

  // Return 422 for an unknown format, as the contacts export does. Silently
  // accepting an invalid request is a poor way for integrators to discover a URL change.
  const formato = (req.nextUrl.searchParams.get("formato") ?? "csv").toLowerCase();
  if (formato !== "csv") {
    return fail("validation_failed", t("Unsupported format: use ?formato=csv."), 422, {
      requestId,
    });
  }

  // Same validation as the listing: `q`, `status`, `cursor`, and `limit` use
  // the SAME limits.
  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!parsed.success) {
    return fail("validation_error", "Invalid query params", 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const { q, status } = parsed.data;
  const admin = createAdminClient();

  const rows: AdminTenantRow[] = [];
  let cursor: string | undefined;
  let truncado = false;

  for (;;) {
    const pageNumber = await listarTenants(admin, {
      q,
      status,
      cursor,
      limit: PAGE_SIZE,
    });
    if (pageNumber.error) {
      return fail("internal_error", "Query failed", 500, {
        requestId,
        details: pageNumber.error.message,
      });
    }
    if (pageNumber.page.length === 0) break;

    rows.push(...pageNumber.page);
    if (rows.length >= EXPORT_LIMIT) {
      // `> LIMIT` because the last page can cross the limit (for a list of
      // 10,003 items, the page returns the final 103 up to the cutoff):
      truncado = rows.length > EXPORT_LIMIT || pageNumber.has_more;
      break;
    }
    if (!pageNumber.has_more || !pageNumber.nextCursor) break;
    cursor = pageNumber.nextCursor;
  }

  const exportedCount = rows.slice(0, EXPORT_LIMIT);
  const body = csvDosTenants(exportedCount);

  void audit({
    action: "platform.tenants_exported",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    requestId,
    metadata: {
      formato: "csv",
      total: exportedCount.length,
      truncado,
      // Record the FILTER, never its TEXT — the same rule as the contacts export.
      filtros: { status: status ?? null, has_q: !!q },
    },
  });

  return comIdDaRequisicao(new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nomeDoArquivo()}"`,
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
      ...(truncado ? { "X-Export-Truncado": "true" } : {}),
    },
  }), requestId);
}
