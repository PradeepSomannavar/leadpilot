"use client";

import * as React from "react";

import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SeletorDeVariavel, type AtalhoDeVariavel } from "@/components/variaveis/SeletorDeVariavel";
import { PreviaComValores } from "@/components/variaveis/PreviaComValores";
import type { Resolvedor } from "@/lib/variaveis/catalogo";

export function CampoComVariaveis({
  id,
  rotulo: label,
  fonte: source,
  valor: valueLocal,
  onChange,
  placeholder,
  linhas: rowsLocal = 4,
  extras,
  ajuda: help,
  obrigatorio: requiredLocal,
  maxLength,
}: {
  id?: string;
  rotulo: string;
  fonte: Resolvedor;
  valor: string;
  onChange: (text: string) => void;
  placeholder?: string;
  linhas?: number;
  extras?: readonly AtalhoDeVariavel[];
  ajuda?: string;
  obrigatorio?: boolean;
  maxLength?: number;
}) {
  const fieldRef = React.useRef<HTMLTextAreaElement>(null);
  const idGenerated = React.useId();
  const idOfField = id ?? idGenerated;

  const insert = (token: string) => {
    const el = fieldRef.current;
    const start = el?.selectionStart ?? valueLocal.length;
    const end = el?.selectionEnd ?? valueLocal.length;
    const next = valueLocal.slice(0, start) + token + valueLocal.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={idOfField}>{label}</Label>
        <SeletorDeVariavel fonte={source} onInserir={insert} extras={extras} />
      </div>
      <Textarea
        id={idOfField}
        ref={fieldRef}
        rows={rowsLocal}
        value={valueLocal}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={requiredLocal}
        maxLength={maxLength}
      />
      <PreviaComValores texto={valueLocal} fonte={source} />
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}
