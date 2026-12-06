/**
 * O que um aviso mostra com a tela do celular bloqueada, pela opção da empresa
 * (`organizations.settings.notificacoes.conteudo_na_tela_bloqueada`, schema em …
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { conteudoNaTelaBloqueada, type ConteudoNaTelaBloqueada } from "@/lib/schemas/settings";

import type { PushPayload } from "./push_payload";

export const NEUTRAL_TITLE = "New alert";

export type OnScreenNotice = { title: string; body: string; tag?: string; href?: string; icon?: string };

/**
 * Montado campo a campo, nunca por spread do payload: é isso que impede um
 * campo do produtor (o próprio `corpoSemPrevia`, ou um que alguém acrescente …
 */
export function redactForLockScreen(
  p: PushPayload,
  mode: ConteudoNaTelaBloqueada,
  language: Idioma,
): OnScreenNotice {
  const output: OnScreenNotice =
    mode === "nome_e_previa"
      ? { title: p.title, body: p.body, icon: p.icon }
      : mode === "nome"
        ? { title: p.title, body: p.corpoSemPrevia ?? "", icon: p.icon }
        : { title: translate(NEUTRAL_TITLE, language), body: "" };
  if (output.icon === undefined) delete output.icon;
  if (p.tag !== undefined) output.tag = p.tag;
  if (p.href !== undefined) output.href = p.href;
  return output;
}

/**
 * A opção e o idioma da organização numa leitura só. Falha de leitura ou
 * organização inexistente escondem o conteúdo (`oculto`) em vez de calar o …
 */
export async function readLockScreen(
  db: Pick<SupabaseClient, "from">,
  orgId: string,
): Promise<{ modo: ConteudoNaTelaBloqueada; idioma: Idioma }> {
  const { data, error } = await db.from("organizations").select("settings, locale").eq("id", orgId).maybeSingle();
  const row = data as { settings?: unknown; locale?: string | null } | null;
  const language = normalizeLanguage(row?.locale ?? null);
  if (error || !row) return { modo: "oculto", idioma: language };
  return { modo: conteudoNaTelaBloqueada(row.settings), idioma: language };
}
