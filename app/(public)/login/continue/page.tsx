import Link from "next/link";

import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { translate } from "@/lib/i18n/dicionario";
import { publicPageTitle } from "@/lib/i18n/publishes-screen-title";

// The browser tab uses the visitor's language, just like the page body (`lib/i18n/publishes-screen-title.ts`).
export const generateMetadata = () => publicPageTitle((t) => t("Confirm access"));

/** Landing page for email links (recovery, invitation, sign-up confirmation). */
export default async function ContinueLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string }>;
}) {
  const { token_hash: tokenHash, type } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const locale = await visitorLanguage((user?.user_metadata?.locale as string | undefined) ?? null);
  const t = (text: string) => translate(text, locale);

  if (!tokenHash || !type) {
    return (
      <div className="space-y-6 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Invalid or incomplete link")}</h1>
        <p className="text-sm text-muted-foreground">{t("Request a new link to continue.")}</p>
        <Link href="/login/forgot" className="text-sm font-medium text-foreground underline underline-offset-4">
          {t("Reset password")}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Confirm access")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("For your security, confirm that you are the one who opened this link.")}
        </p>
      </div>
      <form method="post" action="/auth/confirm">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <Button type="submit" className="w-full">
          {t("Continue")}
        </Button>
      </form>
    </div>
  );
}
