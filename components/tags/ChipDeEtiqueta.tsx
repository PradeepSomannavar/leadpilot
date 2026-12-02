"use client";
import type { ReactNode } from "react";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { estiloDoChip } from "@/lib/tags/cor-da-etiqueta";
import { useCorDaEtiqueta } from "@/components/tags/CoresDasEtiquetas";

interface Props extends Omit<BadgeProps, "children"> {
  tag: string;
  cor?: string | null;
  children?: ReactNode;
}

export function ChipDeEtiqueta({ tag, cor: color, className, children, ...props }: Props) {
  const colorOfProvider = useCorDaEtiqueta(tag);
  const effective = color === undefined ? colorOfProvider : color;
  return (
    <Badge variant="secondary" className={cn(className)} style={estiloDoChip(effective)} {...props}>
      {tag}
      {children}
    </Badge>
  );
}
