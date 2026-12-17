

/** A permissão é o que a tela mostra antes de alguém aceitar a extensão. */
export const EXTENSION_PERMISSIONS = [
  "navigation.tasks",
  "navigation.inbox",
  "navigation.kanban",
  "navigation.contacts",
  "navigation.agenda",
  "navigation.radar",


  "theme.apply",


  "dados.proprios",
] as const;
export type ExtensionPermission = (typeof EXTENSION_PERMISSIONS)[number];


export const EXTENSION_CAPABILITIES = [
  "tasks.open",
  "inbox.open",
  "kanban.open",
  "contacts.open",
  "agenda.open",
  "radar.open",
] as const;
export type ExtensionCapability = (typeof EXTENSION_CAPABILITIES)[number];

interface CapabilityPort {

  readonly destino: string;
  /** A permissão que precisa estar declarada no manifesto para esta capacidade valer. */
  readonly permissao: ExtensionPermission;
}


export const CAPABILITY_PORT: Record<ExtensionCapability, CapabilityPort> = {
  "tasks.open": { destino: "/app/tasks", permissao: "navigation.tasks" },
  "inbox.open": { destino: "/app/inbox", permissao: "navigation.inbox" },
  "kanban.open": { destino: "/app/kanban", permissao: "navigation.kanban" },
  "contacts.open": { destino: "/app/contacts", permissao: "navigation.contacts" },
  "agenda.open": { destino: "/app/agenda", permissao: "navigation.agenda" },
  "radar.open": { destino: "/app/radar", permissao: "navigation.radar" },
};


export const ALLOWED_DESTINATIONS: readonly string[] = Object.values(CAPABILITY_PORT).map(
  (port) => port.destino,
);

export function isCapability(value: unknown): value is ExtensionCapability {
  return (EXTENSION_CAPABILITIES as readonly unknown[]).includes(value);
}

export function isPermission(valueLocal: unknown): valueLocal is ExtensionPermission {
  return (EXTENSION_PERMISSIONS as readonly unknown[]).includes(valueLocal);
}


export function capabilityDestination(capability: unknown): string | null {
  return isCapability(capability) ? CAPABILITY_PORT[capability].destino : null;
}

export function capabilityPermission(capabilityLocal: ExtensionCapability): ExtensionPermission {
  return CAPABILITY_PORT[capabilityLocal].permissao;
}
