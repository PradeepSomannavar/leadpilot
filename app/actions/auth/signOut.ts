"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { createClient } from "@/lib/supabase/server";
import {
  invalidarSessao,
  invalidarUsuario,
  sessaoDosCookies,
  type SessaoDosCookies,
} from "@/lib/auth/cache-curto";
import { audit } from "@/lib/audit";
import { encerrarPushDeTodosOsAparelhos } from "@/lib/notifications/encerrar-push-de-todos-os-aparelhos";

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");

  // In auth-js, `signOut()` without `scope` is `global`: it signs out ALL
  // of the user's devices.
  if (user) await encerrarPushDeTodosOsAparelhos(user.id, requestId);

  let session: SessaoDosCookies | null = null;
  try {
    session = sessaoDosCookies((await cookies()).getAll());
  } catch {
    // Outside a request there is no cookie to forget; sign-out still happens,
    // and `invalidarUsuario` below clears the user's cache.
  }
  await supabase.auth.signOut();

  // #3696: sign-out revokes access. Another tab may still have the token in a
  // cookie, but the short-lived cache must not return this session after signOut.
  if (user) invalidarUsuario(user.id);
  if (session) invalidarSessao(session.chave);

  // Clear active_org cookie too.
  const store = await cookies();
  store.delete("active_org");

  if (user) {
    await audit({
      action: "auth.logout",
      actorUserId: user.id,
      requestId,
      ip: ipDoCliente(hdrs),
      userAgent: hdrs.get("user-agent") ?? null,
      metadata: { scope: "global" },
    });
  }

  redirect("/login");
}
