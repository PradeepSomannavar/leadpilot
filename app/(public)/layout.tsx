import { LogotipoDoProduto } from "@/components/branding/MarcaDoProduto";
import { marcaEhADoProduto } from "@/lib/branding";
import { outputBranding } from "@/lib/branding/saida";
import { createClient } from "@/lib/supabase/server";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";

/** The shell for access screens — login, sign-up, recovery, MFA, and access confirmation. */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const brand = await outputBranding(null);
  // Most of these screens run BEFORE login (there is no user), but
  // two — `/login/mfa` and, in part, `/login/recovery` — run with a session …
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const locale = await idiomaDoVisitante((user?.user_metadata?.locale as string | undefined) ?? null);

  return (
    <IdiomaProvider locale={locale}>
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm space-y-6">
          {brand.logoUrl || brand.logoDarkUrl ? (
            <div className="flex justify-center">
              {/*
                <img> instead of next/image for the same reason as in the sidebar: the URL
                belongs to the operator and `next/image` requires a domain allowlist
                fixed at BUILD time — the prebuilt self-host image would reject the
                operator's domain. Maximum height of 80 px and maximum width of 192 px, without distorting
                artwork with an unknown aspect ratio or upscaling small files.

                The `alt` uses the name from THIS resolution (`brand.nome`), not from
                `branding()`: it describes the image actually shown, and using a
                name from another source would describe a brand other than the one in the logo.

                The `data-testid` is read by `tests/e2e/marca-logo.spec.ts`, which proves
                that the COMPANY logo does not leak here. Without it, the spec fell back to the
                "first <img> on the page", and a negative assertion with a broad selector
                passes on its own as soon as another image appears on screen.
              */}
              <div
                className={
                  brand.logoDarkUrl
                    ? "rounded-md"
                    : "rounded-md dark:bg-white dark:px-3 dark:py-2 dark:shadow-sm"
                }
              >
                {brand.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    data-testid="logo-da-fachada"
                    src={brand.logoUrl}
                    alt={brand.nome}
                    className={
                      brand.logoDarkUrl
                        ? "h-auto max-h-20 w-auto max-w-[12rem] object-contain dark:hidden"
                        : "h-auto max-h-20 w-auto max-w-[12rem] object-contain"
                    }
                  />
                ) : (
                  <span className="dark:hidden">{brand.nome}</span>
                )}
                {brand.logoDarkUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    data-testid="logo-escuro-da-fachada"
                    src={brand.logoDarkUrl}
                    alt={brand.nome}
                    className="hidden h-auto max-h-20 w-auto max-w-[12rem] object-contain dark:block"
                  />
                ) : null}
              </div>
            </div>
          ) : marcaEhADoProduto({ name: brand.nome, logoUrl: null }) ? (
            <div className="flex justify-center">
              <LogotipoDoProduto nome={brand.nome} className="h-12 w-auto" />
            </div>
          ) : null}
          {children}
        </div>
      </div>
    </IdiomaProvider>
  );
}
