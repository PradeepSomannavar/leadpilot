"use client";

import * as React from "react";

import { useT } from "@/hooks/i18n/useT";
import type { Resolvedor } from "@/lib/variaveis/catalogo";
import { previaDoTexto } from "@/lib/variaveis/previa";

/** A PRÉVIA DO QUE O CLIENTE VAI LER (#3687). */
export function PreviaComValores({
  texto,
  fonte,
  rotulo,
}: {
  texto: string;
  fonte: Resolvedor;
  /** Cabeçalho; o padrão é "Prévia". */
  rotulo?: string;
}) {
  const t = useT();
  if (!texto.includes("{{")) return null;
  return (
    <div className="space-y-1 rounded-md border border-border bg-surface-elevated/40 p-2">
      <p className="text-xs font-medium text-muted-foreground">{rotulo ?? t("Preview")}</p>
      <p className="text-sm whitespace-pre-line text-text-muted">{previaDoTexto(texto, fonte)}</p>
    </div>
  );
}
