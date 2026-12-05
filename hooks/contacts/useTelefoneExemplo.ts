"use client";
import { usePaisDaOrgAtiva } from "@/hooks/auth/AuthProvider";
import { countryProfile } from "@/lib/legal/perfil-do-pais";

export function useTelefoneExemplo(): string {
  return countryProfile(usePaisDaOrgAtiva()).telefoneExemplo;
}
