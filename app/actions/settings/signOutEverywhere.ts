"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import {
  invalidarSessao,
  invalidarUsuario,
  sessaoDosCookies,
  type SessaoDosCookies,
} from "@/lib/auth/cache-curto";
import { audit } from "@/lib/audit";
import { encerrarPushDeTodosOsAparelhos } from "@/lib/notifications/encerrar-push-de-todos-os-aparelhos";
import { cookies, headers } from "next/headers";
import { logger } from "@/lib/logger";
import { esquecerDispositivosConfiaveis } from "@/lib/auth/dispositivo-confiavel";

/** Signing out of all devices also dismisses their alerts: */
export async function signOutEverywhere(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");

  if (user) {
    await encerrarPushDeTodosOsAparelhos(user.id, requestId);
    // Signing out everywhere starts over: no browser stays exempt from
    // entering the code.
    await esquecerDispositivosConfiaveis(user.id).catch((e: unknown) =>
      logger.warn("dispositivos_confiaveis_signout_global_failed", {
        userId: user.id,
        message: e instanceof Error ? e.message : String(e),
      }),
    );
  }

  let session: SessaoDosCookies | null = null;
  try {
    session = sessaoDosCookies((await cookies()).getAll());
  } catch {
    // Outside a request there is no cookie to forget; sign-out still happens,
    // and `invalidarUsuario` below clears the user's cache.
  }
  await supabase.auth.signOut({ scope: "global" });

  // #3696: this applies to all the user's sessions, so invalidate by
  // IDENTITY, not just the session that initiated sign-out.
  if (user) invalidarUsuario(user.id);
  if (session) invalidarSessao(session.chave);

  if (user) {
    await audit({
      action: "auth.logout",
      actorUserId: user.id,
      requestId,
      metadata: { scope: "global" },
    });
  }
  redirect("/login");
}
