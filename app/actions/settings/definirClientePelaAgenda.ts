"use server";

/** LIGAR E DESLIGAR "CLIENTES PELA AGENDA" — a regra da migration 0262. */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

/** O que a RPC devolve. Validado: é o corpo que a tela mostra ao usuário. */
const resultadoSchema = z.object({
  ligado: z.boolean(),
  mudou: z.boolean(),
  ganharam_etiqueta: z.number().int().nonnegative(),
  perderam_etiqueta: z.number().int().nonnegative(),
  clientes: z.number().int().nonnegative(),
  /** Contatos que TÊM horário e nenhum que conte (todos cancelados ou faltas). */
  com_agendamento_que_nao_conta: z.number().int().nonnegative().default(0),
});

export type ResultadoClientePelaAgenda = z.infer<typeof resultadoSchema>;

/**
 * Códigos, e não frases: a tela traduz (pt-BR/es). Uma frase pronta aqui
 * chegaria em português a quem usa o produto em espanhol.
 */
export type ErroClientePelaAgenda =
  | "sessao"
  | "somente_leitura"
  | "sem_empresa"
  | "sem_permissao"
  | "mfa"
  | "tente_de_novo"
  | "falha";

export type RespostaClientePelaAgenda =
  | ({ ok: true } & ResultadoClientePelaAgenda)
  | { ok: false; erro: ErroClientePelaAgenda };

export async function definirClientePelaAgenda(
  ligado: boolean,
): Promise<RespostaClientePelaAgenda> {
  // Server Action é endpoint público: o tipo do parâmetro não chega ao servidor.
  const entrada = z.boolean().safeParse(ligado);
  if (!entrada.success) return { ok: false, erro: "falha" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "sessao" };
  if (supportWriteError(user.support)) return { ok: false, erro: "somente_leitura" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, erro: "sem_empresa" };
  if (ROLE_RANK[org.role] < ROLE_RANK.admin) return { ok: false, erro: "sem_permissao" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_definir_cliente_pela_agenda", {
    p_org: org.orgId,
    p_ligado: entrada.data,
  });

  if (error) {
    if (error.code === "42501") {
      return { ok: false, erro: error.message.includes("mfa_required") ? "mfa" : "sem_permissao" };
    }
    // A ligação espera, na trava da organização, todo agendamento e toda junção
    // de contatos em voo naquela organização (migration 0262).
    if (error.code === "55P03" || error.code === "40P01" || error.code === "40001") {
      return { ok: false, erro: "tente_de_novo" };
    }
    logger.error("[cliente-pela-agenda] a RPC falhou", {
      organization_id: org.orgId,
      code: error.code,
      error: error.message,
    });
    return { ok: false, erro: "falha" };
  }

  const resultado = resultadoSchema.safeParse(data);
  if (!resultado.success) {
    logger.error("[cliente-pela-agenda] a RPC devolveu um corpo inesperado", {
      organization_id: org.orgId,
    });
    return { ok: false, erro: "falha" };
  }

  if (resultado.data.mudou) {
    await audit({
      action: "crm.cliente_pela_agenda_alterado",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "organization",
      resourceId: org.orgId,
      metadata: resultado.data,
    });
  }

  // O selo de Contatos, a data da ficha e o funil de clientes leem a regra pelo
  // `ActiveOrg` que o layout monta:
  revalidatePath("/app", "layout");
  return { ok: true, ...resultado.data };
}
