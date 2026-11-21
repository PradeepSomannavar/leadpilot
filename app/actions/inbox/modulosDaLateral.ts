"use server";

/** GRAVAR E LER A LATERAL DO INBOX DE CADA PESSOA (#3008) — as duas metades. */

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
 * Códigos, e não frases: a tela traduz (pt-BR/es) — a mesma régua das outras
 * actions de configuração.
 */
export type ErroDosModulosDaLateral = "sessao" | "somente_leitura" | "validacao" | "falha";

export type RespostaDosModulosDaLateral =
  | { ok: true; modulos: ModuloDaLateral[] }
  | { ok: false; erro: ErroDosModulosDaLateral };

export async function salvarModulosDaLateral(
  input: ModuloDaLateral[],
): Promise<RespostaDosModulosDaLateral> {
  // Server Action é endpoint público: o tipo do parâmetro não chega ao
  // servidor, e o que se grava aqui é lido em toda carga do Inbox.
  const parsed = modulosDaLateralSchema.safeParse(input);
  if (!parsed.success) return { ok: false, erro: "validacao" };

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, erro: "sessao" };
  if (supportWriteError(authUser.support)) return { ok: false, erro: "somente_leitura" };

  // Normaliza ANTES de gravar: a mesma régua da leitura. Assim o metadata
  // guarda sempre a lista completa, com os ids que faltaram no fim — e um …
  const modulos = normalizarModulos(parsed.data);

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    data: { [CHAVE_DOS_MODULOS]: modulos },
  });
  // #3696: o `getUser` vai para o cache curto; outra sessão da pessoa leria o metadata velho.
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
    // A ORDEM e a VISIBILIDADE, não o metadata inteiro: são elas que respondem
    // "por que a tela desta pessoa parece diferente" sem arrastar nome, idioma …
    metadata: {
      visiveis: modulos.filter((m) => m.visivel).map((m) => m.id),
      escondidos: modulos.filter((m) => !m.visivel).map((m) => m.id),
      ordem: modulos.map((m) => m.id),
    },
  });

  revalidatePath("/app/inbox");
  // Devolve o que foi GRAVADO (normalizado), não o que chegou: a tela passa a
  // mostrar a mesma lista que a próxima carga vai trazer.
  return { ok: true, modulos };
}

/** O que a lateral desenha ao abrir — a preferência gravada, já normalizada. */
export async function carregarModulosDaLateral(): Promise<{
  ok: boolean;
  modulos: ModuloDaLateral[];
}> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, modulos: lerModulosDaLateral(undefined) };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    // Falha de leitura NÃO vira lista vazia nem lista torta: o padrão. A tela
    // continua sendo a de hoje, e o próximo clique em Salvar regrava.
    logger.warn("[inbox-modulos] getUser falhou ao ler a preferência — usando o padrão", {
      user_id: authUser.id,
      error: error.message,
    });
    return { ok: false, modulos: lerModulosDaLateral(undefined) };
  }
  return { ok: true, modulos: lerModulosDaLateral(data.user?.user_metadata ?? undefined) };
}
