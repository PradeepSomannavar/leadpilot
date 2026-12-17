import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";
import { signOut } from "@/app/actions/auth/signOut";

export const metadata = { title: "Access revoked" };

/** Terminal screen for someone who HAD access but no longer does. */
export default async function AccessRevokedPage() {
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
        <Card className="w-full max-w-md space-y-4 p-8 text-center">
          <h1 className="text-2xl font-semibold">{translate("Access revoked", locale)}</h1>
          <p className="text-sm text-muted-foreground">
            {translate(
              "Your access to this organization has been removed. If you believe this is a mistake, talk to whoever administers the company — only they can restore it.",
              locale,
            )}
          </p>
          {/*
            This screen was a DEAD END. Observed in production on 2026-09-10: someone whose
            access was revoked and who received a new invitation signs in, lands here before
            they can use the invitation, and sees only the Log out button — with a valid link
            in hand and no indication that it works.

            The invitation URL is OUTSIDE the restricted area (it is in
            `lib/auth/public-paths.ts`), so opening the link from here works. All that
            was missing was someone saying so.
          */}
          <p className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20">
            {translate(
              "Got a new invite? Open the link that arrived in your email — it works even with this screen open, and it restores your access.",
              locale,
            )}
          </p>
          <form action={signOut}>
            <Button type="submit" className="w-full">
              {translate("Log out", locale)}
            </Button>
          </form>
        </Card>
      </main>
    </IdiomaProvider>
  );
}
