import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { listarManifestacoesDaOuvidoria } from "@/app/actions/ouvidoria/listar-manifestacoes";
import { translate } from "@/lib/i18n/dicionario";
import { ombudsmanAccess } from "@/lib/ouvidoria/acesso";
import { requestedStatus } from "@/lib/ouvidoria/tela";
import { isOmbudsmanEnabled } from "@/lib/schemas/settings";
import { createClient } from "@/lib/supabase/server";

import { EntradaDaOuvidoria } from "./_entrada";
import { TabelaDeManifestacoes } from "./_tabela";

/** A TELA DA OUVIDORIA (#3611, fatia 3) — a lista de manifestações. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ombudsman" };

export default async function OuvidoriaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const acesso = await ombudsmanAccess();
  if (!acesso.ok) {
    // Módulo não instalado: a tela não existe nesta instalação (ADR-0002).
    if (acesso.error === "not_found") notFound();
    redirect(acesso.error === "unauthenticated" ? "/login" : "/app");
  }

  const t = (texto: string) => translate(texto, acesso.user.idioma);
  const parametros = await searchParams;
  const status = requestedStatus(parametros.status);

  const supabase = await createClient();
  const [resultado, { data: organizacao }] = await Promise.all([
    listarManifestacoesDaOuvidoria({
      status: parametros.status ?? null,
      pagina: parametros.pagina ?? null,
    }),
    supabase.from("organizations").select("settings").eq("id", acesso.org.orgId).maybeSingle(),
  ]);

  return (
    <main className="flex h-full flex-col gap-6 md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Ombudsman")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Submissions received by the company. Only those the organization authorizes can read the account.")}
        </p>
        <div className="mt-3">
          <EntradaDaOuvidoria ligada={isOmbudsmanEnabled(organizacao?.settings)} />
        </div>
      </header>

      {resultado.ok ? (
        <TabelaDeManifestacoes
          manifestacoes={resultado.pagina.manifestacoes}
          pagina={resultado.pagina.pagina}
          total={resultado.pagina.total}
          temMais={resultado.pagina.temMais}
          statusFiltro={status}
          idioma={acesso.user.idioma}
        />
      ) : (
        <TabelaDeManifestacoes
          manifestacoes={[]}
          pagina={1}
          total={0}
          temMais={false}
          statusFiltro={status}
          idioma={acesso.user.idioma}
          erro
        />
      )}
    </main>
  );
}
