import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireMfaProof, isMfaOutstandingStrict, requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import {
  CONEXAO_COMPARTILHADA,
  escritasLiberadasDaConexao,
  lerEscritaLiberada,
} from "@/lib/mcp/servidor-externo/escrita-liberada";
import { createAdminClient } from "@/lib/supabase/admin";
import { CadastroDoServidorMcpExterno } from "./_components/CadastroDoServidorMcpExterno";

export const dynamic = "force-dynamic";
export const metadata = { title: "External MCP server" };

/** A tela do servidor MCP externo da empresa (#2948). */
export default async function ServidorMcpExternoPage() {
  const user = await requireAuth();
  if (!user.is_platform_admin || user.support) redirect("/403");
  // A action que grava exige o código provado nesta sessão: vai a ele antes.
  await requireMfaProof(isMfaOutstandingStrict);

  // A organização sai da SESSÃO, como na action que grava — nunca da URL.
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");
  const { data } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  const liberadasIniciais = escritasLiberadasDaConexao(
    lerEscritaLiberada(data?.settings),
    CONEXAO_COMPARTILHADA,
  ).join("\n");

  const idioma = user.idioma;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <CabecalhoDaSubTela titulo={translate("External MCP server", idioma)} idioma={idioma}>
        <p className="text-sm text-muted-foreground">
          {translate(
            "The address and key of the outside system this company's AI can query. Only the installation owner sees this screen.",
            idioma,
          )}
        </p>
      </CabecalhoDaSubTela>
      <CadastroDoServidorMcpExterno liberadasIniciais={liberadasIniciais} />
    </div>
  );
}
