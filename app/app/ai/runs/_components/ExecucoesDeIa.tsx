"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

/** A tela de execuções de IA. */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { PROVEDOR_DO_JEV } from "@/lib/ai/decisao/credencial";
import { RoteamentoResultados } from "./RoteamentoResultados";

/**
 * O MESMO formato da tela de Uso — as duas leem `llm_calls.cost_cents`, que é
 * centavo de DÓLAR (`pricing.ts` cota o provedor em USD).
 */
const usd = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "USD",
  // Use 6 digits because an individual run costs a fraction of a cent, and rounding
  // would display "US$ 0,00": an apparent zero that is not zero.
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

interface Run {
  id: string;
  purpose: string;
  pontoRotulo: string;
  provider: string;
  provedorRotulo: string;
  model: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  http_status: number | null;
  consequencia: string | null;
  oQueFazer: string | null;
  porQueEsteModelo: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_cents: number | null;
  latency_ms: number | null;
  created_at: string;
}

interface Summary {
  total: number;
  erros: number;
  porCodigo: Array<{ codigo: string; quantas: number; oQueFazer: string | null }>;
}

export function ExecucoesDeIa() {
  const languageTag = useTagDeIdioma();
  const t = useT();
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [runSummary, setSummary] = useState<Summary | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  // The provider lives in the URL, not in state, so the Jev card can send
  // people here with the filter already applied ("Ver as decisões do Jev").
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const provider = parameters.get("provider");
  const routingTab = parameters.get("tab") === "roteamento";
  const onlyJev = provider === PROVEDOR_DO_JEV;

  const load = useCallback(async () => {
    // Same handling as the provider dashboard, for the same measured reason:
    try {
      const fetching = new URLSearchParams();
      if (onlyErrors) fetching.set("status", "erro");
      if (provider) fetching.set("provider", provider);
      const res = await fetch(`/api/v1/ai/runs${fetching.toString() ? `?${fetching}` : ""}`);
      const detailText = await res.text();
      let json: { data?: { execucoes: Run[]; resumo: Summary }; error?: { message?: string } };
      try {
        json = JSON.parse(detailText);
      } catch {
        setViewError(`${t("unexpected response from the server")} (${res.status}): ${detailText.slice(0, 200)}`);
        return;
      }
      if (!res.ok) {
        setViewError(
          json?.error?.message ? t(json.error.message) : `${t("couldn't load")} (${res.status})`,
        );
        return;
      }
      setViewError(null);
      setRuns(json.data!.execucoes);
      setSummary(json.data!.resumo);
    } catch (e) {
      setViewError(e instanceof Error ? e.message : t("couldn't reach the server"));
    }
  }, [onlyErrors, provider, t]);

  useEffect(() => {
    void load();
  }, [load]);

  if (routingTab) return <RoteamentoResultados />;

  if (viewError) {
    return (
      <div className="p-6">
        <Card className="border-destructive/40 p-6">
          <h2 className="font-medium">{t("Couldn't load the runs")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{viewError}</p>
          <Button className="mt-4" variant="outline" onClick={() => void load()}>
            {t("Try again")}
          </Button>
        </Card>
      </div>
    );
  }

  if (!runs || !runSummary) {
    return <div className="p-6 text-sm text-muted-foreground">{t("Loading…")}</div>;
  }

  return (
    <div className="mx-auto w-full max-w-5xl p-6" data-testid="execucoes-de-ia">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("AI runs")}</h1>
        <div className="mt-2 flex gap-3 text-sm"><span aria-current="page" className="font-medium">{t("Runs")}</span><a href="/app/ai/runs?tab=roteamento" className="underline">{t("Routing")}</a></div>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {t(
            "Everything the AI did here — and, when something failed, what happened and what to do.",
          )}
        </p>
      </header>

      {/* The summary answers "is everything working?" before showing the list. */}
      <Card className="mb-6 p-4" data-testid="resumo">
        {runSummary.erros === 0 ? (
          <p className="text-sm">
            <span className="font-medium text-emerald-600 dark:text-emerald-500">
              {t("No failures")}
            </span>{" "}
            {t("in the last")} {runSummary.total} {t("runs.")}
          </p>
        ) : (
          <div>
            <p className="text-sm font-medium text-destructive" data-testid="tem-falhas">
              {runSummary.erros} {t("of")} {runSummary.total} {t("runs failed.")}
            </p>
            <ul className="mt-3 space-y-2">
              {runSummary.porCodigo.map((c) => (
                <li key={c.codigo} className="text-sm">
                  <Badge variant="outline" className="mr-2 font-mono text-xs">
                    {c.quantas}×
                  </Badge>
                  {c.oQueFazer ? t(c.oQueFazer) : c.codigo}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <div className="mb-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={onlyErrors ? "default" : "outline"}
          onClick={() => setOnlyErrors((v) => !v)}
          data-testid="filtro-erros"
        >
          {onlyErrors ? t("Showing only failures") : t("View only failures")}
        </Button>
        {/* Only where Jev exists: in an installation without it, the filter would be noise. */}
        {(onlyJev || runs.some((e) => e.provider === PROVEDOR_DO_JEV)) && (
          <Button
            size="sm"
            variant={onlyJev ? "default" : "outline"}
            aria-pressed={onlyJev}
            onClick={() =>
              router.replace(onlyJev ? pathname : `${pathname}?provider=${PROVEDOR_DO_JEV}`)
            }
            data-testid="filtro-jev"
          >
            {onlyJev ? t("Showing only Jev") : t("Only Jev")}
          </Button>
        )}
      </div>

      {runs.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground" data-testid="lista-vazia">
          {onlyErrors
            ? t("No failures logged.")
            : onlyJev
              ? t("Jev hasn’t measured any messages yet.")
              : t("No runs yet. As soon as the agent helps someone, it will appear here.")}
        </Card>
      ) : (
        <div className="space-y-2">
          {runs.map((e) => (
            <Card
              key={e.id}
              className={e.status === "erro" ? "border-destructive/40 p-4" : "p-4"}
              data-testid={`execucao-${e.id}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{t(e.pontoRotulo)}</span>
                  {e.status === "erro" && (
                    <Badge variant="destructive" className="text-xs">
                      {t("failed")}
                    </Badge>
                  )}
                </div>
                <span className="font-mono text-xs text-muted-foreground">
                  {e.provedorRotulo} · {e.model}
                </span>
              </div>

              {e.status === "erro" ? (
                <div className="mt-2 space-y-2 text-sm">
                  {/* 1º: what the CUSTOMER saw. */}
                  {e.consequencia && (
                    <p data-testid="consequencia">
                      <span className="font-medium">{t("What happened:")}</span> {t(e.consequencia)}
                    </p>
                  )}
                  {/* 2º: what to do. */}
                  {e.oQueFazer && (
                    <p className="text-muted-foreground" data-testid="o-que-fazer">
                      <span className="font-medium">{t("What to do:")}</span> {t(e.oQueFazer)}
                    </p>
                  )}
                  {/* 3º: only then, the raw text for anyone investigating. */}
                  {e.error_message && (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer">{t("Provider's technical message")}</summary>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2">
                        {e.error_message}
                        {e.http_status ? `\n(${t("code")} ${e.http_status})` : ""}
                      </pre>
                    </details>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">
                  {e.input_tokens + e.output_tokens} {t("tokens")}
                  {e.latency_ms !== null ? ` · ${e.latency_ms} ms` : ""}
                  {/* `cost_cents` is in CENTS: dividing by 100 gives REAIS, but the
                      label said "centavos": a run costing 25 cents
                      appeared as "0.2500 centavos", 100× less than the same
                      event on the Usage page, with neither page explaining which
                      was right. Use the Usage page format here too: reais. */}
                  {e.cost_cents !== null ? ` · ${usd.format(e.cost_cents / 100)}` : ""}
                </p>
              )}

              <p className="mt-2 text-xs text-muted-foreground">
                {new Date(e.created_at).toLocaleString(languageTag)}
                {e.porQueEsteModelo ? ` · ${t(e.porQueEsteModelo)}` : ""}
              </p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
