import type { TrilhaDeCor } from "./tipos";

/** As oito trilhas de cor de pessoa da Agenda. */
export const TRILHAS: ReadonlyArray<{ trilha: TrilhaDeCor; nome: string }> = [
  { trilha: 1, nome: "Telha" },
  { trilha: 2, nome: "Amber" },
  { trilha: 3, nome: "Olive" },
  { trilha: 4, nome: "Turquesa" },
  { trilha: 5, nome: "Blue" },
  { trilha: 6, nome: "Indigo" },
  { trilha: 7, nome: "Violeta" },
  { trilha: 8, nome: "Framboesa" },
];

/** A variável CSS da trilha — use sempre isto, nunca um hex. */
export function corDaTrilha(trilha: TrilhaDeCor): string {
  return `var(--agenda-pessoa-${trilha})`;
}

/** Fundo do bloco, derivado da própria cor da trilha em vez de declarado à parte. */
export function fundoDaTrilha(trilha: TrilhaDeCor, porcento = 12): string {
  return `color-mix(in oklab, ${corDaTrilha(trilha)} ${porcento}%, var(--color-surface))`;
}

/** A inicial que acompanha a cor. */
export function iniciaisDe(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "?";
  const primeira = partes[0]?.[0] ?? "";
  const ultima = partes.length > 1 ? (partes[partes.length - 1]?.[0] ?? "") : "";
  return (primeira + ultima).toUpperCase();
}

/**
 * A trilha de quem ainda não escolheu uma vive em `lib/agenda/tipos.ts`
 * (`corPadraoDoMembro`), e NÃO aqui.
 */
