/** O IDIOMA E O FUSO que o render usa para formatar uma data (#4339). */
import type { OpcoesDaData } from "@/lib/i18n/data-na-mensagem";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { FUSO_PADRAO, fusoUtilizavel } from "@/lib/tempo/fusos";

/** A chave reservada do render. Não é variável de mensagem. */
export const CHAVE_DAS_OPCOES_DO_RENDER = "__render";

export const OPCOES_DO_RENDER_PADRAO: OpcoesDaData = { idioma: IDIOMA_PADRAO, fuso: FUSO_PADRAO };

/** Grava idioma/fuso da organização no contexto do render. */
export function anexarOpcoesDoRender(
  contexto: Record<string, unknown>,
  opcoes: { idioma?: string | null; fuso?: string | null },
): Record<string, unknown> {
  contexto[CHAVE_DAS_OPCOES_DO_RENDER] = {
    idioma: opcoes.idioma?.trim() || IDIOMA_PADRAO,
    fuso: fusoUtilizavel(opcoes.fuso),
  } satisfies OpcoesDaData;
  return contexto;
}

/** O que o contexto traz — ou o padrão do produto. */
export function opcoesDoRender(contexto: Record<string, unknown>): OpcoesDaData {
  const bruto = contexto[CHAVE_DAS_OPCOES_DO_RENDER];
  if (!bruto || typeof bruto !== "object") return OPCOES_DO_RENDER_PADRAO;
  const { idioma, fuso } = bruto as Partial<OpcoesDaData>;
  return {
    idioma: typeof idioma === "string" && idioma.trim() !== "" ? idioma : IDIOMA_PADRAO,
    fuso: fusoUtilizavel(typeof fuso === "string" ? fuso : null),
  };
}
