
import { normalizeModelId } from "@/lib/ai/modelo-id";


export const INPUT_TOKEN_THRESHOLD = 100_000;


export const MULTIPLIER_ABOVE_100K = 5;


const HAIKU_55_FAMILY = "claude-haiku-5-5";


const DATE_SUFFIX = /^claude-haiku-5-5-\d{8}$/;


export function isHaiku55(model: string): boolean {

  if (model.split(":").slice(1).includes("free")) return false;
  return normalizeModelId(model).some((candidateItem) => {
    const name = (candidateItem.includes("/")
      ? candidateItem.slice(candidateItem.indexOf("/") + 1)
      : candidateItem
    ).replace(/\./g, "-");
    return name === HAIKU_55_FAMILY || DATE_SUFFIX.test(name);
  });
}


export function tierMultiplier(model: string, inputTokens: number | undefined): number {
  if (!model) return 1;
  if (!Number.isFinite(inputTokens ?? 0) || (inputTokens ?? 0) <= INPUT_TOKEN_THRESHOLD) {
    return 1;
  }
  return isHaiku55(model) ? MULTIPLIER_ABOVE_100K : 1;
}
