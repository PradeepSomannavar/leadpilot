
import { byteaToBuffer, bufToBytea, decryptKey, encryptKey } from "@/lib/crypto/aes_gcm";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

import { precisaSemear, resolver, type EstadoDaLinha, type Fonte } from "./config-resolve";





interface RawRow {
  chave: string;
  valor: string | null;
  ciphertext: string | null;
  iv: string | null;
  tag: string | null;
  last4: string | null;
  eh_segredo: boolean;
  semeado_do_env: boolean;
}

export interface ValorDaInstalacao {
  readonly valor: string | null;
  readonly fonte: Fonte;
}


export interface EstadoParaTela {
  readonly chave: string;
  readonly fonte: Fonte;
  readonly configurado: boolean;
  readonly last4: string | null;
  readonly ehSegredo: boolean;

  readonly valorVisivel: string | null;
}

function ofEnvironment(key: string): string | null {
  const source = env as unknown as Record<string, unknown>;
  const raw = source[key] ?? process.env[key];
  return typeof raw === "string" ? raw : null;
}

function notice(key: string, oThat: string, error: unknown) {

  console.warn(
    `[instalacao/config] ${oThat} para "${key}" — usando o .env. ` +
      `${error instanceof Error ? error.message : String(error)}`,
  );
}


function openEnvelope(row: RawRow): string | null {
  if (!row.ciphertext || !row.iv || !row.tag) return null;
  try {
    return decryptKey({
      ciphertext: byteaToBuffer(row.ciphertext),
      iv: byteaToBuffer(row.iv),
      tag: byteaToBuffer(row.tag),
    });
  } catch (error) {
    notice(row.chave, "the stored secret didn't open", error);
    return null;
  }
}

function plaintext(row: RawRow): EstadoDaLinha {
  return {
    valor: row.eh_segredo ? openEnvelope(row) : row.valor,
    semeadoDoEnv: row.semeado_do_env,
  };
}

async function readRow(key: string): Promise<RawRow | null | "erro"> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_config")
      .select("chave, valor, ciphertext, iv, tag, last4, eh_segredo, semeado_do_env")
      .eq("chave", key)




      .abortSignal(new AbortController().signal)
      .maybeSingle();
    if (error) {


      notice(key, "the database refused the read", error.message);
      return "erro";
    }
    return (data as RawRow | null) ?? null;
  } catch (error) {
    notice(key, "reading the database failed", error);
    return "erro";
  }
}


export async function valorDaInstalacao(key: string): Promise<ValorDaInstalacao> {
  const row = await readRow(key);
  if (row === "erro") {
    const ofEnv = ofEnvironment(key);
    return resolver(null, ofEnv);
  }
  return resolver(row ? plaintext(row) : null, ofEnvironment(key));
}

/** O estado de uma chave para a tela — sem nunca devolver segredo. */
export async function estadoParaTela(
  key: string,
  isSecret: boolean,
): Promise<EstadoParaTela> {
  const row = await readRow(key);
  const raw = row === "erro" ? null : row;
  const { valor: value, fonte: source } = resolver(raw ? plaintext(raw) : null, ofEnvironment(key));
  return {
    chave: key,
    fonte: source,
    configurado: value !== null,
    last4: raw?.last4 ?? (value !== null && isSecret ? value.slice(-4) : null),
    ehSegredo: isSecret,
    valorVisivel: isSecret ? null : value,
  };
}

export type ResultadoDaEscrita =
  | { ok: true }
  | { ok: false; motivo: "sem_chave_de_cifra" | "banco_recusou"; detalhe: string };


export async function gravarPelaTela(
  key: string,
  value: string,
  options: { ehSegredo: boolean; ator: string | null },
): Promise<ResultadoDaEscrita> {
  const row: Record<string, unknown> = {
    chave: key,
    eh_segredo: options.ehSegredo,
    semeado_do_env: false,
    updated_by: options.ator,
    updated_at: new Date().toISOString(),
  };

  if (options.ehSegredo) {
    try {
      const envelope = encryptKey(value);
      row.ciphertext = bufToBytea(envelope.ciphertext);
      row.iv = bufToBytea(envelope.iv);
      row.tag = bufToBytea(envelope.tag);
      row.last4 = envelope.last4;
      row.valor = null;
    } catch (error) {
      return {
        ok: false,
        motivo: "sem_chave_de_cifra",
        detalhe: error instanceof Error ? error.message : String(error),
      };
    }
  } else {
    row.valor = value;
    row.ciphertext = null;
    row.iv = null;
    row.tag = null;
    row.last4 = null;
  }

  try {


    const { error } = await createAdminClient().from("platform_config").upsert(row, { onConflict: "chave" });
    if (error) return { ok: false, motivo: "banco_recusou", detalhe: error.message };
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      motivo: "banco_recusou",
      detalhe: error instanceof Error ? error.message : String(error),
    };
  }
}


export async function voltarAoAmbiente(key: string): Promise<ResultadoDaEscrita> {
  try {
    const { error } = await createAdminClient().from("platform_config").delete().eq("chave", key);
    if (error) return { ok: false, motivo: "banco_recusou", detalhe: error.message };
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      motivo: "banco_recusou",
      detalhe: error instanceof Error ? error.message : String(error),
    };
  }
}


export async function gravarSeAusente(
  key: string,
  value: string,
  options: { ehSegredo: boolean },
): Promise<string | null> {
  const row: Record<string, unknown> = {
    chave: key,
    eh_segredo: options.ehSegredo,
    semeado_do_env: false,
  };
  if (options.ehSegredo) {
    try {
      const envelope = encryptKey(value);
      row.ciphertext = bufToBytea(envelope.ciphertext);
      row.iv = bufToBytea(envelope.iv);
      row.tag = bufToBytea(envelope.tag);
      row.last4 = envelope.last4;
    } catch (error) {
      notice(key, "no encryption key, nothing saved", error);
      return null;
    }
  } else {
    row.valor = value;
  }
  try {
    const { error } = await createAdminClient()
      .from("platform_config")
      .upsert(row, { onConflict: "chave", ignoreDuplicates: true });
    if (error) {
      notice(key, "the database refused the write", error.message);
      return null;
    }
  } catch (error) {
    notice(key, "the write failed", error);
    return null;
  }
  const stored = await readRow(key);
  if (stored === null || stored === "erro") return null;
  return plaintext(stored)?.valor ?? null;
}


export { precisaSemear };
