"use client";

/** The STATUS block — satisfying Sistema Vivo invariant 6. */

import type { Marca, TokensDoTema } from "@/lib/branding/contraste";
import { Card } from "@/components/ui/card";

import { motivosDoFallback, type Aviso, type Tom } from "@/lib/branding/linguagem";
import { useT } from "@/hooks/i18n/useT";

const CLASSE_DO_TOM: Record<Tom, string> = {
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
  readonly derivada: Marca | null;
  /**
   * Derived color for the DARK THEME: the second color when present
   * (#2482), otherwise the same `derivada`.
   */
  readonly derivadaEscura: Marca | null;
  readonly avisos: readonly Aviso[];
  /** `false` when serialization would reject this color — it would not reach the screen. */
  readonly seriaAplicada: boolean;
}

/** The pair that matters to readers: text displayed ON TOP of the button color. */
function contrasteDoTexto(tokens: TokensDoTema) {
  return tokens.pares.find((p) => p.papel === "--color-accent-fg") ?? null;
}

function LinhaDeContraste({ rotulo, tokens }: { rotulo: string; tokens: TokensDoTema }) {
  const t = useT();
  const par = contrasteDoTexto(tokens);
  if (!par) return null;
  return (
    <li className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-text-muted">{rotulo}:</span>
      <span className="font-mono text-text">{par.razao.toFixed(1).replace(".", ",")}:1</span>
      <span className={par.passa ? "text-success-fg" : "text-error-fg"}>
        {par.passa ? t("passes AA") : t("below the AA minimum")}
      </span>
    </li>
  );
}

function origemEmPortugues(
  origem: string,
  definidoNestaTela: boolean,
  t: (texto: string) => string = (texto) => texto,
): string {
  // `database` with `seeded_from_env` enabled is NOT anyone's choice: it is the
  // installation file value copied into the table on first read.
  if (origem === "banco") {
    return definidoNestaTela
      ? t("set on this screen")
      : t("came from the server's install file");
  }
  if (origem === "env") return t("came from the server's install file");
  return t("system default");
}

function LinhaDeOrigem({ campo, valor }: { campo: string; valor: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border py-2 last:border-b-0">
      <span className="text-sm text-text">{campo}</span>
      <span className="text-sm text-text-muted">{valor}</span>
    </div>
  );
}

export function EstadoDaMarca({
  origens,
  definidoNestaTela,
  fallbackEm,
  fallbackMotivo,
  derivada,
  derivadaEscura,
  avisos,
  seriaAplicada,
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

      {/* A moldura usa `border-error` puro, e não `border-error-fg/30` como duas
          telas vizinhas fazem: MEDIDO no CSS gerado do build, o modificador de
          opacidade sobre uma cor vinda de `var()` não produz regra nenhuma no
          Tailwind 3.4 — aquelas telas estão sem borda e ninguém percebeu. Um
          alarme não é o lugar de repetir esse erro. */}
      {fallbackEm ? (
        <Card className="border-error bg-error-bg p-4">
          <p className="text-sm font-semibold text-error-fg">
            {t("Your brand is not being applied.")}
          </p>
          <p className="mt-1 text-sm text-text">
            {t("Since")} {fallbackEm} {t("the system went back to using its default colors.")}
          </p>
          <ul className="mt-2 space-y-1">
            {motivosDoFallback(fallbackMotivo).map((aviso) => (
              <li key={aviso.texto} className="text-sm text-text-muted">
                {t(aviso.texto)}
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
          <LinhaDeOrigem
            campo={t("System name")}
            valor={origemEmPortugues(origens.nome, definidoNestaTela, t)}
          />
          <LinhaDeOrigem
            campo={t("Logo")}
            valor={origemEmPortugues(origens.logoUrl, definidoNestaTela, t)}
          />
          <LinhaDeOrigem
            campo={t("Color")}
            valor={origemEmPortugues(origens.cor, definidoNestaTela, t)}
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
            <LinhaDeContraste rotulo={t("In light mode")} tokens={derivada.claro} />
            <LinhaDeContraste rotulo={t("In dark mode")} tokens={(derivadaEscura ?? derivada).escuro} />
          </ul>

          <h3 className="mt-5 text-sm font-medium text-text">{t("What the system adjusted")}</h3>
          {/* O caso "nada mudou" NÃO diz "sua cor é usada exatamente como você
              escolheu": no modo escuro o produto usa um tom mais claro da
              escala por desenho, e a frase absoluta seria desmentida pela
              própria tira logo acima. */}
          {avisos.length === 0 ? (
            <p className="mt-1 text-sm text-text-muted">
              {t("Nothing was adjusted — the scale above shows where your color fits in.")}
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {avisos.map((aviso) => (
                <li key={aviso.texto} className={`text-sm ${CLASSE_DO_TOM[aviso.tom]}`}>
                  {t(aviso.texto)}
                </li>
              ))}
            </ul>
          )}

          {!seriaAplicada ? (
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
