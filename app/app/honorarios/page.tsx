import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";

import { Honorarios } from "./_client";

export const dynamic = "force-dynamic";

/**
 * FEES — optional module (ADR-0002): the case's billing agreement (fixed,
 * success-based or mixed) and the resulting installment schedule.
 */
export default async function Page() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");

  const t = (text: string) => translate(text, user.idioma);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{t("Fees")}</h1>
        <p className="text-sm text-text-muted">
          {t("Each case's billing model and installment schedule.")}
        </p>
      </div>
      <Honorarios podeGerenciar={ROLE_RANK[org.role] >= ROLE_RANK.manager} />
    </div>
  );
}
