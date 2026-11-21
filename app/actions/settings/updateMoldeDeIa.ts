"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { ResumoDoMolde } from "@/lib/ai/molde-de-ia";
import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import type { RecusaDeEscritaDeAdmin } from "@/lib/auth/recusa-de-escrita-de-admin";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { ehOperante } from "@/lib/organizacao/operante";
import { gravarMoldeDeIa, lerMoldeDeIa, resumoDoMoldeNoBanco } from "@/lib/instalacao/molde-de-ia-servidor";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateMoldeDeIaResult =
  | { ok: true; resumo: ResumoDoMolde | null }
  | { ok: false; error: "invalid_input" | "molde_invalido" | "write_failed" }
  | RecusaDeEscritaDeAdmin;

/**
 * Escolhe a empresa cuja IA as empresas NOVAS copiam ao nascer
 * (`platform_settings.molde_de_ia_org_id`, migration 9096) — ou nenhuma.
 */
const entradaSchema = z.object({
  molde_de_ia_org_id: z.string().uuid().nullable(),
});

export async function updateMoldeDeIa(input: z.infer<typeof entradaSchema>): Promise<UpdateMoldeDeIaResult> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user } = escrita.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const moldeId = parsed.data.molde_de_ia_org_id;

  const admin = createAdminClient();

  let resumo: ResumoDoMolde | null = null;
  if (moldeId) {
    const { data: org, error } = await admin
      .from("organizations")
      .select("id, status")
      .eq("id", moldeId)
      .maybeSingle();
    if (error) return { ok: false, error: "write_failed" };
    if (!org || !ehOperante((org as { status: string | null }).status)) {
      return { ok: false, error: "molde_invalido" };
    }
    resumo = await resumoDoMoldeNoBanco(admin, moldeId);
  }

  const anterior = await lerMoldeDeIa(admin);

  if (!(await gravarMoldeDeIa(admin, moldeId, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.molde_de_ia_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: {
      // `undefined` = não deu para ler o anterior; a linha diz isso em vez de
      // afirmar "não havia molde".
      de: anterior === undefined ? "nao_lido" : anterior,
      para: moldeId,
      funcoes: resumo?.funcoes ?? 0,
      padrao: resumo?.padrao ?? null,
    },
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/sistema");
  return { ok: true, resumo };
}
