import type { InterfaceSettings } from "@/lib/navigation/interface";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { OptionalModule } from "@/lib/installation/modules";
import type { OrganizationCapability } from "@/lib/organization/capabilities";


export type Role = "viewer" | "agent" | "ai_operator" | "manager" | "admin";
export const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  agent: 2,
  ai_operator: 3,
  manager: 4,
  admin: 5,
};


export function roleAtLeast(role: string | null | undefined, min: Role): boolean {
  const rank = role ? (ROLE_RANK[role as Role] ?? 0) : 0;
  return rank >= ROLE_RANK[min];
}


export function canWriteAsPlatformAdmin(
  user: Pick<AuthUser, "is_platform_admin" | "platform_admin_scope">,
): boolean {
  return user.is_platform_admin && user.platform_admin_scope === "full";
}


export const HUMAN_ROLES: ReadonlyArray<Role> = ["viewer", "agent", "manager", "admin"];


export const ROLE_LABEL: Record<Role, string> = {
  viewer: "Read only",
  agent: "Agent",
  ai_operator: "Assistant with operating autonomy",
  manager: "Manager",
  admin: "Administrator",
};


export function roleLabel(role: string): string {
  return (ROLE_LABEL as Record<string, string>)[role] ?? role;
}


export const VISIBILITY_MODES = ["all", "own_and_unassigned", "own", "own_and_sector"] as const;
export type VisibilityMode = (typeof VISIBILITY_MODES)[number];
export const DEFAULT_VISIBILITY_MODE: VisibilityMode = "own_and_unassigned"; // G1-06a


export function isVisibilityRestrictedToAttendant(mode: unknown): boolean {
  return mode === "own" || mode === "own_and_unassigned" || mode === "own_and_sector";
}


export function selfOnly(mode: unknown): boolean {
  return mode === "own";
}

export interface UserOrgMembership {
  interface_settings?: InterfaceSettings;
  organization_id: string;
  organization_name: string;
  role: Role;

  locale?: string | null;

  timezone?: string | null;

  currency?: string | null;
  country?: string | null;

  org_status?: string | null;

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

  platform_admin_scope?: string | null;

  locale?: string | null;

  idioma: Idioma;

  timezone?: string | null;
  organizations: UserOrgMembership[];
}

export interface ActiveOrg {
  interface_settings?: InterfaceSettings;

  currency?: string | null;

  country?: string | null;

  org_status?: string | null;

  suspended_kind?: string | null;
  orgId: string;

  timezone?: string | null;
  name: string;
  role: Role;

  visibility_mode?: VisibilityMode;

  cliente_pela_agenda?: boolean;

  cliente_pela_venda?: boolean;

  modulos_ligados?: readonly OptionalModule[];

  capacidades_ligadas?: readonly OrganizationCapability[];

  marca?: {
    readonly nome?: string;
    readonly logoUrl?: string | null;
    readonly logoDarkUrl?: string | null;
  };
}
