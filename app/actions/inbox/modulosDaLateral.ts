"use server";

/** SAVE AND READ THE INBOX SIDEBAR FOR EACH USER (#3008) — both halves. */

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import {
  CHAVE_DOS_MODULOS,
  lerModulosDaLateral,
  modulosDaLateralSchema,
  normalizarModulos,
  type ModuloDaLateral,
} from "@/lib/inbox/modulos-da-lateral";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

/**
 * Codes, not sentences: the screen translates them (pt-BR/es), as with the other
 * settings actions.
 */
export type ErroDosModulosDaLateral = "sessao" | "somente_leitura" | "validacao" | "falha";

export type RespostaDosModulosDaLateral =
  | { ok: true; modulos: ModuloDaLateral[] }
  | { ok: false; erro: ErroDosModulosDaLateral };

export async function salvarModulosDaLateral(
  input: ModuloDaLateral[],
): Promise<RespostaDosModulosDaLateral> {
  // A Server Action is a public endpoint: the parameter type does not reach
  // the server, and what we save here is read on every Inbox load.
  const parsed = modulosDaLateralSchema.safeParse(input);
  if (!parsed.success) return { ok: false, erro: "validacao" };

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, erro: "sessao" };
  if (supportWriteError(authUser.support)) return { ok: false, erro: "somente_leitura" };

  // Normalize BEFORE saving, using the same rule as on read. Metadata then
  // always stores the full list, with missing IDs appended — and a …
  const modules = normalizarModulos(parsed.data);

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    data: { [CHAVE_DOS_MODULOS]: modules },
  });
  // #3696: `getUser` is briefly cached; another session for the same user would read stale metadata.
  invalidarUsuario(authUser.id);
  if (error) {
    logger.error("[inbox-modulos] updateUser falhou", {
      user_id: authUser.id,
      error: error.message,
    });
    return { ok: false, erro: "falha" };
  }

  await audit({
    action: "user.inbox_modules_updated",
    actorUserId: authUser.id,
    organizationId: null,
    resourceType: "user",
    resourceId: authUser.id,
    // ORDER and VISIBILITY, not all metadata: they explain why this user's
    // screen looks different without including their name, language …
    metadata: {
      visiveis: modules.filter((m) => m.visivel).map((m) => m.id),
      escondidos: modules.filter((m) => !m.visivel).map((m) => m.id),
      ordem: modules.map((m) => m.id),
    },
  });

  revalidatePath("/app/inbox");
  // Return what was SAVED (normalized), not what arrived: the screen now shows
  // the same list it will get on the next load.
  return { ok: true, modulos: modules };
}

/** What the sidebar renders on open — the saved preference, already normalized. */
export async function carregarModulosDaLateral(): Promise<{
  ok: boolean;
  modulos: ModuloDaLateral[];
}> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, modulos: lerModulosDaLateral(undefined) };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    // A read failure does NOT yield an empty or malformed list: use the default.
    // The screen stays as it is, and the next Save click writes it again.
    logger.warn("[inbox-modulos] getUser falhou ao ler a preferência — usando o padrão", {
      user_id: authUser.id,
      error: error.message,
    });
    return { ok: false, modulos: lerModulosDaLateral(undefined) };
  }
  return { ok: true, modulos: lerModulosDaLateral(data.user?.user_metadata ?? undefined) };
}
