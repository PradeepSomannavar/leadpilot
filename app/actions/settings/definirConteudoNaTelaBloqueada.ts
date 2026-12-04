"use server";

/**
 * What phone notifications display on the lock screen for the ENTIRE
 * COMPANY (`settings.notificacoes.conteudo_na_tela_bloqueada`;
 */
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import {
  conteudoNaTelaBloqueada,
  conteudoNaTelaBloqueadaWriteSchema,
  type ConteudoNaTelaBloqueada,
} from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

/** Codes, not sentences: the screen translates them. */
export type ErroTelaBloqueada =
  | "invalido"
  | "sessao"
  | "somente_leitura"
  | "sem_empresa"
  | "sem_permissao"
  | "mfa"
  | "falha";

export type RespostaTelaBloqueada =
  | { ok: true; valor: ConteudoNaTelaBloqueada; mudou: boolean }
  | { ok: false; erro: ErroTelaBloqueada };

export async function definirConteudoNaTelaBloqueada(value: ConteudoNaTelaBloqueada): Promise<RespostaTelaBloqueada> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = conteudoNaTelaBloqueadaWriteSchema.safeParse(value);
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
  const previous = conteudoNaTelaBloqueada(settings);
  if (previous === entrada.data) return { ok: true, valor: previous, mudou: false };

  const notifications = (settings.notificacoes ?? {}) as Record<string, unknown>;
  const next = { ...settings, notificacoes: { ...notifications, conteudo_na_tela_bloqueada: entrada.data } };
  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) return { ok: false, erro: "falha" };

  await audit({
    action: "notificacoes.tela_bloqueada_alterada",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { anterior: previous, novo: entrada.data },
  });

  revalidatePath("/app/settings/notifications");
  return { ok: true, valor: entrada.data, mudou: true };
}
