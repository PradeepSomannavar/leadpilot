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
import { PROVEDORES, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { ehVarianteEmLote } from "@/lib/ai/catalogo/variante-em-lote";
import { formatarDolaresPorMilhao } from "@/lib/ai/catalogo/preco-do-modelo";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";

/**
 * Derived from `lib/ai/pontos/provedores.ts` — the same single list used by the
 * Credentials screen and the route.
 */
export type Provider = (typeof PROVEDORES)[number]["id"];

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
function avisoDaFalha(
  provider: Provider,
  erro: unknown,
  t: (texto: string) => string,
): string | null {
  if (!erro) return null;
  if (provider === PROVEDOR_POR_ASSINATURA && erro instanceof ApiError) {
    if (erro.status === 409) {
      return t("Connect the ChatGPT subscription in AI › Credentials to list the models.");
    }
    if (erro.status === 502) {
      const motivo = erro.details?.motivo;
      const frase = t(
        "Couldn't list the ChatGPT subscription models. The account is still connected; try again or reconnect it in AI › Credentials.",
      );
      return typeof motivo === "string" ? `${frase} (${motivo})` : frase;
    }
  }
  return t("Couldn't load the model list. Enter the identifier below.");
}

/** Accent- and case-insensitive: "gpt" finds "GPT-6", "opus" finds "Ópus". */
function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function filtrarModelos(models: ModelOption[], busca: string): ModelOption[] {
  const termos = normalizar(busca).split(/\s+/).filter(Boolean);
  if (termos.length === 0) return models;
  return models.filter((m) => {
    const alvo = normalizar(`${m.display_name} ${m.model_id}`);
    return termos.every((termo) => alvo.includes(termo));
  });
}

/**
 * Model cost in dollars per million tokens. An unknown price (`null`) means
 * "not provided" — never "free":
 */
function PrecoDoModelo({ modelo }: { modelo: ModelOption }) {
  const t = useT();
  const idioma = useIdioma();

  const rotulo = (centavos: number | null | undefined): string => {
    if (centavos === 0) return t("Free");
    return formatarDolaresPorMilhao(centavos, idioma) ?? t("Price not provided");
  };
  const entrada = rotulo(modelo.input_price_per_million_cents);
  const saida = rotulo(modelo.output_price_per_million_cents);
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
  const [aberto, setAberto] = React.useState(false);
  const [busca, setBusca] = React.useState("");
  const listaRef = React.useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ["ai", "providers", provider, "models"],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse>(`/api/v1/ai/providers/${provider}/models`);
      return res.data.models;
    },
    staleTime: 60_000,
  });

  const models = React.useMemo(() => query.data ?? [], [query.data]);
  const aviso = avisoDaFalha(provider, query.error, t);
  const visiveis = React.useMemo(() => filtrarModelos(models, busca), [models, busca]);
  const escolhido = models.find((m) => m.model_id === value);
  // The agent may already have a saved ID that the list no longer offers (the
  // `:batch` variant, or an ID entered manually):
  const nomeDoEscolhido = escolhido ? escolhido.display_name : null;
  const rotuloDoGatilho = nomeDoEscolhido ?? (query.isLoading ? null : value || null);

  function escolher(m: ModelOption) {
    onChange(m.model_id, { contextWindow: m.context_window ?? null });
    setAberto(false);
    setBusca("");
  }

  function opcoes(): HTMLElement[] {
    return Array.from(listaRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t("Model")}</Label>
      {aviso ? (
        <p role="alert" className="text-sm text-destructive">
          {aviso}
        </p>
      ) : null}
      {ehVarianteEmLote(value) ? (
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
          open={aberto}
          onOpenChange={(proximo) => {
            setAberto(proximo);
            if (!proximo) setBusca("");
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              id={id}
              role="combobox"
              aria-expanded={aberto}
              aria-haspopup="listbox"
              disabled={disabled || query.isLoading}
              data-placeholder={rotuloDoGatilho ? undefined : ""}
              className="flex h-9 min-h-11 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-sm ring-offset-background focus:ring-1 focus:ring-ring focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted-foreground lg:min-h-0"
            >
              <span className="line-clamp-1 text-left">
                {rotuloDoGatilho ??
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
                      if (visiveis[0]) escolher(visiveis[0]);
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      opcoes()[0]?.focus();
                    }
                  }}
                />
              </div>
              <div
                ref={listaRef}
                role="listbox"
                aria-label={t("Model")}
                className="max-h-64 overflow-y-auto p-1"
              >
                {visiveis.length === 0 ? (
                  <p className="px-2 py-3 text-center text-sm text-muted-foreground">
                    {t("No model found")}
                  </p>
                ) : (
                  visiveis.map((m) => {
                    const selecionado = m.model_id === value;
                    return (
                      <div
                        key={m.model_id}
                        role="option"
                        aria-selected={selecionado}
                        tabIndex={-1}
                        onClick={() => escolher(m)}
                        onKeyDown={(e) => {
                          const lista = opcoes();
                          const i = lista.indexOf(e.currentTarget);
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            escolher(m);
                          } else if (e.key === "ArrowDown") {
                            e.preventDefault();
                            lista[i + 1]?.focus();
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            if (i <= 0) {
                              (listaRef.current?.parentElement?.querySelector("input") as
                                | HTMLInputElement
                                | null)?.focus();
                            } else {
                              lista[i - 1]?.focus();
                            }
                          }
                        }}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden hover:bg-accent focus:bg-accent",
                          selecionado && "font-medium",
                        )}
                      >
                        <Check
                          className={cn("size-4 shrink-0", selecionado ? "opacity-100" : "opacity-0")}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {m.display_name}
                          {m.is_default_for_provider ? ` · ${t("default")}` : ""}
                        </span>
                        <PrecoDoModelo modelo={m} />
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
