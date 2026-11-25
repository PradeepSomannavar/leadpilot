/**
 * GET/POST /api/v1/cron/catalog-feed-sync — o catálogo da revenda se atualiza
 * sozinho (#3587, fatia 2).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import {
  lerFeed,
  type FormatoDoFeed,
  planejarRodada,
  type ProdutoDoCatalogo,
  resumoDoPlano,
} from "@/lib/catalogo/feed";
import { aplicarPlano, type BancoDoFeed, type CamposDoUpdate, type LinhaDoProduto } from "@/lib/catalogo/feed-aplicacao";
import { REF_DO_AVISO } from "@/lib/catalogo/fonte-do-feed";
import { buscarFeedDaUrl } from "@/lib/catalogo/feed-remoto";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** O teto de fontes por batida — uma por organização, e o cron não é um varredor. */
const MAXIMUM_SOURCES = 200;

/** Na 3ª rodada seguida sem conseguir ler o feed (6 h), abre aviso na Central. */
export const LIMITE_DE_FALHAS = 3;


/**
 * O que roda DEPOIS do portão do piso ocioso, na ordem do arquivo — lido pelo
 * `tests/unit/cron-passa-pelo-portao.test.ts`.
 */
const PASSOS_DEPOIS_DO_PORTAO = ["try"] as const;
void PASSOS_DEPOIS_DO_PORTAO;

interface FeedSource {
  id: string;
  organization_id: string;
  falhas_seguidas: number;
  url: string;
  formato: FormatoDoFeed;
  mapeamento: Record<string, string>;
}

export interface ResultadoDaFonte {
  organization_id: string;
  criados: number;
  atualizados: number;
  desativados: number;
  inalterados: number;
  erros: number;
  falhou?: string;
}

/**
 * Separado do handler para o teste exercitar a REGRA sem montar auth — mesmo
 * padrão de `sync-model-catalog`/`recover-stuck-messages`.
 */
export async function sincronizarFontes(
  admin: ReturnType<typeof createAdminClient>,
): Promise<ResultadoDaFonte[] | null> {
  // O PORTÃO DO MÓDULO, antes de ler qualquer fonte. `null` = desligado.
  if (!(await moduloLigado(admin, "catalogo_por_feed"))) return null;

  const { data: fontes, error } = await admin
    .from("catalog_feed_sources")
    .select("id,organization_id,url,formato,mapeamento,falhas_seguidas")
    .eq("ativo", true)
    .limit(MAXIMUM_SOURCES);
  if (error) throw new Error(`fonte_do_catalogo_leitura_falhou: ${error.message}`);

  const resultados: ResultadoDaFonte[] = [];
  const sourceList = (fontes ?? []) as unknown as FeedSource[];

  // Organização parada (suspensa, redigida ou arquivada) não gasta nem sai para
  // a internet:
  const suspended = sourceList.length > 0 ? new Set(await idsDeOrgsParadas(admin)) : new Set<string>();

  for (const source of sourceList) {
    if (suspended.has(source.organization_id)) {
      resultados.push({
        organization_id: source.organization_id,
        criados: 0,
        atualizados: 0,
        desativados: 0,
        inalterados: 0,
        erros: 0,
        falhou: "organizacao_parada",
      });
      continue;
    }
    const summary: ResultadoDaFonte = {
      organization_id: source.organization_id,
      criados: 0,
      atualizados: 0,
      desativados: 0,
      inalterados: 0,
      erros: 0,
    };

    try {
      const remoto = await buscarFeedDaUrl(source.url);
      if (!remoto.ok) throw new Error(remoto.motivo);

      const leitura = lerFeed(remoto.texto, source.formato === "csv" ? "csv" : "json");
      if (!leitura.ok) throw new Error(leitura.motivo);

      const { data: existingRows, error: readError } = await admin
        .from("catalog_products")
        .select("id,id_externo,nome,descricao,preco_cents,fotos,quantidade,ativo")
        .eq("organization_id", source.organization_id);
      if (readError) throw new Error(readError.message);

      const existing = ((existingRows ?? []) as unknown as ProdutoDoCatalogo[]).filter(
        (product) => product.id_externo !== null,
      );

      const plano = planejarRodada(leitura.registros, {
        existentes: existing,
        mapeamento: source.mapeamento ?? {},
      });
      // Trava da desativação (feed sem item reconhecível, ou mais da metade fora
      // de linha): nada é aplicado e a rodada é FALHA — conta para o aviso.
      if (plano.recusa) throw new Error(plano.recusa);
      const counts = resumoDoPlano(plano);

      const moeda = await moedaDaOrganizacao(admin, source.organization_id);

      const store: BancoDoFeed = {
        criar: async (row: LinhaDoProduto) => {
          // O tenant vai EXPLÍCITO no payload, resolvido da fonte (não do plano):
          const { error: insertError } = await admin
            .from("catalog_products")
            .insert({ ...row, organization_id: source.organization_id });
          return insertError ? insertError.message : null;
        },
        atualizar: async (id: string, fields: CamposDoUpdate) => {
          const { error: updateError } = await admin
            .from("catalog_products")
            .update(fields)
            .eq("id", id)
            .eq("organization_id", source.organization_id);
          return updateError ? updateError.message : null;
        },
        desativar: async (ids: readonly string[]) => {
          const { error: deactivateError } = await admin
            .from("catalog_products")
            .update({ ativo: false })
            .in("id", [...ids])
            .eq("organization_id", source.organization_id);
          return deactivateError ? deactivateError.message : null;
        },
      };

      const aplicado = await aplicarPlano(store, plano, {
        orgId: source.organization_id,
        moeda,
        t: (texto) => texto,
        requestId: randomUUID(),
      });

      Object.assign(summary, {
        criados: aplicado.criados.length,
        atualizados: aplicado.atualizados.length,
        desativados: aplicado.desativados.length,
        inalterados: counts.inalterados,
        erros: counts.erros + aplicado.falhas.length,
      });

      // O resumo é o que o operador olha quando o catálogo parece parado.
      await admin
        .from("catalog_feed_sources")
        .update({ ultima_leitura_em: new Date().toISOString(), ultimo_resumo: summary, falhas_seguidas: 0, ultimo_erro: null })
        .eq("organization_id", source.organization_id);
      if ((source.falhas_seguidas ?? 0) >= LIMITE_DE_FALHAS) await resolveAlert(admin, source);
      resultados.push(summary);
    } catch (caught) {
      // Fonte com defeito não desfaz as outras: registra e segue.
      const detalhe = caught instanceof Error ? caught.message : String(caught);
      logger.warn("[catalog-feed-sync] fonte falhou", {
        organization_id: source.organization_id,
        erro: detalhe.slice(0, 300),
      });
      const falhou = { ...summary, falhou: detalhe.slice(0, 300) };
      const failures = (source.falhas_seguidas ?? 0) + 1;
      const { error: trailError } = await admin
        .from("catalog_feed_sources")
        .update({
          ultima_leitura_em: new Date().toISOString(),
          ultimo_resumo: falhou,
          falhas_seguidas: failures,
          ultimo_erro: falhou.falhou,
        })
        .eq("organization_id", source.organization_id);
      if (trailError) {
        logger.error("[catalog-feed-sync] não gravou a falha na fonte", {
          organization_id: source.organization_id,
          erro: trailError.message,
        });
      }
      // Na travessia exata do limite: um aviso por sequência de falhas, não um por batida.
      if (failures === LIMITE_DE_FALHAS) await openAlert(admin, source, falhou.falhou);
      resultados.push(falhou);
    }
  }

  return resultados;
}

async function openAlert(
  admin: ReturnType<typeof createAdminClient>,
  source: FeedSource,
  motivo: string,
): Promise<void> {
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: source.organization_id,
    kind: "other",
    severity: "warn",
    status: "open",
    ref_kind: REF_DO_AVISO,
    ref_id: source.id,
    title: "The feed catalog isn't syncing",
    body:
      `The last ${LIMITE_DE_FALHAS} attempts to read the reseller's feed failed, so prices and products may be out of date. Last reason: ${motivo}. Check the address in Products; nothing was deactivated because of the failure, and the warning goes away on its own on the first successful read.`,
  });
  if (error) {
    logger.error("[catalog-feed-sync] aviso de falha repetida não abriu", {
      organization_id: source.organization_id,
      erro: error.message,
    });
  }
}

async function resolveAlert(admin: ReturnType<typeof createAdminClient>, source: FeedSource): Promise<void> {
  const { error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: new Date().toISOString() })
    .eq("organization_id", source.organization_id)
    .eq("ref_kind", REF_DO_AVISO)
    .eq("ref_id", source.id)
    .eq("status", "open");
  if (error) {
    logger.warn("[catalog-feed-sync] aviso de falha repetida não foi resolvido", {
      organization_id: source.organization_id,
      erro: error.message,
    });
  }
}

async function handler(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("unauthorized", "cron secret missing or invalid", 401, { requestId });
  }

  // ─── O PORTÃO, ANTES DE QUALQUER LEITURA ──────────────────────────────────
  // Sem fonte ativa, esta batida não faz requisição nenhuma ao PostgREST.
  if (await recursoOcioso("catalogo_do_feed")) {
    return ok({ pulado: "recurso_ocioso" }, { requestId });
  }

  try {
    const admin = createAdminClient();
    const fontes = await sincronizarFontes(admin);
    if (fontes === null) return ok({ pulado: "modulo_desligado" }, { requestId });
    const total = fontes.reduce(
      (accumulator, source) => ({
        criados: accumulator.criados + source.criados,
        atualizados: accumulator.atualizados + source.atualizados,
        desativados: accumulator.desativados + source.desativados,
        inalterados: accumulator.inalterados + source.inalterados,
        erros: accumulator.erros + source.erros,
      }),
      { criados: 0, atualizados: 0, desativados: 0, inalterados: 0, erros: 0 },
    );

    logger.info("[catalog-feed-sync] concluído", { fontes: fontes.length, ...total, request_id: requestId });
    if (total.criados + total.atualizados + total.desativados > 0) {
      void audit({
        action: "catalog_products.synced_from_feed",
        resourceType: "catalog_products",
        requestId,
        bypassedRls: true,
        metadata: { fontes: fontes.length, ...total },
      });
    }

    return ok({ fontes }, { requestId });
  } catch (caught) {
    const detalhe = caught instanceof Error ? caught.message : String(caught);
    logger.error("[catalog-feed-sync] falhou", { error: detalhe, request_id: requestId });
    return fail("cron_failed", detalhe, 500, { requestId });
  }
}

export const GET = handler;
export const POST = handler;
