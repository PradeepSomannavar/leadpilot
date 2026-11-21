"use server";

/** MUDAR O STATUS DE UMA MANIFESTAÇÃO (#3611, fatia 3). */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { acessoDaOuvidoria } from "@/lib/ouvidoria/acesso";
import { lerManifestacao } from "@/lib/ouvidoria/leitura";
import { STATUS_DA_OUVIDORIA, type StatusDaOuvidoria } from "@/lib/ouvidoria/registro";
import { conferirTransicao, type RecusaDaTransicao } from "@/lib/ouvidoria/transicao";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * O pedido. `strictObject` de propósito: `organization_id`, `protocolo` e
 * `texto` não são campos desta action.
 */
const pedidoSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(STATUS_DA_OUVIDORIA),
  /** Só é usado (e exigido) na reabertura — ver `lib/ouvidoria/transicao.ts`. */
  motivo: z.string().optional(),
});

export type PedidoDeMudancaDeStatus = z.infer<typeof pedidoSchema>;

export type ResultadoDaMudancaDeStatus =
  | { ok: true; de: StatusDaOuvidoria; para: StatusDaOuvidoria }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "not_found"
        | "erro_ao_ler"
        | "conflito"
        | "erro_ao_gravar"
        | RecusaDaTransicao;
    };

export async function mudarStatusDaManifestacao(
  entrada: PedidoDeMudancaDeStatus,
): Promise<ResultadoDaMudancaDeStatus> {
  // Server Action é endpoint público: o tipo do parâmetro não chega ao servidor.
  const lido = pedidoSchema.safeParse(entrada);
  if (!lido.success) return { ok: false, error: "validation_failed" };

  const acesso = await acessoDaOuvidoria();
  if (!acesso.ok) return acesso;

  // Passo 3: o status de HOJE, pela leitura da fatia 1 (sessão + RLS).
  const sessao = await createClient();
  const atual = await lerManifestacao({ supabase: sessao, organizationId: acesso.org.orgId }, lido.data.id);
  if (!atual.ok) {
    return { ok: false, error: atual.erro === "erro_ao_ler" ? "erro_ao_ler" : "not_found" };
  }

  // Passo 4: a régua da transição.
  const conferida = conferirTransicao(atual.manifestacao.status, lido.data.status, lido.data.motivo);
  if (!conferida.ok) return { ok: false, error: conferida.erro };

  // Passo 5: escrita pelo service role, com compare-and-set no status lido.
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ouvidoria_manifestacoes")
    .update({ status: conferida.para, updated_at: new Date().toISOString() })
    .eq("organization_id", acesso.org.orgId)
    .eq("id", lido.data.id)
    .eq("status", conferida.de)
    .select("id, status")
    .single();

  if (error) {
    // PGRST116: o `single()` não achou linha — alguém mudou o status entre a
    // leitura e a escrita, ou a linha deixou de casar os três predicados.
    if (error.code === "PGRST116") return { ok: false, error: "conflito" };
    logger.error("[ouvidoria] a mudança de status falhou", {
      organization_id: acesso.org.orgId,
      de: conferida.de,
      para: conferida.para,
      code: error.code,
      error: error.message.slice(0, 120),
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  const confirmada = data?.status === conferida.para;
  if (!confirmada) {
    logger.error("[ouvidoria] a mudança de status não confirmou o novo estado", {
      organization_id: acesso.org.orgId,
      de: conferida.de,
      para: conferida.para,
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  // Passo 6: a trilha. `audit` é fire-and-forget (nunca lança e nunca desfaz a
  // escrita) — a razão de ele vir DEPOIS do UPDATE confirmado é que registrar …
  await audit({
    action: "ouvidoria.status_updated",
    actorUserId: acesso.user.id,
    organizationId: acesso.org.orgId,
    resourceType: "ouvidoria_manifestacao",
    resourceId: lido.data.id,
    metadata: {
      de: conferida.de,
      para: conferida.para,
      // Presente só na reabertura: avançar não pede motivo, e gravar `null`
      // explícito deixa a trilha dizendo "não houve motivo" em vez de omitir.
      motivo: conferida.motivo,
      reabertura: conferida.reabertura,
    },
  });

  // A lista mostra o status; o detalhe também. O layout cobre as duas de uma vez.
  revalidatePath("/app/ouvidoria", "layout");

  return { ok: true, de: conferida.de, para: conferida.para };
}
