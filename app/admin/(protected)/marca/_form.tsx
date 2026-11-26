"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateBranding } from "@/app/actions/settings/updateBranding";
import { CampoDeLogo } from "@/components/branding/CampoDeLogo";
import { CampoDoIconeDaAba } from "@/components/branding/CampoDoIconeDaAba";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cssDaMarca } from "@/lib/branding/css";
import { ehHexValido, K, normalizarHex } from "@/lib/branding/rampa";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import { resolverMarca } from "@/lib/branding/resolve";
import { envelopeDeSemente } from "@/lib/branding/schema";
import { platformBrandingSchema, type PlatformBrandingInput } from "@/lib/schemas/settings";

import { EstadoDaMarca } from "./_estado";
import { avisosDaMarca, type DistanciaAteSuaCor } from "@/lib/branding/linguagem";
import { TiraDeTons, type ItemDaLegenda } from "@/components/branding/TiraDeTons";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA } from "@/lib/auth/recusa-de-escrita-de-admin";

export interface MarcaGravada {
  readonly app_name: string | null;
  readonly logo_url: string | null;
  /**
   * The FILE uploaded through the screen. It is not sent by `Save`: it has its own
   * route (`/api/v1/marca/logo`) because the request is multipart and because …
   */
  readonly logo_path: string | null;
  readonly accent_hex: string | null;
  /** DARK THEME color (#2482) — paired with the above; `null` = only that color is used. */
  readonly accent_dark_hex: string | null;
  readonly show_powered_by: boolean;
}

interface Props {
  /** Row as stored in the database. Fields not edited here are returned unchanged on save. */
  readonly gravada: MarcaGravada;
  /** Name currently displayed by the installation — used as a placeholder, never fixed text. */
  readonly nomeEmVigor: string;
  /**
   * Logo CURRENTLY IN USE on this installation, already resolved by the server (uploaded
   * file takes precedence over the installation file URL).
   */
  readonly logoEmVigor: string | null;
  readonly logoEscuroEmVigor?: string | null;
  /** Tab icon uploaded on this screen (public URL), or `null` for the generated one. */
  readonly iconeDaAba?: string | null;
  /** What would appear WITHOUT the uploaded file — the URL in `.env`, if any. */
  readonly logoDoAmbiente: string | null;
  readonly origens: { readonly nome: string; readonly logoUrl: string; readonly cor: string };
  readonly definidoNestaTela: boolean;
  readonly fallbackEm: string | null;
  readonly fallbackMotivo: string | null;
}

/** Message by rejection code from the server action. */
const ERROR_MESSAGES: Record<string, string> = {
  ...MENSAGEM_DA_RECUSA_DE_ESCRITA,
  validation_failed: "Some field is not in the expected format.",
  unauthenticated: "Your session expired. Sign in again to save.",
  forbidden_role: "Only whoever administers the installation can change the brand.",
};

/** Medium gray for the visual picker while the field has no valid color yet. */
const NEUTRAL_PICKER_COLOR = "#808080";

export function FormularioDaMarca({
  gravada: saved,
  nomeEmVigor: effectiveName,
  logoEmVigor: effectiveLogo,
  logoEscuroEmVigor: effectiveDarkLogo,
  iconeDaAba: tabIcon,
  logoDoAmbiente: environmentLogo,
  origens: origins,
  definidoNestaTela: definedOnThisScreen,
  fallbackEm: fallbackAt,
  fallbackMotivo: fallbackReason,
}: Props) {
  const t = useT();
  const router = useRouter();
  const [name, setName] = useState(saved.app_name ?? "");
  const [hex, setHex] = useState(saved.accent_hex ?? "");
  const [darkHex, setDarkHex] = useState(saved.accent_dark_hex ?? "");
  const [technicalError, setTechnicalError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const hexLimpo = hex.trim();
  const hexValido = hexLimpo.length === 0 || ehHexValido(hexLimpo);
  const darkHexTrimmed = darkHex.trim();
  const isDarkHexValid = darkHexTrimmed.length === 0 || ehHexValido(darkHexTrimmed);

  /** The LIVE resolution, through the same path the server uses when rendering. */
  const resolvedBrand = useMemo(
    () =>
      resolverMarca(
        [
          {
            origem: "tela",
            cor: hexLimpo.length > 0 ? envelopeDeSemente(hexLimpo) : undefined,
            // The pair (#2482): the second seed enters through the SAME envelope and the
            // same validation — the preview shows what the server will emit.
            corEscura:
              darkHexTrimmed.length > 0 ? envelopeDeSemente(darkHexTrimmed) : undefined,
          },
        ],
        REGUA_DO_PRODUTO,
      ),
    [hexLimpo, darkHexTrimmed],
  );

  // The same serialization that decides whether the color reaches the page's `<style>` —
  // run here so the screen can say "this color would not be applied" BEFORE …
  const serialization = useMemo(() => cssDaMarca(resolvedBrand.cor), [resolvedBrand.cor]);

  const derived = resolvedBrand.cor?.derivada ?? null;
  /**
   * The DARK THEME derivation (#2482): with the second color, it is ANOTHER one — and the
   * preview must mark the shade dark mode will use, not the first color's.
   */
  const darkDerived = resolvedBrand.cor?.corEscura?.derivada ?? derived;

  /** Which step of the scale each role landed on. */
  const scaleSteps = useMemo(() => {
    // BOTH must be non-null: `darkDerived` is `?? derived`, so the
    // guard above narrows the wrong variable and TS cannot infer the pair.
    if (!derived || !darkDerived) return null;
    const preso = (index: number) => Math.max(0, Math.min(10, index));
    return {
      // The person's color occupies a step only when the scale was generated from
      // it. Neutral branding uses the product scale, and it is not there.
      suaCor: derived.origemDaRampa === "semente" ? K : null,
      claro: preso(REGUA_DO_PRODUTO.claro.indices.accent + derived.claro.deslocamento),
      escuro: preso(REGUA_DO_PRODUTO.escuro.indices.accent + darkDerived.escuro.deslocamento),
    };
  }, [derived, darkDerived]);

  // The distance is measured from THE PERSON'S COLOR, which is the reference for whoever
  // reads it — not from each mode's default shade, which is the engine's reference. …
  const distance = useMemo<DistanciaAteSuaCor>(() => {
    if (!scaleSteps || scaleSteps.suaCor === null) return { claro: null, escuro: null };
    const ownColor = scaleSteps.suaCor;
    return { claro: scaleSteps.claro - ownColor, escuro: scaleSteps.escuro - ownColor };
  }, [scaleSteps]);

  const warnings = useMemo(
    () => avisosDaMarca([...resolvedBrand.motivos, ...serialization.motivos], distance),
    [resolvedBrand.motivos, serialization.motivos, distance],
  );

  const legend = useMemo<ItemDaLegenda[]>(() => {
    if (!derived || !darkDerived || !scaleSteps) return [];
    return [
      {
        rotulo: t("Your color"),
        hex: derived.marca,
        indice: scaleSteps.suaCor,
        nota: scaleSteps.suaCor === null ? t("outside the scale — only used in the logo") : undefined,
      },
      { rotulo: t("Buttons in light mode"), hex: derived.claro.accent, indice: scaleSteps.claro },
      {
        rotulo: t("Buttons in dark mode"),
        // #2482: dark mode derives from the SECOND seed when it exists.
        // #2687:
        hex: darkDerived.escuro.accent,
        indice: scaleSteps.escuro,
        escala: darkDerived.rampa,
      },
    ];
  }, [derived, darkDerived, scaleSteps, t]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setTechnicalError(null);

    const candidate: PlatformBrandingInput = {
      app_name: name.trim() || null,
      // `logo_url` comes back AS IS, and remains non-editable here:
      logo_url: saved.logo_url,
      accent_hex: hexLimpo || null,
      // The color pair (#2482): empty becomes `null`, which means "erase" — both
      // themes go back to deriving from the main color.
      accent_dark_hex: darkHexTrimmed || null,
      // `logo_path` does NOT go in here, and the absence is the decision: whoever writes the
      // file is `/api/v1/marca/logo`, and this action's `upsert` does not include it …
      show_powered_by: saved.show_powered_by,
    };

    const parsed = platformBrandingSchema.safeParse(candidate);
    if (!parsed.success) {
      toast.error(t("Check the fields: some value is not in the expected format."));
      return;
    }

    startTransition(async () => {
      const result = await updateBranding(parsed.data);
      if (result.ok) {
        toast.success(t("Brand saved."));
        // This block's origin and alarm come from the server: without the refresh they
        // would keep describing the state from before saving.
        router.refresh();
        return;
      }
      toast.error(t(ERROR_MESSAGES[result.error] ?? "Couldn't save the brand right now."));
      // A rejection this screen cannot name cannot become just a generic toast:
      if (!ERROR_MESSAGES[result.error]) setTechnicalError(result.error);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
      <Card className="space-y-2 p-6">
        <Label htmlFor="app_name">{t("System name")}</Label>
        <Input
          id="app_name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={effectiveName}
          maxLength={120}
          autoComplete="off"
        />
        {/*
          This sentence must remain TRUE while the debt exists, and it has already
          aged TWICE. First it said that "the menu still shows the installation
          file name", which stopped being true when the menu started
          preferring the organization's own name (`components/shell/Sidebar.tsx`).
          Then it said that the menus and the recovery codes file
          remained in the installation file, which stopped being true when
          `<PublicEnvScript/>` started injecting the RESOLVED brand instead of
          raw `env.APP_NAME`.

          Now it has aged a THIRD time, and it is worth recording why: it said that
          the 4 client components (the two menus, the recovery codes panel,
          and the Nuvemshop screen) read `window.__PUBLIC_ENV__`. They did
          read it — and that was a DEFECT, not a path. `branding()` reads
          `window.__PUBLIC_ENV__` in the browser and `process.env` on the server, and
          injecting the resolved brand made the two diverge: in the SSR of a
          `"use client"` there is no `window`, so the server rendered the
          installation file name and the browser hydrated the one from the database — React #418
          on every screen. Today those 4 receive the brand by PROP
          (`useMarcaDaInstalacao`, fed by the root layout), so they keep
          showing the database, and both sides agree.

          Measured NOW, across the call sites of `branding()`: none is a client
          component (there is a ratchet in
          `tests/unit/marca-sem-divergencia-de-hidratacao.test.tsx`). Login
          now uses `marcaDaSaida(null)` to follow the installation brand;
          signup, initial setup, and legal text still use the environment
          value.
        */}
        <p className="text-xs text-text-muted">
          {t(
            "Leave blank to go back to the default name. This name already appears in the browser tab title, on the login screen, in the side menus, in the emails the system sends (for companies that haven't set their own name), in the two-factor authentication app, and in the recovery codes file the user downloads. It does NOT yet reach the signup screens or the initial setup screens: those still use the name recorded in the server's install file until the next stack update.",
          )}
        </p>
      </Card>

      <Card className="space-y-4 p-6">
        <div className="space-y-2">
          <Label htmlFor="accent_hex">{t("Brand color")}</Label>
          <div className="flex items-center gap-3">
            {/* Shortcut, never the main control: the browser picker chooses
                ONE pixel and does not show what the system does with it. The
                strip below is what teaches. */}
            <label
              className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-sm border border-border"
              style={{
                backgroundColor: ehHexValido(hexLimpo)
                  ? normalizarHex(hexLimpo)
                  : NEUTRAL_PICKER_COLOR,
              }}
            >
              <span className="sr-only">{t("Choose the color visually")}</span>
              <input
                type="color"
                value={ehHexValido(hexLimpo) ? normalizarHex(hexLimpo) : NEUTRAL_PICKER_COLOR}
                onChange={(e) => setHex(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <Input
              id="accent_hex"
              value={hex}
              onChange={(e) => setHex(e.target.value)}
              placeholder="#7a5cd6"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={!hexValido}
              aria-describedby="ajuda-da-cor"
              className="w-36 font-mono"
            />
            {hexLimpo.length > 0 && !hexValido ? (
              <span className="text-sm text-error-fg">
                {t("Use a color code like #7a5cd6.")}
              </span>
            ) : null}
          </div>
          <p id="ajuda-da-cor" className="text-xs text-text-muted">
            {t("Leave blank to go back to the system's default color.")}
          </p>
        </div>

        {/*
          The color PAIR (#2482), the same way the logo was already a pair up
          here. The same control, the same validation, the same serialization — only
          which theme the seed applies to changes.
        */}
        <div className="space-y-2">
          <Label htmlFor="accent_dark_hex">
            {t("Brand color in dark theme (optional)")}
          </Label>
          <div className="flex items-center gap-3">
            <label
              className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-sm border border-border"
              style={{
                backgroundColor: ehHexValido(darkHexTrimmed)
                  ? normalizarHex(darkHexTrimmed)
                  : NEUTRAL_PICKER_COLOR,
              }}
            >
              <span className="sr-only">{t("Choose the color visually")}</span>
              <input
                type="color"
                value={
                  ehHexValido(darkHexTrimmed)
                    ? normalizarHex(darkHexTrimmed)
                    : NEUTRAL_PICKER_COLOR
                }
                onChange={(e) => setDarkHex(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <Input
              id="accent_dark_hex"
              value={darkHex}
              onChange={(e) => setDarkHex(e.target.value)}
              placeholder="#7a5cd6"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={!isDarkHexValid}
              aria-describedby="ajuda-da-cor-escura"
              className="w-36 font-mono"
            />
            {darkHexTrimmed.length > 0 && !isDarkHexValid ? (
              <span className="text-sm text-error-fg">
                {t("Use a color code like #7a5cd6.")}
              </span>
            ) : null}
          </div>
          <p id="ajuda-da-cor-escura" className="text-xs text-text-muted">
            {t("Leave blank so both modes use the color above.")}
          </p>
        </div>

        {derived ? (
          <div className="space-y-2">
            <p className="text-sm text-text-muted">
              {t(
                "From your color, the system builds this scale and picks, from it, the shade that goes on the buttons:",
              )}
            </p>
            <TiraDeTons tons={derived.rampa} legenda={legend} />
            {/* Product design fact, not a diagnosis of this color: dark mode
                starts from a lighter shade of the scale by construction. Without
                this line, seeing two different shades marked on the strip looks like
                a system inconsistency. */}
            <p className="text-xs text-text-muted">
              {t(
                "In dark mode the system naturally uses a lighter shade from the scale, so the color doesn't get lost on the dark background.",
              )}
            </p>
          </div>
        ) : (
          <p className="text-sm text-text-muted">
            {t("With no color set, the system uses its default color.")}
          </p>
        )}
      </Card>

      {/*
        The logo in its OWN card, and not next to the name: it does not go through the
        Save button. Mixing it with the fields that do would teach that the file only takes effect
        after saving — and the person would leave the screen thinking they lost the upload.
      */}
      <Card className="space-y-4 p-6">
        <CampoDeLogo
          escopo="instalacao"
          // Literal, never memoized: this object's identity is what tells the
          // field that there was a NEW render from the server. See CampoDeLogo's Props.
          logoDaCamada={{
            url: saved.logo_path ? effectiveLogo : null,
            escuraUrl: effectiveDarkLogo,
          }}
          logoHerdado={environmentLogo}
          origemDoHerdado="from the server's install file"
          nomeEmVigor={effectiveName}
        />
        {/* Same card as the logo: it also uploads immediately, without going through Save.
            Literal, never memoized — see the header of CampoDoIconeDaAba. */}
        <CampoDoIconeDaAba iconeDaCamada={{ url: tabIcon ?? null }} />
      </Card>

      <EstadoDaMarca
        origens={origins}
        definidoNestaTela={definedOnThisScreen}
        fallbackEm={fallbackAt}
        fallbackMotivo={fallbackReason}
        derivada={derived}
        derivadaEscura={darkDerived}
        avisos={warnings}
        seriaAplicada={serialization.css !== null}
      />

      <div className="flex items-center justify-end gap-3">
        {technicalError ? (
          <span className="font-mono text-xs text-text-muted">{technicalError}</span>
        ) : null}
        <Button type="submit" disabled={isPending || !hexValido || !isDarkHexValid}>
          {isPending ? t("Saving…") : t("Save")}
        </Button>
      </div>
    </form>
  );
}
