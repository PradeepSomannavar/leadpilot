import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/products/feed — the reseller publishes inventory and the catalog follows. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  FORMATOS_DO_FEED,
  type FormatoDoFeed,
  lerFeed,
  planejarRodada,
  type ProdutoDoCatalogo,
  type PlanoDaRodada,
  resumoDoPlano,
} from "@/lib/catalogo/feed";
import { aplicarPlano, type BancoDoFeed, type CamposDoUpdate, type LinhaDoProduto } from "@/lib/catalogo/feed-aplicacao";
import { buscarFeedDaUrl } from "@/lib/catalogo/feed-remoto";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { REF_DO_AVISO } from "@/lib/catalogo/fonte-do-feed";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** Item limit for ONE sync run, documented in the PR and enforced by the schema. */
export const MAXIMO_DE_ITENS = 5_000;

/**
 * Product field → feed item key. Listed explicitly rather than derived from
 * `CAMPOS_DO_FEED` because the schema is the input boundary:
 */
const mappingSchema = z
  .object({
    id_externo: z.string().trim().min(1).max(80),
    nome: z.string().trim().min(1).max(80),
    preco: z.string().trim().min(1).max(80),
    descricao: z.string().trim().min(1).max(80),
    fotos: z.string().trim().min(1).max(80),
    quantidade: z.string().trim().min(1).max(80),
  })
  .partial();

const bodySchema = z
  .object({
    // Preview before writing by default: a sync can change the price the
    // agent quotes to the customer.
    dry_run: z.boolean().default(true),
    formato: z.enum(FORMATOS_DO_FEED).default("json"),
    url: z.string().trim().url().max(2000).optional(),
    conteudo: z.string().min(1).max(8 * 1024 * 1024).optional(),
    itens: z.array(z.record(z.string(), z.unknown())).min(1).max(MAXIMO_DE_ITENS).optional(),
    mapeamento: mappingSchema.optional(),
    /** `false` keeps the source out of cron (a one-off sync by URL). */
    salvar_fonte: z.boolean().optional(),
  })
  .refine(
    (body) => [body.url, body.conteudo, body.itens].filter((v) => v !== undefined).length === 1,
    { message: "Send `url`, `conteudo` or `itens` — and only one of them." },
  );

/** Existing products in the organization, in the format used by the plan comparison. */
const COMPARISON_COLUMNS = "id,id_externo,nome,descricao,preco_cents,fotos,quantidade,ativo";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!(await moduloLigado(createAdminClient(), "catalogo_por_feed"))) {
    return fail("not_found", "Not found", 404, { requestId });
  }

  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const body = parsed.data;
  const formato: FormatoDoFeed = body.formato;

  // ─── Feed TEXT ──────────────────────────────────────────────────────────
  let records: Record<string, unknown>[];
  if (body.itens) {
    records = body.itens;
  } else {
    let conteudo = body.conteudo;
    if (body.url) {
      const remoto = await buscarFeedDaUrl(body.url);
      if (!remoto.ok) {
        // 422, not 500: the integrator reading the response supplied the URL.
        return fail("validation_failed", remoto.motivo, 422, { requestId, details: { url: [remoto.motivo] } });
      }
      conteudo = remoto.texto;
    }
    const leitura = lerFeed(conteudo!, formato);
    if (!leitura.ok) {
      return fail("validation_failed", leitura.motivo, 422, { requestId, details: { feed: [leitura.motivo] } });
    }
    records = leitura.registros;
  }

  const supabase = await createClient();

  // The organization comes from the COOKIE above. Scope this `select` to it alone.
  const { data: readRows, error: readError } = await supabase
    .from("catalog_products")
    .select(COMPARISON_COLUMNS)
    .eq("organization_id", orgId);
  if (readError) {
    return fail("internal_error", t("Error reading the catalog."), 500, { requestId });
  }

  // A null `id_externo` means the product did not come from a feed (manual or
  // spreadsheet). Exclude it so the sync does not deactivate products it does not own.
  const existingProducts = ((readRows ?? []) as unknown as ProdutoDoCatalogo[]).filter(
    (product) => product.id_externo !== null,
  );

  const plano: PlanoDaRodada = planejarRodada(records, {
    existentes: existingProducts,
    mapeamento: body.mapeamento,
    t,
  });
  const summary = resumoDoPlano(plano);

  if (body.dry_run) {
    return ok(
      {
        aplicado: false,
        formato,
        resumo: summary,
        plano: {
          criar: plano.criar.map((item) => ({ id_externo: item.id_externo, nome: item.nome, preco_cents: item.preco_cents })),
          atualizar: plano.atualizar.map((item) => ({ id_externo: item.id_externo, mudou: item.mudou })),
          desativar: plano.desativar.map((item) => ({ id_externo: item.id_externo, nome: item.nome })),
          inalterados: plano.inalterados,
          errosPorItem: plano.errosPorItem,
        },
        recusa: plano.recusa,
      },
      { requestId },
    );
  }

  // Same guard as cron: a rejected sync applies nothing, even through the UI.
  if (plano.recusa) {
    return fail("validation_failed", plano.recusa, 422, { requestId, details: { feed: [plano.recusa] } });
  }

  const moeda = await moedaDaOrganizacao(supabase, orgId);

  /** The database adapter for applying changes. Each method returns `null` on success: */
  const dbAdapter: BancoDoFeed = {
    criar: async (row: LinhaDoProduto) => {
      const { error } = await supabase.from("catalog_products").insert(row);
      return error ? error.message : null;
    },
    atualizar: async (id: string, fields: CamposDoUpdate) => {
      const { error } = await supabase
        .from("catalog_products")
        .update(fields)
        .eq("id", id)
        .eq("organization_id", orgId);
      return error ? error.message : null;
    },
    desativar: async (ids: readonly string[]) => {
      // UPDATE, never DELETE: keep the row for history and proposals.
      const { error } = await supabase
        .from("catalog_products")
        .update({ ativo: false })
        .in("id", [...ids])
        .eq("organization_id", orgId);
      return error ? error.message : null;
    },
  };

  const result = await aplicarPlano(dbAdapter, plano, {
    orgId,
    moeda,
    t,
    requestId,
  });

  const applySummary = {
    ...summary,
    criados: result.criados.length,
    atualizados: result.atualizados.length,
    desativados: result.desativados.length,
    falhas: result.falhas.length,
  };

  // Only save the source when the sync APPLIED and came from a URL. Saving it
  // during a `dry_run` would let cron sync something nobody reviewed.
  let savedSource: boolean | null = null;
  if (body.url && body.salvar_fonte !== false) {
    const { error } = await supabase.from("catalog_feed_sources").upsert(
      {
        organization_id: orgId,
        url: body.url,
        formato,
        mapeamento: body.mapeamento ?? {},
        ativo: true,
        ultima_leitura_em: new Date().toISOString(),
        ultimo_resumo: applySummary,
        // The user just saw the sync succeed in the UI, so reset the failure count.
        falhas_seguidas: 0,
        ultimo_erro: null,
      },
      { onConflict: "organization_id" },
    );
    savedSource = error === null;
    if (savedSource) {
      // Resetting the failure count makes the "not syncing" notice in Central
      // obsolete. Use service role, scoped to the organization from the COOKIE.
      await createAdminClient()
        .from("agent_inbox_items")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("organization_id", orgId)
        .eq("ref_kind", REF_DO_AVISO)
        .eq("status", "open");
    }
  }

  await audit({
    organizationId: orgId,
    actorUserId: authz.user.id,
    action: "catalog_products.synced_from_feed",
    resourceType: "catalog_products",
    requestId,
    metadata: { origem: body.url ? "url" : body.itens ? "itens" : "conteudo", ...applySummary },
  });

  return ok(
    {
      aplicado: true,
      formato,
      resumo: applySummary,
      fonte_salva: savedSource,
      itens: {
        criados: result.criados,
        atualizados: result.atualizados,
        desativados: result.desativados,
        inalterados: plano.inalterados,
        erros: [...plano.errosPorItem, ...result.falhas],
      },
    },
    { requestId },
  );
}
