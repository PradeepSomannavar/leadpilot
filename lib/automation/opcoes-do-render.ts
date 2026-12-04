
import type { OpcoesDaData } from "@/lib/i18n/data-na-mensagem";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { FUSO_PADRAO, fusoUtilizavel } from "@/lib/tempo/fusos";


export const CHAVE_DAS_OPCOES_DO_RENDER = "__render";

export const OPCOES_DO_RENDER_PADRAO: OpcoesDaData = { idioma: IDIOMA_PADRAO, fuso: FUSO_PADRAO };


export function anexarOpcoesDoRender(
  context: Record<string, unknown>,
  options: { idioma?: string | null; fuso?: string | null },
): Record<string, unknown> {
  context[CHAVE_DAS_OPCOES_DO_RENDER] = {
    idioma: options.idioma?.trim() || IDIOMA_PADRAO,
    fuso: fusoUtilizavel(options.fuso),
  } satisfies OpcoesDaData;
  return context;
}


export function opcoesDoRender(context: Record<string, unknown>): OpcoesDaData {
  const raw = context[CHAVE_DAS_OPCOES_DO_RENDER];
  if (!raw || typeof raw !== "object") return OPCOES_DO_RENDER_PADRAO;
  const { idioma: language, fuso: timezone } = raw as Partial<OpcoesDaData>;
  return {
    idioma: typeof language === "string" && language.trim() !== "" ? language : IDIOMA_PADRAO,
    fuso: fusoUtilizavel(typeof timezone === "string" ? timezone : null),
  };
}
