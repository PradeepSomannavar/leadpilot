
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { camposAlterados } from "@/lib/leads/campos-alterados";
import {
  camposDoFunil,
  camposPorEscopo,
  type EscopoDoCampo,
} from "@/lib/leads/campos-do-funil";
import type { CustomFieldDef } from "@/lib/schemas/settings";


export interface DefComPadrao {
  key: string;
  label?: string;
  type?: string;
  padrao?: string;

  mensagem_padrao?: string;
}

export type MotivoDoPadrao = "fora_do_padrao" | "padrao_invalido";

export type VereditoDoPadrao = { ok: true } | { ok: false; motivo: MotivoDoPadrao };


export const MENSAGEM_DE_FORA_DO_PADRAO = "Value does not match the expected format for this field.";

export const MENSAGEM_DE_PADRAO_INVALIDO =
  "Invalid pattern configured for this field: saving is blocked until it is fixed.";


function textToValidate(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}


export type TestaPadrao = (re: RegExp, text: string) => boolean | null;

const checkDirect: TestaPadrao = (re, text) => re.test(text);


export function validaPadraoDoCampo(
  def: DefComPadrao,
  value: unknown,
  check: TestaPadrao = checkDirect,
): VereditoDoPadrao {
  const raw = def.padrao;

  if (raw === undefined || raw === null) return { ok: true };

  if (typeof raw !== "string" || raw.trim() === "")
    return { ok: false, motivo: "padrao_invalido" };
  let re: RegExp;
  try {
    re = new RegExp(raw);
  } catch {
    return { ok: false, motivo: "padrao_invalido" };
  }

  if (value === undefined || value === null) return { ok: true };
  const text = textToValidate(value);

  if (text === null) return { ok: false, motivo: "fora_do_padrao" };
  if (text.trim() === "") return { ok: true };
  const matched = check(re, text);
  if (matched === null) return { ok: false, motivo: "padrao_invalido" };
  return matched ? { ok: true } : { ok: false, motivo: "fora_do_padrao" };
}

export interface RecusaDePadrao {
  campo: string;

  rotulo: string;
  motivo: MotivoDoPadrao;

  mensagemPadrao?: string;
}


export function recusasDePadrao(
  defs: readonly DefComPadrao[],
  values: Record<string, unknown> | undefined | null,
  check: TestaPadrao = checkDirect,
): RecusaDePadrao[] {
  if (!values || defs.length === 0) return [];
  const byKey = new Map<string, DefComPadrao[]>();
  for (const def of defs) {
    const list = byKey.get(def.key);
    if (list) list.push(def);
    else byKey.set(def.key, [def]);
  }
  const rejections: RecusaDePadrao[] = [];
  for (const [key, value] of Object.entries(values)) {
    const candidates = byKey.get(key);
    if (!candidates) continue;
    for (const def of candidates) {
      const verdict = validaPadraoDoCampo(def, value, check);
      if (verdict.ok) continue;
      rejections.push({
        campo: key,
        rotulo: def.label ?? key,
        motivo: verdict.motivo,
        ...(def.mensagem_padrao ? { mensagemPadrao: def.mensagem_padrao } : {}),
      });
      break;
    }
  }
  return rejections;
}


export type TraduzMensagem = (text: string) => string;

const withoutTranslation: TraduzMensagem = (text) => text;


export function mensagemDaRecusa(
  rejection: RecusaDePadrao,
  translate: TraduzMensagem = withoutTranslation,
): string {
  const raw =
    rejection.motivo === "padrao_invalido"
      ? MENSAGEM_DE_PADRAO_INVALIDO
      : (rejection.mensagemPadrao ?? MENSAGEM_DE_FORA_DO_PADRAO);
  return translate(raw);
}


export function mensagemDoCampo(
  def: DefComPadrao,
  value: unknown,
  translate: TraduzMensagem = withoutTranslation,
): string | null {
  const verdict = validaPadraoDoCampo(def, value);
  if (verdict.ok) return null;
  return mensagemDaRecusa(
    {
      campo: def.key,
      rotulo: def.label ?? def.key,
      motivo: verdict.motivo,
      ...(def.mensagem_padrao ? { mensagemPadrao: def.mensagem_padrao } : {}),
    },
    translate,
  );
}


export function camposQueMudaram(
  sentItems: Record<string, unknown> | undefined | null,
  stored: unknown,
): Record<string, unknown> {
  if (!sentItems) return {};
  const previous =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  const changed = new Set(camposAlterados(sentItems, previous));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(sentItems)) {
    if (changed.has(key)) out[key] = value;
  }
  return out;
}


export function defsDoPadraoDoFunil(
  settings: unknown,
  scope: EscopoDoCampo = "negocio",
): CustomFieldDef[] {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return [];
  return camposPorEscopo(camposDoFunil(settings as Record<string, unknown>), scope);
}


export async function defsDoPadraoDaOrg(
  supabase: SupabaseClient,
  organizationId: string,
  scope: EscopoDoCampo = "negocio",
): Promise<DefComPadrao[]> {
  try {
    const { data, error } = await supabase
      .from("crm_pipelines")
      .select("settings")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: true });
    if (error || !Array.isArray(data)) return [];
    return (data as Array<{ settings?: unknown }>).flatMap((row) =>
      defsDoPadraoDoFunil(row?.settings, scope),
    );
  } catch {
    return [];
  }
}


export function erroDePadrao(
  rejections: readonly RecusaDePadrao[],
  requestId: string,
  language: Idioma = "en",
): ApiError {
  const first = rejections[0];
  const code =
    first?.motivo === "padrao_invalido"
      ? "custom_field_pattern_invalid"
      : "custom_field_pattern_mismatch";
  const message = traduzir(
    first ? mensagemDaRecusa(first) : MENSAGEM_DE_FORA_DO_PADRAO,
    language,
  );
  return new ApiError(
    422,
    code,
    { recusas: rejections.map((r) => ({ campo: r.campo, motivo: r.motivo })) },
    requestId,
    message,
  );
}
