"use client";
/**
 * Campaign content on an OFFICIAL number: the approved template, each variable's
 * source, and a preview of what the customer receives (#1330, slice 4).
 */
import { useMemo } from "react";

import { PreviaDoModelo } from "@/components/channels/PreviaDoModelo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useModelosDaCampanha,
  type ModeloParaCampanha,
  type VariavelDoModelo,
} from "@/hooks/campanhas/useCampanhas";
import { useT } from "@/hooks/i18n/useT";
import type { FonteDaCampanha } from "@/lib/campanhas/modelo";
import { renderTemplatePreview, type PreviaDaMensagem } from "@/lib/channels/meta/render-template";
import { fonteDeTemplates, telaDeModelos } from "@/lib/channels/templates-fonte";

export interface EscolhaDoModelo {
  name: string;
  language: string;
  variables: Record<string, FonteDaCampanha>;
}

export const ROTULO_DA_ORIGEM: Record<FonteDaCampanha["kind"], string> = {
  contact_first_name: "Contact's first name",
  contact_name: "Contact's full name",
  lead_custom: "Deal field",
  fixed: "Fixed text",
// #3687 — the new source exists in the flow schema (and this type inherits it), but
// is NOT offered here: `origensPermitidas` does not list it.
  variavel: "System variable",
};

export const ROTULO_DA_CATEGORIA: Record<string, string> = {
  MARKETING: "Marketing",
  UTILITY: "Utility",
  AUTHENTICATION: "Authentication",
};

function templateKey(m: { name: string; language: string }): string {
  return `${m.name}|${m.language}`;
}

/** What replaces a variable in the preview: fixed text or the source name. */
function sourceSample(
  source: FonteDaCampanha | undefined,
  t: (s: string) => string,
): string | null {
  if (!source) return null;
  if (source.kind === "fixed") return source.value.trim() || null;
  if (source.kind === "lead_custom") return source.key.trim() ? `[${source.key.trim()}]` : null;
  return `[${t(ROTULO_DA_ORIGEM[source.kind])}]`;
}

/**
 * The template preview with what is known BEFORE each contact: fixed text as
 * it is, and the source name replacing the rest ("[Primeiro nome do contato]"). …
 */
export function previaDaEscolha(
  template: ModeloParaCampanha,
  variables: Record<string, FonteDaCampanha>,
  t: (s: string) => string,
): PreviaDaMensagem {
  const samples: Record<string, string> = {};
  for (const v of template.variaveis) {
    const sample = sourceSample(variables[v.chave], t);
    if (sample) samples[v.chave] = sample;
  }
  return renderTemplatePreview(template.components, samples, {
    name: template.name,
    language: template.language,
    ...(template.parameter_format ? { parameterFormat: template.parameter_format } : {}),
  });
}

/** Variables without a complete source — the screen shows them and saving stays blocked. */
export function variaveisIncompletas(
  template: ModeloParaCampanha,
  variables: Record<string, FonteDaCampanha>,
): VariavelDoModelo[] {
  return template.variaveis.filter((v) => {
    const f = variables[v.chave];
    if (!f || !v.origens.includes(f.kind)) return true;
    if (f.kind === "fixed") return f.value.trim() === "";
    if (f.kind === "lead_custom") return f.key.trim() === "";
    return false;
  });
}

/** When choosing a template: header media already includes the link saved in the templates tab. */
function initialVariables(template: ModeloParaCampanha): Record<string, FonteDaCampanha> {
  const output: Record<string, FonteDaCampanha> = {};
  for (const v of template.variaveis) {
    const saved = template.saved_values[v.chave];
    if (v.tipo === "midia" && saved) output[v.chave] = { kind: "fixed", value: saved };
  }
  return output;
}

export function ModeloDaCampanha({
  channelSessionId,
  provider,
  valor: value,
  onChange,
}: {
  channelSessionId: string;
  /** Only points to the correct templates screen; the server decides the mode. */
  provider: string | null | undefined;
  valor: EscolhaDoModelo | null;
  onChange: (campaignValue: EscolhaDoModelo | null) => void;
}) {
  const t = useT();
  const query = useModelosDaCampanha(channelSessionId);
  const templates = useMemo(() => query.data?.modelos ?? [], [query.data]);
  const selected = value
    ? (templates.find((m) => templateKey(m) === templateKey(value)) ?? null)
    : null;
  const source = fonteDeTemplates(provider);

  const preview = useMemo(
    () => (selected && value ? previaDaEscolha(selected, value.variables, t) : null),
    [selected, value, t],
  );

  const incomplete = selected && value ? variaveisIncompletas(selected, value.variables) : [];

  function changeTemplate(key: string) {
    const m = templates.find((x) => templateKey(x) === key);
    onChange(m ? { name: m.name, language: m.language, variables: initialVariables(m) } : null);
  }

  function changeSource(v: VariavelDoModelo, kind: FonteDaCampanha["kind"] | "") {
    if (!value) return;
    const variables = { ...value.variables };
    if (kind === "") delete variables[v.chave];
    else if (kind === "fixed")
      variables[v.chave] = {
        kind,
        value:
          value.variables[v.chave]?.kind === "fixed"
            ? (value.variables[v.chave] as { value: string }).value
            : "",
      };
    else if (kind === "lead_custom") variables[v.chave] = { kind, key: "" };
  // `variavel` never reaches here (`origensPermitidas` does not offer it); this branch
  // makes the union exhaustive without `any`.
    else if (kind === "variavel") variables[v.chave] = { kind, chave: "" };
    else variables[v.chave] = { kind };
    onChange({ ...value, variables });
  }

  function changeText(v: VariavelDoModelo, text: string) {
    if (!value) return;
    const current = value.variables[v.chave];
    if (!current) return;
    const next: FonteDaCampanha =
      current.kind === "fixed"
        ? { kind: "fixed", value: text }
        : current.kind === "lead_custom"
          ? { kind: "lead_custom", key: text }
          : current;
    onChange({ ...value, variables: { ...value.variables, [v.chave]: next } });
  }

  return (
    <div className="space-y-4" data-testid="modelo-da-campanha">
      <p className="text-sm text-muted-foreground">
        {t(
          "An official number only accepts free text for people who wrote in the last 24 hours. To reach people who didn't write, the campaign sends an approved template.",
        )}
      </p>

      <div className="space-y-2">
        <Label htmlFor="modelo">{t("Approved template")}</Label>
        <div className="flex flex-wrap items-center gap-2">
          <select
            id="modelo"
            className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-sm"
            value={value ? templateKey(value) : ""}
            onChange={(e) => changeTemplate(e.target.value)}
            disabled={query.isLoading}
          >
            <option value="">
              {query.isLoading ? t("Loading templates…") : t("Choose a template")}
            </option>
            {templates.map((m) => (
              <option key={templateKey(m)} value={templateKey(m)} disabled={!m.aprovado}>
                {m.name} ({m.language})
                {m.category ? ` · ${t(ROTULO_DA_CATEGORIA[m.category] ?? m.category)}` : ""}
                {m.aprovado ? "" : ` · ${m.status}`}
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {query.isFetching ? t("Refreshing…") : t("Refresh list")}
          </Button>
        </div>
        {source && (
          <p className="text-sm text-muted-foreground">
            {t("Didn't find the template?")}{" "}
            <a href={telaDeModelos(source)} target="_blank" rel="noreferrer" className="underline">
              {t("Create or edit templates")}
            </a>
            {" — "}
            {t("the platform needs to approve it before it shows up here.")}
          </p>
        )}
        {!query.isLoading && templates.length === 0 && (
          <p className="text-sm text-warning-fg">
            {t(
              "This number has no templates yet. Create one and sync the list on the templates screen.",
            )}
          </p>
        )}
        {selected?.category === "MARKETING" && (
          <p className="text-sm text-muted-foreground">
            {t(
              "Marketing template: the platform charges for each delivered message and limits how many promotions each person receives — anyone over the limit shows up as a failure with the reason.",
            )}
          </p>
        )}
      </div>

      {selected && value && selected.variaveis.length > 0 && (
        <fieldset className="space-y-3" data-testid="variaveis-do-modelo">
          <legend className="text-sm font-medium">{t("Where each variable comes from")}</legend>
          {selected.variaveis.map((v) => {
            const f = value.variables[v.chave];
            return (
              <div key={v.chave} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div className="min-w-0 text-sm">
                  <span className="font-mono text-xs">{v.rotulo}</span>
                  {(v.contexto_antes || v.contexto_depois) && (
                    <p className="truncate text-xs text-muted-foreground">
                      …{v.contexto_antes}
                      <strong>{`{{${v.chave.split(":").pop()}}}`}</strong>
                      {v.contexto_depois}…
                    </p>
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  {v.origens.length === 0 ? (
                    <p className="text-sm text-warning-fg">
                      {t("This type of variable can't be filled in by a campaign yet.")}
                    </p>
                  ) : (
                    <>
                      <select
                        aria-label={`${t("Source")}: ${v.rotulo}`}
                        className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
                        value={f?.kind ?? ""}
                        onChange={(e) =>
                          changeSource(v, e.target.value as FonteDaCampanha["kind"] | "")
                        }
                      >
                        <option value="">{t("Choose the source")}</option>
                        {v.origens.map((o) => (
                          <option key={o} value={o}>
                            {t(ROTULO_DA_ORIGEM[o])}
                          </option>
                        ))}
                      </select>
                      {f?.kind === "fixed" && (
                        <Input
                          aria-label={`${t("Fixed text")}: ${v.rotulo}`}
                          value={f.value}
                          onChange={(e) => changeText(v, e.target.value)}
                          placeholder={
                            v.tipo === "midia" ? "https://…" : t("The same text for everyone")
                          }
                        />
                      )}
                      {f?.kind === "lead_custom" && (
                        <Input
                          aria-label={`${t("Deal field")}: ${v.rotulo}`}
                          value={f.key}
                          onChange={(e) => changeText(v, e.target.value)}
                          placeholder={t("Field key, e.g.: produto")}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          <p className="text-sm text-muted-foreground">
            {t(
              "Whoever is missing the data the message uses is left out, with the reason shown in the list — a message with a gap doesn't go out.",
            )}
          </p>
        </fieldset>
      )}

      {incomplete.length > 0 && (
        <p className="text-sm text-warning-fg" data-testid="variaveis-incompletas">
          {t("Source still to be chosen for:")} {incomplete.map((v) => v.rotulo).join(", ")}
        </p>
      )}

      {preview && <PreviaDoModelo previa={preview} tom="neutro" />}
    </div>
  );
}
