import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

import { createAdminClient } from "@/lib/supabase/admin";
import { cookieSecure } from "@/lib/supabase/cookie-secure";

/** "CONFIAR NESTE DISPOSITIVO" — 30 dias sem pedir o código de 6 dígitos. */

export const COOKIE_DISPOSITIVO_CONFIAVEL = "mfa_dispositivo_confiavel";
export const DIAS_DE_CONFIANCA = 30;
const UM_DIA_MS = 86_400_000;

function hashDoToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * O `session_id` de um access token que o GoTrue ACABOU de devolver a este
 * servidor (`signInWithPassword`, `exchangeCodeForSession`).
 */
function sessionIdDoAccessToken(accessToken: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8"));
    return typeof payload?.session_id === "string" ? payload.session_id : null;
  } catch {
    return null;
  }
}

/**
 * Emite a confiança: grava o hash e põe o token no cookie. Só pode ser chamada
 * logo depois de um código PROVADO (`verifyMfa`) — é isso que a autoriza. …
 */
export async function confiarNesteDispositivo(
  userId: string,
  factorId: string,
  userAgent: string | null,
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const admin = createAdminClient();
  await admin.from("mfa_trusted_devices").delete().eq("user_id", userId).lt("expires_at", new Date().toISOString());
  const { error } = await admin.from("mfa_trusted_devices").insert({
    user_id: userId,
    factor_id: factorId,
    token_hash: hashDoToken(token),
    user_agent: userAgent?.slice(0, 300) ?? null,
    expires_at: new Date(Date.now() + DIAS_DE_CONFIANCA * UM_DIA_MS).toISOString(),
  });
  if (error) throw error;
  (await cookies()).set(COOKIE_DISPOSITIVO_CONFIAVEL, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    maxAge: DIAS_DE_CONFIANCA * 86_400,
    path: "/",
  });
}

/**
 * Na entrada (senha ou Google): este navegador tem uma confiança válida DESTA
 * pessoa, emitida para o fator que ela tem HOJE? Se tem, amarra a sessão …
 */
export async function reconhecerDispositivoConfiavel(
  userId: string,
  factorId: string,
  accessToken: string,
): Promise<boolean> {
  const token = (await cookies()).get(COOKIE_DISPOSITIVO_CONFIAVEL)?.value;
  if (!token) return false;
  const sessionId = sessionIdDoAccessToken(accessToken);
  if (!sessionId) return false;
  const { data, error } = await createAdminClient()
    .from("mfa_trusted_devices")
    .update({ session_id: sessionId, last_used_at: new Date().toISOString() })
    .eq("token_hash", hashDoToken(token))
    .eq("user_id", userId)
    .eq("factor_id", factorId)
    .gt("expires_at", new Date().toISOString())
    .select("id");
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export interface DispositivoConfiavel {
  id: string;
  user_agent: string | null;
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
}

export async function listarDispositivosConfiaveis(userId: string): Promise<DispositivoConfiavel[]> {
  const { data, error } = await createAdminClient()
    .from("mfa_trusted_devices")
    .select("id, user_agent, created_at, last_used_at, expires_at")
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

/** Apaga TODAS as confianças da pessoa — e, com elas, a sessão que cada uma provava. */
export async function esquecerDispositivosConfiaveis(userId: string): Promise<void> {
  const { error } = await createAdminClient().from("mfa_trusted_devices").delete().eq("user_id", userId);
  if (error) throw error;
}
