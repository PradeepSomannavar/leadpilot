"use server";

/** SAVE THE "DEAL DATES" LAYER PREFERENCE (#4436, item 1). */
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { CHAVE_DA_CAMADA, type EscolhaDaCamada } from "@/lib/agenda/preferencia-da-camada";
import { escolhaDaCamadaSchema } from "@/lib/schemas/agenda";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

/**
 * Codes, not sentences: the screen translates them (pt-BR/es), as with the other
 * settings actions.
 */
export type ErroDaEscolhaDaCamada = "sessao" | "somente_leitura" | "validacao" | "falha";

export type RespostaDaEscolhaDaCamada =
  { ok: true; escolha: EscolhaDaCamada } | { ok: false; erro: ErroDaEscolhaDaCamada };

export async function definirCamadaDatasDosNegocios(
  entrada: EscolhaDaCamada,
): Promise<RespostaDaEscolhaDaCamada> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const parsed = escolhaDaCamadaSchema.safeParse(entrada);
  if (!parsed.success) return { ok: false, erro: "validacao" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "sessao" };
  if (supportWriteError(user.support)) return { ok: false, erro: "somente_leitura" };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    data: { [CHAVE_DA_CAMADA]: parsed.data },
  });
  // #3696: `getUser` is briefly cached; another tab (or the next render of the
  // Calendar RSC) would read stale metadata and turn the layer off again.
  invalidarUsuario(user.id);
  if (error) {
    logger.error("[camada-datas] updateUser falhou", {
      user_id: user.id,
      error: error.message,
    });
    return { ok: false, erro: "falha" };
  }

  // No `revalidatePath`: Calendar is `force-dynamic`, and the next load reads the
  // metadata invalidated above. No cached page contains this preference.
  return { ok: true, escolha: parsed.data };
}
