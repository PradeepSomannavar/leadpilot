import { logger } from "@/lib/logger";


export async function folhaPersonalizadaDaInstalacao(disabled: boolean): Promise<string | null> {
  if (disabled) return null;
  try {
    const { validacaoDoCssDaInstalacao: validationOfCssOfInstallation, validacaoDoCssEscuroDaInstalacao: validationOfCssDarkOfInstallation } =
      await import("./css-personalizado");
    const [light, dark] = await Promise.all([
      validationOfCssOfInstallation(),
      validationOfCssDarkOfInstallation(),
    ]);
    const invalid = [light, dark].find((validation) => validation.erro);
    if (invalid) {
      logger.warn("marca da instalação: CSS personalizado recusado; folha não aplicada", {
        codigo: "custom_css_invalid",
        escopo: invalid === light ? "claro" : "escuro",
      });
      return null;
    }
    const parts = [light.css, dark.css].filter((css): css is string => Boolean(css));
    return parts.length > 0 ? parts.join("\n") : null;
  } catch (error) {
    logger.warn("marca da instalação: CSS personalizado indisponível; folha não aplicada", {
      codigo: "custom_css_unavailable",
      erro: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
