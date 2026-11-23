import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";

export const metadata = { title: "Access denied — Platform Admin" };

export default async function AdminForbiddenPage() {
  // This page does not call `requirePlatformAdmin()` because it is the redirect
  // destination. Resolve the language directly, without using the `IdiomaProvider` …
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const locale = normalizarIdioma(
    (user?.user_metadata?.locale as string | undefined) ?? null,
  );

  // Translating the text is not enough: only an `IdiomaProvider` corrects the
  // root layout's `<html lang="pt-BR">`, and this screen has none.
  return (
    <IdiomaProvider locale={locale}>
      <main className="flex min-h-screen items-center justify-center p-8">
        <Card className="w-full max-w-lg p-8 text-center">
          <h1 className="text-2xl font-semibold">{traduzir("Access denied", locale)}</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            {traduzir(
              "This area is restricted to platform administrators with active MFA. If you believe this is a mistake, contact the operations team.",
              locale,
            )}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            <Button asChild variant="outline">
              <Link href="/">{traduzir("Start", locale)}</Link>
            </Button>
            <Button asChild>
              <Link href="/app">{traduzir("Back to /app", locale)}</Link>
            </Button>
          </div>
        </Card>
      </main>
    </IdiomaProvider>
  );
}
