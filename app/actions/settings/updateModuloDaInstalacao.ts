"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import {
  MODULOS_AINDA_NAO_LIGAVEIS,
  MODULOS_OPCIONAIS_POR_FLAG,
  gravarModulo,
  moduloLigado,
} from "@/lib/instalacao/modulos";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateModuloResult = { ok: true } | { ok: false; error: string };

// Só módulos por FLAG passam por aqui — um módulo de tabela (ADR-0002, ex. "honorarios")
// se instala em `/admin/modulos` via `fn_modulo_instalar`, nunca por este action.
const entradaSchema = z.object({
  modulo: z.enum(MODULOS_OPCIONAIS_POR_FLAG),
  ligado: z.boolean(),
});

/**
 * Liga ou desliga um MÓDULO OPCIONAL da instalação (doc 37 para o banco
 * externo; doc 24 para "todo liga/desliga tem tela").
 */
export async function updateModuloDaInstalacao(
  input: z.infer<typeof entradaSchema>,
): Promise<UpdateModuloResult> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user } = escrita.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const { modulo, ligado } = parsed.data;
  // Ligar um módulo que ainda não tem tela não daria nada usável — e, no caso
  // dos roteiros de atendimento, poria o motor no turno sem que ninguém pudesse …
  if (ligado && MODULOS_AINDA_NAO_LIGAVEIS.includes(modulo)) {
    return { ok: false, error: "modulo_ainda_nao_disponivel" };
  }

  const db = createAdminClient();
  const antes = await moduloLigado(db, modulo);

  let liberadas: number | null = null;
  if (modulo === "cobranca" && !ligado) {
    const { data, error } = await db.rpc("fn_cobranca_liberar_suspensoes", { p_ator: user.id });
    if (error) {
      logger.error("desligar a cobrança: a liberação das suspensas falhou; a chave segue como estava", {
        codigo: error.code,
        detalhe: error.message,
      });
      return { ok: false, error: "liberacao_falhou" };
    }
    liberadas = Number(data ?? 0);
  }

  if (!(await gravarModulo(db, modulo, ligado, user.id))) {
    if (liberadas !== null) {
      logger.error("desligar a cobrança: liberou as suspensas, mas a chave não gravou", { liberadas });
    }
    return { ok: false, error: "write_failed" };
  }

  // Entre a liberação e a gravação, uma chamada de LLM ainda via a cobrança
  // ligada e pode ter reaberto o aviso do teto do plano;
  if (liberadas !== null) {
    const { data, error } = await db.rpc("fn_cobranca_liberar_suspensoes", { p_ator: user.id });
    if (error) {
      logger.warn("desligar a cobrança: a segunda liberação falhou; um aviso do plano pode ter ficado aberto", {
        codigo: error.code,
        detalhe: error.message,
      });
    } else {
      liberadas += Number(data ?? 0);
    }
  }

  const hdrs = await headers();
  const quem = {
    actorUserId: user.id,
    resourceType: "platform_config",
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
  };
  await audit({ ...quem, action: "platform.modulo_updated", metadata: { modulo, de: antes, para: ligado } });
  if (liberadas !== null) {
    await audit({ ...quem, action: "cobranca.modulo_desligado", metadata: { liberadas } });
  }
  revalidatePath("/admin/sistema");
  /** ⚠️ PREVENTIVO, POR ANALOGIA — o efeito NÃO foi demonstrado. */
  revalidatePath("/app", "layout");

  return { ok: true };
}
