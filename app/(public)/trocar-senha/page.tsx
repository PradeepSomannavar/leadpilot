import { redirect } from "next/navigation";

import { ChangeTemporaryPasswordForm } from "@/components/auth/SwitchTemporaryPasswordForm";
import { createClient } from "@/lib/supabase/server";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { translate } from "@/lib/i18n/dicionario";
import { publicPageTitle } from "@/lib/i18n/publishes-screen-title";

/**
 * `/trocar-senha` — the only screen someone whose account was created without an invitation can see before
 * choosing their own password (#3876).
 */
export const dynamic = "force-dynamic";

export const generateMetadata = () => publicPageTitle((t) => t("Change password"));

export default async function ChangePasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const locale = await visitorLanguage(
    (user.user_metadata?.locale as string | undefined) ?? null,
  );
  const t = (text: string) => translate(text, locale);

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
      <ChangeTemporaryPasswordForm />
    </div>
  );
}
