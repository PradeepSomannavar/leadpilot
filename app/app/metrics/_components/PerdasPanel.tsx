"use client";

/**
 * Relatório "PERDAS" (issue #1537) — por motivo, por categoria e pela etapa de
 * onde o negócio saiu, em quantidade e em valor POR MOEDA.
 *
 * As tabelas são as chaves de `agruparPerdas`, na ordem que ela devolve (maior
 * primeiro): a conta mora em `lib/metrics/perdas.ts`, testada, e esta tela só
 * apresenta — reimplementar a soma aqui faria a tela e o teste dizerem coisas
 * diferentes.
 *
 * Só manager+ (a rota é manager+): é o funil inteiro, não o pedaço de quem
 * olha.
 */
import { useT } from "@/hooks/i18n/useT";
import { rotuloDoMotivoDePerda } from "@/lib/schemas/leads";
import { SEM_CATEGORIA, SEM_ETAPA, SEM_MOEDA, SEM_MOTIVO } from "@/lib/metrics/perdas";
import { usePerdasMetrics } from "@/hooks/metrics/usePerdasMetrics";
import { formatValorDoNegocio } from "@/lib/money";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function formataMoeda(moeda: string, cents: number): string {
  if (!/^[A-Z]{3}$/.test(moeda)) return "—";
  return formatValorDoNegocio(cents, moeda);
}

/** Os rótulos que o SERVIDOR põe no lugar da ausência: texto do produto, traduzível. */
const SENTINELAS = new Set<string>([SEM_MOTIVO, SEM_CATEGORIA, SEM_ETAPA, SEM_MOEDA]);

function Bloco({
  titulo,
  linhas,
  coluna,
  rotulo = (chave) => chave,
}: {
  titulo: string;
  linhas: Array<{ chave: string; quantidade: number }>;
  coluna: string;
  /** O que exibir no lugar da chave; nome de etapa e motivo próprio são dado. */
  rotulo?: (chave: string) => string;
}) {
  const t = useT();
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{t(titulo)}</h3>
      {linhas.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No losses in the window.")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t(coluna)}</TableHead>
              <TableHead className="text-right">{t("Deals")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {linhas.map((linha) => (
              <TableRow key={linha.chave}>
                <TableCell className="max-md:wrap-anywhere md:truncate">
                  {SENTINELAS.has(linha.chave) ? t(linha.chave) : rotulo(linha.chave)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{linha.quantidade}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

export function PerdasPanel() {
  const t = useT();
  const { data, isLoading, isError } = usePerdasMetrics();
  if (isLoading) return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;
  if (isError || !data)
    return <p className="text-sm text-destructive">{t("Error loading the loss report.")}</p>;

  const relatorio = data.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("Losses")}</CardTitle>
        <p className="text-xs text-muted-foreground">
          {t("By reason, category, and exit stage — quantity and value by currency.")}
          {relatorio.truncado ? ` ${t("Cut off at the read limit.")}` : ""}
        </p>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-3">
        <Bloco
          titulo="By reason"
          linhas={relatorio.porMotivo}
          coluna="Reason"
          rotulo={(motivo) => {
            const canonico = rotuloDoMotivoDePerda(motivo);
            return canonico === motivo ? motivo : t(canonico);
          }}
        />
        <Bloco titulo="By category" linhas={relatorio.porCategoria} coluna="Category" />
        <Bloco titulo="By exit stage" linhas={relatorio.porEtapa} coluna="Stage" />

        <div className="space-y-2 md:col-span-3">
          <h3 className="text-sm font-semibold">{t("Value by currency")}</h3>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("Currency")}</TableHead>
                <TableHead className="text-right">{t("Deals")}</TableHead>
                <TableHead className="text-right">{t("Value")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {relatorio.porMoeda.map((m) => (
                <TableRow key={m.moeda}>
                  <TableCell>{m.moeda === SEM_MOEDA ? t(SEM_MOEDA) : m.moeda}</TableCell>
                  <TableCell className="text-right tabular-nums">{m.quantidade}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formataMoeda(m.moeda, m.valor_cents)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            {t("Currencies are never added together: each bucket is the total for its own currency.")}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
