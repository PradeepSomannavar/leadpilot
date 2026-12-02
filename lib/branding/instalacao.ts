

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

import { ehHexValido, normalizarHex } from "./rampa";
import type { LinhaDaInstalacao } from "./resolve";


export type LinhaDaMarca = LinhaDaInstalacao & {
  readonly show_powered_by: boolean;
  readonly seeded_from_env: boolean;
  readonly fallback_at: string | null;
  readonly fallback_reason: string | null;
};


export type SementeDoAmbiente = {
  readonly app_name: string | null;
  readonly logo_url: string | null;
  readonly accent_hex: string | null;

  readonly accent_dark_hex?: string | null;
};


const COLUMNS =
  "app_name, logo_url, logo_path, logo_dark_path, favicon_path, accent_hex, accent_dark_hex, show_powered_by, seeded_from_env, fallback_at, fallback_reason";


const CODES_OF_REFUSAL: ReadonlySet<string> = new Set([
  "envelope_malformado",
  "semente_invalida",
  "formato_desconhecido",
  "papel_desconhecido",
  "derivacao_falhou",
  "nome_de_token_invalido",
  "valor_fora_da_allowlist",
  "saida_suspeita",
]);


export function sementeDoAmbiente(source: {
  APP_NAME?: string;
  APP_LOGO_URL?: string;
  APP_ACCENT_HEX?: string;
}): SementeDoAmbiente | null {
  const text = (v: string | undefined) => {
    const t = (v ?? "").trim();
    return t.length > 0 ? t : null;
  };
  const hexRaw = (source.APP_ACCENT_HEX ?? "").trim();
  const seed: SementeDoAmbiente = {
    app_name: text(source.APP_NAME),
    logo_url: text(source.APP_LOGO_URL),
    accent_hex: ehHexValido(hexRaw) ? normalizarHex(hexRaw) : null,
  };
  const hasAnything =
    seed.app_name !== null || seed.logo_url !== null || seed.accent_hex !== null;
  return hasAnything ? seed : null;
}

export type Semeadura = "inserir" | "completar" | "nao";


export function precisaSemear(
  row: LinhaDaMarca | null,
  seed: SementeDoAmbiente | null,
): Semeadura {
  if (!seed) return "nao";
  if (!row) return "inserir";
  if (!row.seeded_from_env) return "nao";
  const empty =
    !(row.app_name ?? "").trim() &&
    !(row.logo_url ?? "").trim() &&
    !(row.accent_hex ?? "").trim();
  return empty ? "completar" : "nao";
}


export function motivoDoFallback(
  reasons: readonly { readonly codigo: string; readonly alvo?: string | null }[],
): string | null {
  const refusals = reasons.filter((m) => CODES_OF_REFUSAL.has(m.codigo));
  if (refusals.length === 0) return null;
  const labels = [
    ...new Set(refusals.map((m) => (m.alvo ? `${m.codigo}@${m.alvo}` : m.codigo))),
  ].sort();


  const text = labels.join(", ");
  return text.length > 500 ? `${text.slice(0, 497)}…` : text;
}




const TTL_MS = 30_000;

type Memory = { readonly linha: LinhaDaMarca | null; readonly expiraEm: number };


declare global {
  var __memoDaMarcaDaInstalacao: Memory | null | undefined;

  var __geracaoDaMarcaDaInstalacao: number | undefined;
}

function currentMemo(): Memory | null {
  return globalThis.__memoDaMarcaDaInstalacao ?? null;
}

function storeMemo(value: Memory | null): void {
  globalThis.__memoDaMarcaDaInstalacao = value;
}


export function invalidarMarcaDaInstalacao(): void {


  globalThis.__geracaoDaMarcaDaInstalacao = (globalThis.__geracaoDaMarcaDaInstalacao ?? 0) + 1;
  storeMemo(null);
}


const noticesRecorded = new Set<string>();

function notifyOnce(key: string, message: string, context: Record<string, unknown>): void {
  if (noticesRecorded.has(key)) return;
  noticesRecorded.add(key);
  logger.warn(message, context);
}


export async function marcaDaInstalacao(
  options: { semMemo?: boolean } = {},
): Promise<LinhaDaMarca | null> {


  if (options.semMemo) {
    const read = await readOrSeed();
    return read === "erro" ? null : read;
  }
  const memory = currentMemo();
  if (memory && memory.expiraEm > Date.now()) return memory.linha;



  const generation = globalThis.__geracaoDaMarcaDaInstalacao ?? 0;
  const read = await readOrSeed();

  if (read !== "erro" && (globalThis.__geracaoDaMarcaDaInstalacao ?? 0) === generation) {
    storeMemo({ linha: read, expiraEm: Date.now() + TTL_MS });
  }
  return read === "erro" ? null : read;
}

async function readOrSeed(): Promise<LinhaDaMarca | null | "erro"> {
  const current = await readRow();
  if (current === "erro") return "erro";



  const seed = sementeDoAmbiente(env);
  const action = precisaSemear(current, seed);
  if (action === "nao" || !seed) return current;

  const seeded = await seedLocal(action, seed);


  if (seeded) return seeded;
  const reread = await readRow();
  return reread === "erro" ? null : reread;
}

async function readRow(): Promise<LinhaDaMarca | null | "erro"> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_branding")
      .select(COLUMNS)
      .eq("id", 1)









      .abortSignal(new AbortController().signal)
      .maybeSingle();
    if (error) {
      notifyOnce(
        `leitura|${error.code ?? "?"}`,
        "installation branding: couldn't read it from the database; the .env applies",
        { codigo: error.code, detalhe: error.message },
      );
      return "erro";
    }
    return (data as LinhaDaMarca | null) ?? null;
  } catch (errorLocal) {
    notifyOnce("leitura|excecao", "installation branding: read failed; the .env applies", {
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return "erro";
  }
}

async function seedLocal(
  action: Exclude<Semeadura, "nao">,
  seed: SementeDoAmbiente,
): Promise<LinhaDaMarca | null> {
  const values = { ...seed, seeded_from_env: true };
  try {
    const customer = createAdminClient();
    const query =
      action === "inserir"
        ? customer.from("platform_branding").insert({ id: 1, ...values })
        :

          customer
            .from("platform_branding")
            .update(values)
            .eq("id", 1)
            .eq("seeded_from_env", true)
            .is("app_name", null)
            .is("logo_url", null)
            .is("accent_hex", null);

    const { data, error } = await query.select(COLUMNS).maybeSingle();
    if (error) {


      if (error.code !== "23505") {
        notifyOnce(
          `semeadura|${error.code ?? "?"}`,
          "installation branding: couldn't seed it from the .env; the .env applies at runtime",
          { acao: action, codigo: error.code, detalhe: error.message },
        );
      }
      return null;
    }
    return (data as LinhaDaMarca | null) ?? null;
  } catch (errorLocal) {
    notifyOnce("semeadura|excecao", "installation branding: seeding failed", {
      acao: action,
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return null;
  }
}


let lastStoredState: string | null | undefined = undefined;


export async function registrarEstadoDaMarca(
  row: LinhaDaMarca | null,
  reason: string | null,
): Promise<void> {


  if (!row) return;


  const alreadyStored = row.fallback_at === null ? null : row.fallback_reason;
  if (reason === alreadyStored) return;


  if (lastStoredState === reason) return;

  try {
    const { error } = await createAdminClient()
      .from("platform_branding")
      .update({
        fallback_at: reason === null ? null : new Date().toISOString(),
        fallback_reason: reason,
      })
      .eq("id", 1);
    if (error) {
      notifyOnce(`estado|${error.code ?? "?"}`, "installation branding: state not saved", {
        codigo: error.code,
        detalhe: error.message,
      });
      return;
    }
    lastStoredState = reason;


    invalidarMarcaDaInstalacao();
  } catch (errorLocal) {
    notifyOnce("estado|excecao", "installation branding: state not saved", {
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
  }
}
