/** Integração de dados → explorador de uma conexão. */
import { notFound, redirect } from "next/navigation";

import { DataExplorer } from "./_components/ExploradorDeDados";
import { SourcesPanel } from "./_components/PainelDeFontes";
import ReadyMadeRecipes from "./_components/ReceitasProntas";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ExternalConnectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ fontes?: string }>;
}) {
  const { id } = await params;
  const { fontes } = await searchParams;
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const idioma = user.idioma;

  const supabase = await createClient();
  const { data } = await supabase
    .from("external_db_connections_safe")
    .select(
      "id, label, host, port, database_name, username, ssl_mode, enabled, source_mode, sources_count, db_type, customer_key_column",
    )
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();

  if (!data) notFound();

  const conexao = data as unknown as {
    id: string;
    label: string;
    host: string;
    port: number;
    database_name: string;
    username: string;
    ssl_mode: string;
    enabled: boolean;
    source_mode: "all" | "list";
    sources_count: number;
    db_type: "postgres" | "mysql";
    customer_key_column: string | null;
  };

  const canWrite =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
  const abertoInicial = fontes === "1" || (conexao.source_mode === "list" && conexao.sources_count === 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{conexao.label}</h1>
        <p className="text-sm text-muted-foreground">
          {conexao.host}:{conexao.port}/{conexao.database_name} · {conexao.username} ·{" "}
          {translate("read-only", idioma)}
        </p>
      </header>

      {!conexao.enabled && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {translate("This connection is disabled. Enable it in the list to query the data.", idioma)}
        </div>
      )}

      <SourcesPanel
        connectionId={conexao.id}
        canWrite={canWrite}
        colunaDoCliente={conexao.customer_key_column}
        abertoInicial={abertoInicial}
      />

      <ReadyMadeRecipes
        connectionId={conexao.id}
        motor={conexao.db_type}
        canWrite={canWrite}
      />

      <div className="flex min-h-[520px] flex-1 flex-col">
        <DataExplorer connectionId={conexao.id} soLiberadas={conexao.source_mode === "list"} />
      </div>
    </div>
  );
}
