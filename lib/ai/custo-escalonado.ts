
import { normalizarModeloId } from "@/lib/ai/modelo-id";


export const LIMITE_DE_ENTRADA_EM_TOKENS = 100_000;


export const MULTIPLICADOR_ACIMA_DE_100K = 5;


const HAIKU_55_FAMILY = "claude-haiku-5-5";


const DATE_SUFFIX = /^claude-haiku-5-5-\d{8}$/;


export function ehHaiku55(model: string): boolean {

  if (model.split(":").slice(1).includes("free")) return false;
  return normalizarModeloId(model).some((candidateItem) => {
    const name = (candidateItem.includes("/")
      ? candidateItem.slice(candidateItem.indexOf("/") + 1)
      : candidateItem
    ).replace(/\./g, "-");
    return name === HAIKU_55_FAMILY || DATE_SUFFIX.test(name);
  });
}


export function multiplicadorDoDegrau(model: string, inputTokens: number | undefined): number {
  if (!model) return 1;
  if (!Number.isFinite(inputTokens ?? 0) || (inputTokens ?? 0) <= LIMITE_DE_ENTRADA_EM_TOKENS) {
    return 1;
  }
  return ehHaiku55(model) ? MULTIPLICADOR_ACIMA_DE_100K : 1;
}
