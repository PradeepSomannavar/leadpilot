import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

import { Faturamento } from "./_client";

export const dynamic = "force-dynamic";

/** BILLING — the third part of the finance module. */
export default async function Page() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");

  const t = (text: string) => translate(text, user.idioma);
  const orgCurrency = await organizationCurrency(await createClient(), org.orgId);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{t("Revenue")}</h1>
        <p className="text-sm text-text-muted">
          {t("How much came in, in what form, and how much each person has to receive.")}
        </p>
      </div>
      <Faturamento podeLancar={ROLE_RANK[org.role] >= ROLE_RANK.agent} moedaDaOrg={orgCurrency} />
    </div>
  );
}
