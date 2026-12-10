
import type { DateOptions } from "@/lib/i18n/date-in-message";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { DEFAULT_TIME_ZONE, isUsableTimeZone } from "@/lib/time/time-zones";


export const CHAVE_DAS_OPCOES_DO_RENDER = "__render";

export const DEFAULT_RENDER_OPTIONS: DateOptions = { idioma: IDIOMA_PADRAO, fuso: DEFAULT_TIME_ZONE };


export function attachRenderOptions(
  context: Record<string, unknown>,
  options: { idioma?: string | null; fuso?: string | null },
): Record<string, unknown> {
  context[CHAVE_DAS_OPCOES_DO_RENDER] = {
    idioma: options.idioma?.trim() || IDIOMA_PADRAO,
    fuso: isUsableTimeZone(options.fuso),
  } satisfies DateOptions;
  return context;
}


export function renderOptions(context: Record<string, unknown>): DateOptions {
  const raw = context[CHAVE_DAS_OPCOES_DO_RENDER];
  if (!raw || typeof raw !== "object") return DEFAULT_RENDER_OPTIONS;
  const { idioma: language, fuso: timezone } = raw as Partial<DateOptions>;
  return {
    idioma: typeof language === "string" && language.trim() !== "" ? language : IDIOMA_PADRAO,
    fuso: isUsableTimeZone(typeof timezone === "string" ? timezone : null),
  };
}
