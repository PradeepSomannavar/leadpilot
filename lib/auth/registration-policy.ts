

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";


export type SignupMode = "aberto" | "com_aprovacao" | "so_convite";

export const SIGNUP_MODES: readonly SignupMode[] = [
  "aberto",
  "com_aprovacao",
  "so_convite",
];

/**
 * O PISO da instalação: o que vale quando o banco nunca respondeu nesta vida do
 * processo. Sai do `.env`, e o padrão dele é `aberto`.
 */
export function installationDefault(): SignupMode {
  const declared = (env.SIGNUP_MODE ?? "").trim();
  if (declared === "") return "aberto";
  if (isSignupMode(declared)) return declared;
  warnOnce(`env|${declared}`, { SIGNUP_MODE: declared }, "erro");
  return "aberto";
}

export function isSignupMode(value: unknown): value is SignupMode {
  return typeof value === "string" && SIGNUP_MODES.includes(value as SignupMode);
}


const TTL_MS = 30_000;

type Memory = { readonly modo: SignupMode; readonly expiraEm: number };

declare global {
  var __memoDoModoDeCadastro: Memory | undefined;

  var __ultimoModoDeCadastroConhecido: SignupMode | undefined;

  var __geracaoDoModoDeCadastro: number | undefined;
}


export function invalidateSignupMode(): void {
  globalThis.__geracaoDoModoDeCadastro = (globalThis.__geracaoDoModoDeCadastro ?? 0) + 1;
  globalThis.__memoDoModoDeCadastro = undefined;
}


export function forgetSignupMode(): void {
  globalThis.__memoDoModoDeCadastro = undefined;
  globalThis.__ultimoModoDeCadastroConhecido = undefined;
  globalThis.__geracaoDoModoDeCadastro = undefined;
}

const notified = new Set<string>();

function warnOnce(
  key: string,
  context: Record<string, unknown>,
  level: "warn" | "erro" = "warn",
): void {
  if (notified.has(key)) return;
  notified.add(key);
  if (level === "erro") {
    logger.error(
      "política de cadastro: SIGNUP_MODE no .env não é 'aberto', 'com_aprovacao' nem 'so_convite'; vale 'aberto'",
      context,
    );
    return;
  }
  logger.warn(
    "política de cadastro: não deu para ler do banco; vale o último valor conhecido",
    context,
  );
}


export async function signupMode(): Promise<SignupMode> {
  const memory = globalThis.__memoDoModoDeCadastro;
  if (memory && memory.expiraEm > Date.now()) return memory.modo;



  const generation = globalThis.__geracaoDoModoDeCadastro ?? 0;
  const readValue = await readMode();

  if (readValue !== null) {
    globalThis.__ultimoModoDeCadastroConhecido = readValue;
  }
  const value = readValue ?? globalThis.__ultimoModoDeCadastroConhecido ?? installationDefault();

  if ((globalThis.__geracaoDoModoDeCadastro ?? 0) === generation) {
    globalThis.__memoDoModoDeCadastro = { modo: value, expiraEm: Date.now() + TTL_MS };
  }
  return value;
}


async function readMode(): Promise<SignupMode | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_settings")
      .select("signup_mode")
      .eq("id", 1)
      // Fora da deduplicação de `fetch` do Next dentro de um render: sem o `signal`,
      // uma 2ª leitura do MESMO render, feita depois de uma escrita ter invalidado o
      // memo, recebe a resposta de ANTES dela e a memoiza. O porquê inteiro está em
      // `lerLinha` de `lib/branding/installation.ts` (#1218). Nunca é abortado.
      .abortSignal(new AbortController().signal)
      .maybeSingle();

    if (error) {
      warnOnce(`leitura|${error.code ?? "?"}`, {
        codigo: error.code,
        detalhe: error.message,
      });
      return null;
    }


    if (!data) return installationDefault();

    const raw = (data as { signup_mode?: unknown }).signup_mode;


    return isSignupMode(raw) ? raw : null;
  } catch (error) {
    warnOnce("leitura|excecao", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}


export async function seedInstallationRow(): Promise<boolean> {
  try {
    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert(
        { id: 1, signup_mode: await signupMode() },
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (error) {
      logger.error("política de cadastro: não deu para semear a linha da instalação", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    return true;
  } catch (error) {
    logger.error("política de cadastro: semear a linha da instalação falhou", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}


export async function saveSignupMode(
  mode: SignupMode,
  actorUserId: string,
): Promise<boolean> {
  try {


    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert({ id: 1, signup_mode: mode, updated_by: actorUserId }, { onConflict: "id" });
    if (error) {
      logger.error("política de cadastro: não deu para gravar", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    invalidateSignupMode();
    return true;
  } catch (error) {
    logger.error("política de cadastro: gravação falhou", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
