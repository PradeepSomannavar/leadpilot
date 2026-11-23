/**
 * GET /api/v1/prospecting/:id/exportar — returns the CAMPAIGN LIST to the
 * operator as CSV (issue #4360).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { comIdDaRequisicao, fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { idiomaDaOrganizacao } from "@/lib/prospecting/idioma";
import {
  LISTAS,
  csvDaLista,
  entraNaLista,
  nomeDoArquivoDaLista,
  resumoDaLista,
  type QualLista,
} from "@/lib/prospecting/exportar";
import { TETO_DA_LEITURA, lerListaDaCampanha } from "@/lib/prospecting/exportar-leitura";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "no-store" };

type RouteCtx = { params: Promise<{ id: string }> };

/** Rejection by list: each message explains what the requested file contains. */
const NO_COMPANIES: Record<QualLista, string> = {
  nao_abordadas:
    "No company in this campaign can be approached yet — there's no list to download. Those who already received a message are left out of the file.",
  todas:
    "No company in this campaign can go in the file: those who asked to stop, personal contacts and those whose data was deleted are left out.",
};

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  // Use the SAME access path as the rest of prospecting (admin session or read token):
  const auth = await resolveAuthDual(req, {
    requestId,
    resource: "prospecting",
    role: "admin",
    scope: "mcp:read",
  });
  if (!auth.ok) return auth.response;

  // TOKEN LIMIT (#1999). Export is read-only and the limit is called "write",
  // but it counts calls made with Bearer; the guard applies before the query.
  const limitResponse = await tetoDeEscritaDoToken(auth, "prospecting", requestId);
  if (limitResponse) return limitResponse;

  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "Invalid campaign.", 400, { requestId, headers });

  const requestedList = req.nextUrl.searchParams.get("quem") ?? "nao_abordadas";
  if (!(LISTAS as readonly string[]).includes(requestedList))
    return fail("validation_failed", "Invalid list: use 'nao_abordadas' or 'todas'.", 422, {
      requestId,
      headers,
    });
  const actor = requestedList as QualLista;
  const summaryOnly = req.nextUrl.searchParams.get("resumo") === "1";

  const org = auth.organizationId;
  const db = getRequestPool();

  // Get the organization from AUTHENTICATION, never the URL: a campaign from
  // another account is "not found", not 403 (which would reveal that it exists).
  const campaign = (
    await db.query<{ id: string; name: string }>(
      "select id,name from prospecting_campaigns where organization_id=$1 and id=$2",
      [org, id],
    )
  ).rows[0];
  if (!campaign)
    return fail("not_found", "Campaign not found.", 404, { requestId, headers });

  // Read the rows and their CRM contacts (by link and phone), filtering the
  // organization at each step: this pool bypasses RLS.
  const candidates = await lerListaDaCampanha(db, org, campaign.id, TETO_DA_LEITURA);
  const summary = resumoDaLista(candidates);
  const truncated = summary.total >= TETO_DA_LEITURA;

  if (summaryOnly) return ok({ ...summary, truncada: truncated }, { requestId, headers });

  const exportedRows = candidates.filter((c) => entraNaLista(c, actor));
  if (exportedRows.length === 0)
    // A header-only file explains nothing to the person opening the spreadsheet;
    // the UI also does not offer an empty list.
    return fail("validation_failed", NO_COMPANIES[actor], 422, { requestId, headers });

  await audit({
    action: "prospecting.exported",
    organizationId: org,
    actorUserId: auth.actor.type === "user" ? auth.actor.id : null,
    actorApiTokenId: auth.apiTokenId ?? null,
    resourceType: "prospecting",
    resourceId: campaign.id,
    requestId,
    metadata: {
      campaign_id: campaign.id,
      quem: actor,
      total: summary.total,
      nao_abordadas: summary.nao_abordadas,
      todas: summary.todas,
      fora_da_lista: summary.fora_da_lista,
    },
  });

  // Render status in the ORGANIZATION'S language, matching outbound prospecting
  // (`lib/prospecting/idioma.ts`).
  const idioma: Idioma = actor === "todas" ? await idiomaDaOrganizacao(db, org) : "en";
  const csv = csvDaLista(exportedRows, {
    comSituacao: actor === "todas",
    rotuloDaSituacao: (s) => traduzir(s, idioma),
  });

  return comIdDaRequisicao(
    new Response(csv, {
      status: 200,
      headers: {
        // `;` + BOM + CRLF: Portuguese Excel opens this in columns, and the
        // spreadsheet importer reads it back (same format as "Download template").
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nomeDoArquivoDaLista(campaign.name, new Date(), actor)}"`,
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
        ...(truncated ? { "X-Lista-Truncada": "true" } : {}),
      },
    }),
    requestId,
  );
}
