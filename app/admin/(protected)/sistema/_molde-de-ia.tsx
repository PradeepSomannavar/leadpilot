"use client";

import { useState, useTransition } from "react";

import { updateMoldeDeIa } from "@/app/actions/settings/updateMoldeDeIa";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import type { EmpresaParaMolde, ResumoDoMolde } from "@/lib/ai/molde-de-ia";
import { rotuloDoProvedor } from "@/lib/ai/pontos/provedores";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";

/** Select value for "no template" — Radix does not accept an empty item value. */
const NONE_VALUE = "nenhuma";
/** Marker used in numbered messages; outside JSX because it is not prose. */
const N = "{n}";

/** The AI configuration NEW COMPANIES start with (migration 9096). */
export function FormularioDoMoldeDeIa({
  inicial: initialTemplate,
  empresas: companies,
  resumoInicial: initialSummary,
}: {
  inicial: string | null;
  /** `null` = the list could not be read; keep the selector disabled rather than mislead. */
  empresas: readonly EmpresaParaMolde[] | null;
  resumoInicial: ResumoDoMolde | null;
}) {
  const t = useT();
  const [template, setTemplate] = useState<string | null>(initialTemplate);
  const [summary, setSummary] = useState<ResumoDoMolde | null>(initialSummary);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function changeTemplate(value: string) {
    const next = value === NONE_VALUE ? null : value;
    const previous = { molde: template, resumo: summary };
    setError(null);
    setTemplate(next);
    startTransition(async () => {
      const r = await updateMoldeDeIa({ molde_de_ia_org_id: next });
      if (!r.ok) {
        setTemplate(previous.molde);
        setSummary(previous.resumo);
        setError(
          t(
            ehRecusaDeEscrita(r.error)
              ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]
              : r.error === "molde_invalido"
                ? "Only an active company can serve as a template. Reload the page and choose another one."
                : "Couldn't save. Try again in a moment.",
          ),
        );
        return;
      }
      setSummary(r.resumo);
    });
  }

  return (
    <Card id="molde-de-ia" data-testid="molde-de-ia">
      <CardHeader>
        <CardTitle>{t("AI for new companies")}</CardTitle>
        <CardDescription>
          {t(
            "Every company created from now on starts with the same per-function model choice as the company you choose here. Existing companies don't change.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border p-4">
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor="molde-de-ia-empresa" className="text-base">
              {t("Copy the AI from")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "Copies the model for each function and the default model, always using this installation's AI key. Keys, Jev, agents and the knowledge base are never copied.",
              )}
            </p>
          </div>
          <Select value={template ?? NONE_VALUE} onValueChange={changeTemplate} disabled={pending || companies === null}>
            <SelectTrigger
              id="molde-de-ia-empresa"
              className="w-full sm:w-[280px]"
              aria-label={t("AI for new companies")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>{t("None (each company starts with the product default)")}</SelectItem>
              {(companies ?? []).map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.ativa ? e.nome : `${e.nome} (${t("isn't active")})`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {companies === null && (
          <p className="text-sm text-destructive" role="alert">
            {t("We couldn't read the company list right now. Reload the page in a moment.")}
          </p>
        )}

        <div className="space-y-2 text-sm" data-testid="resumo-do-molde" aria-live="polite">
          {template === null ? (
            <p className="text-muted-foreground">
              {t("Each new company starts with the product's default model and no per-function choice.")}
            </p>
          ) : pending ? (
            <p className="text-muted-foreground">{t("Saving…")}</p>
          ) : summary === null ? (
            <p className="text-muted-foreground">
              {t("Choice saved, but we couldn't read what this company has configured right now.")}
            </p>
          ) : summary.funcoes === 0 && summary.padrao === null ? (
            <p className="text-warning-fg">
              {t(
                "This company has nothing that can be copied: new companies will start with the product default.",
              )}
            </p>
          ) : (
            <>
              <p>
                {summary.funcoes === 1
                  ? t("The next company will start with 1 AI function configured:")
                  : t("The next company will start with {n} AI functions configured:").replace(
                      N,
                      String(summary.funcoes),
                    )}
              </p>
              {summary.modelos.length > 0 && (
                <ul className="space-y-1" data-testid="modelos-do-molde">
                  {summary.modelos.map((m) => (
                    <li key={`${m.provider}|${m.model_id}`} className="flex flex-wrap gap-x-2">
                      <span className="font-mono">{m.model_id}</span>
                      <span className="text-muted-foreground">
                        {rotuloDoProvedor(m.provider) ?? m.provider} ·{" "}
                        {m.funcoes === 1 ? t("1 function") : t("{n} functions").replace(N, String(m.funcoes))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p data-testid="padrao-do-molde">
                {summary.padrao ? (
                  <>
                    {t("Default model:")} <span className="font-mono">{summary.padrao.default_model}</span>{" "}
                    <span className="text-muted-foreground">
                      · {rotuloDoProvedor(summary.padrao.provider) ?? summary.padrao.provider}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {t(
                      "Default model: the product's — this company's uses a provider that only works with its own key.",
                    )}
                  </span>
                )}
              </p>
              {summary.deixadas > 0 && (
                <p className="text-muted-foreground" data-testid="deixadas-do-molde">
                  {(summary.deixadas === 1
                    ? t(
                        "1 function of this company is left out: it uses its own address or a provider that only works with the company's own key.",
                      )
                    : t(
                        "{n} functions of this company are left out: they use their own address or a provider that only works with the company's own key.",
                      )
                  ).replace(N, String(summary.deixadas))}
                </p>
              )}
            </>
          )}
        </div>

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
