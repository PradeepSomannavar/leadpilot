"use client";

/** The STATUS block — satisfying Sistema Vivo invariant 6. */

import type { DerivedBranding, ThemeTokens } from "@/lib/branding/contraste";
import { Card } from "@/components/ui/card";

import { fallbackReasons, type Notice, type Tone } from "@/lib/branding/linguagem";
import { useT } from "@/hooks/i18n/useT";

const TONE_CLASS: Record<Tone, string> = {
  informativo: "text-text-muted",
  atencao: "text-warning-fg",
  problema: "text-error-fg",
};

interface Props {
  /** Which layer each SAVED field came from (`database`, `env`, or `default`). */
  readonly origens: { readonly nome: string; readonly logoUrl: string; readonly cor: string };
  /** `false` when the database row is only a copy of the installation file. */
  readonly definidoNestaTela: boolean;
  /** Already formatted on the server — client formatting would differ from served HTML. */
  readonly fallbackEm: string | null;
  readonly fallbackMotivo: string | null;
  /** Derived color currently IN THE FIELD. `null` = empty field or invalid color. */
  readonly derivada: DerivedBranding | null;
  /**
   * Derived color for the DARK THEME: the second color when present
   * (#2482), otherwise the same `derivada`.
   */
  readonly derivadaEscura: DerivedBranding | null;
  readonly avisos: readonly Notice[];
  /** `false` when serialization would reject this color — it would not reach the screen. */
  readonly seriaAplicada: boolean;
}

/** The pair that matters to readers: text displayed ON TOP of the button color. */
function textContrast(tokens: ThemeTokens) {
  return tokens.pares.find((p) => p.papel === "--color-accent-fg") ?? null;
}

function ContrastRow({ rotulo: label, tokens }: { rotulo: string; tokens: ThemeTokens }) {
  const t = useT();
  const pair = textContrast(tokens);
  if (!pair) return null;
  return (
    <li className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-text-muted">{label}:</span>
      <span className="font-mono text-text">{pair.razao.toFixed(1).replace(".", ",")}:1</span>
      <span className={pair.passa ? "text-success-fg" : "text-error-fg"}>
        {pair.passa ? t("passes AA") : t("below the AA minimum")}
      </span>
    </li>
  );
}

function originLabel(
  origem: string,
  definedOnThisScreen: boolean,
  t: (text: string) => string = (text) => text,
): string {
  // `database` with `seeded_from_env` enabled is NOT anyone's choice: it is the
  // installation file value copied into the table on first read.
  if (origem === "banco") {
    return definedOnThisScreen
      ? t("set on this screen")
      : t("came from the server's install file");
  }
  if (origem === "env") return t("came from the server's install file");
  return t("system default");
}

function OriginRow({ campo: fieldLabel, valor: value }: { campo: string; valor: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border py-2 last:border-b-0">
      <span className="text-sm text-text">{fieldLabel}</span>
      <span className="text-sm text-text-muted">{value}</span>
    </div>
  );
}

export function EstadoDaMarca({
  origens,
  definidoNestaTela: definedOnThisScreen,
  fallbackEm,
  fallbackMotivo,
  derivada,
  derivadaEscura: darkDerived,
  avisos: warnings,
  seriaAplicada: wouldBeApplied,
}: Props) {
  const t = useT();
  return (
    <section className="space-y-4" aria-labelledby="estado-da-marca">
      <div>
        <h2 id="estado-da-marca" className="text-base font-semibold tracking-tight text-text">
          {t("Current state")}
        </h2>
        <p className="text-sm text-text-muted">
          {t("What the system is using, what it measured, and what it adjusted on its own.")}
        </p>
      </div>

      {/* The frame uses pure `border-error`, not `border-error-fg/30` like two
          neighboring screens do: MEASURED in the build's generated CSS, the
          opacity modifier over a color coming from `var()` produces no rule at all in
          Tailwind 3.4 — those screens are without a border and nobody noticed. An
          alarm is not the place to repeat that mistake. */}
      {fallbackEm ? (
        <Card className="border-error bg-error-bg p-4">
          <p className="text-sm font-semibold text-error-fg">
            {t("Your brand is not being applied.")}
          </p>
          <p className="mt-1 text-sm text-text">
            {t("Since")} {fallbackEm} {t("the system went back to using its default colors.")}
          </p>
          <ul className="mt-2 space-y-1">
            {fallbackReasons(fallbackMotivo).map((warning) => (
              <li key={warning.texto} className="text-sm text-text-muted">
                {t(warning.texto)}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-text-muted">
            {t("Saving a valid color here clears this alert.")}
          </p>
        </Card>
      ) : null}

      <Card className="p-4">
        <h3 className="text-sm font-medium text-text">{t("Where each thing comes from")}</h3>
        <div className="mt-2">
          <OriginRow
            campo={t("System name")}
            valor={originLabel(origens.nome, definedOnThisScreen, t)}
          />
          <OriginRow
            campo={t("Logo")}
            valor={originLabel(origens.logoUrl, definedOnThisScreen, t)}
          />
          <OriginRow
            campo={t("Color")}
            valor={originLabel(origens.cor, definedOnThisScreen, t)}
          />
        </div>
        <p className="mt-3 text-xs text-text-muted">
          {t(
            "The logo is still changed in the server's install file. This screen shows where it comes from so the value doesn't seem to have disappeared.",
          )}
        </p>
      </Card>

      {derivada ? (
        <Card className="p-4">
          <h3 className="text-sm font-medium text-text">{t("The text on top of the buttons")}</h3>
          <p className="mt-1 text-xs text-text-muted">
            {t(
              "The higher the number, the easier it is to read. AA is the internationally recommended minimum for text.",
            )}
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            <ContrastRow rotulo={t("In light mode")} tokens={derivada.claro} />
            <ContrastRow rotulo={t("In dark mode")} tokens={(darkDerived ?? derivada).escuro} />
          </ul>

          <h3 className="mt-5 text-sm font-medium text-text">{t("What the system adjusted")}</h3>
          {/* The "nothing changed" case does NOT say "your color is used exactly as you
              chose": in dark mode the product uses a lighter shade of the
              scale by design, and the absolute sentence would be contradicted by
              the strip right above. */}
          {warnings.length === 0 ? (
            <p className="mt-1 text-sm text-text-muted">
              {t("Nothing was adjusted — the scale above shows where your color fits in.")}
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {warnings.map((warning) => (
                <li key={warning.texto} className={`text-sm ${TONE_CLASS[warning.tom]}`}>
                  {t(warning.texto)}
                </li>
              ))}
            </ul>
          )}

          {!wouldBeApplied ? (
            <p className="mt-3 text-sm text-error-fg">
              {t(
                "As it is, this color wouldn't reach the screen: the system would keep using its default colors.",
              )}
            </p>
          ) : null}
        </Card>
      ) : null}
    </section>
  );
}
