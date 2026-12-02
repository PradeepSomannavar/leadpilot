"use client";
import { useRef } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePreenchimentoPorCep } from "@/hooks/contacts/usePreenchimentoPorCep";
import {
  enderecoDoCep,
  type CampoDoEndereco,
  type EnderecoDoContato,
} from "@/lib/contacts/endereco-por-cep";

interface Props {
  idPrefix: string;
  valores: EnderecoDoContato;
  onCampo: (field: CampoDoEndereco, valueLocal: string) => void;
  consultarCep: boolean;
  disabled?: boolean;
}

export function CamposDeEndereco({
  idPrefix,
  valores: values,
  onCampo: onField,
  consultarCep: queryCep,
  disabled = false,
}: Props) {
  const t = useT();
  const { estado: stateLocal, buscar: search, cancelar: cancel } = usePreenchimentoPorCep();
  const cepOnEnter = useRef("");

  async function onExitOfCep(): Promise<void> {
    if (!queryCep || values.zip_code === cepOnEnter.current) return;
    if (!values.zip_code.trim()) return;
    const response = await search(values.zip_code);
    if (!response) return;
    for (const [fieldLocal, valueLocal2] of Object.entries(enderecoDoCep(response))) {
      onField(fieldLocal as CampoDoEndereco, valueLocal2);
    }
  }

  const notice =
    stateLocal === "buscando"
      ? t("Looking up the postal code…")
      : stateLocal === "invalido"
        ? t("Postal code must have 8 digits.")
        : stateLocal === "nao_encontrado"
          ? t("Postal code not found.")
          : stateLocal === "falhou"
            ? t("We couldn't look up the postal code right now. Fill in the address by hand.")
            : stateLocal === "preenchido"
              ? t("Address filled in from the postal code.")
              : null;
  const noticeIsError = stateLocal === "nao_encontrado" || stateLocal === "falhou";

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-zip`}>{t("Postal code")}</Label>
          <Input
            id={`${idPrefix}-zip`}
            inputMode="numeric"
            autoComplete="postal-code"
            disabled={disabled}
            value={values.zip_code}
            onChange={(e) => {
              cancel();
              onField("zip_code", e.target.value);
            }}
            onFocus={() => {
              cepOnEnter.current = values.zip_code;
            }}
            onBlur={() => void onExitOfCep()}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-state`}>{t("State")}</Label>
          <Input
            id={`${idPrefix}-state`}
            disabled={disabled}
            value={values.state}
            onChange={(e) => onField("state", e.target.value)}
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor={`${idPrefix}-street`}>{t("Street")}</Label>
          <Input
            id={`${idPrefix}-street`}
            autoComplete="address-line1"
            disabled={disabled}
            value={values.street}
            onChange={(e) => onField("street", e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-number`}>{t("Number")}</Label>
          <Input
            id={`${idPrefix}-number`}
            autoComplete="address-line2"
            disabled={disabled}
            value={values.number}
            onChange={(e) => onField("number", e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-complement`}>{t("Address line 2")}</Label>
          <Input
            id={`${idPrefix}-complement`}
            disabled={disabled}
            value={values.complement}
            onChange={(e) => onField("complement", e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-district`}>{t("Neighborhood")}</Label>
          <Input
            id={`${idPrefix}-district`}
            disabled={disabled}
            value={values.district}
            onChange={(e) => onField("district", e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-city`}>{t("City")}</Label>
          <Input
            id={`${idPrefix}-city`}
            autoComplete="address-level2"
            disabled={disabled}
            value={values.city}
            onChange={(e) => onField("city", e.target.value)}
          />
        </div>
      </div>
      {notice && (
        <p
          role={noticeIsError ? "alert" : "status"}
          className={noticeIsError ? "text-sm text-error-fg" : "text-sm text-text-muted"}
        >
          {notice}
        </p>
      )}
    </div>
  );
}
