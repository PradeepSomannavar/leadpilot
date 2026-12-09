import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { resolveAuthDual, tokenWriteLimit } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import {
  IMPORT_MAX_BYTES,
  isCsvFilename,
  isXlsxFilename,
  parseImportFile,
} from "@/lib/spreadsheet/ler-arquivo";
import { ProspectingError } from "@/lib/prospecting/provider";
import { spreadsheetImportFieldsSchema } from "@/lib/prospecting/schema";
import type { ImportPreview } from "@/lib/prospecting/importacao-previa";
import { readProspectingSpreadsheet, SPREADSHEET_MAX_ROWS } from "@/lib/prospecting/planilha";
import { importSpreadsheet, spreadsheetPreview } from "@/lib/prospecting/store";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
/** Number of rejected rows returned in the response; the total is separate. */
const MAX_REJECTIONS_IN_RESPONSE = 100;

/**
 * POST /api/v1/prospecting/importar — creates a draft campaign from an operator's
 * spreadsheet (.csv or .xlsx). Uses multipart, so it is outside the JSON union for `/api/v1/prospecting`.
 */
export async function POST(req: NextRequest) {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const auth = await resolveAuthDual(req, {
    requestId,
    resource: "prospecting",
    role: "admin",
    scope: "mcp:write",
  });
  if (!auth.ok) return auth.response;
  // The repository guard (`rotas-bearer-aplicam-teto-de-escrita`) requires a limit
  // on every route using `resolveAuthDual`. Tokens are rejected below, but apply
  // the limit first, as in the sibling routes.
  const limitResponse = await tokenWriteLimit(auth, "prospecting", requestId);
  if (limitResponse) return limitResponse;
  if (auth.via === "token")
    return fail("forbidden", "Importing a spreadsheet requires the screen.", 403, { requestId, headers });
  const org = auth.organizationId;

  // The extra allowance covers the multipart envelope and text fields in addition to the file.
  const limitedBody = await readSizeLimitedBody(req, IMPORT_MAX_BYTES + 64 * 1024, {
    requestId,
    headers,
    acimaDoTeto: "File too large (2 MB maximum).",
  });
  if (!limitedBody.ok) return limitedBody.response;
  let form: FormData;
  try {
    form = await limitedBody.corpo.formData();
  } catch {
    return fail("validation_failed", "Submit the form with the spreadsheet file.", 422, {
      requestId,
      headers,
    });
  }
  const file = form.get("file");
  if (!(file instanceof File))
    return fail("validation_failed", "Send the file in the 'file' field.", 422, {
      requestId,
      headers,
    });
  if (!isCsvFilename(file.name) && !isXlsxFilename(file.name))
    return fail("validation_failed", "Unsupported format — upload a .csv or .xlsx.", 422, {
      requestId,
      headers,
    });
  // Check the file size without the multipart-envelope allowance.
  if (file.size > IMPORT_MAX_BYTES)
    return fail("validation_failed", "File too large (2 MB maximum).", 422, {
      requestId,
      headers,
    });

  const textFields: Record<string, FormDataEntryValue> = {};
  for (const [key, value] of form.entries()) if (key !== "file") textFields[key] = value;
  const fields = spreadsheetImportFieldsSchema.safeParse(textFields);
  if (!fields.success)
    return fail(
      "validation_failed",
      "Check the fields: campaign name, audience or segment and where the list came from.",
      422,
      { requestId, headers },
    );

  const parsedFile = await parseImportFile(await file.arrayBuffer(), file.name, {
    maxLinhas: SPREADSHEET_MAX_ROWS,
  });
  if (!parsedFile.ok) return fail("validation_failed", parsedFile.error, 422, { requestId, headers });
  const spreadsheet = readProspectingSpreadsheet(parsedFile.sheet);
  if ("erro" in spreadsheet)
    return fail("validation_failed", spreadsheet.erro, 422, { requestId, headers });
  // CLASSIFICATION HAPPENS BEFORE ANY WRITES, both here and again inside the
  // import lock.
  const pool = getRequestPool();
  const { request_id, previa: previewOnly, ...remainingFields } = fields.data;
  let previa: ImportPreview;
  try {
    previa = await spreadsheetPreview(pool, org, spreadsheet);
  } catch {
    return fail(
      "prospecting_unavailable",
      "Couldn't check the spreadsheet right now. Try again.",
      500,
      { requestId, headers },
    );
  }
  const rejectedRows = previa.fora.slice(0, MAX_REJECTIONS_IN_RESPONSE);

  // Preview does NOT create a campaign, audit, or write; the operator is reviewing the file.
  if (previewOnly)
    return ok(
      {
        previa: true as const,
        entram: previa.entram.length,
        recusadas: rejectedRows,
        total_recusadas: previa.fora.length,
        total_linhas: previa.total_linhas,
        resumo: previa.resumo,
        colunas_ignoradas: spreadsheet.colunasIgnoradas,
      },
      { requestId, headers },
    );

  if (previa.entram.length === 0)
    return fail(
      "validation_failed",
      "No row of the spreadsheet can go in: check the reasons for each rejected row.",
      422,
      {
        requestId,
        headers,
        details: {
          recusadas: rejectedRows,
          total_recusadas: previa.fora.length,
          resumo: previa.resumo,
        },
      },
    );

  try {
    const result = await importSpreadsheet(
      pool,
      org,
      request_id,
      {
        ...remainingFields,
        arquivo_bytes: file.size,
        linhas: parsedFile.sheet.rows.length,
      },
      spreadsheet,
    );
    if (!result.repetida) {
      await audit({
        action: "prospecting.changed",
        organizationId: org,
        actorUserId: auth.actor.type === "user" ? auth.actor.id : null,
        resourceType: "prospecting",
        resourceId: result.campaign.id,
        // Counts only: no filename (it may contain a person's name) or row-level data.
        metadata: {
          operation: "importar_planilha",
          arquivo_bytes: file.size,
          linhas: parsedFile.sheet.rows.length,
          inseridos: result.inseridos,
          ja_na_base: result.ja_na_base,
          recusadas: result.fora.length,
          motivos: result.resumo,
          classes_puras: result.classesPuras,
        },
        requestId,
      });
    }
    return ok(
      {
        campaign_id: result.campaign.id,
        inseridos: result.inseridos,
        ja_na_base: result.ja_na_base,
        recusadas: result.fora.slice(0, MAX_REJECTIONS_IN_RESPONSE),
        total_recusadas: result.fora.length,
        total_linhas: result.total_linhas,
        resumo: result.resumo,
        colunas_ignoradas: spreadsheet.colunasIgnoradas,
        repetida: result.repetida,
      },
      { requestId, headers },
    );
  } catch (error) {
    return fail(
      "prospecting_unavailable",
      error instanceof ProspectingError
        ? error.message
        : "We couldn't import the spreadsheet. Try again.",
      error instanceof ProspectingError ? error.status : 500,
      { requestId, headers },
    );
  }
}
