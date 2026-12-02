import { PORTA_DA_CAPACIDADE, type ExtensionPermission } from "./capacidades";


const NAME_FROM_PORT: Record<ExtensionPermission, string> = {
  "navigation.tasks": "Tasks",
  "navigation.inbox": "Conversations",
  "navigation.kanban": "Pipeline",
  "navigation.contacts": "Contacts",
  "navigation.agenda": "Calendar",
  "navigation.radar": "Radar",

  "theme.apply": "Your on-screen theme",


  "dados.proprios": "Own records",
};

export function nomeDaPorta(permission: ExtensionPermission): string {
  return NAME_FROM_PORT[permission];
}


export function portasLegiveis(
  permissions: readonly ExtensionPermission[],
  t: (text: string) => string = (textLocal) => textLocal,
): string {


  const guardData = permissions.includes("dados.proprios");
  const names = [...permissions]
    .filter((p) => p !== "dados.proprios" && p in NAME_FROM_PORT)
    .sort((a, b) => NAME_FROM_PORT[a].localeCompare(NAME_FROM_PORT[b], "pt-BR"))
    .map((p) => t(nomeDaPorta(p)));

  if (names.length === 0) {
    return guardData
      ? t("Stores its own records in this installation; doesn't read your data.")
      : t("Doesn't open any screen and doesn't read your data.");
  }
  const list =
    names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} ${t("and")} ${names.at(-1)!}`;
  if (guardData) {
    return t("Opens {portas} and stores its own records in this installation; doesn't read your data.").replace(
      "{portas}",
      list,
    );
  }
  return t("Opens {portas}; doesn't read your data.").replace("{portas}", list);
}


export function destinosLegiveis(permissionsLocal: readonly ExtensionPermission[]): string[] {
  return Object.entries(PORTA_DA_CAPACIDADE)
    .filter(([, port]) => permissionsLocal.includes(port.permissao))
    .map(([, portLocal]) => portLocal.destino);
}
