/**
 * Configurações → Tags. Onde a organização arruma o vocabulário de etiquetas que
 * os agentes, o Inbox e o funil já escrevem (issue #852, fatia S4).
 */
import Link from "next/link";
import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { tagsPageQuerySchema, tagsPageResultSchema } from "@/lib/schemas/tags";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { organizationTeamTags, organizationInternalTags } from "@/lib/schemas/settings";
import type { VocabularyRow } from "@/lib/schemas/tags";
import { createClient } from "@/lib/supabase/server";

import { PainelDeTags } from "./_painel";
import { TagsInternasForm } from "./_tags-internas-form";

export const metadata = { title: "Tags" };
export const dynamic = "force-dynamic";

export default async function TagsPage({ searchParams }: { searchParams: Promise<{ page?: string; busca?: string }> }) {
  const query = tagsPageQuerySchema.safeParse(await searchParams);
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // ⚠️ SEM ATALHO DE PLATFORM ADMIN, e de propósito.
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  // Client da SESSÃO: `fn_vocabulario_de_tags` é `security invoker`, então a
  // organização vem da RLS e do `p_org` da sessão.
  const supabase = await createClient();
  const { data, error } = query.success ? await supabase.rpc("fn_vocabulario_de_tags_pagina", {
    p_org: activeOrg.orgId, p_busca: query.data.busca,
    p_offset: (query.data.page - 1) * 100, p_limit: 100,
  }) : { data: null, error: { message: "invalid_query" } };
  const result = tagsPageResultSchema.safeParse(data);
  const pageNumber = query.success ? query.data.page : 1;
  const search = query.success ? query.data.busca : "";
  const total = result.success ? result.data.total : 0;
  const pageCount = Math.max(1, Math.ceil(total / 100));
  const pageUrl = (page: number) => "/app/settings/tags?" + new URLSearchParams({ page: String(page), busca: search });

  // A lista de contato interno (#2353) lê o `settings` da própria organização
  // pela SESSÃO:
  const { data: linhaDaOrganizacao } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  const tagsInternas = organizationInternalTags(
    (linhaDaOrganizacao as { settings?: unknown } | null)?.settings,
  );
  // #3534: a lista da equipe sai da MESMA leitura de `settings`, com a mesma
  // régua de normalização — só muda a chave lida.
  const tagsDaEquipe = organizationTeamTags(
    (linhaDaOrganizacao as { settings?: unknown } | null)?.settings,
  );

  const idioma = user.idioma;
  const t = (texto: string) => translate(texto, idioma);

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto md:p-6">
      <CabecalhoDaSubTela titulo={t("Tags")} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t(
            "The tags that agents, the Inbox, and the pipeline use in this organization. Renaming or merging also fixes the agent rules that write the tag, in the same operation.",
          )}
        </p>
      </CabecalhoDaSubTela>

      <form method="get" className="flex max-w-xl items-center gap-2">
        <Input name="busca" aria-label={t("Search tags")} placeholder={t("Search tags")}
          defaultValue={search} maxLength={60}/>
        <Button type="submit">{t("Search")}</Button>
      </form>
      {error || !result.success ? (
        // A falha NÃO vira lista vazia: "nenhuma etiqueta" e "não consegui ler"
        // levam o operador a decisões opostas (uma convida a criar tudo de novo).
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm">
          {t("We couldn't load the tags right now. Reload the page.")}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>{total} {total === 1 ? t("Tag") : t("tags")} · {t("Page")} {pageNumber} / {pageCount}</span>
            {pageNumber > 1 && <Link className="underline" href={pageUrl(pageNumber-1)}>{t("Previous")}</Link>}
            {pageNumber < pageCount && <Link className="underline" href={pageUrl(pageNumber+1)}>{t("Next")}</Link>}
          </div>
          {total === 0 ? <p>{t("No tags found.")}</p> :
            <PainelDeTags key={pageNumber+":"+search} tags={result.data.items as VocabularyRow[]} idioma={idioma} paginado />}
        </>
      )}

      {/* #2353: a lista de contato interno não depende do vocabulário (que pode
          ter falhado acima) — vive em `settings` e é independente dele. */}
      <TagsInternasForm tags={tagsInternas} idioma={idioma} />
      {/* #3534: a lista da EQUIPE, ao lado e não no lugar da interna. Contato
          aqui continua sendo atendido; o que ele não tem é repasse por clima. */}
      <TagsInternasForm tags={tagsDaEquipe} idioma={idioma} variante="equipe" />
    </div>
  );
}
