"use client";
import { useActiveOrgCountry } from "@/hooks/auth/AuthProvider";
import { countryProfile } from "@/lib/legal/country-profile";

export function useExamplePhone(): string {
  return countryProfile(useActiveOrgCountry()).telefoneExemplo;
}
