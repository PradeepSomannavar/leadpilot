
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export interface AppDaMetaEmVigor {
  readonly appSecret: string | null;
  readonly verifyToken: string | null;
}

export const VARIAVEIS_DO_APP_DA_META = ["META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN"] as const;

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export function appDaMetaDoAmbiente(
  source: Record<string, string | undefined> = process.env,
): AppDaMetaEmVigor {
  const appSecret = text(source.META_APP_SECRET);
  const verifyToken = text(source.META_WEBHOOK_VERIFY_TOKEN);
  return { appSecret: appSecret || null, verifyToken: verifyToken || null };
}

const TTL_MS = 30_000;

declare global {
  // eslint-disable-next-line no-var
  var __memoOfAppOfMeta: { readonly valor: AppDaMetaEmVigor; readonly expiraEm: number } | null | undefined;
  // eslint-disable-next-line no-var
  var __generationOfAppOfMeta: number | undefined;
}

export function invalidarAppDaMeta(): void {
  globalThis.__generationOfAppOfMeta = (globalThis.__generationOfAppOfMeta ?? 0) + 1;
  globalThis.__memoOfAppOfMeta = null;
}

interface RowOfApp {
  app_secret_encrypted: string | null;
  verify_token_encrypted: string | null;
}

async function rowOfDatabase(): Promise<RowOfApp | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_meta_app")
      .select("app_secret_encrypted, verify_token_encrypted")
      .eq("id", 1)
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    if (error) {
      logger.info("[meta.app] sem credencial no banco; vale o .env", { codigo: error.code });
      return null;
    }
    return (data as RowOfApp | null) ?? null;
  } catch (err) {
    logger.warn("[meta.app] leitura do banco falhou; vale o .env", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

async function pairOfDatabase(row: RowOfApp | null): Promise<AppDaMetaEmVigor | null> {
  const secretEncrypted = text(row?.app_secret_encrypted);
  const tokenEncrypted = text(row?.verify_token_encrypted);
  if (!secretEncrypted || !tokenEncrypted) return null;

  const admin = createAdminClient();
  const appSecret = text(await decryptWebhookSecret(admin, secretEncrypted));
  const verifyToken = text(await decryptWebhookSecret(admin, tokenEncrypted));
  if (!appSecret || !verifyToken) {
    logger.warn("[meta.app] credencial do banco não decifrou; vale o .env inteiro");
    return null;
  }
  return { appSecret, verifyToken };
}

export async function appDaMeta(): Promise<AppDaMetaEmVigor> {
  const memo = globalThis.__memoOfAppOfMeta;
  if (memo && memo.expiraEm > Date.now()) return memo.valor;

  const generation = globalThis.__generationOfAppOfMeta ?? 0;
  const value = (await pairOfDatabase(await rowOfDatabase())) ?? appDaMetaDoAmbiente();
  if ((globalThis.__generationOfAppOfMeta ?? 0) === generation) {
    globalThis.__memoOfAppOfMeta = { valor: value, expiraEm: Date.now() + TTL_MS };
  }
  return value;
}

export async function fontesDoAppDaMeta(): Promise<Record<string, string | undefined>> {
  const { appSecret, verifyToken } = await appDaMeta();
  return {
    META_APP_SECRET: appSecret ?? undefined,
    META_WEBHOOK_VERIFY_TOKEN: verifyToken ?? undefined,
  };
}
