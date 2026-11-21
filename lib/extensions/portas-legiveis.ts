import { PORTA_DA_CAPACIDADE, type ExtensionPermission } from "./capacidades";

/** O nome de cada porta em português, para a tela mostrar ANTES de alguém aceitar a extensão. */
const NOME_DA_PORTA: Record<ExtensionPermission, string> = {
  "navigation.tasks": "Tasks",
  "navigation.inbox": "Conversations",
  "navigation.kanban": "Pipeline",
  "navigation.contacts": "Contacts",
  "navigation.agenda": "Calendar",
  "navigation.radar": "Radar",
  // `theme.apply` não abre uma tela: pinta o produto com o tema escolhido.
  "theme.apply": "Your on-screen theme",
  // `dados.proprios` também não abre tela: o módulo GUARDA fichas próprias na instalação. O nome
  // está aqui para o `Record` exaustivo e para quem lista as concessões uma a uma;
  "dados.proprios": "Own records",
};

export function nomeDaPorta(permissao: ExtensionPermission): string {
  return NOME_DA_PORTA[permissao];
}

/**
 * A frase que a tela mostra. Lista TODAS as portas, em ordem estável, e termina com o limite —
 * porque "abre" e "lê" são coisas diferentes, e é a segunda que as pessoas temem.
 */
export function portasLegiveis(
  permissoes: readonly ExtensionPermission[],
  t: (texto: string) => string = (texto) => texto,
): string {
  // `dados.proprios` sai da lista de "abre": ele não é uma tela, é armazenamento. Misturá-lo na
  // mesma oração faria a tela prometer uma coisa e o módulo fazer outra.
  const guardaDados = permissoes.includes("dados.proprios");
  const nomes = [...permissoes]
    .filter((p) => p !== "dados.proprios" && p in NOME_DA_PORTA)
    .sort((a, b) => NOME_DA_PORTA[a].localeCompare(NOME_DA_PORTA[b], "pt-BR"))
    .map((p) => t(nomeDaPorta(p)));

  if (nomes.length === 0) {
    return guardaDados
      ? t("Stores its own records in this installation; doesn't read your data.")
      : t("Doesn't open any screen and doesn't read your data.");
  }
  const lista =
    nomes.length === 1 ? nomes[0]! : `${nomes.slice(0, -1).join(", ")} ${t("and")} ${nomes.at(-1)!}`;
  if (guardaDados) {
    return t("Opens {portas} and stores its own records in this installation; doesn't read your data.").replace(
      "{portas}",
      lista,
    );
  }
  return t("Opens {portas}; doesn't read your data.").replace("{portas}", lista);
}

/** Os destinos correspondentes, para quem quiser conferir para onde cada porta leva. */
export function destinosLegiveis(permissoes: readonly ExtensionPermission[]): string[] {
  return Object.entries(PORTA_DA_CAPACIDADE)
    .filter(([, porta]) => permissoes.includes(porta.permissao))
    .map(([, porta]) => porta.destino);
}
