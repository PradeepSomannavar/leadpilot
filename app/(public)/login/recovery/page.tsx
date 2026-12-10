import Link from "next/link";

import { RecoveryForm } from "@/components/auth/RecoveryForm";
import { createClient } from "@/lib/supabase/server";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { translate } from "@/lib/i18n/dicionario";
import { publicPageTitle } from "@/lib/i18n/publishes-screen-title";

// The browser tab uses the visitor's language, just like the page body (`lib/i18n/publishes-screen-title.ts`).
export const generateMetadata = () => publicPageTitle((t) => t("Recover access"));

export default async function RecoveryPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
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
        <h1 className="text-2xl font-semibold tracking-tight">{t("Recover access")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Use a recovery code to reset your two-step authentication.")}
        </p>
      </div>
      <RecoveryForm next={next} />
      <div className="text-center text-sm">
        <Link
          href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}
          className="text-muted-foreground underline-offset-4 hover:underline"
        >
          {t("Back to login")}
        </Link>
      </div>
    </div>
  );
}
