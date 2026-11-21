"use client";

import { useWatch, type Control, type FieldValues, type Path } from "react-hook-form";

import { formatValorDoNegocio, parseReaisToCents } from "@/lib/money";

/** Mostra, embaixo do campo, como o valor digitado foi entendido. */
export function EcoDoValor<T extends FieldValues>({
  control,
  moeda,
  campo = "valueReais" as Path<T>,
}: {
  control: Control<T>;
  /** A moeda do NEGÓCIO; o eco em real embaixo de um campo em euro era o defeito. */
  moeda: string;
  /**
   * Qual campo monetário ecoar. O valor único continua sendo o padrão (nenhum
   * chamador atual muda);
   */
  campo?: Path<T>;
}) {
  const digitado = useWatch({ control, name: campo }) as unknown as string | undefined;
  // A MESMA moeda do rótulo e do valor gravado: o eco é o que a pessoa vê
  // antes de salvar, então ele não pode ler o número por outra régua (#3331).
  const centavos = parseReaisToCents(digitado ?? "", moeda);
  if (centavos === null) return null;
  // `formatValorDoNegocio`, e NÃO `formatCents`: o negócio guarda o valor ×100
  // em qualquer moeda (é o que `parseReaisToCents` acabou de fazer logo acima) …
  return <p className="text-xs text-muted-foreground">= {formatValorDoNegocio(centavos, moeda)}</p>;
}
