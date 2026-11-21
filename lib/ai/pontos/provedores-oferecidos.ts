/**
 * QUAIS PROVEDORES ESTA INSTALAÇÃO OFERECE — `PROVEDORES` menos o que está atrás
 * de módulo desligado.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { moduloLigado } from "@/lib/instalacao/modulos";

import { ehProvedorSuportado, IDS_DE_PROVEDOR, PROVEDOR_POR_ASSINATURA } from "./provedores";

/** A recusa de toda escrita que tenta gravar um provedor desligado (422 `provedor_desligado`). */
export const MENSAGEM_PROVEDOR_DESLIGADO =
  "the ChatGPT subscription is turned off on this installation — whoever administers the server turns it on in Optional features";

export async function provedorOferecido(db: SupabaseClient): Promise<(id: string) => boolean> {
  const assinaturaLigada = await moduloLigado(db, "login_codex");
  return (id) =>
    ehProvedorSuportado(id) && (id !== PROVEDOR_POR_ASSINATURA || assinaturaLigada);
}

/** Os ids que a tela oferece — o servidor filtra, o componente de cliente só desenha. */
export async function idsDosProvedoresOferecidos(db: SupabaseClient): Promise<string[]> {
  const oferece = await provedorOferecido(db);
  return IDS_DE_PROVEDOR.filter(oferece);
}

/**
 * Para quem ESCREVE: o provedor está desligado nesta instalação? Só consulta o
 * banco quando o id é o da assinatura — as outras escritas não pagam a leitura. …
 */
export async function provedorDesligadoNaInstalacao(
  db: SupabaseClient,
  id: string | undefined,
): Promise<boolean> {
  if (id !== PROVEDOR_POR_ASSINATURA) return false;
  return !(await moduloLigado(db, "login_codex"));
}
