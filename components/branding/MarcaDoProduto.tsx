import { LOGOTIPO, SIMBOLO } from "@/lib/branding/desenho";
import { cn } from "@/lib/utils";


type Props = {
  readonly nome: string;
  readonly className?: string;
  readonly decorativo?: boolean;
};

const SYMBOL_LIGHT_DARK = "fill-[#506d48] dark:fill-[#82a077]";
const NAME_LIGHT_DARK = "fill-[#1c1a16] dark:fill-[#f5f4ef]";
const SUFFIX_LIGHT_DARK = "fill-[#5d594f] dark:fill-[#8e8b7f]";

export const CLASSES_DE_COR = {
  simbolo: SYMBOL_LIGHT_DARK,
  nome: NAME_LIGHT_DARK,
  sufixo: SUFFIX_LIGHT_DARK,
} as const;

function accessibility(name: string, decorative: boolean) {
  return decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": name } as const);
}

export function SimboloDoProduto({ nome: nameLocal, className, decorativo: decorativeLocal = false }: Props) {
  return (
    <svg
      viewBox={SIMBOLO.viewBox}
      className={cn("shrink-0", className)}
      {...accessibility(nameLocal, decorativeLocal)}
    >
      <g className={SYMBOL_LIGHT_DARK} transform={SIMBOLO.transform}>
        <path d={SIMBOLO.d} />
        <rect {...SIMBOLO.modulo} />
      </g>
    </svg>
  );
}

export function LogotipoDoProduto({ nome: nameLocal2, className, decorativo: decorativeLocal2 = false }: Props) {
  return (
    <svg
      viewBox={LOGOTIPO.viewBox}
      className={cn("shrink-0", className)}
      {...accessibility(nameLocal2, decorativeLocal2)}
    >
      <g className={SYMBOL_LIGHT_DARK} transform={LOGOTIPO.simbolo.transform}>
        <path d={LOGOTIPO.simbolo.d} />
        <rect {...LOGOTIPO.simbolo.modulo} />
      </g>
      <g className={NAME_LIGHT_DARK}>
        {LOGOTIPO.nome.map((g) => (
          <path key={g.transform} transform={g.transform} d={g.d} />
        ))}
      </g>
      <g className={SUFFIX_LIGHT_DARK}>
        {LOGOTIPO.sufixo.map((g) => (
          <path key={g.transform} transform={g.transform} d={g.d} />
        ))}
      </g>
    </svg>
  );
}
