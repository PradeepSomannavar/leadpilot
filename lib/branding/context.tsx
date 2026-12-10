"use client";



import { createContext, useContext, type ReactNode } from "react";

import { resolveBranding, type Branding } from "@/lib/branding";


const PRODUCT_DEFAULT: Branding = resolveBranding(undefined, undefined);

const InstallationBrand = createContext<Branding>(PRODUCT_DEFAULT);

export function InstallationBrandingProvider({
  marca: brand,
  children,
}: {

  readonly marca: Branding;
  readonly children: ReactNode;
}) {
  return <InstallationBrand.Provider value={brand}>{children}</InstallationBrand.Provider>;
}


export function useInstallationBranding(): Branding {
  return useContext(InstallationBrand);
}
