import { cn } from "@/lib/utils";

import { trackColor, initialsOf } from "./palette";
import type { Person } from "./types";

const TAMANHOS = {
  sm: "h-6 w-6 text-[10px]",
  md: "h-8 w-8 text-xs",
} as const;

/** A pessoa, em cor E em letra. */
export function PersonAvatar({
  pessoa,
  tamanho = "md",
  ativo = true,
  className,
}: {
  pessoa: Person;
  tamanho?: keyof typeof TAMANHOS;
  /** Fora do filtro: a cor recua e a letra permanece. */
  ativo?: boolean;
  className?: string;
}) {
  return (
    <span
      data-testid={`avatar-pessoa-${pessoa.id}`}
      data-trilha={pessoa.trilha}
      data-ativo={ativo}
      title={pessoa.nome}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold",
        "ring-2 ring-surface transition-[background-color,opacity] duration-fast ease-out",
        TAMANHOS[tamanho],
        className,
      )}
      style={{
        backgroundColor: ativo ? trackColor(pessoa.trilha) : "var(--color-surface-elevated)",
        color: ativo ? "var(--color-accent-fg)" : "var(--color-text-muted)",
      }}
    >
      {initialsOf(pessoa.nome)}
    </span>
  );
}
