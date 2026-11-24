"use client";

import * as React from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type {
  FunilComDatas,
  ItemDeDataDoNegocio,
  JanelaDeDias,
} from "@/lib/agenda/datas-dos-negocios";
import { escolhaPadraoDaCamada, type EscolhaDaCamada } from "@/lib/agenda/preferencia-da-camada";
import { cn } from "@/lib/utils";

/** The calendar's "Deal dates" layer (#3221). */

/** Sentinel value for "no second field". */
const NO_SECOND_FIELD = "-sem-segundo-campo";

/** Route errors that cause the layer to clear the selection (#3221). */
const ERRORS_THAT_CLEAR_SELECTION = ["campo_nao_e_data", "data_de_calendario_invalida"] as const;
type SelectionError = (typeof ERRORS_THAT_CLEAR_SELECTION)[number];

interface Props {
  /** Pipelines with date fields, discovered on the server. Hide the layer if none are available. */
  funis: FunilComDatas[];
  /** Date range displayed in the grid, as `YYYY-MM-DD` in the organization's time zone. */
  janela: JanelaDeDias;
  /**
   * The user's saved selection (#4436), read from their `raw_user_meta_data`
   * on the server and already validated against `funis`, excluding unavailable pipelines.
   */
  escolhaInicial?: EscolhaDaCamada;
  /**
   * Persist the entire selection on each change. The calendar passes the
   * action that writes to the user's metadata.
   */
  aoEscolher?: (openingSelection: EscolhaDaCamada) => void;
}

/** Convert `YYYY-MM-DD` to a local calendar `Date` at noon. */
function localDate(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  // Use noon rather than midnight: local midnight is within three hours of the
  // previous day in UTC, so formatting via UTC could show the previous day.
  return new Date(year!, month! - 1, day!, 12, 0, 0);
}

export function CamadaDatasDosNegocios({ funis: pipelines, janela: dateRange, escolhaInicial: initialSelection, aoEscolher: onSelectionChange }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();

  /** Open with the saved selection (#4436) rather than the default. */
  const openingSelection = initialSelection ?? escolhaPadraoDaCamada();
  const [enabled, setEnabled] = React.useState(openingSelection.ligada);
  const [selectedPipelineId, setSelectedPipelineId] = React.useState<string | null>(openingSelection.funilId);
  const [selectedField, setSelectedField] = React.useState<string | null>(openingSelection.campo);
  const [selectedEndField, setSelectedEndField] = React.useState<string | null>(
    openingSelection.campoFim,
  );
  /** Tag each response with the key of the query that produced it. */
  const [response, setResponse] = React.useState<{
    chave: string;
    itens: ItemDeDataDoNegocio[];
    truncado: boolean;
  } | null>(null);
  /** Tag failures too: each failure only applies to the query that produced it. */
  const [failure, setFailure] = React.useState<{ chave: string; tipo: "geral" | SelectionError } | null>(
    null,
  );
  /** The reason the selection was cleared. */
  const [clearedSelectionReason, setClearedSelectionReason] = React.useState<SelectionError | null>(null);

  /**
   * Derive these values rather than syncing them in an effect, as in the
   * pipeline calendar (`components/kanban/CalendarioDoFunil.tsx`).
   */
  const pipeline = pipelines.find((f) => f.id === selectedPipelineId) ?? pipelines[0] ?? null;
  const dateField = pipeline && selectedField && pipeline.campos.some((c) => c.key === selectedField)
    ? selectedField
    : null;
  const endDateField =
    dateField && selectedEndField && selectedEndField !== dateField &&
    (pipeline?.campos.some((c) => c.key === selectedEndField) ?? false)
      ? selectedEndField
      : null;

  const queryPipelineId = enabled ? (pipeline?.id ?? null) : null;
  const queryDateField = queryPipelineId ? dateField : null;
  /** Persist the pipeline shown on screen even when the layer is disabled. */
  const persistedPipelineId = pipeline?.id ?? null;

  /** The query depends on primitives, not an object created during rendering. */
  const queryKey = queryDateField
    ? `${queryPipelineId}|${queryDateField}|${endDateField ?? ""}|${dateRange.de}|${dateRange.ate}`
    : null;

  React.useEffect(() => {
    // No query means no fetch. There is no need to clear state here: items are
    // derived from the query key and nothing renders without it.
    if (!queryKey || !queryPipelineId || !queryDateField) return;

    const key = queryKey;
    const controller = new AbortController();
    const params = new URLSearchParams({
      pipeline_id: queryPipelineId,
      campo: queryDateField,
      de: dateRange.de,
      ate: dateRange.ate,
    });
    if (endDateField) params.set("campo_fim", endDateField);

    fetch(`/api/v1/agenda/datas-dos-negocios?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (result) => {
        const body = (await result.json()) as {
          data?: { itens: ItemDeDataDoNegocio[]; truncado: boolean };
          error?: { code?: string };
        };
        if (!result.ok || !body.data) {
          // Handle `campo_nao_e_data` separately, as specified by decision (c) in the issue.
          const code = body.error?.code;
          const selectionError: SelectionError | null =
            code === "campo_nao_e_data" || code === "data_de_calendario_invalida"
              ? code
              : null;
          setFailure({ chave: key, tipo: selectionError ?? "geral" });
          if (selectionError) {
            setClearedSelectionReason(selectionError);
            setSelectedField(null);
          }
          return;
        }
        setResponse({ chave: key, itens: body.data.itens, truncado: body.data.truncado });
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof Error && fetchError.name === "AbortError") return;
        setFailure({ chave: key, tipo: "geral" });
      });

    return () => controller.abort();
  }, [queryKey, queryPipelineId, queryDateField, endDateField, dateRange.de, dateRange.ate]);

  /** Send the selection to the server on every change (#4436, item 1). */
  const didMount = React.useRef(false);
  React.useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    if (!onSelectionChange) return;
    onSelectionChange({ ligada: enabled, funilId: persistedPipelineId, campo: dateField, campoFim: endDateField });
  }, [onSelectionChange, enabled, persistedPipelineId, dateField, endDateField]);

  // Without a pipeline with date fields there is no layer to offer, so keep
  // the screen exactly as it was before, with no toggle.
  if (pipelines.length === 0) return null;

  // ─── Keep only results that belong to the current query ───────────────────
  const items = response && response.chave === queryKey ? response.itens : null;
  const truncated = response && response.chave === queryKey ? response.truncado : false;
  const error = clearedSelectionReason
    ? clearedSelectionReason
    : failure && failure.chave === queryKey
      ? failure.tipo
      : null;
  // Loading is the gap between query and response, not a flag to toggle
  // manually in every branch.
  const loading = queryKey !== null && items === null && error === null;

  const fields = pipeline?.campos ?? [];
  const itemsByDay = new Map<string, ItemDeDataDoNegocio[]>();
  for (const item of items ?? []) {
    const dayItems = itemsByDay.get(item.dia);
    if (dayItems) dayItems.push(item);
    else itemsByDay.set(item.dia, [item]);
  }

  return (
    <section
      data-testid="camada-datas-dos-negocios"
      data-camada={enabled ? "ligada" : "desligada"}
      className="rounded-lg border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            data-testid="camada-datas-alternar"
            aria-pressed={enabled}
            onClick={() => setEnabled((current) => !current)}
            className={cn(
              "min-h-11 rounded-md px-3 py-1 text-xs font-medium transition-colors lg:min-h-0",
              "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
              enabled
                ? "bg-accent text-accent-foreground"
                : "text-text-muted hover:bg-surface-elevated hover:text-text",
            )}
          >
            {t("Deal dates")}
          </button>
          {enabled ? (
            <span className="text-xs text-text-muted">
              {t("Read-only: to change the date, open the deal.")}
            </span>
          ) : null}
        </div>

        {enabled ? (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={pipeline?.id ?? undefined}
              onValueChange={(value) => {
                // A new pipeline has different fields. The old selection
                // could point to a key the new pipeline does not declare.
                setSelectedPipelineId(value);
                setSelectedField(null);
                setSelectedEndField(null);
                // The warning applies to the previous pipeline; no field has disappeared from this one.
                setClearedSelectionReason(null);
              }}
            >
              <SelectTrigger
                aria-label={t("Dates pipeline")}
                data-testid="camada-datas-funil"
                className="h-9 w-auto text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pipelines.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={dateField ?? ""}
              onValueChange={(value) => {
                setSelectedField(value);
                // A new selection makes the previous warning about a missing
                // field or invalid date irrelevant.
                setClearedSelectionReason(null);
                if (value === selectedEndField) setSelectedEndField(null);
              }}
            >
              <SelectTrigger
                aria-label={t("Deal date field")}
                data-testid="camada-datas-campo"
                className="h-9 w-auto text-xs"
              >
                <SelectValue placeholder={t("Choose the date field")} />
              </SelectTrigger>
              <SelectContent>
                {fields.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {dateField ? (
              <Select
                value={endDateField ?? NO_SECOND_FIELD}
                onValueChange={(value) =>
                  setSelectedEndField(value === NO_SECOND_FIELD ? null : value)
                }
              >
                <SelectTrigger
                  aria-label={t("Second date field")}
                  data-testid="camada-datas-campo-fim"
                  className="h-9 w-auto text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_SECOND_FIELD}>{t("No second field")}</SelectItem>
                  {fields
                    .filter((c) => c.key !== dateField)
                    .map((c) => (
                      <SelectItem key={c.key} value={c.key}>
                        {c.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        ) : null}
      </div>

      {enabled ? (
        <div data-testid="camada-datas-itens" className="max-h-64 overflow-y-auto border-t px-3 py-2">
          {/*
            Render the reason and the body independently, not as `else` branches.

            When the selected field is removed from the pipeline (decision (c)),
            explain why the selection disappeared and ask for a field again.
            Mutually exclusive branches let the warning hide the prompt,
            leaving no way forward, as the first test run showed.
          */}
          {error === "campo_nao_e_data" ? (
            <p data-testid="camada-datas-erro" className="text-xs text-text-muted">
              {t("This date field no longer exists in this pipeline.")}
            </p>
          ) : error === "data_de_calendario_invalida" ? (
            <p data-testid="camada-datas-erro" className="text-xs text-text-muted">
              {t("The period date doesn't exist on the calendar.")}
            </p>
          ) : error === "geral" ? (
            <p data-testid="camada-datas-erro" className="text-xs text-danger">
              {t("We couldn't load the deal dates.")}
            </p>
          ) : null}
          {!dateField ? (
            <p data-testid="camada-datas-aviso" className="text-xs text-text-muted">
              {t("Choose the date field to see the deals on the calendar.")}
            </p>
          ) : error ? null : loading && items === null ? (
            <p className="text-xs text-text-muted">{t("Loading…")}</p>
          ) : itemsByDay.size === 0 ? (
            <p data-testid="camada-datas-vazio" className="text-xs text-text-muted">
              {t("No deals with that date field in this period.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {Array.from(itemsByDay.entries()).map(([day, dayItems]) => (
                <li key={day} data-testid={`camada-datas-dia-${day}`}>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                    {new Intl.DateTimeFormat(tag, {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    }).format(localDate(day))}
                  </p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {dayItems.map((item) => (
                      <li key={`${item.negocio.id}-${item.dia}`}>
                        {/* Read-only: clicking opens the deal without moving it,
                            using `?lead=` as already supported by the board. */}
                        <a
                          data-testid={`camada-datas-item-${item.negocio.id}`}
                          href={`/app/pipelines/${item.negocio.funilId}?lead=${item.negocio.id}`}
                          className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1.5 py-1 text-xs hover:bg-surface-elevated lg:min-h-0"
                        >
                          <span className="font-medium">{item.negocio.titulo}</span>
                          <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                            {item.rotulos.join(" · ")}
                          </span>
                          <span className="text-text-muted">
                            {item.negocio.funilNome}
                            {item.negocio.etapaNome ? ` · ${item.negocio.etapaNome}` : ""}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {truncated ? (
            <p data-testid="camada-datas-truncado" className="mt-2 text-xs text-text-muted">
              {t("There are more deals than fit here. Narrow the period or the pipeline.")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
