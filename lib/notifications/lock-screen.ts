import type { SupabaseClient } from "@supabase/supabase-js";

import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { lockScreenContent, type LockScreenContent } from "@/lib/schemas/settings";

import type { PushPayload } from "./push_payload";

export const NEUTRAL_TITLE = "New alert";

export type OnScreenNotice = { title: string; body: string; tag?: string; href?: string; icon?: string };

export function redactForLockScreen(
  p: PushPayload,
  mode: LockScreenContent,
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

export async function readLockScreen(
  db: Pick<SupabaseClient, "from">,
  orgId: string,
): Promise<{ modo: LockScreenContent; idioma: Idioma }> {
  const { data, error } = await db.from("organizations").select("settings, locale").eq("id", orgId).maybeSingle();
  const row = data as { settings?: unknown; locale?: string | null } | null;
  const language = normalizeLanguage(row?.locale ?? null);
  if (error || !row) return { modo: "oculto", idioma: language };
  return { modo: lockScreenContent(row.settings), idioma: language };
}
