import type { Metadata } from "next";
import { requireAuth } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";

import { Relatorios } from "./_components/Relatorios";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Activities" };

/**
 * Both tabs are directly linkable, as in `/app/team`: following a link to the
 * By tag tab (`?aba=etiquetas`) opens that tab.
 */
const TABS: Record<string, string> = { atividades: "atividades", etiquetas: "etiquetas" };

export default async function ActivitiesReportPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string }>;
}) {
  const user = await requireAuth();
  // Local `t` instead of the hook: this is a SERVER component. The language is
  // already resolved by the person → organization → default chain in `lib/auth/server.ts`.
  const t = (text: string) => translate(text, user.idioma);
  const { aba: currentTab } = await searchParams;
  const initialTab = TABS[currentTab ?? ""] ?? "atividades";

  return (
    <div className="flex h-full flex-col gap-6 md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Activities")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("What happened in the operation during the period — and how much of it was the team.")}
        </p>
      </header>

      <Relatorios abaInicial={initialTab} />
    </div>
  );
}
