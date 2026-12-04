

import { PRODUCT_SCALE } from "./regua-do-produto";
import {
  installationLayer,
  organizationLayer,
  environmentLayer,
  resolveLayeredBranding,
  type InstallationRow,
  type OrganizationBranding,
  type ResolvedBranding,
} from "./resolve";


export type BrandingEnvironment = {
  APP_NAME?: string;
  APP_LOGO_URL?: string;
  APP_ACCENT_HEX?: string;
};

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}


export function organizationBrandingFromSettings(settings: unknown): OrganizationBranding | null {
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return null;
  const raw = (settings as Record<string, unknown>).branding;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const envelope = raw as Record<string, unknown>;
  return {
    app_name: text(envelope.app_name),
    accent_hex: text(envelope.accent_hex),

    ...(text(envelope.accent_dark_hex) ? { accent_dark_hex: text(envelope.accent_dark_hex) } : {}),


    logo_path: text(envelope.logo_path),
    ...(text(envelope.logo_dark_path) ? { logo_dark_path: text(envelope.logo_dark_path) } : {}),


    ...(text(envelope.email_from_name) ? { email_from_name: text(envelope.email_from_name) } : {}),
    ...(text(envelope.email_reply_to) ? { email_reply_to: text(envelope.email_reply_to) } : {}),
  };
}


export function resolveOrganizationBranding(
  settings: unknown,
  row: InstallationRow | null,
  environment: BrandingEnvironment,
): ResolvedBranding {
  return resolveLayeredBranding(
    [
      organizationLayer(organizationBrandingFromSettings(settings)),
      installationLayer(row),
      environmentLayer(environment),
    ],
    PRODUCT_SCALE,
  );
}
