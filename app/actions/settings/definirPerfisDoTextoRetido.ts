"use server";

/** Who can reveal the text of a message deleted by the contact (#4500). */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import {
  CHAVE_DO_TEXTO_RETIDO,
  PERFIS_AUTORIZAVEIS,
  blocoDoTextoRetido,
  perfisDoTextoRetido,
} from "@/lib/messaging/texto-retido";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDosPerfisDoTextoRetido =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "erro_ao_gravar";
    };

export async function definirPerfisDoTextoRetido(
  roles: unknown,
): Promise<ResultadoDosPerfisDoTextoRetido> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = z.array(z.enum(["viewer", "agent", "manager", "admin"])).safeParse(roles);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  // Granting access to retained content is an ADMIN decision, matching the
  // screen (`settings/tenant`), not the manager role used to configure automation.
  if (ROLE_RANK[org.role] < ROLE_RANK.admin) return { ok: false, error: "forbidden_role" };
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  // Canonical order with no duplicates: the screen sends the selected roles,
  // and what is saved does not depend on the order of clicks.
  const selected = new Set<string>(entrada.data);
  const chosen = PERFIS_AUTORIZAVEIS.filter((role) => selected.has(role));

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "erro_ao_gravar" };

  const settings = (current?.settings ?? {}) as Record<string, unknown>;
  const before = perfisDoTextoRetido(settings);
  const next = { ...settings, [CHAVE_DO_TEXTO_RETIDO]: blocoDoTextoRetido(chosen) };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) return { ok: false, error: "erro_ao_gravar" };

  // Changes to the LIST are audited too: the trail must answer
  // "Who authorized this content to be revealed?"
  await audit({
    action: "settings.retained_text_profiles_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { de: before, para: chosen },
  });

  revalidatePath("/app/settings/tenant");
  return { ok: true };
}
