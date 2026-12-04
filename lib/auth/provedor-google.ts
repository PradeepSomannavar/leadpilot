
import { env } from "@/lib/env";
import { urlDoSupabaseNoServidor } from "@/lib/supabase/url-do-servidor";


export type GoogleProviderState = "ligado" | "desligado" | "desconhecido";


const DEADLINE_MS = 4_000;

export async function googleProviderState(): Promise<GoogleProviderState> {
  let response: Response;
  try {

    const base = urlDoSupabaseNoServidor(
      env.SUPABASE_SERVER_URL,
      env.NEXT_PUBLIC_SUPABASE_URL,
    ).replace(/\/+$/, "");
    response = await fetch(`${base}/auth/v1/settings`, {
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
      cache: "no-store",
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
  } catch {
    return "desconhecido";
  }

  if (!response.ok) return "desconhecido";

  try {
    const body = (await response.json()) as { external?: { google?: unknown } } | null;
    const google = body?.external?.google;


    if (typeof google !== "boolean") return "desconhecido";
    return google ? "ligado" : "desligado";
  } catch {
    return "desconhecido";
  }
}
