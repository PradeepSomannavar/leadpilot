"use server";

/** CHANGE AN OMBUDSMAN REPORT'S STATUS (#3611, slice 3). */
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
 * The request. Use `strictObject` on purpose: `organization_id`, `protocolo`, and
 * `texto` are not fields for this action.
 */
const requestSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(STATUS_DA_OUVIDORIA),
  /** Only used (and required) when reopening — see `lib/ouvidoria/transicao.ts`. */
  motivo: z.string().optional(),
});

export type PedidoDeMudancaDeStatus = z.infer<typeof requestSchema>;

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
  input: PedidoDeMudancaDeStatus,
): Promise<ResultadoDaMudancaDeStatus> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation_failed" };

  const access = await acessoDaOuvidoria();
  if (!access.ok) return access;

  // Step 3: the CURRENT status, read through slice 1 (session + RLS).
  const session = await createClient();
  const current = await lerManifestacao({ supabase: session, organizationId: access.org.orgId }, parsed.data.id);
  if (!current.ok) {
    return { ok: false, error: current.erro === "erro_ao_ler" ? "erro_ao_ler" : "not_found" };
  }

  // Step 4: the transition rule.
  const transition = conferirTransicao(current.manifestacao.status, parsed.data.status, parsed.data.motivo);
  if (!transition.ok) return { ok: false, error: transition.erro };

  // Step 5: write through the service role, using compare-and-set on the status we read.
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ouvidoria_manifestacoes")
    .update({ status: transition.para, updated_at: new Date().toISOString() })
    .eq("organization_id", access.org.orgId)
    .eq("id", parsed.data.id)
    .eq("status", transition.de)
    .select("id, status")
    .single();

  if (error) {
    // PGRST116: `single()` found no row — someone changed the status between the
    // read and the write, or the row no longer matched all three predicates.
    if (error.code === "PGRST116") return { ok: false, error: "conflito" };
    logger.error("[ouvidoria] a mudança de status falhou", {
      organization_id: access.org.orgId,
      de: transition.de,
      para: transition.para,
      code: error.code,
      error: error.message.slice(0, 120),
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  const isConfirmed = data?.status === transition.para;
  if (!isConfirmed) {
    logger.error("[ouvidoria] a mudança de status não confirmou o novo estado", {
      organization_id: access.org.orgId,
      de: transition.de,
      para: transition.para,
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  // Step 6: the trail. `audit` is fire-and-forget (it never throws or rolls back the
  // write). It runs AFTER the confirmed UPDATE because logging …
  await audit({
    action: "ouvidoria.status_updated",
    actorUserId: access.user.id,
    organizationId: access.org.orgId,
    resourceType: "ouvidoria_manifestacao",
    resourceId: parsed.data.id,
    metadata: {
      de: transition.de,
      para: transition.para,
      // Present only when reopening: advancing does not ask for a reason, and saving
      // an explicit `null` makes the trail say "there was no reason" instead of omitting it.
      motivo: transition.motivo,
      reabertura: transition.reabertura,
    },
  });

  // Both the list and the detail view show the status. The layout covers both at once.
  revalidatePath("/app/ouvidoria", "layout");

  return { ok: true, de: transition.de, para: transition.para };
}
