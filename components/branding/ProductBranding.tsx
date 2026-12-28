import { cn } from "@/lib/utils";

type Props = {
  readonly nome: string;
  readonly className?: string;
  readonly decorativo?: boolean;
};

const SYMBOL_LIGHT_DARK = "fill-[#09090b] dark:fill-[#fafafa]";
const NAME_LIGHT_DARK = "fill-[#09090b] dark:fill-[#fafafa]";
const SUFFIX_LIGHT_DARK = "fill-[#52525b] dark:fill-[#a1a1aa]";

export const COLOR_CLASSES = {
  simbolo: SYMBOL_LIGHT_DARK,
  nome: NAME_LIGHT_DARK,
  sufixo: SUFFIX_LIGHT_DARK,
} as const;

export function ProductMark({
  nome: nameLocal,
  className,
  decorativo: decorativeLocal = false,
}: Props) {
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src="/leadpilot-logo.jpg"
      alt={decorativeLocal ? "" : nameLocal}
      aria-hidden={decorativeLocal || undefined}
      className={cn("h-8 w-8 shrink-0 rounded-lg object-cover ring-1 ring-border", className)}
    />
  );
}

export function ProductLogo({
  nome: nameLocal2,
  className,
  decorativo: decorativeLocal2 = false,
}: Props) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-2.5", className)}
      aria-hidden={decorativeLocal2 || undefined}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/leadpilot-logo.jpg"
        alt={decorativeLocal2 ? "" : nameLocal2}
        className="h-7 w-7 shrink-0 rounded-lg object-cover ring-1 ring-border"
      />
      <span className="truncate text-[15px] font-semibold tracking-[-0.025em] text-text">
        {nameLocal2}
      </span>
    </span>
  );
}
