"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { MagnifyingGlass } from "@/lib/ui/icons";
import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import type { NavIcon } from "@/lib/navigation/registry";
import { cn } from "@/lib/utils";


export interface PaletteDestination {
  href: string;
  label: string;
  description: string;
  termosDeBusca?: readonly string[];
  group: string;
  icon: NavIcon | PhosphorIcon;
}

export interface PaletteGroup {
  id: string;
  label: string;
}

function normalizeLocal(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export interface DestinationPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  destinos: readonly PaletteDestination[];
  grupos: readonly PaletteGroup[];
  titulo: string;
  rotuloLista: string;
  placeholder: string;
}

export function DestinationPalette({
  open,
  onOpenChange,
  destinos: destinations,
  grupos: groups,
  titulo: title,
  rotuloLista: labelList,
  placeholder,
}: DestinationPaletteProps) {
  const labelGroup = useMemo(() => new Map(groups.map((g) => [g.id, g.label])), [groups]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <Results
          aoEscolher={() => onOpenChange(false)}
          destinos={destinations}
          grupos={groups}
          rotuloGrupo={labelGroup}
          rotuloLista={labelList}
          placeholder={placeholder}
        />
      </DialogContent>
    </Dialog>
  );
}

function Results({
  aoEscolher: onChoose,
  destinos: destinationsLocal,
  grupos: groupsLocal,
  rotuloGrupo: labelGroupLocal,
  rotuloLista: labelListLocal,
  placeholder,
}: {
  aoEscolher: () => void;
  destinos: readonly PaletteDestination[];
  grupos: readonly PaletteGroup[];
  rotuloGrupo: Map<string, string>;
  rotuloLista: string;
  placeholder: string;
}) {
  const t = useT();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const [categoryActive, setCategoryActive] = useState<string>("todos");

  const orderGroup = useMemo(() => new Map(groupsLocal.map((g, i) => [g.id, i])), [groupsLocal]);

  const categoriesAvailable = useMemo(() => {
    const groupsInCatalog = new Set(destinationsLocal.map((v) => v.group));
    return groupsLocal.filter((g) => groupsInCatalog.has(g.id));
  }, [destinationsLocal, groupsLocal]);

  const results = useMemo(() => {
    const term = normalizeLocal(search.trim());
    const filtered = destinationsLocal.filter((d) => {
      const matchesCategory = categoryActive === "todos" || d.group === categoryActive;
      if (!matchesCategory) return false;
      if (!term) return true;
      if (d.termosDeBusca?.some((alias) => normalizeLocal(alias).includes(term))) return true;
      return normalizeLocal(`${d.label} ${d.description} ${labelGroupLocal.get(d.group) ?? ""}`).includes(
        term,
      );
    });
    if (term) return filtered;
    return [...filtered].sort(
      (a, b) => (orderGroup.get(a.group) ?? 0) - (orderGroup.get(b.group) ?? 0),
    );
  }, [search, destinationsLocal, categoryActive, labelGroupLocal, orderGroup]);

  const resultsGrouped = useMemo(() => {
    const map = new Map<string, PaletteDestination[]>();
    for (const item of results) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return map;
  }, [results]);

  function navigate(destination: PaletteDestination) {
    onChoose();
    router.push(destination.href);
  }

  function onType(valueLocal: string) {
    setSearch(valueLocal);
    setHighlighted(0);
  }

  function changeCategory(id: string) {
    setCategoryActive(id);
    setHighlighted(0);
  }

  function onPressKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const targetLocal = results[highlighted];
      if (targetLocal) navigate(targetLocal);
    }
  }

  const inModeCatalog = !search.trim() && categoryActive === "todos";

  return (
    <>
      <div className="flex items-center gap-3 border-b px-4 pr-14">
        <MagnifyingGlass size={18} aria-hidden className="shrink-0 text-muted-foreground" />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="palette-resultados"
          aria-activedescendant={results[highlighted] ? `palette-${highlighted}` : undefined}
          value={search}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={onPressKey}
          placeholder={placeholder}
          className="h-13 w-full bg-transparent text-sm text-foreground outline-hidden placeholder:text-muted-foreground"
        />
        {search && (
          <button
            type="button"
            onClick={() => onType("")}
            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
          >
            {t("Clear")}
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto border-b bg-muted/30 px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => changeCategory("todos")}
          className={cn(
            "rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-11",
            categoryActive === "todos"
              ? "bg-foreground text-background shadow-xs"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {t("All")} ({destinationsLocal.length})
        </button>
        {categoriesAvailable.map((cat) => {
          const count = destinationsLocal.filter((v) => v.group === cat.id).length;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => changeCategory(cat.id)}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-11",
                categoryActive === cat.id
                  ? "bg-foreground text-background shadow-xs"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {t(cat.label)} ({count})
            </button>
          );
        })}
      </div>

      {results.length === 0 ? (
        <div className="px-4 py-12 text-center text-sm text-muted-foreground">
          <p className="font-medium text-foreground">
            {t("Nothing found for")} “{search}”.
          </p>
          <p className="mt-1 text-xs">
            {t("Try searching for another term or select 'All' in categories.")}
          </p>
        </div>
      ) : inModeCatalog ? (
        <div
          id="palette-resultados"
          role="listbox"
          aria-label={labelListLocal}
          className="max-h-[60vh] space-y-5 overflow-y-auto p-4"
        >
          {Array.from(resultsGrouped.entries()).map(([groupId, items]) => {
            const label = labelGroupLocal.get(groupId) ?? groupId;
            return (
              <div key={groupId} role="group" aria-label={t(label)} className="space-y-2">
                <div className="flex items-center justify-between border-b pb-1">
                  <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                    {t(label)}
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    {items.length} {items.length === 1 ? t("tool") : t("tools")}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {items.map((d) => {
                    const Icon = d.icon;
                    const idxGlobal = results.findIndex((r) => r.href === d.href);
                    const active = idxGlobal === highlighted;
                    const secondary = active ? "text-accent-foreground" : "text-muted-foreground";
                    return (
                      <div
                        key={d.href}
                        id={`palette-${idxGlobal}`}
                        role="option"
                        aria-selected={active}
                        data-href={d.href}
                        onMouseEnter={() => setHighlighted(idxGlobal)}
                        onClick={() => navigate(d)}
                        className={cn(
                          "group flex cursor-pointer items-start gap-3 rounded-lg border border-border/50 p-2.5 transition-all",
                          active
                            ? "border-primary/40 bg-accent text-accent-foreground shadow-xs ring-1 ring-primary/20"
                            : "hover:border-border hover:bg-muted/50",
                        )}
                      >
                        <div
                          className={cn(
                            "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border/40 bg-background/80 transition-colors",
                            active && "bg-primary text-primary-foreground",
                          )}
                        >
                          <Icon size={16} aria-hidden />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs leading-tight font-semibold">
                            {t(d.label)}
                          </p>
                          <p
                            className={cn(
                              "mt-0.5 line-clamp-2 text-[11px] leading-snug",
                              secondary,
                            )}
                          >
                            {t(d.description)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <ul
          id="palette-resultados"
          role="listbox"
          aria-label={labelListLocal}
          className="max-h-[60vh] overflow-y-auto p-2"
        >
          {results.map((d, i) => {
            const Icon = d.icon;
            const activeLocal = i === highlighted;
            const secondaryLocal = activeLocal ? "text-accent-foreground" : "text-muted-foreground";
            return (
              <li
                key={d.href}
                id={`palette-${i}`}
                role="option"
                aria-selected={activeLocal}
                data-href={d.href}
                onMouseEnter={() => setHighlighted(i)}
                onClick={() => navigate(d)}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-md px-3 py-2.5 transition-colors",
                  activeLocal && "bg-accent text-accent-foreground",
                )}
              >
                <div
                  className={cn(
                    "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border/40 bg-background/60",
                    activeLocal && "bg-primary text-primary-foreground",
                  )}
                >
                  <Icon size={16} aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-medium">{t(d.label)}</span>
                    <span
                      className={cn(
                        "truncate text-[10px] font-medium tracking-wider uppercase",
                        secondaryLocal,
                      )}
                    >
                      {t(labelGroupLocal.get(d.group) ?? "")}
                    </span>
                  </div>
                  <p className={cn("line-clamp-2 text-xs", secondaryLocal)}>{t(d.description)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex items-center justify-between border-t bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground pointer-coarse:hidden">
        <span>{t("Use the ↑↓ arrows and Enter to navigate")}</span>
        <span>{t("ESC to close")}</span>
      </div>
    </>
  );
}
