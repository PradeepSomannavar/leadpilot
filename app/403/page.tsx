import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";

export default async function ForbiddenPage() {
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
          <h1 className="text-2xl font-semibold">{translate("403 — No permission", locale)}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {translate("You don't have access to this area.", locale)}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            <Button asChild variant="outline">
              <Link href="/">{translate("Back", locale)}</Link>
            </Button>
            <Button asChild>
              <Link href="/app/inbox">{translate("Back to Inbox", locale)}</Link>
            </Button>
          </div>
        </Card>
      </main>
    </IdiomaProvider>
  );
}
