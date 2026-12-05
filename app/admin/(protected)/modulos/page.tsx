import { notFound } from "next/navigation";

import { ModulosManager } from "@/components/modulos/ModulosManager";
import { loadAuthUser } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { listarModulos } from "@/lib/modulos/service";

export const metadata = { title: "Installation modules" };
export const dynamic = "force-dynamic";

/** OPTIONAL MODULES WITH THEIR OWN TABLES (ADR-0002). */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();
  const locale = normalizeLanguage(user.locale);
  const t = (s: string) => translate(s, locale);

  const modules = await listarModulos();

  return (
    <div className="space-y-6" data-testid="tela-modulos-da-instalacao">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Installation modules")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-muted">
          {t(
            "Optional modules with their own table, created when you install them — whoever doesn't install one doesn't load its tables. Installing here applies to every organization in this installation.",
          )}
        </p>
      </div>
      <ModulosManager inicial={modules} />
    </div>
  );
}
