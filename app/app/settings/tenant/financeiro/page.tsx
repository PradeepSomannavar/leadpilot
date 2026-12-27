import { redirect } from "next/navigation";

import { SubpageHeader } from "@/components/settings/SubScreenHeader";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

import { FinanceCatalog } from "./_client";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");
  const podeEditar = ROLE_RANK[org.role] >= ROLE_RANK.manager;
  const t = (texto: string) => translate(texto, user.idioma);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <SubpageHeader titulo={t("Finance")} idioma={user.idioma} tituloClassName="text-xl font-semibold">
        <p className="text-sm text-text-muted">
          {t("Where the money is kept, how the client pays, and how each entry is classified.")}
        </p>
      </SubpageHeader>
      <FinanceCatalog
        podeEditar={podeEditar}
        comissaoDisponivel={await isModuleEnabled(createAdminClient(), "financeiro")}
      />
    </div>
  );
}
