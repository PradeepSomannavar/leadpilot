import { logger } from "@/lib/logger";

/** A folha de CSS personalizado que o layout raiz aplica, ou `null`. */
export async function folhaPersonalizadaDaInstalacao(desligada: boolean): Promise<string | null> {
  if (desligada) return null;
  try {
    const { validacaoDoCssDaInstalacao, validacaoDoCssEscuroDaInstalacao } =
      await import("./css-personalizado");
    const [claro, escuro] = await Promise.all([
      validacaoDoCssDaInstalacao(),
      validacaoDoCssEscuroDaInstalacao(),
    ]);
    const invalida = [claro, escuro].find((validacao) => validacao.erro);
    if (invalida) {
      logger.warn("marca da instalação: CSS personalizado recusado; folha não aplicada", {
        codigo: "custom_css_invalid",
        escopo: invalida === claro ? "claro" : "escuro",
      });
      return null;
    }
    const partes = [claro.css, escuro.css].filter((css): css is string => Boolean(css));
    return partes.length > 0 ? partes.join("\n") : null;
  } catch (erro) {
    logger.warn("marca da instalação: CSS personalizado indisponível; folha não aplicada", {
      codigo: "custom_css_unavailable",
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return null;
  }
}
