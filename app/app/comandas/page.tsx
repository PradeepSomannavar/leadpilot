import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

import { OrderTickets } from "./_client";

export const dynamic = "force-dynamic";

/** THE COUNTER — where customer service turns into money. */
export default async function Page() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");

  const t = (text: string) => translate(text, user.idioma);
  // The organization's currency is the rule for pending appointments (#1531): the suggested price
  // has no currency column of its own and originates in that currency.
  const orgCurrency = await organizationCurrency(await createClient(), org.orgId);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{t("Service orders")}</h1>
        <p className="text-sm text-text-muted">
          {t("What was done, by whom, and how much the client pays.")}
        </p>
      </div>
      <OrderTickets
        podeLancar={ROLE_RANK[org.role] >= ROLE_RANK.agent}
        podeEstornar={ROLE_RANK[org.role] >= ROLE_RANK.manager}
        moedaDaOrg={orgCurrency}
      />
    </div>
  );
}
