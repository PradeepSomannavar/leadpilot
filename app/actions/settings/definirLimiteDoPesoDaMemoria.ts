"use server";

/**
 * The token limit above which the AI Memory screen warns about memory size
 * for the entire COMPANY (`settings.memoria_da_ia.limite_do_aviso_tokens` …
 */
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { limiteDoPesoDaMemoria, limiteDoPesoDaMemoriaWriteSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

/** Codes, not sentences: the screen translates them. */
export type ErroLimiteDoPeso =
  | "invalido"
  | "sessao"
  | "somente_leitura"
  | "sem_empresa"
  | "sem_permissao"
  | "mfa"
  | "falha";

export type RespostaLimiteDoPeso =
  | { ok: true; valor: number; mudou: boolean }
  | { ok: false; erro: ErroLimiteDoPeso };

export async function definirLimiteDoPesoDaMemoria(value: number): Promise<RespostaLimiteDoPeso> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = limiteDoPesoDaMemoriaWriteSchema.safeParse(value);
  if (!entrada.success) return { ok: false, erro: "invalido" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "sessao" };
  if (supportWriteError(user.support)) return { ok: false, erro: "somente_leitura" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, erro: "sem_empresa" };
  if (org.role !== "admin") return { ok: false, erro: "sem_permissao" };
  if (await isMfaOutstanding()) return { ok: false, erro: "mfa" };

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, erro: "falha" };

  const settings = (current?.settings ?? {}) as Record<string, unknown>;
  const previous = limiteDoPesoDaMemoria(settings);
  if (previous === entrada.data) return { ok: true, valor: previous, mudou: false };

  const memory = (settings.memoria_da_ia ?? {}) as Record<string, unknown>;
  const next = { ...settings, memoria_da_ia: { ...memory, limite_do_aviso_tokens: entrada.data } };
  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) return { ok: false, erro: "falha" };

  await audit({
    action: "ai.org_memory_weight_limit_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { anterior: previous, novo: entrada.data },
  });

  revalidatePath("/app/ai/memory");
  return { ok: true, valor: entrada.data, mudou: true };
}
