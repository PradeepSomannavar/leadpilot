import Link from "next/link";

import { outputBranding } from "@/lib/branding/exit";
import { createClient } from "@/lib/supabase/server";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { translate } from "@/lib/i18n/dicionario";

export default async function LegalLayout({ children }: { children: React.ReactNode }) {
  const marca = await outputBranding(null);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const idioma = await visitorLanguage(
    (user?.user_metadata?.locale as string | undefined) ?? null,
  );

  return (
    <IdiomaProvider locale={idioma}>
      <div className="min-h-screen bg-muted/40">
        <header className="border-b bg-background">
          <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-6 py-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">{marca.nome}</p>
            <Link href="/login" className="text-sm underline underline-offset-2">
              {translate("Back", idioma)}
            </Link>
          </div>
        </header>
        <main className="mx-auto w-full max-w-3xl px-6 py-10">
          <article className="space-y-6 rounded-lg border bg-background p-8 text-sm leading-relaxed">
            {children}
          </article>
        </main>
      </div>
    </IdiomaProvider>
  );
}
