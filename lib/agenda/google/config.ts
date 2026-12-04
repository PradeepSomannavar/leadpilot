
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export const CAMINHO_DO_CALLBACK = "/api/v1/agenda/google/callback";

export const VARIAVEIS_DO_GOOGLE = ["GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET"] as const;

export interface AppDoGoogleConfigurado {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export function enderecoDeRetorno(applicationUrl: string = env.NEXT_PUBLIC_APP_URL): string {
  const base = text(applicationUrl).replace(/\/+$/, "");
  return `${base}${CAMINHO_DO_CALLBACK}`;
}

export function origemLocalDoNavegador(origin: string | null | undefined): string | null {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return url.origin;
  } catch {
    // Cabeçalho ausente ou inválido: a URL canônica segue sendo o piso seguro.
  }
  return null;
}

export function origemLocalDosCabecalhos(headers: Pick<Headers, "get">): string | null {
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  const protocol = (headers.get("x-forwarded-proto") ?? "http").split(",")[0]?.trim() || "http";
  return origemLocalDoNavegador(host ? `${protocol}://${host}` : null);
}

export function configuracaoDoAmbiente(applicationUrl?: string): AppDoGoogleConfigurado | null {
  const clientId = text(env.GOOGLE_CALENDAR_CLIENT_ID);
  const clientSecret = text(env.GOOGLE_CALENDAR_CLIENT_SECRET);
  if (!clientId || !clientSecret) return null;

  return { clientId, clientSecret, redirectUri: enderecoDeRetorno(applicationUrl) };
}

const TTL_MS = 30_000;

declare global {
  // eslint-disable-next-line no-var
  var __memoDoAppDoGoogle: { readonly valor: AppRow | null; readonly expiraEm: number } | null | undefined;
  // eslint-disable-next-line no-var
  var __geracaoDoAppDoGoogle: number | undefined;
}

interface AppRow {
  client_id: string | null;
  client_secret_encrypted: string | null;
}

export function invalidarCredencialDoGoogle(): void {
  globalThis.__geracaoDoAppDoGoogle = (globalThis.__geracaoDoAppDoGoogle ?? 0) + 1;
  globalThis.__memoDoAppDoGoogle = null;
}

async function databaseRow(): Promise<AppRow | null> {
  const memo = globalThis.__memoDoAppDoGoogle;
  if (memo && memo.expiraEm > Date.now()) return memo.valor;

  const generation = globalThis.__geracaoDoAppDoGoogle ?? 0;
  let value: AppRow | null = null;
  try {
    const { data, error } = await createAdminClient()
      .from("platform_google_oauth")
      .select("client_id, client_secret_encrypted")
      .eq("id", 1)
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    if (error) {
      logger.info("[agenda.google.config] sem credencial no banco; vale o .env", {
        codigo: error.code,
      });
    } else {
      value = (data as AppRow | null) ?? null;
    }
  } catch (err) {
    logger.warn("[agenda.google.config] leitura falhou; vale o .env", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  if ((globalThis.__geracaoDoAppDoGoogle ?? 0) === generation) {
    globalThis.__memoDoAppDoGoogle = { valor: value, expiraEm: Date.now() + TTL_MS };
  }
  return value;
}

export async function configuracaoDoGoogle(applicationUrl?: string): Promise<AppDoGoogleConfigurado | null> {
  const row = await databaseRow();
  const clientId = text(row?.client_id);
  const encrypted = text(row?.client_secret_encrypted);

  if (clientId && encrypted) {
    const secret = await decryptWebhookSecret(createAdminClient(), encrypted);
    if (secret) {
      return { clientId, clientSecret: secret, redirectUri: enderecoDeRetorno(applicationUrl) };
    }
    logger.warn("[agenda.google.config] segredo do banco não decifrou; vale o .env inteiro");
  }

  return configuracaoDoAmbiente(applicationUrl);
}

export async function googleEstaConfigurado(): Promise<boolean> {
  return (await configuracaoDoGoogle()) !== null;
}

export async function faltaParaConectarOGoogle(): Promise<string[]> {
  if (await configuracaoDoGoogle()) return [];
  const missing: string[] = [];
  if (!text(env.GOOGLE_CALENDAR_CLIENT_ID)) missing.push("GOOGLE_CALENDAR_CLIENT_ID");
  if (!text(env.GOOGLE_CALENDAR_CLIENT_SECRET)) missing.push("GOOGLE_CALENDAR_CLIENT_SECRET");
  return missing;
}
