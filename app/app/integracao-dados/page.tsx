/** Integração de dados → lista de bancos externos conectados. */
import { redirect } from "next/navigation";

import { ConnectionsList } from "./_components/ConnectionList";
import type { ExternalConnectionRow } from "@/hooks/external-db/useExternalConnections";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "External data" };
export const dynamic = "force-dynamic";

const COLUNAS_SEGURAS =
  "id, organization_id, label, host, port, database_name, username, ssl_mode, enabled, max_rows, max_filters, max_response_bytes, customer_key_column, customer_key_kind, last_tested_at, last_test_ok, last_test_error, created_by, created_at, updated_at, source_mode, sources_count, db_type, last_test_aviso";

export default async function DataIntegrationPage() {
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

  const conexoes = (data ?? []) as unknown as ExternalConnectionRow[];
  const canWrite =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{translate("External data", idioma)}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {translate(
            "Connect a database from another system — your second CRM, an ERP, a spreadsheet in a PostgreSQL or MySQL database — and the agent starts querying it in real time. The connection is always read-only: nothing the agent does changes the source database.",
            idioma,
          )}
        </p>
      </header>
      <ConnectionsList initialData={conexoes} canWrite={canWrite} />
    </div>
  );
}
