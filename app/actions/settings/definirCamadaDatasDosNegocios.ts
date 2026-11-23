"use server";

/** GRAVAR A ESCOLHA DA CAMADA "DATAS DOS NEGÓCIOS" (#4436, item 1). */
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { CHAVE_DA_CAMADA, type EscolhaDaCamada } from "@/lib/agenda/preferencia-da-camada";
import { escolhaDaCamadaSchema } from "@/lib/schemas/agenda";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

/**
 * Códigos, e não frases: a tela traduz (pt-BR/es) — a mesma régua das outras
 * actions de configuração.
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
  // #3696: o `getUser` vai para o cache curto; outra aba (ou o próximo render do
  // RSC da Agenda) leria o metadata velho e a camada voltaria desligada.
  invalidarUsuario(user.id);
  if (error) {
    logger.error("[camada-datas] updateUser falhou", {
      user_id: user.id,
      error: error.message,
    });
    return { ok: false, erro: "falha" };
  }

  // Sem `revalidatePath`: a Agenda é `force-dynamic` e o próximo carregamento lê
  // o metadata invalidado acima. Não há página cacheada com esta escolha dentro.
  return { ok: true, escolha: parsed.data };
}
