"use client";

import * as React from "react";
import { ChevronDown, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/hooks/i18n/useT";
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";
import {
  DICA_DO_CURINGA,
  GRUPOS_DE_VARIAVEL,
  ROTULO_DO_GRUPO,
  entradasDe,
  raizDoCuringa,
  type GrupoDeVariavel,
  type Resolvedor,
} from "@/lib/variaveis/catalogo";

export interface AtalhoDeVariavel {
  chave: string;
  rotulo: string;
  grupo?: GrupoDeVariavel;
}

export function SeletorDeVariavel({
  fonte,
  onInserir: onInsert,
  extras = [],
  rotulo: label,
}: {
  fonte: Resolvedor;
  onInserir: (token: string) => void;
  extras?: readonly AtalhoDeVariavel[];
  rotulo?: string;
}) {
  const t = useT();
  const [openLocal, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const idOfSelector = React.useId();

  const groups = React.useMemo(() => {
    const ofCatalog = entradasDe(fonte).map((v) => {
      const root = raizDoCuringa(v.nome);
      return {
        chave: v.nome,
        rotulo: t(v.descricao),
        grupo: v.grupo,
        dica: root === null ? null : t(DICA_DO_CURINGA[root]),
      };
    });
    const keysOfCatalog = new Set(ofCatalog.map((v) => v.chave));
    const ofExtras = extras
      .filter((item) => !keysOfCatalog.has(item.chave.toLowerCase()))
      .map((item) => ({
        ...item,
        grupo: item.grupo ?? ("campo-do-negocio" as const),
        dica: null,
      }));
    const all = [...ofCatalog, ...ofExtras];
    const term = termWithoutAccents(search.trim());
    const filtered = term
      ? all.filter(
          (item) =>
            termWithoutAccents(item.chave).includes(term) ||
            termWithoutAccents(item.rotulo).includes(term),
        )
      : all;
    return GRUPOS_DE_VARIAVEL.map((group) => ({
      grupo: group,
      itens: filtered.filter((item) => item.grupo === group),
    })).filter((g) => g.itens.length > 0);
  }, [fonte, extras, search, t]);

  const insert = (keyLocal: string) => {
    onInsert(`{{${keyLocal}}}`);
    setOpen(false);
    setSearch("");
  };

  return (
    <Popover open={openLocal} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary" size="sm">
          {label ?? t("Insert variable")}
          <ChevronDown className="ml-1 h-3 w-3" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2" aria-label={t("Insert variable")}>
        <div className="relative mb-2">
          <Search className="absolute top-2.5 left-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("Search variable")}
            aria-label={t("Search variable")}
            className="h-8 pl-7"
          />
        </div>
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {groups.map(({ grupo: groupLocal, itens: items }) => (
            <div
              key={groupLocal}
              role="group"
              aria-labelledby={`${idOfSelector}-${groupLocal}`}
              className="space-y-0.5"
            >
              <p
                id={`${idOfSelector}-${groupLocal}`}
                className="px-2 pt-1 text-xs font-medium text-muted-foreground"
              >
                {t(ROTULO_DO_GRUPO[groupLocal])}
              </p>
              {items.map((item) =>
                item.dica !== null ? (
                  <div key={item.chave} className="px-2 py-1 text-xs text-muted-foreground">
                    <p>{item.dica}</p>
                    <p className="truncate">{item.rotulo}</p>
                  </div>
                ) : (
                  <button
                    key={item.chave}
                    type="button"
                    onClick={() => insert(item.chave)}
                    className="flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left hover:bg-surface-elevated"
                  >
                    <span className="font-mono text-xs">{`{{${item.chave}}}`}</span>
                    <span className="truncate text-xs text-muted-foreground">{item.rotulo}</span>
                  </button>
                ),
              )}
            </div>
          ))}
          {groups.length === 0 && (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t("No variable found")}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
