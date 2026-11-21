import type { InterfaceSettings } from "@/lib/navigation/interface";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";

/** Papéis dentro do tenant. */
export type Role = "viewer" | "agent" | "ai_operator" | "manager" | "admin";
export const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  agent: 2,
  ai_operator: 3,
  manager: 4,
  admin: 5,
};

/**
 * Compara um role (possivelmente vindo solto de uma consulta, não tipado)
 * contra um mínimo.
 */
export function roleAtLeast(role: string | null | undefined, min: Role): boolean {
  const rank = role ? (ROLE_RANK[role as Role] ?? 0) : 0;
  return rank >= ROLE_RANK[min];
}

/** O platform admin pode ESCREVER pulando o papel do tenant? */
export function escreveComoPlatformAdmin(
  user: Pick<AuthUser, "is_platform_admin" | "platform_admin_scope">,
): boolean {
  return user.is_platform_admin && user.platform_admin_scope === "full";
}

/** Papéis que uma PESSOA pode ter. Espelha `user_organizations_role_check`. */
export const PAPEIS_HUMANOS: ReadonlyArray<Role> = ["viewer", "agent", "manager", "admin"];

/** Rótulo pt-BR para quem configura. `ai_operator` nunca aparece em seletor de time. */
export const ROTULO_DO_PAPEL: Record<Role, string> = {
  viewer: "Read only",
  agent: "Agent",
  ai_operator: "Assistant with operating autonomy",
  manager: "Manager",
  admin: "Administrator",
};

/**
 * Para papel vindo da API como `string` (listas de membros e convites). Papel
 * desconhecido devolve o próprio código: nunca some da tela.
 */
export function rotuloDoPapel(papel: string): string {
  return (ROTULO_DO_PAPEL as Record<string, string>)[papel] ?? papel;
}

/**
 * Escopo de visualização de conversas por atendente (G4-01, spec 13 §3.5;
 * quarto modo na #4022).
 */
export const VISIBILITY_MODES = ["all", "own_and_unassigned", "own", "own_and_sector"] as const;
export type VisibilityMode = (typeof VISIBILITY_MODES)[number];
export const DEFAULT_VISIBILITY_MODE: VisibilityMode = "own_and_unassigned"; // G1-06a

/**
 * O Atendente é RESTRITO por este modo? (o predicado único, lido pela tela e
 * pelo catálogo de recursos)
 */
export function visibilidadeRestritaAoAtendente(modo: unknown): boolean {
  return modo === "own" || modo === "own_and_unassigned" || modo === "own_and_sector";
}

/** O modo mais estreito: o Atendente só enxerga o que já é dele. */
export function somenteOProprio(modo: unknown): boolean {
  return modo === "own";
}

export interface UserOrgMembership {
  interface_settings?: InterfaceSettings;
  organization_id: string;
  organization_name: string;
  role: Role;
  /** Idioma padrão da organização (`organizations.locale`). */
  locale?: string | null;
  /** Fuso IANA da organização (`organizations.timezone`). */
  timezone?: string | null;
  /** Moeda e país da organização (`organizations.currency` / `.country`). */
  currency?: string | null;
  country?: string | null;
  /**
   * `organizations.status` da empresa. Quem decide se ela opera é `ehOperante`
   * (`lib/organizacao/operante.ts`); ausente ou nulo = NÃO operante.
   */
  org_status?: string | null;
  /** `organizations.suspended_kind` — só significa algo com status 'suspended'. */
  suspended_kind?: string | null;
  /** `user_organizations.senha_provisoria` (migration 9380). */
  senha_provisoria?: boolean;
}

export interface AuthUser {
  agency_org_ids?: string[];
  support?: import("@/lib/impersonate/support").SupportContext | null;
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  is_platform_admin: boolean;
  /**
   * `platform_admins.scope` (`full` | `support_readonly`), nulo para quem não é
   * platform admin. Escrita de platform admin exige `=== "full"`; ausente = sem escrita.
   */
  platform_admin_scope?: string | null;
  /** Idioma da interface, de `user_metadata.locale`. */
  locale?: string | null;
  /** O idioma que a interface REALMENTE usa nesta sessão — já resolvido. */
  idioma: Idioma;
  /** Fuso de APRESENTAÇÃO, de `user_metadata.timezone`. */
  timezone?: string | null;
  organizations: UserOrgMembership[];
}

export interface ActiveOrg {
  interface_settings?: InterfaceSettings;
  /** Moeda da organização — o rótulo do valor do negócio sai dela. */
  currency?: string | null;
  /** País da organização (ISO-3166 alpha-2); nulo = Brasil. */
  country?: string | null;
  /** Status da org ativa (`orgAtivaSemPortao` sempre preenche). Ausente/nulo = não operante. */
  org_status?: string | null;
  /** Tipo da suspensão — só significa algo com status 'suspended'. */
  suspended_kind?: string | null;
  orgId: string;
  /** Fuso IANA da organização — ver `UserOrgMembership.timezone`. */
  timezone?: string | null;
  name: string;
  role: Role;
  /**
   * Escopo de visualização da org (G4-01). Opcional: só é preenchido no client
   * context (AppLayout) para a UI do inbox decidir visões visíveis.
   */
  visibility_mode?: VisibilityMode;
  /**
   * A regra "cliente pela agenda" está ligada nesta organização
   * (`organizations.settings.crm.cliente_pela_agenda`, migration 0262)?
   */
  cliente_pela_agenda?: boolean;
  /**
   * A regra "cliente pela venda" está ligada nesta organização
   * (`organizations.settings.crm.cliente_pela_venda`, #3644)?
   */
  cliente_pela_venda?: boolean;
  /** Os módulos opcionais LIGADOS na instalação (`lib/instalacao/modulos.ts`). */
  modulos_ligados?: readonly ModuloOpcional[];
  /**
   * Capacidades que ESTA organização ligou (`lib/organizacao/capacidades.ts`).
   * Só o layout de `/app` preenche; ausente vale como nenhuma no menu.
   */
  capacidades_ligadas?: readonly CapacidadeDaOrganizacao[];
  /**
   * O que ESTA organização definiu para si — CAMPO A CAMPO, e só o que ela
   * mesma definiu.
   */
  marca?: {
    readonly nome?: string;
    readonly logoUrl?: string | null;
    readonly logoDarkUrl?: string | null;
  };
}
