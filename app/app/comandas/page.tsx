import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

import { Comandas } from "./_client";

export const dynamic = "force-dynamic";

/** O BALCÃO — onde o atendimento vira dinheiro. */
export default async function Page() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");

  const t = (texto: string) => traduzir(texto, user.idioma);
  // A moeda da organização é a régua dos pendentes (#1531): o preço sugerido
  // não tem coluna própria e nasce nela.
  const moedaDaOrg = await moedaDaOrganizacao(await createClient(), org.orgId);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{t("Service orders")}</h1>
        <p className="text-sm text-text-muted">
          {t("What was done, by whom, and how much the client pays.")}
        </p>
      </div>
      <Comandas
        podeLancar={ROLE_RANK[org.role] >= ROLE_RANK.agent}
        podeEstornar={ROLE_RANK[org.role] >= ROLE_RANK.manager}
        moedaDaOrg={moedaDaOrg}
      />
    </div>
  );
}
