"use client";

import { useT } from "@/hooks/i18n/useT";
import { usePrevisaoFunil } from "@/hooks/metrics/usePrevisaoFunil";
import { formatValorDoNegocio } from "@/lib/money";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Painel "Previsão" de `/app/metrics` (issue #1535) — mês × moeda.
 *
 * Três regras de honestidade que a apresentação não pode quebrar:
 *
 * 1. **Moeda diferente não soma.** Cada moeda tem a sua coluna de saldo; não
 *    existe total único na tela, porque não existe na regra
 *    (`lib/leads/previsao.ts`).
 * 2. **"Sem data" e "sem probabilidade" aparecem.** São o que falta calibrar,
 *    não zero: somá-los em silêncio faria a promessa sumir com o valor que não
 *    foi contado.
 * 3. **As duas parcelas nunca são somadas (#3602).** O valor ÚNICO (setup,
 *    implantação, matrícula) e a RECORRÊNCIA NOVA (a mensalidade) têm colunas
 *    próprias, com o mesmo par ponderado/bruto, e nenhuma célula mostra a soma
 *    das duas: elas entram em meses diferentes do caixa. Recorrência que não é
 *    mensal não vira número mensal — aparece à parte, com o valor real.
 */
export function PrevisaoPanel() {
  const t = useT();
  const { data, isLoading, isError } = usePrevisaoFunil();

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold">{t("Forecast")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
        </CardContent>
      </Card>
    );
  }

  if (isError || !data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold">{t("Forecast")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive">{t("Error loading the forecast.")}</p>
        </CardContent>
      </Card>
    );
  }

  const vazia =
    data.meses.length === 0 &&
    data.sem_data.length === 0 &&
    data.sem_probabilidade.length === 0;

  const dinheiro = (centavos: number, moeda: string) => formatValorDoNegocio(centavos, moeda);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold">{t("Forecast")}</CardTitle>
        <p className="text-xs text-muted-foreground">
          {data.fonte === "ia_quando_houver"
            ? t("Chance coming from the AI when available, and from the stage when not.")
            : t("Chance of closing set at each stage of the pipeline.")}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.truncado ? (
          // O corte é DITO. Sem esta frase, a soma de um recorte da carteira
          // pareceria a previsão inteira (#4322).
          <p className="text-xs text-warning-fg" data-testid="previsao-truncada">
            {t(
              "This pipeline has more open deals than the forecast can read. The values below are partial.",
            )}
          </p>
        ) : null}

        {vazia ? (
          <p className="text-sm text-muted-foreground">
            {t("No open deal with a value in this pipeline.")}
          </p>
        ) : null}

        {/* A caixa que rola é a da tabela, não a tela: as colunas das duas
            parcelas não quebram linha e passam dos 390px do celular. */}
        {data.meses.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th rowSpan={2} className="py-1 font-medium">
                    {t("Month")}
                  </th>
                  <th rowSpan={2} className="py-1 font-medium">
                    {t("Currency")}
                  </th>
                  <th colSpan={2} className="py-1 text-center font-medium">
                    {t("One-time value")}
                  </th>
                  <th colSpan={2} className="py-1 text-center font-medium">
                    {t("New recurring (monthly)")}
                  </th>
                  <th rowSpan={2} className="py-1 text-right font-medium">
                    {t("Deals")}
                  </th>
                </tr>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-1 text-right font-medium">{t("Weighted")}</th>
                  <th className="py-1 text-right font-medium">{t("Gross")}</th>
                  <th className="py-1 text-right font-medium">{t("Weighted")}</th>
                  <th className="py-1 text-right font-medium">{t("Gross")}</th>
                </tr>
              </thead>
              <tbody>
                {data.meses.map((faixa) => (
                  <tr key={`${faixa.moeda}-${faixa.mes}`} className="border-b border-border/50">
                    <td className="py-1 tabular-nums">{faixa.mes}</td>
                    <td className="py-1">{faixa.moeda}</td>
                    <td className="py-1 text-right tabular-nums">
                      {dinheiro(faixa.unico.ponderado_cents, faixa.moeda)}
                    </td>
                    <td className="py-1 text-right tabular-nums text-muted-foreground">
                      {dinheiro(faixa.unico.bruto_cents, faixa.moeda)}
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {dinheiro(faixa.recorrente_mensal.ponderado_cents, faixa.moeda)}
                    </td>
                    <td className="py-1 text-right tabular-nums text-muted-foreground">
                      {dinheiro(faixa.recorrente_mensal.bruto_cents, faixa.moeda)}
                    </td>
                    <td className="py-1 text-right tabular-nums">{faixa.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="pt-2 text-xs text-muted-foreground">
              {t(
                "The two parts are never added together: the one-time value counts once and the recurring value counts every month.",
              )}
            </p>
          </div>
        )}

        {data.sem_data.length > 0 && (
          <div className="text-sm">
            <p className="text-xs font-medium text-muted-foreground">
              {t("No expected date — included, but with no month on the timeline")}
            </p>
            {data.sem_data.map((balde) => (
              <p key={`sem-data-${balde.moeda}`} className="tabular-nums">
                {balde.moeda}: {dinheiro(balde.unico.ponderado_cents, balde.moeda)} ·{" "}
                {t("gross")} {dinheiro(balde.unico.bruto_cents, balde.moeda)} · {balde.n}{" "}
                {t("deals")}
                {balde.recorrente_mensal.bruto_cents > 0
                  ? ` · ${t("monthly recurring")}: ${t("Weighted")} ${dinheiro(
                      balde.recorrente_mensal.ponderado_cents,
                      balde.moeda,
                    )} · ${t("Gross")} ${dinheiro(balde.recorrente_mensal.bruto_cents, balde.moeda)}`
                  : null}
              </p>
            ))}
          </div>
        )}

        {data.sem_probabilidade.length > 0 && (
          <div className="text-sm">
            <p className="text-xs font-medium text-muted-foreground">
              {t("No chance set at the stage — needs calibration")}
            </p>
            {data.sem_probabilidade.map((balde) => (
              <p key={`sem-prob-${balde.moeda}`} className="tabular-nums">
                {balde.moeda}: {dinheiro(balde.unico.bruto_cents, balde.moeda)} · {balde.n}{" "}
                {t("deals")}
                {balde.recorrente_mensal.bruto_cents > 0
                  ? ` · ${t("monthly recurring")} ${t("Gross")} ${dinheiro(
                      balde.recorrente_mensal.bruto_cents,
                      balde.moeda,
                    )}`
                  : null}
              </p>
            ))}
          </div>
        )}

        {data.recorrencia_nao_mensal.length > 0 && (
          <div className="text-sm">
            <p className="text-xs font-medium text-muted-foreground">
              {t("Non-monthly recurring — not included in the monthly projection")}
            </p>
            {data.recorrencia_nao_mensal.map((balde) => (
              <p key={`fora-do-mes-${balde.moeda}`} className="tabular-nums">
                {balde.moeda}: {dinheiro(balde.bruto_cents, balde.moeda)} · {balde.n}{" "}
                {t("deals")}
              </p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
