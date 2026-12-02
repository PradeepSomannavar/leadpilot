"use client";

import * as React from "react";

import { useT } from "@/hooks/i18n/useT";
import type { Resolvedor } from "@/lib/variaveis/catalogo";
import { previaDoTexto } from "@/lib/variaveis/previa";

export function PreviaComValores({
  texto: text,
  fonte: source,
  rotulo: label,
}: {
  texto: string;
  fonte: Resolvedor;
  rotulo?: string;
}) {
  const t = useT();
  if (!text.includes("{{")) return null;
  return (
    <div className="space-y-1 rounded-md border border-border bg-surface-elevated/40 p-2">
      <p className="text-xs font-medium text-muted-foreground">{label ?? t("Preview")}</p>
      <p className="text-sm whitespace-pre-line text-text-muted">{previaDoTexto(text, source)}</p>
    </div>
  );
}
