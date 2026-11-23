import type { Metadata } from "next";
import { requireAuth } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";

import { Relatorios } from "./_components/Relatorios";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Activities" };

/**
 * As duas abas são endereçáveis, como em `/app/team`: quem mandar o link da
 * aba Por etiqueta (`?aba=etiquetas`) abre nela.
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
  const t = (text: string) => traduzir(text, user.idioma);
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
