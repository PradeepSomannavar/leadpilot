import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { createClient } from "@/lib/supabase/server";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { translate } from "@/lib/i18n/dicionario";
import { publicPageTitle } from "@/lib/i18n/publishes-screen-title";

// The browser tab uses the visitor's language, just like the page body (`lib/i18n/publishes-screen-title.ts`).
export const generateMetadata = () => publicPageTitle((t) => t("New password"));

export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const locale = await visitorLanguage(
    (user?.user_metadata?.locale as string | undefined) ?? null,
  );
  const t = (text: string) => translate(text, locale);

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Set new password")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Choose a new password for your account")}
        </p>
      </div>
      <ResetPasswordForm />
    </div>
  );
}
