import { redirect } from "next/navigation";

import { TrocaSenhaProvisoriaForm } from "@/components/auth/TrocaSenhaProvisoriaForm";
import { createClient } from "@/lib/supabase/server";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";
import { traduzir } from "@/lib/i18n/dicionario";
import { tituloDaTelaPublica } from "@/lib/i18n/titulo-da-tela-publica";

/**
 * `/trocar-senha` — the only screen someone whose account was created without an invitation can see before
 * choosing their own password (#3876).
 */
export const dynamic = "force-dynamic";

export const generateMetadata = () => tituloDaTelaPublica((t) => t("Change password"));

export default async function TrocarSenhaPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const locale = await idiomaDoVisitante(
    (user.user_metadata?.locale as string | undefined) ?? null,
  );
  const t = (text: string) => traduzir(text, locale);

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Change password")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Your password was set by whoever manages the company. Choose a password of your own to continue.",
          )}
        </p>
      </div>
      <TrocaSenhaProvisoriaForm />
    </div>
  );
}
