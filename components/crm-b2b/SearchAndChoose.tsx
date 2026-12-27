"use client";

import { useEffect, useState, type ReactNode } from "react";
import { MagnifyingGlass } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";

export interface Option {
  id: string;
  titulo: string;
  detalhe?: string | null;
}

interface Props {
  aberto: boolean;
  onAbertoChange: (openLocal: boolean) => void;
  titulo: string;
  endpoint: string;
  mapear: (row: Record<string, unknown>) => Option;
  ocultar?: string[];
  placeholder: string;
  rotuloConfirmar: string;
  onConfirmar: (chosen: Option) => Promise<string | null>;
  criarNovo?: {
    rotulo: string;
    acao: (text: string) => Promise<string | null>;
    aceita?: (textLocal: string) => boolean;
  };
  buscaInicial?: string;
  children?: ReactNode;
}

export function SearchAndSelect({
  aberto: openLocal2,
  onAbertoChange: onOpenChangeLocal,
  titulo: title,
  endpoint,
  mapear: mapLocal,
  ocultar: hide = [],
  placeholder,
  rotuloConfirmar: labelConfirm,
  onConfirmar: onConfirm,
  criarNovo: createNew,
  buscaInicial: searchInitial = "",
  children,
}: Props) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [searchDone, setSearchDone] = useState("");
  const [options, setOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [chosenLocal, setChosen] = useState<Option | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorLocal, setError] = useState<string | null>(null);

  useEffect(() => {
    if (openLocal2) {
      setSearch(searchInitial);
      setSearchDone(searchInitial.trim());
    } else {
      setSearch("");
      setSearchDone("");
      setChosen(null);
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openLocal2]);

  useEffect(() => {
    const timer = setTimeout(() => setSearchDone(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!openLocal2) return;
    let canceled = false;
    setLoading(true);
    const qs = new URLSearchParams({ limit: "50" });
    if (searchDone) qs.set("search", searchDone);
    void fetch(`${endpoint}?${qs.toString()}`)
      .then((res) => res.json())
      .then((json) => {
        if (canceled) return;
        const rows = Array.isArray(json?.data) ? (json.data as Record<string, unknown>[]) : [];
        setOptions(rows.map(mapLocal).filter((o) => !hide.includes(o.id)));
      })
      .catch(() => {
        if (!canceled) setOptions([]);
      })
      .finally(() => {
        if (!canceled) setLoading(false);
      });
    return () => {
      canceled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openLocal2, endpoint, searchDone]);

  async function confirm() {
    if (!chosenLocal) return;
    setSaving(true);
    setError(null);
    const failure = await onConfirm(chosenLocal);
    setSaving(false);
    if (failure) {
      setError(failure);
      return;
    }
    onOpenChangeLocal(false);
  }

  async function create() {
    if (!createNew || !search.trim()) return;
    setSaving(true);
    setError(null);
    const failureLocal = await createNew.acao(search.trim());
    setSaving(false);
    if (failureLocal) {
      setError(failureLocal);
      return;
    }
    onOpenChangeLocal(false);
  }

  const willCreate =
    Boolean(createNew) &&
    Boolean(search.trim()) &&
    search.trim() === searchDone &&
    !loading &&
    (createNew?.aceita?.(search.trim()) ?? true);

  return (
    <Dialog open={openLocal2} onOpenChange={onOpenChangeLocal}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 py-1">
          <div className="relative">
            <MagnifyingGlass className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              className="pl-8"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setChosen(null);
              }}
              placeholder={placeholder}
              autoComplete="new-password"
              autoFocus
            />
          </div>
          <ul className="max-h-60 space-y-1 overflow-y-auto" aria-label={title}>
            {loading ? (
              <li className="px-2 py-1 text-sm text-muted-foreground">{t("Loading…")}</li>
            ) : options.length === 0 ? (
              <li className="px-2 py-1 text-sm text-muted-foreground">
                {willCreate ? t("Nothing found. Confirm to create.") : t("Nothing found.")}
              </li>
            ) : (
              options.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    aria-pressed={chosenLocal?.id === o.id}
                    onClick={() => setChosen(o)}
                    className={`w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-muted ${
                      chosenLocal?.id === o.id ? "border-primary bg-muted" : "border-transparent"
                    }`}
                  >
                    <span className="font-medium">{o.titulo}</span>
                    {o.detalhe ? (
                      <span className="block text-xs text-muted-foreground">{o.detalhe}</span>
                    ) : null}
                  </button>
                </li>
              ))
            )}
          </ul>
          {children}
          {errorLocal ? (
            <p className="text-sm text-destructive" role="alert">
              {errorLocal}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChangeLocal(false)}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={(!chosenLocal && !willCreate) || saving}
            onClick={() => void (chosenLocal ? confirm() : create())}
          >
            {saving
              ? t("Saving…")
              : chosenLocal || !willCreate
                ? labelConfirm
                : `${createNew!.rotulo}: ${search.trim()}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export async function errorMessage(res: Response, generic: string): Promise<string | null> {
  if (res.ok) return null;
  const json = await res.json().catch(() => null);
  return (json?.error?.message as string | undefined) || generic;
}
