/** Apresentação por vínculo. Nunca é autorização de página, API ou ação. */
import { z } from "zod";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";
import { NAV_CATALOG, type NavMetadata, type NavDestinationId } from "./catalogo";

const ids = NAV_CATALOG.map((d) => d.href);
/** A preferência da ORGANIZAÇÃO, no mesmo jsonb que já existe (`interface_settings`). */
export const interfaceSettingsSchema = z
  .object({
    preset: z.enum(["completa", "simplificada"]),
    destinos: z
      .array(z.enum(ids as [NavDestinationId, ...NavDestinationId[]]))
      .min(1)
      .max(ids.length)
      .transform((values) => ids.filter((id) => values.includes(id)))
      .optional(),
    compras_campos: z
      .array(z.string().min(1).max(40))
      .max(3)
      .transform((values) => [...new Set(values)])
      .optional(),
    /**
     * A caixa de mensagem do Inbox fica BLOQUEADA até o atendente assumir a
     * conversa (#3012).
     */
    bloquearAteAssumir: z.boolean().optional(),
  })
  .strict();
export type InterfaceSettings = z.infer<typeof interfaceSettingsSchema>;

export const MAX_CAMPOS_DE_COMPRA = 3;
export const INTERFACE_COMPLETA: InterfaceSettings = { preset: "completa" };
const SIMPLIFIED: readonly NavDestinationId[] = [
  "/app/inbox",
  "/app/agenda",
  "/app/kanban",
  "/app/contacts",
  "/app/tasks",
  "/app/connections",
];

export const PORTAS_ESSENCIAIS = [
  "/app/settings/profile",
  "/app/settings/security",
  "/app/settings/notifications",
  "/app/settings/aplicativo",
  "/app/team",
  "/app/settings/tenant",
] as const;


const ESSENTIALS_OF_ADMIN: readonly string[] = ["/app/team", "/app/settings/tenant"];

export function essencial(d: NavMetadata, role: Role | null, platform = false): boolean {
  // Por PERTENCIMENTO à lista, nunca por índice: a versão anterior enumerava

  if (!(PORTAS_ESSENCIAIS as readonly string[]).includes(d.href)) return false;
  return ESSENTIALS_OF_ADMIN.includes(d.href) ? platform || role === "admin" : true;
}
export function canSee(
  d: Pick<NavMetadata, "href" | "minRole">,
  platform: boolean,
  role: Role | null,
): boolean {
  return platform || (!!role && ROLE_RANK[role] >= ROLE_RANK[d.minRole ?? "viewer"]);
}

export function permitidos(
  platform: boolean,
  role: Role | null,
  modules?: readonly ModuloOpcional[],
  capabilities?: readonly CapacidadeDaOrganizacao[],
): NavMetadata[] {
  return (NAV_CATALOG as readonly NavMetadata[]).filter(
    (d) =>
      !d.agenciaOnly && canSee(d, platform, role) &&
      (!modules || !d.modulo || modules.includes(d.modulo)) &&
      (!capabilities || !d.capacidade || capabilities.includes(d.capacidade)),
  );
}

export function lerInterface(raw: unknown): {
  settings: InterfaceSettings;
  needsAdjustment: boolean;
} {
  if (raw == null) return { settings: INTERFACE_COMPLETA, needsAdjustment: false };
  if (typeof raw !== "object") return { settings: INTERFACE_COMPLETA, needsAdjustment: true };
  const value = raw as Record<string, unknown>;
  const destinations = Array.isArray(value.destinos)
    ? ids.filter((id) => (value.destinos as unknown[]).includes(id))
    : undefined;
  const purchases = Array.isArray(value.compras_campos)
    ? (value.compras_campos as unknown[]).filter((k): k is string => typeof k === "string")
    : undefined;
  const parsed = interfaceSettingsSchema.safeParse({
    preset: value.preset,
    ...(destinations ? { destinos: destinations } : {}),
    ...(purchases ? { compras_campos: purchases } : {}),

    ...(value.bloquearAteAssumir === true ? { bloquearAteAssumir: true } : {}),
  });
  if (!parsed.success) return { settings: INTERFACE_COMPLETA, needsAdjustment: true };
  return {
    settings: parsed.data,
    needsAdjustment:
      (!!destinations && destinations.length !== (value.destinos as unknown[]).length) ||
      (!!purchases && purchases.length !== parsed.data.compras_campos?.length),
  };
}

export function camposDeCompraDaInterface(raw: unknown): string[] {
  return lerInterface(raw).settings.compras_campos ?? [];
}
export function destinosDaInterface(
  raw: unknown,
  platform: boolean,
  role: Role | null,
  modules?: readonly ModuloOpcional[],
  capabilities?: readonly CapacidadeDaOrganizacao[],
): NavMetadata[] {
  const { settings } = lerInterface(raw);
  const allowed = permitidos(platform, role, modules, capabilities);
  const chosen =
    settings.destinos ?? (settings.preset === "simplificada" ? SIMPLIFIED : undefined);

  const ofModuleEnabled = (d: NavMetadata): boolean =>
    settings.destinos === undefined && !!d.modulo && !!modules && modules.includes(d.modulo);
  return allowed.filter(
    (d) =>
      essencial(d, role, platform) ||
      ofModuleEnabled(d) ||
      !chosen ||
      chosen.includes(d.href as NavDestinationId),
  );
}
export function interfaceTemDestino(
  settings: InterfaceSettings,
  role: Role,
  platform = false,
): boolean {
  return destinosDaInterface(settings, platform, role).some((d) => !essencial(d, role, platform));
}
export function homeDaInterface(raw: unknown, platform: boolean, role: Role | null): string {
  const visible = destinosDaInterface(raw, platform, role);
  return (
    visible.find((d) => d.href === "/app/inbox")?.href ??
    visible.find((d) => !essencial(d, role, platform))?.href ??
    "/app/settings/profile"
  );
}


function setChosen(s: InterfaceSettings): readonly NavDestinationId[] | undefined {
  return s.destinos ?? (s.preset === "simplificada" ? SIMPLIFIED : undefined);
}


const ONLY_O_ESSENTIAL: readonly NavDestinationId[] = ids.filter((id) =>
  (PORTAS_ESSENCIAIS as readonly string[]).includes(id),
);


export function combinarInterfaces(ofCompany: unknown, ofLink: unknown): InterfaceSettings {
  const sCompany = lerInterface(ofCompany).settings;
  const sLink = lerInterface(ofLink).settings;

  const fromOrganization: Pick<InterfaceSettings, "bloquearAteAssumir"> =
    sCompany.bloquearAteAssumir ? { bloquearAteAssumir: true } : {};
  const company = setChosen(sCompany);
  const link = setChosen(sLink);

  const purchases = sCompany.compras_campos ?? sLink.compras_campos;
  const withPurchases = purchases ? { compras_campos: purchases } : {};
  if (!company && !link) return { ...INTERFACE_COMPLETA, ...withPurchases, ...fromOrganization };


  const onlyPreset = sCompany.destinos === undefined && sLink.destinos === undefined;
  if (onlyPreset) return { preset: "simplificada", ...withPurchases, ...fromOrganization };

  const onlyOne = company ?? link;
  if (!company || !link) return { preset: "completa", destinos: [...(onlyOne as readonly NavDestinationId[])], ...withPurchases, ...fromOrganization };
  const common = company.filter((id) => link.includes(id));
  return { preset: "completa", destinos: [...(common.length > 0 ? common : ONLY_O_ESSENTIAL)], ...withPurchases, ...fromOrganization };
}
