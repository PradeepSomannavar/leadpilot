import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { fail, ok } from "@/lib/api/wrappers";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  IMPORT_MAX_BYTES,
  isCsvFilename,
  isXlsxFilename,
  parseImportFile,
} from "@/lib/planilha/ler-arquivo";
import { chaveDoArquivo } from "@/lib/tabela-de-valores/importacao";
import { lerPlanilhaDaTabelaDeValores } from "@/lib/tabela-de-valores/planilha";
import {
  arquivoJaImportado,
  buscarTabelaDeValores,
  importarTabelaDeValores,
  previaDaPlanilha,
} from "@/lib/tabela-de-valores/store";
import { TABELA_MAX_LINHAS } from "@/lib/tabela-de-valores/tipos";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
/** How many rejected rows to return; the total is reported separately. */
const MAX_REJECTED_IN_RESPONSE = 100;

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/v1/tabelas-de-valores/{id}/importar — the price table spreadsheet. */
export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "tabela_de_valores",
    role: "admin",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const cap = await tetoDeEscritaDoToken(authz, "tabela_de_valores", requestId);
  if (cap) return cap;
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  if (authz.via === "token")
    return fail("forbidden", t("Importing a spreadsheet requires the screen."), 403, { requestId, headers });

  const { id: tableId } = await ctx.params;
  const org = authz.organizationId;
  const pool = getRequestPool();
  const table = await buscarTabelaDeValores(pool, org, tableId);
  if (!table) return fail("not_found", t("Price table not found."), 404, { requestId, headers });

  const body = await lerCorpoComTeto(req, IMPORT_MAX_BYTES + 64 * 1024, {
    requestId,
    headers,
    acimaDoTeto: t("File too large (2 MB maximum)."),
  });
  if (!body.ok) return body.response;

  let form: FormData;
  try {
    form = await body.corpo.formData();
  } catch {
    return fail("validation_failed", t("Submit the form with the spreadsheet file."), 422, {
      requestId,
      headers,
    });
  }

  const uploadedFile = form.get("file");
  if (!(uploadedFile instanceof File))
    return fail("validation_failed", t("Send the file in the 'file' field."), 422, {
      requestId,
      headers,
    });
  if (!isCsvFilename(uploadedFile.name) && !isXlsxFilename(uploadedFile.name))
    return fail("validation_failed", t("Unsupported format — upload a .csv or .xlsx."), 422, {
      requestId,
      headers,
    });
  if (uploadedFile.size > IMPORT_MAX_BYTES)
    return fail("validation_failed", t("File too large (2 MB maximum)."), 422, {
      requestId,
      headers,
    });

  const buffer = await uploadedFile.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const readValue = await parseImportFile(buffer, uploadedFile.name, { maxLinhas: TABELA_MAX_LINHAS });
  if (!readValue.ok) return fail("validation_failed", t(readValue.error), 422, { requestId, headers });
  const readResult = lerPlanilhaDaTabelaDeValores(readValue.sheet);
  if ("erro" in readResult) return fail("validation_failed", t(readResult.erro), 422, { requestId, headers });

  const key = chaveDoArquivo(bytes);
  // CLASSIFY BEFORE ANY WRITE; preview and
  // confirmation use the same classification.
  const preview = await previaDaPlanilha(pool, org, tableId, readResult, key);
  const rejected = preview.fora.slice(0, MAX_REJECTED_IN_RESPONSE);
  const previewOnly = form.get("somente_previa") === "true";

  if (previewOnly)
    return ok(
      {
        previa: true as const,
        chave_do_arquivo: key,
        entram: preview.entram.map(({ linha: row, item }) => ({
          linha: row,
          codigo: item.codigo,
          descricao: item.descricao,
          valor_us_partida_cents: item.valor_us_partida_cents,
          valor_us_limite_cents: item.valor_us_limite_cents,
          valor_brl_partida_cents: item.valor_brl_partida_cents,
          valor_brl_limite_cents: item.valor_brl_limite_cents,
          unidade: item.unidade,
        })),
        total_entram: preview.entram.length,
        recusadas: rejected,
        total_recusadas: preview.fora.length,
        total_linhas: preview.total_linhas,
        resumo: preview.resumo,
        colunas_ignoradas: readResult.colunasIgnoradas,
      },
      { requestId, headers },
    );

  // Same spreadsheet again: no rows are added (they all exist already), but the
  // correct outcome is `repetida:
  if (preview.entram.length === 0 && !(await arquivoJaImportado(pool, org, tableId, key)))
    return fail(
      "validation_failed",
      t("No row of the spreadsheet can be imported: check the reason for each rejected row."),
      422,
      {
        requestId,
        headers,
        details: {
          recusadas: rejected,
          total_recusadas: preview.fora.length,
          resumo: preview.resumo,
        },
      },
    );

  try {
    const result = await importarTabelaDeValores(
      pool,
      org,
      tableId,
      {
        chave_do_arquivo: key,
        nome_do_arquivo: uploadedFile.name,
        previa: preview,
        linhas_lidas: preview.total_linhas,
      },
      authz.actor.type === "user" ? authz.actor.id : null,
    );
    if (!result.repetida) {
      await audit({
        action: "tabela_de_valores.importada",
        organizationId: org,
        actorUserId: authz.actor.type === "user" ? authz.actor.id : null,
        resourceType: "tabela_de_valores",
        resourceId: tableId,
        // Counts only: no filename (it could contain a person's name) and no
        // row prices. Enough to verify what was imported later.
        metadata: {
          operation: "importar_planilha",
          chave_do_arquivo: key,
          arquivo_bytes: uploadedFile.size,
          linhas_lidas: preview.total_linhas,
          inseridos: result.inseridos,
          ja_existe: result.ja_existe,
          recusadas: preview.fora.length,
          motivos: result.resumo,
        },
        requestId,
      });
    }
    return ok(
      {
        tabela_id: tableId,
        inseridos: result.inseridos,
        ja_existe: result.ja_existe,
        repetida: result.repetida,
        recusadas: result.fora.slice(0, MAX_REJECTED_IN_RESPONSE),
        total_recusadas: result.fora.length,
        total_linhas: result.total_linhas,
        resumo: result.resumo,
        colunas_ignoradas: readResult.colunasIgnoradas,
      },
      { requestId, headers },
    );
  } catch (viewError) {
    logger.error("[tabela-de-valores] importação falhou", {
      organizationId: org,
      tabelaId: tableId,
      requestId,
      erro: viewError instanceof Error ? viewError.message : String(viewError),
    });
    return fail(
      "internal_error",
      t("We couldn't import the spreadsheet. Try again."),
      500,
      { requestId, headers },
    );
  }
}
