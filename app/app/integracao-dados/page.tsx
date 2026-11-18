/**
 * Integração de dados → lista de bancos externos conectados.
 *
 * A LISTA é de qualquer autenticado (D2): saber que a empresa tem uma fonte de
 * dados não é segredo, e é aqui que o atendente descobre de onde o agente tira a
 * resposta. CRIAR/editar/apagar é `admin`; o `canWrite` abaixo esconde os botões,
 * e a rota da API é quem de fato barra.
 *
 * A leitura sai da `_safe` view pela sessão (`createClient`), sem service role:
 * a RLS da tabela base se aplica à view `security_invoker`, então nem aqui há
 * como vazar a conexão de outra organização.
 */
import { redirect } from "next/navigation";

import { ListaDeConexoes } from "./_components/ListaDeConexoes";
import type { ConexaoExternaRow } from "@/hooks/external-db/useConexoesExternas";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "External data" };
export const dynamic = "force-dynamic";

const COLUNAS_SEGURAS =
  "id, organization_id, label, host, port, database_name, username, ssl_mode, enabled, max_rows, max_filters, max_response_bytes, customer_key_column, customer_key_kind, last_tested_at, last_test_ok, last_test_error, created_by, created_at, updated_at, source_mode, sources_count, db_type, last_test_aviso";

export default async function IntegracaoDeDadosPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const idioma = user.idioma;
  const supabase = await createClient();
  const { data } = await supabase
    .from("external_db_connections_safe")
    .select(COLUNAS_SEGURAS)
    .eq("organization_id", activeOrg.orgId)
    .order("label", { ascending: true });

  const conexoes = (data ?? []) as unknown as ConexaoExternaRow[];
  const canWrite =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("External data", idioma)}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {traduzir(
            "Connect a database from another system — your second CRM, an ERP, a spreadsheet in a PostgreSQL or MySQL database — and the agent starts querying it in real time. The connection is always read-only: nothing the agent does changes the source database.",
            idioma,
          )}
        </p>
      </header>
      <ListaDeConexoes initialData={conexoes} canWrite={canWrite} />
    </div>
  );
}
