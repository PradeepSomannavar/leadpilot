"use client";
/** O ponto de cor do filtro (issue #1271, fatia S6 da #852). */
import { cn } from "@/lib/utils";
import { useCorDaEtiqueta } from "@/components/tags/CoresDasEtiquetas";

export function PontoDaEtiqueta({ tag, className }: { tag: string; className?: string }) {
  const cor = useCorDaEtiqueta(tag);
  if (cor === null) return null;
  return (
    <span
      data-ponto-da-etiqueta={tag}
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", className)}
      style={{ backgroundColor: cor }}
    />
  );
}
