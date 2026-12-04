import type { ExtensionConfiguration } from "./manifest";
import type { PaletaDeTema } from "./tema";


export type EdicaoDoCartao = {
  density: ExtensionConfiguration["density"];
  show_description: boolean;

  theme?: { escolha: PaletaDeTema | null };
};

export function configuracaoAoSalvar(
  configurationRecorded: ExtensionConfiguration,
  edit: EdicaoDoCartao,
  paletteOffered: PaletaDeTema | null,
): ExtensionConfiguration {

  const configuration: ExtensionConfiguration = {
    ...configurationRecorded,
    density: edit.density,
    show_description: edit.show_description,
  };
  if (paletteOffered === null || edit.theme === undefined) return configuration;
  if (edit.theme.escolha === null) {
    delete configuration.theme;
    return configuration;
  }
  configuration.theme = edit.theme.escolha;
  return configuration;
}
