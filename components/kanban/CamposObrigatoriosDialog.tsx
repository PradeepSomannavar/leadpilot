"use client";
import { useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { useActiveOrgCurrency } from "@/hooks/auth/AuthProvider";
import { currencyFieldExample, readCurrencyField } from "@/lib/leads/campo-de-moeda";
import { DEFAULT_CURRENCY } from "@/lib/money";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FileUploadCustomField } from "@/components/kanban/FileUploadCustomField";
import type { FieldRejection } from "@/hooks/kanban/useMoveCard";

interface FieldsRequiredDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recusa: FieldRejection | null;
  onConfirmar: (values: { customFields: Record<string, unknown>; wonReason?: string }) => void;
  isPending?: boolean;
}

const KEY_OF_REASON_OF_WON = "won_reason";

function inputHtmlToType(typeLocal: string | undefined): string {
  switch (typeLocal) {
    case "date":
      return "date";
    case "number":
      return "number";
    case "currency":
      return "text";
    case "email":
      return "email";
    case "phone":
      return "tel";
    case "url":
      return "url";
    default:
      return "text";
  }
}

export function RequiredFieldsDialog({
  open,
  onOpenChange,
  recusa: rejection,
  onConfirmar: onConfirm,
  isPending = false,
}: FieldsRequiredDialogProps) {
  const t = useT();
  const currency = useActiveOrgCurrency() ?? DEFAULT_CURRENCY;
  const [valuesLocal, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) setValues({});
  }, [open, rejection]);

  if (!rejection) return null;

  const fields = rejection.faltando;

  const valid = fields.every((field) => {
    if (field.tipo === "boolean") return true;
    if (field.tipo === "file") return Number(valuesLocal[field.chave] ?? 0) > 0;
    const valueLocal = (valuesLocal[field.chave] ?? "").trim();
    if (valueLocal.length === 0) return false;
    if (field.tipo === "number" && Number.isNaN(Number(valueLocal))) return false;
    if (field.tipo === "currency" && readCurrencyField(valueLocal, currency) === null) return false;
    if (field.tipo === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valueLocal)) return false;
    if (field.tipo === "url") {
      try {
        new URL(valueLocal);
      } catch {
        return false;
      }
    }
    return true;
  });

  const confirm = () => {
    if (!valid || isPending) return;
    const customFields: Record<string, unknown> = {};
    let wonReason: string | undefined;
    for (const fieldLocal of fields) {
      const raw = valuesLocal[fieldLocal.chave] ?? "";
      const valueLocal2 = raw.trim();
      if (fieldLocal.tipo === "file") continue;
      if (fieldLocal.tipo === "boolean") {
        customFields[fieldLocal.chave] = raw === "true";
        continue;
      }
      if (fieldLocal.tipo === "number") {
        customFields[fieldLocal.chave] = Number(valueLocal2);
        continue;
      }
      if (fieldLocal.tipo === "currency") {
        customFields[fieldLocal.chave] = (readCurrencyField(valueLocal2, currency) ?? 0) / 100;
        continue;
      }
      if (fieldLocal.chave === KEY_OF_REASON_OF_WON) {
        wonReason = valueLocal2;
        continue;
      }
      customFields[fieldLocal.chave] = valueLocal2;
    }
    onConfirm({ customFields, ...(wonReason !== undefined ? { wonReason } : {}) });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Required fields")}</DialogTitle>
          <DialogDescription>
            {t(
              "This pipeline requires some data before moving the deal. Fill in what's missing to continue.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {fields.map((fieldLocal2) => {
            const name = fieldLocal2.chave === "won_reason" ? t("Win reason") : fieldLocal2.rotulo;
            const labelField = `${name}${fieldLocal2.tipo === "boolean" ? "" : " *"}`;
            if (fieldLocal2.tipo === "boolean") {
              return (
                <div key={fieldLocal2.chave} className="flex items-center gap-2">
                  <input
                    id={`campo-${fieldLocal2.chave}`}
                    type="checkbox"
                    className="checkbox"
                    checked={(valuesLocal[fieldLocal2.chave] ?? "") === "true"}
                    onChange={(e) =>
                      setValues((v) => ({
                        ...v,
                        [fieldLocal2.chave]: e.target.checked ? "true" : "false",
                      }))
                    }
                  />
                  <Label htmlFor={`campo-${fieldLocal2.chave}`} className="text-sm">
                    {labelField}
                  </Label>
                </div>
              );
            }
            if (fieldLocal2.tipo === "file") {
              return (
                <FileUploadCustomField
                  key={fieldLocal2.chave}
                  fieldKey={fieldLocal2.chave}
                  label={name}
                  required
                  leadId={rejection.args.leadId}
                  onChange={(files) =>
                    setValues((v) => ({ ...v, [fieldLocal2.chave]: String(files.length) }))
                  }
                />
              );
            }
            if (
              (fieldLocal2.tipo === "select" || fieldLocal2.tipo === "searchable_select") &&
              fieldLocal2.opcoes &&
              fieldLocal2.opcoes.length > 0
            ) {
              return (
                <div key={fieldLocal2.chave} className="space-y-1">
                  <Label className="text-xs">{labelField}</Label>
                  <Select
                    value={valuesLocal[fieldLocal2.chave] ?? ""}
                    onValueChange={(valueLocal3) => setValues((v) => ({ ...v, [fieldLocal2.chave]: valueLocal3 }))}
                  >
                    <SelectTrigger aria-label={name}>
                      <SelectValue placeholder={t("Select…")} />
                    </SelectTrigger>
                    <SelectContent>
                      {fieldLocal2.opcoes.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            }
            if (fieldLocal2.tipo === "textarea") {
              return (
                <div key={fieldLocal2.chave} className="space-y-1">
                  <Label className="text-xs">{labelField}</Label>
                  <Textarea
                    aria-label={name}
                    value={valuesLocal[fieldLocal2.chave] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [fieldLocal2.chave]: e.target.value }))}
                  />
                </div>
              );
            }
            return (
              <div key={fieldLocal2.chave} className="space-y-1">
                <Label className="text-xs">{labelField}</Label>
                <Input
                  aria-label={name}
                  type={inputHtmlToType(fieldLocal2.tipo)}
                  inputMode={fieldLocal2.tipo === "currency" ? "decimal" : undefined}
                  placeholder={fieldLocal2.tipo === "currency" ? currencyFieldExample(currency, 1250) : undefined}
                  value={valuesLocal[fieldLocal2.chave] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [fieldLocal2.chave]: e.target.value }))}
                />
              </div>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
            {t("Cancel")}
          </Button>
          <Button onClick={confirm} disabled={!valid || isPending}>
            {isPending ? t("Saving…") : t("Move now")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
