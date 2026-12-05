import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

import { CatalogoFinanceiro } from "./_client";

export const dynamic = "force-dynamic";

/** O CATÁLOGO FINANCEIRO — a camada que a comanda vai precisar. */
export default async function Page() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  // Sem organização ativa não há catálogo — mesmo caminho da tela irmã de
  // Agenda, e não um 500 por `org.role` de null.
  if (!org) redirect("/app");
  const podeEditar = ROLE_RANK[org.role] >= ROLE_RANK.manager;
  // Server Component não tem `useT`: a tradução vem do idioma do usuário, como
  // na tela irmã de Agenda.
  const t = (texto: string) => translate(texto, user.idioma);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <CabecalhoDaSubTela titulo={t("Finance")} idioma={user.idioma} tituloClassName="text-xl font-semibold">
        <p className="text-sm text-text-muted">
          {t("Where the money is kept, how the client pays, and how each entry is classified.")}
        </p>
      </CabecalhoDaSubTela>
      <CatalogoFinanceiro
        podeEditar={podeEditar}
        comissaoDisponivel={await isModuleEnabled(createAdminClient(), "financeiro")}
      />
    </div>
  );
}
