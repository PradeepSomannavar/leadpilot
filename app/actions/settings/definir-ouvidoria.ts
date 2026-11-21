"use server";

/** LIGAR/DESLIGAR O MÓDULO DE OUVIDORIA DA EMPRESA (#3611, fatia 1). */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { OUVIDORIA_CHAVE } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

const ativacaoSchema = z.strictObject({ ativa: z.boolean() });

export type OuvidoriaInput = z.infer<typeof ativacaoSchema>;

export type ResultadoDaOuvidoria =
  | { ok: true }
  | {
      ok: false;
      error: "validation_failed" | "unauthenticated" | "forbidden_tenant" | "forbidden_role" | "mfa_required" | "modulo_nao_instalado" | "erro_ao_gravar";
    };

export async function definirOuvidoriaDaEmpresa(
  entrada: OuvidoriaInput,
): Promise<ResultadoDaOuvidoria> {
  // Server Action é endpoint público: o tipo do parâmetro não chega ao servidor.
  const lido = ativacaoSchema.safeParse(entrada);
  if (!lido.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (ROLE_RANK[org.role] < ROLE_RANK.admin) return { ok: false, error: "forbidden_role" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  if (lido.data.ativa && !(await moduloLigado(admin, "ouvidoria"))) {
    return { ok: false, error: "modulo_nao_instalado" };
  }

  const { data: atual, error: erroLeitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (erroLeitura) return { ok: false, error: "erro_ao_gravar" };

  const settings = ((atual as { settings?: unknown } | null)?.settings ?? {}) as Record<
    string,
    unknown
  >;
  const novo = {
    ...settings,
    [OUVIDORIA_CHAVE]: { ativa: lido.data.ativa },
  };

  const { error } = await admin
    .from("organizations")
    .update({ settings: novo })
    .eq("id", org.orgId);
  if (error) {
    logger.error("[ouvidoria] a gravação da ativação falhou", {
      organization_id: org.orgId,
      error: error.message.slice(0, 120),
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "settings.ouvidoria_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { ativa: lido.data.ativa },
  });

  // `/app` lê a chave pelo `ActiveOrg` que o layout monta: sem invalidar, a tela
  // continuaria com a decisão antiga até um recarregamento completo.
  revalidatePath("/app", "layout");
  return { ok: true };
}
