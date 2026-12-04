import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/products/import — builds the catalog from the shop's existing spreadsheet. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { withRequestId, fail, ok } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { chaveDoCodigo, lerPlanilha, type ErroDaLinha } from "@/lib/catalogo/planilha";
import { guardarFotosPorUrl } from "@/lib/catalogo/fotos-por-url";
import { apagarDoBucket } from "@/lib/catalogo/fotos-no-bucket";
import { traduzir } from "@/lib/i18n/dicionario";
import { CSV_MAX_BYTES, CSV_MAX_DATA_ROWS, decodificarCsv } from "@/lib/contacts/csv";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { COLUNAS_DO_PRODUTO } from "@/lib/schemas/produtos";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Batch large enough to process a shop's spreadsheet in 3 database round trips. */
const BATCH_SIZE = 200;

/** PostgREST row limit per response (`max_rows` in `supabase/config.toml`). */
const PAGE_SIZE = 1000;

/**
 * Keep the spreadsheet row number with the product until insert so we can
 * identify WHICH row the database rejected; it is not a table column.
 */
function withoutRowNumber<T extends { linha: number }>({ linha: rowNumber, ...rest }: T): Omit<T, "linha"> {
  return rest;
}

interface ImportSummary {
  total_linhas: number;
  criados: number;
  atualizados: number;
  /** Number of products whose descriptions the spreadsheet updated. */
  descricoes: number;
  erros: ErroDaLinha[];
  colunas_ignoradas: string[];
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Writing sale prices requires the manager role, as in the single-product POST.
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  // Allow 64 KB for the multipart envelope; check the CSV size below.
  const body = await readSizeLimitedBody(req, CSV_MAX_BYTES + 64 * 1024, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
  });
  if (!body.ok) return body.response;

  let file: File;
  try {
    const form = await body.corpo.formData();
    const f = form.get("file");
    if (!(f instanceof File)) throw new Error("no file");
    file = f;
  } catch {
    return fail("validation_failed", t("Send the file in the 'file' field."), 422, { requestId });
  }

  const name = file.name ?? "";
  const validType =
    name.toLowerCase().endsWith(".csv") ||
    file.type === "text/csv" ||
    file.type === "application/vnd.ms-excel";
  if (!validType) {
    return fail(
      "validation_failed",
      t("Unsupported format — send a .csv file. In Excel, use 'Save As' → 'CSV UTF-8'."),
      422,
      { requestId },
    );
  }
  if (file.size > CSV_MAX_BYTES) {
    return fail(
      "validation_failed",
      t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
      413,
      { requestId },
    );
  }

  // Read BYTES, not `arquivo.text()`: pt-BR Excel exports cp1252, but
  // `File.text()` always decodes UTF-8, which used to corrupt names.
  const decodificado = decodificarCsv(await file.arrayBuffer());
  if ("erro" in decodificado) {
    return fail("validation_failed", t(decodificado.erro), 422, { requestId });
  }
  const supabase = await createClient();
  const parsed = lerPlanilha(decodificado.texto, t, {
    capacidade: (await capacidadesDaOrganizacao(supabase, orgId)).includes("capacidade_do_produto"),
  });
  // A FILE error (missing price column) returns 422 with the full message,
  // not a report containing 300 identical errors.
  if ("erro" in parsed) return fail("validation_failed", parsed.erro, 422, { requestId });

  const totalRows = parsed.produtos.length + parsed.erros.length;
  if (totalRows > CSV_MAX_DATA_ROWS) {
    return fail(
      "validation_failed",
      `${t("Maximum of")} ${CSV_MAX_DATA_ROWS} ${t("products per import — split the spreadsheet.")}`,
      422,
      { requestId },
    );
  }
  if (parsed.produtos.length === 0) {
    return ok(
      {
        total_linhas: totalRows,
        criados: 0,
        atualizados: 0,
        descricoes: 0,
        erros: parsed.erros,
        colunas_ignoradas: parsed.colunasIgnoradas,
      } satisfies ImportSummary,
      { requestId },
    );
  }

  // Product codes already registered in the organization serve two purposes.
  /** Stored fields: `id` and `fotos` in addition to the code. */
  const knownProducts: Array<{ id: string; codigo: string; fotos: string[] | null }> = [];
  // Advance by rows RETURNED, not requested, and stop on an empty page so
  // installations with `max_rows` below the page size still read the whole catalog.
  for (;;) {
    const { data, error } = await supabase
      .from("catalog_products")
      .select("id, codigo, fotos")
      .eq("organization_id", orgId)
      .order("codigo")
      .range(knownProducts.length, knownProducts.length + PAGE_SIZE - 1);
    // Without the current catalog, we cannot identify duplicates. Continuing
    // would create the very duplicate this check is meant to prevent.
    if (error) {
      return fail(
        "internal_error",
        t("Couldn't check what's already saved, so nothing was changed. Try again in a moment."),
        500,
        { requestId },
      );
    }
    if (!data || data.length === 0) break;
    knownProducts.push(...(data as Array<{ id: string; codigo: string; fotos: string[] | null }>));
  }
  const registeredProducts = knownProducts.map((r) => r.codigo);
  const previousProducts = new Set(registeredProducts);
  const idByCode = new Map(knownProducts.map((r) => [r.codigo, r.id]));
  const photosByCode = new Map(knownProducts.map((r) => [r.codigo, r.fotos ?? []]));
  const byKey = new Map<string, string[]>();
  for (const codigo of registeredProducts) {
    const key = chaveDoCodigo(codigo);
    byKey.set(key, [...(byKey.get(key) ?? []), codigo]);
  }

  const errors: ErroDaLinha[] = [...parsed.erros];
  const accepted = parsed.produtos.filter((p) => {
    if (previousProducts.has(p.codigo)) return true;
    const differentCase = byKey.get(chaveDoCodigo(p.codigo));
    if (!differentCase) return true;
    errors.push({
      linha: p.linha,
      motivo:
        `"${p.codigo}"` +
        t(": this code is already in the catalog, written ") +
        differentCase.map((c) => `"${c}"`).join(", ") +
        t(". Upper and lower case don't change the code — write it the same way as in the catalog to update the product."),
    });
    return false;
  });
  let saved = 0;
  /** Codes that were ACTUALLY saved; cleanup of old photos depends on them. */
  const savedByCode = new Set<string>();

  // Use the organization's currency, as in manual creation, but only for
  // NEW products.
  const moeda = await moedaDaOrganizacao(supabase, orgId);

  const base = (p: (typeof parsed.produtos)[number]) => ({
    linha: p.linha,
    organization_id: orgId,
    codigo: p.codigo,
    nome: p.nome,
    preco_cents: p.preco_cents,
    custo_cents: p.custo_cents,
    marca: p.marca ?? null,
    categoria: p.categoria ?? null,
    ...(p.capacidade !== undefined ? { capacidade: p.capacidade } : {}),
    controla_estoque: p.controla_estoque,
    quantidade: p.quantidade,
    origem: "planilha",
  });

  /**
   * The bucket path is `<org>/<produto>/<uuid>.<ext>`: without the product ID,
   * there is nowhere to store the file.
   */
  const preparedRows: Array<(typeof parsed.produtos)[number] & { fotos?: string[]; id?: string }> = [];
  for (const p of accepted) {
    if (!p.fotos || p.fotos.length === 0) {
      preparedRows.push(p);
      continue;
    }
    const existingId = idByCode.get(p.codigo);
    const productId = existingId ?? randomUUID();
    const storedPhotos = await guardarFotosPorUrl({ orgId, produtoId: productId, urls: p.fotos, t });
    if (!storedPhotos.ok) {
      errors.push({ linha: p.linha, motivo: storedPhotos.motivo });
      continue;
    }
    preparedRows.push(
      existingId
        ? { ...p, fotos: storedPhotos.caminhos }
        : { ...p, id: productId, fotos: storedPhotos.caminhos },
    );
  }

  const rowsToWrite = preparedRows.map((p) => {
    const existing = previousProducts.has(p.codigo);
    return {
      ...base(p),
      ...(existing ? {} : { moeda }),
      ...(p.id ? { id: p.id } : {}),
      ...(p.fotos ? { fotos: p.fotos } : {}),
    };
  });

  /** Writes rows with the same shape in batches and retries failed batches row by row. */
  async function writeInBatches(
    items: typeof rowsToWrite,
    modo: "upsert" | "insert",
  ): Promise<void> {
    const send = (rows: Array<Record<string, unknown>>) =>
      modo === "insert"
        ? supabase.from("catalog_products").insert(rows)
        : supabase.from("catalog_products").upsert(rows, { onConflict: "organization_id,codigo" });

    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const batch = items.slice(i, i + BATCH_SIZE);
      const { error } = await send(batch.map(withoutRowNumber));

      if (!error) {
        saved += batch.length;
        for (const row of batch) savedByCode.add(row.codigo);
        continue;
      }

      // The batch is all-or-nothing. One bad row must not block the other 199.
      // The report must identify WHICH row failed, so retry the batch row by row.
      for (const product of batch) {
        const { error: individual } = await send([withoutRowNumber(product)]);
        if (individual) {
          errors.push({ linha: product.linha, motivo: `"${product.nome}": ${individual.message}` });
          continue;
        }
        saved += 1;
        savedByCode.add(product.codigo);
      }
    }
  }

  /**
   * The `novo+foto` group is NOT upserted: its `id` is used in the photo
   * folder, and an upsert would write that key in `DO UPDATE` too.
   */
  const groups = new Map<string, typeof rowsToWrite>();
  for (const row of rowsToWrite) {
    const key = `${previousProducts.has(row.codigo) ? "existente" : "novo"}${"fotos" in row ? "+foto" : ""}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const [key, rows] of groups) {
    await writeInBatches(rows, key === "novo+foto" ? "insert" : "upsert");
  }

  // Remove photos replaced by the spreadsheet from the bucket, as the UI's
  // PUT does. Only clean up products that were ACTUALLY saved:
  for (const p of preparedRows) {
    if (!p.fotos || !savedByCode.has(p.codigo)) continue;
    const id = p.id ?? idByCode.get(p.codigo);
    if (!id) continue;
    const oldPhotos = (photosByCode.get(p.codigo) ?? []).filter((c) => !p.fotos!.includes(c));
    await apagarDoBucket(orgId, id, oldPhotos, requestId);
  }

  // Write descriptions SEPARATELY and only for cells with text (see the top
  // of the file). Including them in the upsert could erase them on reimport.
  let descriptions = 0;
  for (const p of preparedRows) {
    if (!p.descricao || !savedByCode.has(p.codigo)) continue;
    const { error } = await supabase
      .from("catalog_products")
      .update({ descricao: p.descricao })
      .eq("organization_id", orgId)
      .eq("codigo", p.codigo);
    if (error) errors.push({ linha: p.linha, motivo: `"${p.nome}": ${error.message}` });
    else descriptions += 1;
  }

  const existingCount = rowsToWrite.filter((p) => previousProducts.has(p.codigo));
  // Rejected rows count neither as updates nor against newly created products.
  // The same set already governs descriptions and photo replacement.
  const updatedCount = existingCount.filter((p) => savedByCode.has(p.codigo)).length;
  const createdCount = Math.max(0, saved - updatedCount);

  await audit({
    organizationId: orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.imported",
    resourceType: "catalog_products",
    resourceId: null,
    requestId,
    metadata: {
      actor_type: "user",
      total_linhas: totalRows,
      criados: createdCount,
      atualizados: updatedCount,
      descricoes: descriptions,
      erros: errors.length,
    },
  });

  return ok(
    {
      total_linhas: totalRows,
      criados: createdCount,
      atualizados: updatedCount,
      descricoes: descriptions,
      erros: errors,
      colunas_ignoradas: parsed.colunasIgnoradas,
    } satisfies ImportSummary,
    { requestId },
  );
}

/** GET returns the spreadsheet template so users do not have to guess the columns. */
export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;

  const template = [
    "codigo,nome,marca,categoria,preco,custo,estoque,descricao,foto",
    'IP15-128,iPhone 15 128GB,Apple,Celular,5499.00,4100.00,3,"Tela de 6,1 polegadas, 128 GB",',
    "PERF-212,212 VIP Men 100ml,Carolina Herrera,Perfume,449.90,280.00,7,,",
  ].join("\n");

  return withRequestId(new Response(`﻿${template}\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="modelo-catalogo.csv"',
      "x-request-id": requestId,
    },
  }), requestId);
}
