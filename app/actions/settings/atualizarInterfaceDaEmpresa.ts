"use server";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { invalidateOrganization } from "@/lib/auth/cache-curto";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import {
  interfaceSettingsSchema,
  interfaceHasDestination,
  readInterface,
  type InterfaceSettings,
} from "@/lib/navigation/interface";

export type InterfaceDaEmpresaResult = { ok: true } | { ok: false; error: string };

/**
 * Saves the COMPANY's navigation settings (issue #1341) — the full set of sidebar
 * items for the entire installation.
 */
export async function atualizarInterfaceDaEmpresa(input: InterfaceSettings): Promise<InterfaceDaEmpresaResult> {
  const parsed = interfaceSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation_failed" };

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  // A support session is read-only: it cannot change the installation menu
  // (same guard as `updateTenant` and the membership route).
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!canManageCompany(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  // Same guard as the membership setting: reject a selection that would leave the company
  // with NO areas beyond the essential ones.
  if (!interfaceHasDestination(parsed.data, activeOrg.role)) {
    return { ok: false, error: "sem_area" };
  }

  // THE MENU NEVER WRITES THE INBOX LOCK (#3012): both share a field,
  // and this card carries the `bloquearAteAssumir` value from when the page MOUNTED.
  const { bloquearAteAssumir: _doInput, ...menu } = parsed.data;
  return saveInterface(activeOrg.orgId, authUser.id, (saved) => ({
    ...menu,
    ...(savedLock(saved) ? { bloquearAteAssumir: true } : {}),
  }));
}

/** Toggles the message composer lock until the conversation is claimed (#3012), and ONLY that lock. */
export async function atualizarBloqueioAteAssumir(isEnabled: boolean): Promise<InterfaceDaEmpresaResult> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = z.boolean().safeParse(isEnabled);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!canManageCompany(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  return saveInterface(activeOrg.orgId, authUser.id, (saved) => {
    const { bloquearAteAssumir: _previous, ...menu } = readInterface(saved).settings;
    return entrada.data ? { ...menu, bloquearAteAssumir: true } : menu;
  });
}

function savedLock(raw: unknown): boolean {
  return typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).bloquearAteAssumir === true;
}

async function saveInterface(
  orgId: string,
  actorUserId: string,
  merge: (saved: unknown) => InterfaceSettings,
): Promise<InterfaceDaEmpresaResult> {
  /**
   * WRITES TO `organizations` USE THE ADMIN CLIENT — for the same reason observed
   * in `updateTenant` (issue #144):
   */
  const supabase = createAdminClient();
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  // Read before writing: the menu and the Inbox lock share a column, and
  // each card may change only ITS part. …
  const { data: current, error: readError } = await supabase
    .from("organizations")
    .select("interface_settings")
    .eq("id", orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "internal_error" };
  const next = merge(current?.interface_settings);

  // #3696: the company's `interface_settings` is INSIDE the permissions snapshot
  // of EVERY member (the whole sidebar comes from it) — and the cache …
  invalidateOrganization(orgId);
  const { error } = await supabase
    .from("organizations")
    .update({ interface_settings: next })
    .eq("id", orgId);
  if (error) return { ok: false, error: "internal_error" };
  invalidateOrganization(orgId);

  await audit({
    action: "org.interface_changed",
    organizationId: orgId,
    actorUserId,
    resourceType: "organization",
    resourceId: orgId,
    requestId,
    ip,
    userAgent,
    metadata: { fields_changed: ["interface_settings"], interface_settings: next },
  });

  // Same event that `updateTenant` publishes: listeners for company changes
  // should not have to reload the screen to discover them.
  await supabase
    .rpc("emit_event", {
      p_event_type: "org.updated",
      p_entity_kind: "organization",
      p_entity_id: orgId,
      p_payload: { organization_id: orgId },
      p_metadata: { request_id: requestId },
      p_organization_id: orgId,
    })
    .then(({ error: e }) => {
      if (e) console.error("[atualizarInterfaceDaEmpresa] emit_event failed", e.message);
    });

  revalidatePath("/app/settings/tenant");
  // The menu lives in the /app layout: without this, the person who just changed it
  // would keep seeing the old menu until the next full reload.
  revalidatePath("/app", "layout");
  return { ok: true };
}
