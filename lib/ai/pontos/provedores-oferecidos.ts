
import type { SupabaseClient } from "@supabase/supabase-js";

import { moduloLigado } from "@/lib/instalacao/modulos";

import { ehProvedorSuportado, IDS_DE_PROVEDOR, PROVEDOR_POR_ASSINATURA } from "./provedores";


export const MENSAGEM_PROVEDOR_DESLIGADO =
  "the ChatGPT subscription is turned off on this installation — whoever administers the server turns it on in Optional features";

export async function provedorOferecido(db: SupabaseClient): Promise<(id: string) => boolean> {
  const subscriptionEnabled = await moduloLigado(db, "login_codex");
  return (id) =>
    ehProvedorSuportado(id) && (id !== PROVEDOR_POR_ASSINATURA || subscriptionEnabled);
}


export async function idsDosProvedoresOferecidos(db: SupabaseClient): Promise<string[]> {
  const offers = await provedorOferecido(db);
  return IDS_DE_PROVEDOR.filter(offers);
}


export async function provedorDesligadoNaInstalacao(
  db: SupabaseClient,
  id: string | undefined,
): Promise<boolean> {
  if (id !== PROVEDOR_POR_ASSINATURA) return false;
  return !(await moduloLigado(db, "login_codex"));
}
