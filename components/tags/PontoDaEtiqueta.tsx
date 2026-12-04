"use client";
import { cn } from "@/lib/utils";
import { useCorDaEtiqueta } from "@/components/tags/CoresDasEtiquetas";

export function PontoDaEtiqueta({ tag, className }: { tag: string; className?: string }) {
  const color = useCorDaEtiqueta(tag);
  if (color === null) return null;
  return (
    <span
      data-ponto-da-etiqueta={tag}
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", className)}
      style={{ backgroundColor: color }}
    />
  );
}
