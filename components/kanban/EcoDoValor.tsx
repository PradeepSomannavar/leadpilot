"use client";

import { useWatch, type Control, type FieldValues, type Path } from "react-hook-form";

import { formatValorDoNegocio, parseReaisToCents } from "@/lib/money";

export function EcoDoValor<T extends FieldValues>({
  control,
  moeda: currency,
  campo: field = "valueReais" as Path<T>,
}: {
  control: Control<T>;
  moeda: string;
  campo?: Path<T>;
}) {
  const typed = useWatch({ control, name: field }) as unknown as string | undefined;
  const cents = parseReaisToCents(typed ?? "", currency);
  if (cents === null) return null;
  return <p className="text-xs text-muted-foreground">= {formatValorDoNegocio(cents, currency)}</p>;
}
