"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { Check, ChevronDown, DollarSign } from "lucide-react";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CONVERSATION_PROVIDERS, SUBSCRIPTION_PROVIDER } from "@/lib/ai/pontos/provedores";
import { isBatchVariant } from "@/lib/ai/catalogo/variante-em-lote";
import { formatDollarsPerMillion } from "@/lib/ai/catalogo/preco-do-modelo";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";

/**
 * Derived from `lib/ai/pontos/provedores.ts` — the same single list used by the
 * Credentials screen and the route.
 */
export type Provider = (typeof CONVERSATION_PROVIDERS)[number]["id"];

export interface ModelOption {
  provider: Provider;
  model_id: string;
  display_name: string;
  context_window: number | null;
  is_default_for_provider: boolean;
/** US cents per million tokens. `null` = unknown, not free. */
  input_price_per_million_cents?: number | null;
  output_price_per_million_cents?: number | null;
}

interface Props {
  provider: Provider;
  value: string;
  onChange: (modelId: string, ctx?: { contextWindow: number | null }) => void;
  disabled?: boolean;
  id?: string;
  /**
   * Text for the "nothing selected" state. This exists because not every use of
   * this selector treats an empty value as an error:
   */
  placeholder?: string;
}

interface ApiResponse {
  data: { models: ModelOption[] };
}

/**
 * A listing failure is shown on screen (#2602). Previously the error was ignored and the
 * selector silently fell back to the free-text field:
 */
function failureNotice(
  provider: Provider,
  error: unknown,
  t: (text: string) => string,
): string | null {
  if (!error) return null;
  if (provider === SUBSCRIPTION_PROVIDER && error instanceof ApiError) {
    if (error.status === 409) {
      return t("Connect the ChatGPT subscription in AI › Credentials to list the models.");
    }
    if (error.status === 502) {
      const motivo = error.details?.motivo;
      const frase = t(
        "Couldn't list the ChatGPT subscription models. The account is still connected; try again or reconnect it in AI › Credentials.",
      );
      return typeof motivo === "string" ? `${frase} (${motivo})` : frase;
    }
  }
  return t("Couldn't load the model list. Enter the identifier below.");
}

/** Accent- and case-insensitive: "gpt" finds "GPT-6", "opus" finds "Opus". */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function filterModels(models: ModelOption[], busca: string): ModelOption[] {
  const termos = normalize(busca).split(/\s+/).filter(Boolean);
  if (termos.length === 0) return models;
  return models.filter((m) => {
    const target = normalize(`${m.display_name} ${m.model_id}`);
    return termos.every((term) => target.includes(term));
  });
}

/**
 * Model cost in dollars per million tokens. An unknown price (`null`) means
 * "not provided" — never "free":
 */
function ModelPrice({ modelo: model }: { modelo: ModelOption }) {
  const t = useT();
  const idioma = useIdioma();

  const label = (cents: number | null | undefined): string => {
    if (cents === 0) return t("Free");
    return formatDollarsPerMillion(cents, idioma) ?? t("Price not provided");
  };
  const entrada = label(model.input_price_per_million_cents);
  const saida = label(model.output_price_per_million_cents);
  const titulo = t("Price per 1 million tokens");

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="img"
          aria-label={`${titulo}: ${t("Income")} ${entrada}, ${t("Expense")} ${saida}`}
          data-testid="preco-do-modelo"
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <DollarSign className="size-3.5" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="left">
        <p className="font-medium">{titulo}</p>
        <p>
          {t("Income")}: {entrada}
        </p>
        <p>
          {t("Expense")}: {saida}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

export function ModelPicker({ provider, value, onChange, disabled, id, placeholder }: Props) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [busca, setBusca] = React.useState("");
  const listRef = React.useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ["ai", "providers", provider, "models"],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse>(`/api/v1/ai/providers/${provider}/models`);
      return res.data.models;
    },
    staleTime: 60_000,
  });

  const models = React.useMemo(() => query.data ?? [], [query.data]);
  const notice = failureNotice(provider, query.error, t);
  const visibleItems = React.useMemo(() => filterModels(models, busca), [models, busca]);
  const selectedItem = models.find((m) => m.model_id === value);
  // The agent may already have a saved ID that the list no longer offers (the
  // `:batch` variant, or an ID entered manually):
  const selectedName = selectedItem ? selectedItem.display_name : null;
  const triggerLabel = selectedName ?? (query.isLoading ? null : value || null);

  function choose(m: ModelOption) {
    onChange(m.model_id, { contextWindow: m.context_window ?? null });
    setOpen(false);
    setBusca("");
  }

  function options(): HTMLElement[] {
    return Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t("Model")}</Label>
      {notice ? (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      ) : null}
      {isBatchVariant(value) ? (
        <p role="alert" className="text-sm text-destructive">
          {t("This model is the batch variant and doesn't reply in chat. Choose another one from the list.")}
        </p>
      ) : null}
      {models.length === 0 && !query.isLoading ? (
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value, { contextWindow: null })}
          placeholder={t("Enter the model identifier")}
          disabled={disabled}
        />
      ) : (
        <Popover
          open={open}
          onOpenChange={(nextItems) => {
            setOpen(nextItems);
            if (!nextItems) setBusca("");
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              id={id}
              role="combobox"
              aria-expanded={open}
              aria-haspopup="listbox"
              disabled={disabled || query.isLoading}
              data-placeholder={triggerLabel ? undefined : ""}
              className="flex h-9 min-h-11 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-sm ring-offset-background focus:ring-1 focus:ring-ring focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted-foreground lg:min-h-0"
            >
              <span className="line-clamp-1 text-left">
                {triggerLabel ??
                  (query.isLoading ? t("Loading…") : (placeholder ?? t("Select a model")))}
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-(--radix-popover-trigger-width) min-w-72 p-0"
          >
            <TooltipProvider delayDuration={150}>
              <div className="border-b p-2">
                <Input
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder={t("Search model")}
                  aria-label={t("Search model")}
                  autoComplete="off"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (visibleItems[0]) choose(visibleItems[0]);
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      options()[0]?.focus();
                    }
                  }}
                />
              </div>
              <div
                ref={listRef}
                role="listbox"
                aria-label={t("Model")}
                className="max-h-64 overflow-y-auto p-1"
              >
                {visibleItems.length === 0 ? (
                  <p className="px-2 py-3 text-center text-sm text-muted-foreground">
                    {t("No model found")}
                  </p>
                ) : (
                  visibleItems.map((m) => {
                    const selected = m.model_id === value;
                    return (
                      <div
                        key={m.model_id}
                        role="option"
                        aria-selected={selected}
                        tabIndex={-1}
                        onClick={() => choose(m)}
                        onKeyDown={(e) => {
                          const list = options();
                          const i = list.indexOf(e.currentTarget);
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            choose(m);
                          } else if (e.key === "ArrowDown") {
                            e.preventDefault();
                            list[i + 1]?.focus();
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            if (i <= 0) {
                              (listRef.current?.parentElement?.querySelector("input") as
                                | HTMLInputElement
                                | null)?.focus();
                            } else {
                              list[i - 1]?.focus();
                            }
                          }
                        }}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden hover:bg-accent focus:bg-accent",
                          selected && "font-medium",
                        )}
                      >
                        <Check
                          className={cn("size-4 shrink-0", selected ? "opacity-100" : "opacity-0")}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {m.display_name}
                          {m.is_default_for_provider ? ` · ${t("default")}` : ""}
                        </span>
                        <ModelPrice modelo={m} />
                      </div>
                    );
                  })
                )}
              </div>
            </TooltipProvider>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

export function useModelMeta(provider: Provider, modelId: string): ModelOption | null {
  const query = useQuery({
    queryKey: ["ai", "providers", provider, "models"],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse>(`/api/v1/ai/providers/${provider}/models`);
      return res.data.models;
    },
    staleTime: 60_000,
  });
  return (query.data ?? []).find((m) => m.model_id === modelId) ?? null;
}
