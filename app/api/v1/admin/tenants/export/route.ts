/**
 * GET /api/v1/admin/tenants/export — o inventário das instalações em CSV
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

/** A página máxima do `querySchema` — é o que a listagem já aceita de teto. */
const TAMANHO_DA_PAGINA = 100;
/** Mesmo teto do export de auditoria: cabe na memória do processo que serve o CRM. */
const TETO_DO_EXPORT = 10_000;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  let adminCtx: Awaited<ReturnType<typeof requirePlatformAdmin>>;
  try {
    adminCtx = await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  // O idioma de quem exporta: preferência salva no perfil, e o `Accept-Language`
  // como sinal — a mesma cadeia de `idiomaDoVisitante`, sem o `next/headers` …
  const preferido = adminCtx.user.user_metadata?.locale;
  const idioma = normalizarIdioma(
    typeof preferido === "string" ? preferido : parseAcceptLanguage(req.headers.get("accept-language")),
  );
  const t = (texto: string) => traduzir(texto, idioma);

  // 422 em formato desconhecido, como o export de contatos: silenciar o pedido
  // errado aqui é como quem integra descobre que a URL mudou.
  const formato = (req.nextUrl.searchParams.get("formato") ?? "csv").toLowerCase();
  if (formato !== "csv") {
    return fail("validation_failed", t("Unsupported format: use ?formato=csv."), 422, {
      requestId,
    });
  }

  // Mesma validação da listagem: `q`, `status`, `cursor` e `limit` com os
  // MESMOS limites.
  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!parsed.success) {
    return fail("validation_error", "Invalid query params", 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const { q, status } = parsed.data;
  const admin = createAdminClient();

  const linhas: AdminTenantRow[] = [];
  let cursor: string | undefined;
  let truncado = false;

  for (;;) {
    const pagina = await listarTenants(admin, {
      q,
      status,
      cursor,
      limit: TAMANHO_DA_PAGINA,
    });
    if (pagina.error) {
      return fail("internal_error", "Query failed", 500, {
        requestId,
        details: pagina.error.message,
      });
    }
    if (pagina.page.length === 0) break;

    linhas.push(...pagina.page);
    if (linhas.length >= TETO_DO_EXPORT) {
      // `> TETO` porque a última página pode passar do teto (a lista tem 10.003
      // e a página devolve as 103 finais até o corte):
      truncado = linhas.length > TETO_DO_EXPORT || pagina.has_more;
      break;
    }
    if (!pagina.has_more || !pagina.nextCursor) break;
    cursor = pagina.nextCursor;
  }

  const exportadas = linhas.slice(0, TETO_DO_EXPORT);
  const corpo = csvDosTenants(exportadas);

  void audit({
    action: "platform.tenants_exported",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    requestId,
    metadata: {
      formato: "csv",
      total: exportadas.length,
      truncado,
      // O FILTRO, nunca o TEXTO do filtro — a mesma régua do export de contatos.
      filtros: { status: status ?? null, has_q: !!q },
    },
  });

  return comIdDaRequisicao(new Response(corpo, {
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
