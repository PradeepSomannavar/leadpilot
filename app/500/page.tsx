import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";

/** `/500` — the previously missing sibling of `/403` and `/503`. */
export default async function InternalErrorPage() {
  // This route is outside the `app/app/layout.tsx` tree and does not use its `IdiomaProvider`, so
  // it resolves the locale directly, like `admin/forbidden/page.tsx`.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const locale = normalizeLanguage(
    (user?.user_metadata?.locale as string | undefined) ?? null,
  );

  return (
    <IdiomaProvider locale={locale}>
      <main className="flex min-h-screen items-center justify-center p-8">
        <Card className="w-full max-w-md p-8 text-center">
          <h1 className="text-2xl font-semibold">{translate("500 — Internal error", locale)}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {translate(
              "Something broke on our end. We've already logged what happened; try again in a moment.",
              locale,
            )}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            <Button asChild>
              <Link href="/">{translate("Back", locale)}</Link>
            </Button>
          </div>
        </Card>
      </main>
    </IdiomaProvider>
  );
}
