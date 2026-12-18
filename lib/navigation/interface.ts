/** Apresentação por vínculo. Nunca é autorização de página, API ou ação. */
import { z } from "zod";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import type { OptionalModule } from "@/lib/installation/modules";
import type { OrganizationCapability } from "@/lib/organization/capabilities";
import { NAV_CATALOG, type NavMetadata, type NavDestinationId } from "./catalog";

const ids = NAV_CATALOG.map((d) => d.href);
/** A preferência da ORGANIZAÇÃO, no mesmo jsonb que já existe (`interface_settings`). */
export const interfaceSettingsSchema = z
  .object({
    preset: z.enum(["full", "simplified"]),
    destinations: z
      .array(z.enum(ids as [NavDestinationId, ...NavDestinationId[]]))
      .min(1)
      .max(ids.length)
      .transform((values) => ids.filter((id) => values.includes(id)))
      .optional(),
    purchase_fields: z
      .array(z.string().min(1).max(40))
      .max(3)
      .transform((values) => [...new Set(values)])
      .optional(),
    /**
     * A caixa de mensagem do Inbox fica BLOQUEADA até o atendente assumir a
     * conversa (#3012).
     */
    lockUntilTakeover: z.boolean().optional(),
  })
  .strict();
export type InterfaceSettings = z.infer<typeof interfaceSettingsSchema>;

export const MAX_PURCHASE_FIELDS = 3;
export const FULL_INTERFACE: InterfaceSettings = { preset: "full" };
const SIMPLIFIED: readonly NavDestinationId[] = [
  "/app/inbox",
  "/app/agenda",
  "/app/kanban",
  "/app/contacts",
  "/app/tasks",
  "/app/connections",
];

export const ESSENTIAL_ENTRY_POINTS = [
  "/app/settings/profile",
  "/app/settings/security",
  "/app/settings/notifications",
  "/app/settings/aplicativo",
  "/app/team",
  "/app/settings/tenant",
] as const;


const ESSENTIALS_OF_ADMIN: readonly string[] = ["/app/team", "/app/settings/tenant"];

export function isEssential(d: NavMetadata, role: Role | null, platform = false): boolean {
  // Por PERTENCIMENTO à lista, nunca por índice: a versão anterior enumerava

  if (!(ESSENTIAL_ENTRY_POINTS as readonly string[]).includes(d.href)) return false;
  return ESSENTIALS_OF_ADMIN.includes(d.href) ? platform || role === "admin" : true;
}
export function canSee(
  d: Pick<NavMetadata, "href" | "minRole">,
  platform: boolean,
  role: Role | null,
): boolean {
  return platform || (!!role && ROLE_RANK[role] >= ROLE_RANK[d.minRole ?? "viewer"]);
}

export function getAllowedNavigationItems(
  platform: boolean,
  role: Role | null,
  modules?: readonly OptionalModule[],
  capabilities?: readonly OrganizationCapability[],
): NavMetadata[] {
  return (NAV_CATALOG as readonly NavMetadata[]).filter(
    (d) =>
      !d.agenciaOnly && canSee(d, platform, role) &&
      (!modules || !d.modulo || modules.includes(d.modulo)) &&
      (!capabilities || !d.capacidade || capabilities.includes(d.capacidade)),
  );
}

export function readInterface(raw: unknown): {
  settings: InterfaceSettings;
  needsAdjustment: boolean;
} {
  if (raw == null) return { settings: FULL_INTERFACE, needsAdjustment: false };
  if (typeof raw !== "object") return { settings: FULL_INTERFACE, needsAdjustment: true };
  const value = raw as Record<string, unknown>;
  const destinations = Array.isArray(value.destinations)
    ? ids.filter((id) => (value.destinations as unknown[]).includes(id))
    : undefined;
  const purchases = Array.isArray(value.purchase_fields)
    ? (value.purchase_fields as unknown[]).filter((k): k is string => typeof k === "string")
    : undefined;
  const parsed = interfaceSettingsSchema.safeParse({
    preset: value.preset,
    ...(destinations ? { destinations: destinations } : {}),
    ...(purchases ? { purchase_fields: purchases } : {}),

    ...(value.lockUntilTakeover === true ? { lockUntilTakeover: true } : {}),
  });
  if (!parsed.success) return { settings: FULL_INTERFACE, needsAdjustment: true };
  return {
    settings: parsed.data,
    needsAdjustment:
      (!!destinations && destinations.length !== (value.destinations as unknown[]).length) ||
      (!!purchases && purchases.length !== parsed.data.purchase_fields?.length),
  };
}

export function interfacePurchaseFields(raw: unknown): string[] {
  return readInterface(raw).settings.purchase_fields ?? [];
}
export function interfaceDestinations(
  raw: unknown,
  platform: boolean,
  role: Role | null,
  modules?: readonly OptionalModule[],
  capabilities?: readonly OrganizationCapability[],
): NavMetadata[] {
  const { settings } = readInterface(raw);
  const allowed = getAllowedNavigationItems(platform, role, modules, capabilities);
  const chosen =
    settings.destinations ?? (settings.preset === "simplified" ? SIMPLIFIED : undefined);

  const ofModuleEnabled = (d: NavMetadata): boolean =>
    settings.destinations === undefined && !!d.modulo && !!modules && modules.includes(d.modulo);
  return allowed.filter(
    (d) =>
      isEssential(d, role, platform) ||
      ofModuleEnabled(d) ||
      !chosen ||
      chosen.includes(d.href as NavDestinationId),
  );
}
export function interfaceHasDestination(
  settings: InterfaceSettings,
  role: Role,
  platform = false,
): boolean {
  return interfaceDestinations(settings, platform, role).some((d) => !isEssential(d, role, platform));
}
export function interfaceHome(raw: unknown, platform: boolean, role: Role | null): string {
  const visible = interfaceDestinations(raw, platform, role);
  return (
    visible.find((d) => d.href === "/app/inbox")?.href ??
    visible.find((d) => !isEssential(d, role, platform))?.href ??
    "/app/settings/profile"
  );
}


function setChosen(s: InterfaceSettings): readonly NavDestinationId[] | undefined {
  return s.destinations ?? (s.preset === "simplified" ? SIMPLIFIED : undefined);
}


const ONLY_O_ESSENTIAL: readonly NavDestinationId[] = ids.filter((id) =>
  (ESSENTIAL_ENTRY_POINTS as readonly string[]).includes(id),
);


export function combineInterfaces(ofCompany: unknown, ofLink: unknown): InterfaceSettings {
  const sCompany = readInterface(ofCompany).settings;
  const sLink = readInterface(ofLink).settings;

  const fromOrganization: Pick<InterfaceSettings, "lockUntilTakeover"> =
    sCompany.lockUntilTakeover ? { lockUntilTakeover: true } : {};
  const company = setChosen(sCompany);
  const link = setChosen(sLink);

  const purchases = sCompany.purchase_fields ?? sLink.purchase_fields;
  const withPurchases = purchases ? { purchase_fields: purchases } : {};
  if (!company && !link) return { ...FULL_INTERFACE, ...withPurchases, ...fromOrganization };


  const onlyPreset = sCompany.destinations === undefined && sLink.destinations === undefined;
  if (onlyPreset) return { preset: "simplified", ...withPurchases, ...fromOrganization };

  const onlyOne = company ?? link;
  if (!company || !link) return { preset: "full", destinations: [...(onlyOne as readonly NavDestinationId[])], ...withPurchases, ...fromOrganization };
  const common = company.filter((id) => link.includes(id));
  return { preset: "full", destinations: [...(common.length > 0 ? common : ONLY_O_ESSENTIAL)], ...withPurchases, ...fromOrganization };
}
