"use client";
import { useEffect, useId, useState } from "react";
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { currencyFieldExample, readCurrencyField, withoutCurrency, currencyFieldValue } from "@/lib/leads/campo-de-moeda";
import { MOEDA_PADRAO } from "@/lib/money";
import { Input } from "@/components/ui/input";
import { countryProfile } from "@/lib/legal/perfil-do-pais";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { searchOptions, canonicalValue } from "@/lib/leads/campos-pesquisaveis";
import { cn } from "@/lib/utils";
import { camposVisiveis, type MostrarQuando } from "@/lib/schemas/mostrar-quando";
import { fieldMessage } from "@/lib/leads/padrao-do-campo";

import { FileUploadCustomField } from "@/components/kanban/FileUploadCustomField";

export type CustomFieldType =
  | "text"
  | "textarea"
  | "number"
  | "currency"
  | "date"
  | "select"
  | "multiselect"
  | "searchable_select"
  | "boolean"
  | "email"
  | "phone"
  | "url"
  | "file";

export interface CustomFieldDef {
  key: string;
  label: string;
  type: CustomFieldType;
  required?: boolean;
  options?: Array<{ value: string; label: string; aliases?: string[] }>;
  mostrar_quando?: MostrarQuando;
  padrao?: string;
  mensagem_padrao?: string;
  allow_new?: boolean;
  multiple?: boolean;
}

interface Props {
  fields: CustomFieldDef[];
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  mode: "lead" | "contact";
  disabled?: boolean;
  className?: string;
  leadId?: string;
}

export function CustomFieldsEditor({ fields, value, onChange, mode, disabled, className, leadId }: Props) {
  const t = useT();
  const [draftsOfCurrency, setDraftsOfCurrency] = useState<Record<string, string>>({});
  const [draftsOfSearch, setDraftsOfSearch] = useState<Record<string, string>>({});
  const [rejectedItems, setRejectedItems] = useState<Record<string, true>>({});
  const [searchOpen, setSearchOpen] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState(-1);
  const baseId = useId();
  useEffect(() => {
    if (searchOpen === null) return;
    const list = document.getElementById(`${baseId}-${searchOpen}-opcoes`);
    list?.scrollIntoView?.({ block: "nearest" });
    if (highlighted >= 0) {
      document
        .getElementById(`${baseId}-${searchOpen}-opcoes-${highlighted}`)
        ?.scrollIntoView?.({ block: "nearest" });
    }
  }, [baseId, searchOpen, highlighted, draftsOfSearch]);
  const org = useActiveOrg();
  const phoneExample = countryProfile(org?.country).telefoneExemplo;
  const currencyOfField = org?.currency ?? MOEDA_PADRAO;
  function set(key: string, v: unknown) {
    onChange({ ...value, [key]: v });
  }

  function saveCurrency(key: string) {
    const draft = draftsOfCurrency[key];
    if (draft === undefined) return;
    const raw = withoutCurrency(draft, currencyOfField);
    const cents = raw === "" ? null : readCurrencyField(raw, currencyOfField);
    if (cents !== null) set(key, cents / 100);
    else if (raw === "") set(key, null);
    setDraftsOfCurrency((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  const visibleItems = camposVisiveis(fields, value);

  return (
    <div className={cn("grid grid-cols-1 gap-4 md:grid-cols-2", className)}>
      {visibleItems.map((f) => {
        const v = value[f.key];
        const id = `cf-${f.key}`;

        const textOfError = fieldMessage(f, v, t);

        const labelEl = (
          <>
            <Label htmlFor={id}>
              {f.label}
              {f.required && <span className="ml-1 text-error-fg">*</span>}
            </Label>
            {textOfError && (
              <p id={`${id}-erro`} role="alert" className="text-sm text-error-fg">
                {textOfError}
              </p>
            )}
          </>
        );

        switch (f.type) {
          case "textarea":
            return (
              <div key={f.key} className="space-y-2 md:col-span-2">
                {labelEl}
                <Textarea
                  id={id}
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "number":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="number"
                  value={typeof v === "number" ? v : ""}
                  onChange={(e) =>
                    set(f.key, e.target.value === "" ? null : Number(e.target.value))
                  }
                  disabled={disabled}
                />
              </div>
            );
          case "currency": {
            const valueNumeric = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : null;
            const formatted =
              valueNumeric !== null && Number.isFinite(valueNumeric)
                ? currencyFieldValue(valueNumeric, currencyOfField)
                : "";
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="text"
                  inputMode="decimal"
                  value={draftsOfCurrency[f.key] ?? formatted}
                  onChange={(e) => setDraftsOfCurrency((current) => ({ ...current, [f.key]: e.target.value }))}
                  onBlur={() => saveCurrency(f.key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveCurrency(f.key);
                  }}
                  disabled={disabled}
                  placeholder={currencyFieldExample(currencyOfField)}
                />
              </div>
            );
          }
          case "date":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="date"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "select":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Select
                  value={typeof v === "string" ? v : ""}
                  onValueChange={(val) => set(f.key, val)}
                  disabled={disabled}
                >
                  <SelectTrigger id={id}>
                    <SelectValue placeholder={t("Select…")} />
                  </SelectTrigger>
                  <SelectContent>
                    {f.options?.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          case "multiselect":
          case "searchable_select": {
            const optionsLocal = f.options ?? [];
            const multipleLocal = f.type === "multiselect" || f.multiple === true;
            const acceptsNew = f.type === "searchable_select" && f.allow_new === true;
            const selectedItems = !multipleLocal
              ? []
              : Array.isArray(v)
                ? (v as unknown[]).filter((x): x is string => typeof x === "string")
                : typeof v === "string" && v.trim() !== ""
                  ? [v]
                  : [];
            const canonical = !multipleLocal && typeof v === "string" ? v : "";
            const labelCurrent = optionsLocal.find((o) => o.value === canonical)?.label ?? canonical;
            const labelOf = (valueLocal: string) => optionsLocal.find((o) => o.value === valueLocal)?.label ?? valueLocal;
            const draftLocal = draftsOfSearch[f.key];
            const listId = `${baseId}-${f.key}-opcoes`;
            const results = searchOptions(optionsLocal, draftLocal ?? "");
            const open = searchOpen === f.key && results.length > 0;
            const clearDraft = () =>
              setDraftsOfSearch(({ [f.key]: _clean, ...rest }) => rest);
            const close = () => {
              setSearchOpen(null);
              setHighlighted(-1);
            };
            const save = (valueLocal2: string) => {
              if (!multipleLocal) {
                set(f.key, valueLocal2);
                return;
              }
              set(f.key, selectedItems.includes(valueLocal2) ? selectedItems : [...selectedItems, valueLocal2]);
            };
            const choose = (valueLocal3: string) => {
              save(valueLocal3);
              clearDraft();
              setRejectedItems(({ [f.key]: _cleanLocal, ...restLocal }) => restLocal);
              close();
            };
            const resolveDraft = () => {
              close();
              if (draftLocal === undefined) return;
              const found = canonicalValue(optionsLocal, draftLocal);
              if (found !== null) save(found);
              else if (draftLocal.trim() === "") {
                if (!multipleLocal) set(f.key, "");
              } else if (acceptsNew) save(draftLocal.trim());
              else setRejectedItems((current) => ({ ...current, [f.key]: true }));
              clearDraft();
            };
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                {multipleLocal && selectedItems.length > 0 && (
                  <ul className="flex flex-wrap gap-1" aria-label={t("Chosen")}>
                    {selectedItems.map((valueLocal4) => {
                      const labelLocal = labelOf(valueLocal4);
                      return (
                        <li
                          key={valueLocal4}
                          className="flex items-center gap-1 rounded-sm border border-border bg-surface px-2 py-0.5 text-xs"
                        >
                          {labelLocal}
                          <button
                            type="button"
                            aria-label={`${t("Remove")} ${labelLocal}`}
                            className="text-text-muted hover:text-error-fg"
                            onClick={() => set(f.key, selectedItems.filter((x) => x !== valueLocal4))}
                            disabled={disabled}
                          >
                            ×
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="relative">
                  <Input
                    id={id}
                    type="text"
                    role="combobox"
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={
                      open && highlighted >= 0 ? `${listId}-${highlighted}` : undefined
                    }
                    autoComplete="off"
                    placeholder={
                      multipleLocal ? t("Type to search and add…") : t("Type to search…")
                    }
                    value={draftLocal ?? (multipleLocal ? "" : labelCurrent)}
                    onFocus={() => {
                      setSearchOpen(f.key);
                      setHighlighted(-1);
                    }}
                    onChange={(e) => {
                      setDraftsOfSearch((current) => ({ ...current, [f.key]: e.target.value }));
                      setRejectedItems(({ [f.key]: _cleanLocal2, ...restLocal2 }) => restLocal2);
                      setSearchOpen(f.key);
                      setHighlighted(-1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        if (!open) setSearchOpen(f.key);
                        else setHighlighted((i) => Math.min(i + 1, results.length - 1));
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setHighlighted((i) => Math.max(i - 1, 0));
                      } else if (e.key === "Enter") {
                        if (!open && draftLocal === undefined) return;
                        e.preventDefault();
                        const targetLocal = open ? results[highlighted] : undefined;
                        if (targetLocal) choose(targetLocal.value);
                        else resolveDraft();
                      } else if (e.key === "Escape") {
                        close();
                      }
                    }}
                    onBlur={() => {
                      const targetLocal2 = open ? results[highlighted] : undefined;
                      if (targetLocal2) {
                        choose(targetLocal2.value);
                        return;
                      }
                      resolveDraft();
                    }}
                    disabled={disabled}
                  />
                  {open && (
                    <ul
                      id={listId}
                      role="listbox"
                      className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-surface shadow-md"
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      {results.map((o, i) => (
                        <li
                          key={o.value}
                          id={`${listId}-${i}`}
                          role="option"
                          aria-selected={i === highlighted}
                          className={cn(
                            "flex min-h-11 cursor-pointer items-center px-3 py-2 text-sm",
                            i === highlighted
                              ? "bg-accent text-accent-foreground"
                              : "hover:bg-accent/50",
                          )}
                          onClick={() => choose(o.value)}
                        >
                          {o.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {rejectedItems[f.key] && (
                  <p className="text-xs text-destructive">
                    {t("That value isn't in the list. Choose one of the options.")}
                  </p>
                )}
                {acceptsNew && (
                  <p className="text-xs text-muted-foreground">
                    {t("This field accepts a new value, outside the list.")}
                  </p>
                )}
              </div>
            );
          }
          case "boolean":
            return (
              <div key={f.key} className="flex items-center justify-between gap-4 md:col-span-2">
                {labelEl}
                <Switch
                  id={id}
                  checked={Boolean(v)}
                  onCheckedChange={(c) => set(f.key, c)}
                  disabled={disabled}
                />
              </div>
            );
          case "email":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="email"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "phone":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="tel"
                  placeholder={phoneExample}
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
                <p className="text-xs text-muted-foreground">{t("E.164 format")}</p>
              </div>
            );
          case "file":
            if (mode === "contact" || !leadId) {
              return (
                <div key={f.key} className="space-y-1">
                  <Label className="text-xs">{f.label}</Label>
                  <p className="text-xs text-muted-foreground">{t("Attachments stay on the deal.")}</p>
                </div>
              );
            }
            return (
              <FileUploadCustomField
                key={f.key}
                fieldKey={f.key}
                label={f.label}
                required={f.required}
                leadId={leadId}
                disabled={disabled}
              />
            );
          case "url":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="url"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "text":
          default:
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="text"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
        }
      })}
    </div>
  );
}
