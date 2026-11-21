/** As portas que uma extensão pode abrir, e o mapa que as traduz em destino. */

/** A permissão é o que a tela mostra antes de alguém aceitar a extensão. */
export const EXTENSION_PERMISSIONS = [
  "navigation.tasks",
  "navigation.inbox",
  "navigation.kanban",
  "navigation.contacts",
  "navigation.agenda",
  "navigation.radar",
  // O consentimento para um tema de extensão pintar o produto — mostrado na
  // MESMA tela que lista as demais permissões antes de alguém aceitar a extensão.
  "theme.apply",
  // A concessão de um módulo de DADOS: ele guarda fichas próprias, declaradas no manifesto e
  // compiladas pelo host.
  "dados.proprios",
] as const;
export type ExtensionPermission = (typeof EXTENSION_PERMISSIONS)[number];

/** A capacidade é o que o cartão pede quando a pessoa clica no botão dele. */
export const EXTENSION_CAPABILITIES = [
  "tasks.open",
  "inbox.open",
  "kanban.open",
  "contacts.open",
  "agenda.open",
  "radar.open",
] as const;
export type ExtensionCapability = (typeof EXTENSION_CAPABILITIES)[number];

interface PortaDaCapacidade {
  /** Destino literal. Nunca montado, nunca concatenado, nunca vindo do pacote. */
  readonly destino: string;
  /** A permissão que precisa estar declarada no manifesto para esta capacidade valer. */
  readonly permissao: ExtensionPermission;
}

/**
 * `Record` exaustivo de propósito: uma capacidade nova sem porta não compila, em vez de
 * virar `undefined` em tempo de execução e cair num destino vazio.
 */
export const PORTA_DA_CAPACIDADE: Record<ExtensionCapability, PortaDaCapacidade> = {
  "tasks.open": { destino: "/app/tasks", permissao: "navigation.tasks" },
  "inbox.open": { destino: "/app/inbox", permissao: "navigation.inbox" },
  "kanban.open": { destino: "/app/kanban", permissao: "navigation.kanban" },
  "contacts.open": { destino: "/app/contacts", permissao: "navigation.contacts" },
  "agenda.open": { destino: "/app/agenda", permissao: "navigation.agenda" },
  "radar.open": { destino: "/app/radar", permissao: "navigation.radar" },
};

/** Todos os destinos que o host aceita devolver. A tela reconfere contra este conjunto. */
export const DESTINOS_PERMITIDOS: readonly string[] = Object.values(PORTA_DA_CAPACIDADE).map(
  (porta) => porta.destino,
);

export function ehCapacidade(valor: unknown): valor is ExtensionCapability {
  return (EXTENSION_CAPABILITIES as readonly unknown[]).includes(valor);
}

export function ehPermissao(valor: unknown): valor is ExtensionPermission {
  return (EXTENSION_PERMISSIONS as readonly unknown[]).includes(valor);
}

/** O único caminho para um destino. Recebe a capacidade JÁ validada pelo schema; */
export function destinoDaCapacidade(capacidade: unknown): string | null {
  return ehCapacidade(capacidade) ? PORTA_DA_CAPACIDADE[capacidade].destino : null;
}

export function permissaoDaCapacidade(capacidade: ExtensionCapability): ExtensionPermission {
  return PORTA_DA_CAPACIDADE[capacidade].permissao;
}
