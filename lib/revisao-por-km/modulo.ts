/** O PORTÃO DA INSTALAÇÃO da revisão por quilometragem (#4376, adaptação do #4536). */
import { moduloLigado, moduloLigadoComMemo } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const MODULO_REVISAO_POR_KM = "revisao_por_km" as const;

/** Para a porta do CARD (rota): lê a chave a cada vez, como as telas e rotas. */
export async function revisaoPorKmLigada(): Promise<boolean> {
  try {
    return await moduloLigado(createAdminClient(), MODULO_REVISAO_POR_KM);
  } catch {
    return false;
  }
}

/**
 * Para a porta do ROTEIRO (caminho quente: o turno do agente). Memo de processo de
 * `MEMO_DO_MODULO_MS` (30 s): desligar a chave vale para o roteiro em até 30 s.
 */
export async function revisaoPorKmLigadaComMemo(): Promise<boolean> {
  try {
    return await moduloLigadoComMemo(createAdminClient(), MODULO_REVISAO_POR_KM);
  } catch {
    return false;
  }
}
