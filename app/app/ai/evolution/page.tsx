import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { EvolutionClient } from "./_client";

export const dynamic = "force-dynamic";

/** Compute the default date range here on the server and pass it down as a prop. */
function lastThirtyDaysUtc(): { from: string; to: string } {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 29 * 86_400_000);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

export default async function EvolutionPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }
  const locale = user.idioma;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{translate("AI evolution", locale)}</h1>
        <p className="text-sm text-text-muted">
          {translate(
            "What your agent learned in this period, what it did with that, what changed in your outcome — and what's still holding it back.",
            locale,
          )}
        </p>
      </header>
      <EvolutionClient defaultRange={lastThirtyDaysUtc()} />
    </div>
  );
}
