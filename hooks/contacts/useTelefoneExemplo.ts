"use client";
import { useActiveOrgCountry } from "@/hooks/auth/AuthProvider";
import { countryProfile } from "@/lib/legal/perfil-do-pais";

export function useExamplePhone(): string {
  return countryProfile(useActiveOrgCountry()).telefoneExemplo;
}
