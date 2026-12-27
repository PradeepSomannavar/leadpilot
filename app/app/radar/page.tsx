import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { RiskRadarList } from "./_components/RiskRadarList";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Radar" };

export default async function RadarPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const idioma = user.idioma;
  const t = (texto: string) => translate(texto, idioma);

  return (
    <div className="flex h-full flex-col gap-6 md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Risk radar")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Open cases that have gone cold and need you. If the assistant already scheduled a follow-up, it shows as “in follow-up”; with no next step, it's a risk of losing the client.",
          )}
        </p>
      </header>
      <RiskRadarList />
    </div>
  );
}
