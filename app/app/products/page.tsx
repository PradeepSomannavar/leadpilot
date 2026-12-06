import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import {
  RANGE_PAST_END,
  catalogSearchFilter,
  pageRange,
  pageFromUrl,
  PRODUCTS_PER_PAGE,
  viewQuery,
  lastPage,
} from "@/lib/catalogo/busca-da-tela";
import { catalogPresentationEnabled } from "@/lib/catalogo/apresentacao-ligada";
import { PHOTO_BUCKET, photoBelongsToProduct } from "@/lib/catalogo/fotos";
import { feedSourceView } from "@/lib/catalogo/fonte-do-feed";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { translate } from "@/lib/i18n/dicionario";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { organizationCapabilities } from "@/lib/organizacao/capacidades";
import { COLUNAS_DO_PRODUTO, type Produto } from "@/lib/schemas/produtos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { ProdutosClient } from "./_client";
import { FonteDoFeed } from "./_fonte-do-feed";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Products" };

/** O CATÁLOGO DA LOJA — onde o preço que a IA responde é cadastrado. */
export default async function ProdutosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireAuth();
  const t = (texto: string) => translate(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const podeEditar = (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  // Busca e página moram na URL: o servidor traz só a página pedida, de TODO o
  // catálogo.
  const parametros = await searchParams;
  const busca = (parametros.busca ?? "").trim();
  const pagina = pageFromUrl(parametros.pagina);
  const filtro = catalogSearchFilter(busca);

  const supabase = await createClient();
  const consultaDoCatalogo = (soContar: boolean) => {
    const q = supabase
      .from("catalog_products")
      .select(soContar ? "id" : COLUNAS_DO_PRODUTO, { count: "exact", head: soContar })
      .eq("organization_id", activeOrg.orgId);
    return filtro ? q.or(filtro) : q;
  };

  let produtos: Produto[] = [];
  let total = 0;
  // Termo abaixo do piso (uma letra, só pontuação) NÃO vai ao banco e não lista
  // nada — o mesmo desfecho da rota e da busca de contatos.
  if (busca === "" || filtro !== null) {
    const { data, count, error } = await consultaDoCatalogo(false)
      .order("ativo", { ascending: false })
      .order("nome")
      .order("id")
      .range(...pageRange(pagina));

    // Página além da última (apagaram o último produto dela, ou o link é antigo):
    // vai para a última que existe, com a mesma busca.
    const alemDoFim = error?.code === RANGE_PAST_END || (!error && pagina > 1 && (data ?? []).length === 0);
    if (alemDoFim) {
      const agora = error ? (await consultaDoCatalogo(true)).count : count;
      redirect(`/app/products${viewQuery(busca, lastPage(agora ?? 0))}`);
    }
    // Erro do banco não vira "nenhum produto cadastrado": a tela de erro do app
    // diz que algo falhou, em vez de afirmar que o catálogo está vazio.
    if (error) throw new Error(`Couldn't read the catalog: ${error.message}`);
    produtos = (data ?? []) as unknown as Produto[];
    total = count ?? produtos.length;
  }

  // O bucket é privado: a tela recebe URL assinada de 1 h, montada aqui.
  const caminhos = produtos.flatMap((p) =>
    (p.fotos ?? []).filter((c) => photoBelongsToProduct(c, activeOrg.orgId, p.id)),
  );
  const urlsDasFotos: Record<string, string> = {};
  if (caminhos.length > 0) {
    const { data: assinadas } = await createAdminClient()
      .storage.from(PHOTO_BUCKET)
      .createSignedUrls(caminhos, 3600);
    for (const a of assinadas ?? []) {
      if (a.path && a.signedUrl) urlsDasFotos[a.path] = a.signedUrl;
    }
  }

  const capacidadeLigada = (await organizationCapabilities(supabase, activeOrg.orgId)).includes(
    "capacidade_do_produto",
  );

  // O módulo `catalogo_por_feed` (doc 322, A): desligado, a seção nem existe e a
  // fonte nem é lida. A leitura é pelo cliente da sessão (RLS da organização).
  let fonteDoFeed: ReactNode = null;
  if (await isModuleEnabled(createAdminClient(), "catalogo_por_feed")) {
    const { data: linha, error: erroDaFonte } = await supabase
      .from("catalog_feed_sources")
      .select("url,formato,ultima_leitura_em,ultimo_resumo,falhas_seguidas,ultimo_erro")
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (erroDaFonte) throw new Error(`Couldn't read the catalog's source: ${erroDaFonte.message}`);
    // A URL inteira (que pode levar token) só para quem pode editar (`manager`+).
    const fonte = linha
      ? feedSourceView(linha, {
          podeVerUrl: podeEditar,
          formatarData: (iso) => new Date(iso).toLocaleString(tagDeIdioma(user.idioma)),
        })
      : null;
    fonteDoFeed = <FonteDoFeed fonte={fonte} podeEditar={podeEditar} />;
  }

  return (
    <ProdutosClient
      inicial={produtos}
      total={total}
      pagina={pagina}
      porPagina={PRODUCTS_PER_PAGE}
      buscaInicial={busca}
      urlsDasFotos={urlsDasFotos}
      podeEditar={podeEditar}
      capacidadeLigada={capacidadeLigada}
      apresentacaoLigada={await catalogPresentationEnabled(createAdminClient(), activeOrg.orgId)}
      fonteDoFeed={fonteDoFeed}
      textos={{
        titulo: t("Products"),
        subtitulo: t(
          "The store's catalog. This is where the AI agent gets the price from when someone asks.",
        ),
        vazio: t("No products added yet"),
        vazioDica: t(
          "While the catalog is empty, the agent will say it couldn't find the product — even if the store has it.",
        ),
      }}
    />
  );
}
