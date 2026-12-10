import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { ConnectionsShell } from "@/components/connections/ConnectionsShell";
import { CHANNEL_LABEL as ROTULO_DO_ROBO } from "@/lib/channels/bot/connect";
import { graphPartnerChannelEnabled, GRAPH_PARTNER_LABEL } from "@/lib/channels/partner-graph/credentials";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connections" };

export default async function ConnectionsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }
  const language = user.idioma;

  const key = process.env.WAHA_API_KEY;
  const wahaConfigured = Boolean(
    process.env.WAHA_API_BASE_URL && key && key !== "dev_plaintext_change_me",
  );
  const wacallsConfigured = Boolean(process.env.WACALLS_API_BASE_URL);
  // Doc 216 (A): the messaging bot is an optional module, enabled in /admin/sistema.
  const botEnabled = await isModuleEnabled(createAdminClient(), "canal_bot");

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{translate("Connections", language)}</h1>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Where your business talks to your clients. Connect numbers by QR code or Meta's official number, and track the health of each one.",
            language,
          )}
        </p>
      </header>
      <ConnectionsShell
        wahaConfigured={wahaConfigured}
        wacallsConfigured={wacallsConfigured}
        graphParceiro={graphPartnerChannelEnabled() ? { label: GRAPH_PARTNER_LABEL } : null}
        bot={botEnabled ? { label: ROTULO_DO_ROBO } : null}
      />
    </div>
  );
}
