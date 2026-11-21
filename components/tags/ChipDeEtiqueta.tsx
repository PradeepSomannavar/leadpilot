"use client";
/**
 * O chip de etiqueta — o `Badge` do design system, agora pintado (issue #1271,
 * fatia S6 da #852).
 */
import type { ReactNode } from "react";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { estiloDoChip } from "@/lib/tags/cor-da-etiqueta";
import { useCorDaEtiqueta } from "@/components/tags/CoresDasEtiquetas";

interface Props extends Omit<BadgeProps, "children"> {
  /** O nome como está no dado — a cor é buscada pela chave canônica. */
  tag: string;
  /**
   * Cor FORÇADA, para quem já tem o dado em mãos: a lista da tela de Tags (que
   * leu o vocabulário do servidor) e a prévia do seletor (que mostra o tom …
   */
  cor?: string | null;
  /** Conteúdo extra ao lado do nome (o botão de remover dos editores). */
  children?: ReactNode;
}

export function ChipDeEtiqueta({ tag, cor, className, children, ...props }: Props) {
  const corDoProvider = useCorDaEtiqueta(tag);
  const efetiva = cor === undefined ? corDoProvider : cor;
  return (
    <Badge variant="secondary" className={cn(className)} style={estiloDoChip(efetiva)} {...props}>
      {tag}
      {children}
    </Badge>
  );
}
