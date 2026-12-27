
export const DEFAULT_APP_NAME = "DeskcommCRM";

export type Branding = {
  name: string;
  logoUrl: string | null;
  logoDarkUrl?: string | null;
  initial: string;
};

export function resolveBranding(
  name: string | undefined | null,
  logoUrl: string | undefined | null,
): Branding {
  const resolvedName = (name ?? "").trim() || DEFAULT_APP_NAME;
  const resolvedLogo = (logoUrl ?? "").trim();
  return {
    name: resolvedName,
    logoUrl: resolvedLogo.length > 0 ? resolvedLogo : null,
    initial: ([...resolvedName][0] ?? DEFAULT_APP_NAME[0]!).toUpperCase(),
  };
}

export function isProductBranding(brand: Pick<Branding, "name" | "logoUrl">): boolean {
  return brand.logoUrl === null && brand.name === DEFAULT_APP_NAME;
}

export function branding(): Branding {
  if (typeof window !== "undefined") {
    const runtime = window.__PUBLIC_ENV__;
    return resolveBranding(runtime?.APP_NAME, runtime?.APP_LOGO_URL);
  }
  return resolveBranding(process.env.APP_NAME, process.env.APP_LOGO_URL);
}
