import { moduloLigado, moduloLigadoComMemo } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const MODULO_REVISAO_POR_KM = "revisao_por_km" as const;

export async function revisaoPorKmLigada(): Promise<boolean> {
  try {
    return await moduloLigado(createAdminClient(), MODULO_REVISAO_POR_KM);
  } catch {
    return false;
  }
}

export async function revisaoPorKmLigadaComMemo(): Promise<boolean> {
  try {
    return await moduloLigadoComMemo(createAdminClient(), MODULO_REVISAO_POR_KM);
  } catch {
    return false;
  }
}
