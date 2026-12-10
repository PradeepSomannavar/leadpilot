"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { invalidateUser } from "@/lib/auth/short-lived-cache";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { audit } from "@/lib/audit";
import { operatorResponse } from "@/lib/errors/para-operador";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { IDIOMAS, type Idioma } from "@/lib/i18n/idiomas";
import { createClient } from "@/lib/supabase/server";

/** Changes the interface language through the selector at the top. */
export async function changeLanguage(
  idioma: Idioma,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(IDIOMAS as readonly string[]).includes(idioma)) {
    return { ok: false, error: "idioma_desconhecido" };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ data: { locale: idioma } });
  // #3696: `getUser` is briefly cached; another session for the same user would read stale metadata.
  invalidateUser(authUser.id);
  if (error) {
    // #3747: the toast shows a message for the operator; GoTrue's text stays in the log.
    return operatorResponse(error, {
      contexto: "[idioma] failed to save the language preference",
      idioma: authUser.idioma,
    });
  }

  const hdrs = await headers();
  const activeOrg = await resolveActiveOrg(authUser);
  await audit({
    action: "profile.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg?.orgId ?? null,
    resourceType: "user",
    resourceId: authUser.id,
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent") ?? null,
    metadata: { locale: idioma, origem: "seletor_do_topo" },
  });

  // The whole layout reads `user.idioma`; without revalidation, the next navigation
  // would still render in the previous language.
  revalidatePath("/app", "layout");
  return { ok: true };
}
