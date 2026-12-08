"use client";
import { cn } from "@/lib/utils";
import { useTagColor } from "@/components/tags/CoresDasEtiquetas";

export function TagDot({ tag, className }: { tag: string; className?: string }) {
  const color = useTagColor(tag);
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
