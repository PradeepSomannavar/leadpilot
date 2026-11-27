import { notFound } from "next/navigation";

import { CssPersonalizado } from "./_css-personalizado";
import { TemaDaPlataforma } from "./_tema-da-plataforma";
import { loadAuthUser } from "@/lib/auth/server";
import {
  cssPersonalizadoDaInstalacao,
  cssPersonalizadoEscuroDaInstalacao,
  validarCssPersonalizado,
} from "@/lib/branding/css-personalizado";
import { marcaDaInstalacao } from "@/lib/branding/instalacao";
import { logoDaCamada } from "@/lib/branding/logo";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import { camadaDaInstalacao, camadaDoAmbiente, resolverMarca } from "@/lib/branding/resolve";
import { env } from "@/lib/env";
import {
  idDoTemaDaPlataforma,
  temasInstaladosDaPlataforma,
} from "@/lib/extensions/tema-da-plataforma";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";

import { FormularioDaMarca } from "./_form";

export const metadata = { title: "Installation branding" };
export const dynamic = "force-dynamic";

/** Format the alarm timestamp HERE on the server and send the ready-to-use string. */
function readableTimestamp(iso: string | null, language: string): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(language, {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** The screen where the installation owner changes the product branding. */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();
  const language = normalizarIdioma(user.locale);

  const [row, customCss, darkCustomCss, installedThemes, selectedTheme] =
    await Promise.all([
      marcaDaInstalacao(),
      cssPersonalizadoDaInstalacao(),
      cssPersonalizadoEscuroDaInstalacao(),
      temasInstaladosDaPlataforma(),
      idDoTemaDaPlataforma(),
    ]);
  // Each field has its OWN scope: the layout applies the same prefix, so the
  // screen reports exactly what is active (or the error for the right field).
  const cssValidation = validarCssPersonalizado(customCss, "claro");
  const darkCssValidation = validarCssPersonalizado(darkCustomCss, "escuro");
  // The SAME stack as `app/layout.tsx` — database first, installation file below.
  const brand = resolverMarca([camadaDaInstalacao(row), camadaDoAmbiente(env)], REGUA_DO_PRODUTO);

  // What would appear WITHOUT the uploaded file — the SAME stack with
  // `logo_path` cleared, not an isolated read of `APP_LOGO_URL`.
  const withoutUploadedFile = resolverMarca(
    [camadaDaInstalacao(row ? { ...row, logo_path: null } : null), camadaDoAmbiente(env)],
    REGUA_DO_PRODUTO,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Branding", language)}</h1>
        <p className="mt-1 text-sm text-text-muted">
          {traduzir(
            "The name and color that this system shows everyone who uses this installation.",
            language,
          )}
        </p>
      </div>

      <FormularioDaMarca
        gravada={{
          app_name: row?.app_name ?? null,
          logo_url: row?.logo_url ?? null,
          logo_path: row?.logo_path ?? null,
          accent_hex: row?.accent_hex ?? null,
          accent_dark_hex: row?.accent_dark_hex ?? null,
          // `true` is the column default: even without a row, this is what the
          // `upsert` would write.
          show_powered_by: row?.show_powered_by ?? true,
        }}
        nomeEmVigor={brand.name}
        logoEmVigor={brand.logoUrl}
        logoEscuroEmVigor={brand.logoDarkUrl}
        // Same path-to-logo-URL conversion; `null` when no file was uploaded.
        iconeDaAba={logoDaCamada(row?.favicon_path, null)}
        logoDoAmbiente={withoutUploadedFile.logoUrl}
        origens={brand.origens}
        // When `seeded_from_env` is set, this row was copied from the
        // installation file, not chosen by someone on this screen. No row is not a choice either.
        definidoNestaTela={row !== null && !row.seeded_from_env}
        fallbackEm={readableTimestamp(row?.fallback_at ?? null, tagDeIdioma(language))}
        fallbackMotivo={row?.fallback_reason ?? null}
      />
      <TemaDaPlataforma
        // Only what the selector displays: the platform READ checks the ID in
        // the database on every render, so the screen need not pass the whole theme.
        temas={installedThemes.map((installedTheme) => ({
          instalacaoId: installedTheme.instalacaoId,
          rotulo: installedTheme.rotulo,
          versao: installedTheme.versao,
          paleta: installedTheme.tema.palette,
        }))}
        escolhido={selectedTheme}
      />
      <CssPersonalizado
        gravado={customCss}
        gravadoEscuro={darkCustomCss}
        erroAtual={cssValidation.erro}
        erroAtualEscuro={darkCssValidation.erro}
      />
    </div>
  );
}
