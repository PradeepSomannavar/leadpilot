import Link from "next/link";

import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { createClient } from "@/lib/supabase/server";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { translate } from "@/lib/i18n/dicionario";
import { publicPageTitle } from "@/lib/i18n/publishes-screen-title";

// The browser tab uses the visitor's language, just like the page body (`lib/i18n/publishes-screen-title.ts`).
export const generateMetadata = () => publicPageTitle((t) => t("Reset password"));

export default async function ForgotPasswordPage() {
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
        <h1 className="text-2xl font-semibold tracking-tight">{t("Reset password")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Enter your email and we'll send you a reset link")}
        </p>
      </div>
      <ForgotPasswordForm />
      <p className="text-center text-sm text-muted-foreground">
        {t("Remembered your password?")}{" "}
        <Link href="/login" className="font-medium text-foreground underline underline-offset-4">
          {t("Log in")}
        </Link>
      </p>
    </div>
  );
}
