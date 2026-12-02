"use client";
import { usePaisDaOrgAtiva } from "@/hooks/auth/AuthProvider";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";

export function useTelefoneExemplo(): string {
  return perfilDoPais(usePaisDaOrgAtiva()).telefoneExemplo;
}
