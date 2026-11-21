import type { ExtensionConfiguration } from "./manifest";
import type { PaletaDeTema } from "./tema";

/** O que o cartão da extensão instalada EDITA, e o que ele não pode apagar. */
export type EdicaoDoCartao = {
  density: ExtensionConfiguration["density"];
  show_description: boolean;
  /** Ausente = a tela não editou a paleta. `escolha: null` = "Nenhuma". */
  theme?: { escolha: PaletaDeTema | null };
};

export function configuracaoAoSalvar(
  configuracaoGravada: ExtensionConfiguration,
  edicao: EdicaoDoCartao,
  paletaOferecida: PaletaDeTema | null,
): ExtensionConfiguration {
  // O spread é a regra: tudo o que a tela não edita sobrevive ao salvamento.
  const configuracao: ExtensionConfiguration = {
    ...configuracaoGravada,
    density: edicao.density,
    show_description: edicao.show_description,
  };
  if (paletaOferecida === null || edicao.theme === undefined) return configuracao;
  if (edicao.theme.escolha === null) {
    delete configuracao.theme;
    return configuracao;
  }
  configuracao.theme = edicao.theme.escolha;
  return configuracao;
}
