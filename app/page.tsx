import Link from "next/link";
import { redirect } from "next/navigation";

import { ProductLogo } from "@/components/branding/ProductBranding";
import { outputBranding } from "@/lib/branding/exit";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/app");

  const marca = await outputBranding(null);
  const idioma = await visitorLanguage(null);
  const t = (texto: string) => translate(texto, idioma);

  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b bg-background">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-6 py-4">
          <ProductLogo nome={marca.nome} />
          <Link
            href="/login"
            className="rounded-full bg-accent px-4 py-1.5 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
          >
            {t("Log in")}
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-6 px-6 py-12">
        <div className="space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight">{marca.nome}</h1>
          <p className="text-lg text-muted-foreground">
            {t("Support and sales over WhatsApp, with artificial intelligence agents.")}
          </p>
        </div>

        <p className="leading-relaxed">
          {marca.nome}{" "}
          {t(
            "brings together in one place the conversations with customers, the sales pipeline, the appointment calendar and artificial intelligence agents that reply, qualify interest and hand the conversation to a person when needed.",
          )}
        </p>

        <p className="leading-relaxed">
          {t("When the company connects Google Calendar,")} {marca.nome}{" "}
          {t(
            "shows calendar availability and creates, changes and cancels appointments requested by the person themselves. When it connects Google Ads, it reports back to the ad the sales it brought in. The use of Google data is described in the",
          )}{" "}
          <Link href="/legal/privacy#dados-do-google" className="underline underline-offset-2">
            {t("Privacy Policy")}
          </Link>
          .
        </p>
      </main>

      <footer className="border-t bg-background">
        <nav className="mx-auto flex w-full max-w-3xl flex-wrap gap-x-6 gap-y-2 px-6 py-4 text-sm">
          <Link href="/legal/privacy" className="underline underline-offset-2">
            {t("Privacy Policy")}
          </Link>
          <Link href="/legal/terms" className="underline underline-offset-2">
            {t("Terms of Use")}
          </Link>
        </nav>
      </footer>
    </div>
  );
}
