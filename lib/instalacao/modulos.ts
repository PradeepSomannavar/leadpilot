
import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

import { logger } from "@/lib/logger";


export const OPTIONAL_MODULES = [
  "banco_externo",
  "fluxos_atendimento",
  "propostas",
  "crm_b2b",
  "honorarios",
  "cadencias",

  "financeiro",


  "lista_de_espera",


  "ouvidoria",
  "cobranca",
  "login_codex",
  "setores",
  "avisos",
  "conferir_whatsapp",
  "mcp_por_agente",
  "cold_call",
  "status_whatsapp",
  "painel_atendimento",
  "reservas_de_lugar",
  "link_de_pagamento",
  "canal_bot",
  "campanha_por_email",
  "revisao_por_km",
  "agencias",
  "catalogo_por_feed",
] as const;
export type OptionalModule = (typeof OPTIONAL_MODULES)[number];


const MODULES_OF_TABLE = ["honorarios", "financeiro", "lista_de_espera", "cadencias", "ouvidoria"] as const satisfies readonly OptionalModule[];


export const OPTIONAL_MODULES_BY_FLAG = [
  "banco_externo",
  "fluxos_atendimento",
  "propostas",
  "crm_b2b",
  "cobranca",
  "login_codex",
  "setores",
  "avisos",
  "conferir_whatsapp",
  "mcp_por_agente",
  "cold_call",
  "status_whatsapp",
  "painel_atendimento",
  "reservas_de_lugar",
  "link_de_pagamento",
  "canal_bot",
  "campanha_por_email",
  "revisao_por_km",
  "agencias",
  "catalogo_por_feed",
] as const satisfies readonly OptionalModule[];


export const MODULE_KEY: Record<(typeof OPTIONAL_MODULES_BY_FLAG)[number], string> = {
  banco_externo: "MODULO_BANCO_EXTERNO",

  fluxos_atendimento: "MODULO_FLUXOS_DE_ATENDIMENTO",


  propostas: "MODULO_PROPOSTAS",


  crm_b2b: "MODULO_CRM_B2B",


  cobranca: "MODULO_COBRANCA",


  login_codex: "MODULO_LOGIN_CODEX",


  setores: "MODULO_SETORES",


  avisos: "MODULO_AVISOS",


  conferir_whatsapp: "MODULO_CONFERIR_WHATSAPP",


  mcp_por_agente: "MODULO_MCP_POR_AGENTE",


  cold_call: "MODULO_COLD_CALL",


  status_whatsapp: "MODULO_STATUS_WHATSAPP",


  painel_atendimento: "MODULO_PAINEL_DE_ATENDIMENTO",


  reservas_de_lugar: "MODULO_RESERVAS_DE_LUGAR",


  link_de_pagamento: "MODULO_LINK_DE_PAGAMENTO",

  canal_bot: "MODULO_CANAL_BOT",


  campanha_por_email: "MODULO_CAMPANHA_POR_EMAIL",


  revisao_por_km: "MODULO_REVISAO_POR_KM",

  agencias: "MODULO_AGENCIAS",


  catalogo_por_feed: "MODULO_CATALOGO_POR_FEED",
};

const ENABLED = "ligado";
const DISABLED = "desligado";


export async function enabledModules(db: SupabaseClient): Promise<OptionalModule[]> {
  const [byFlag, byTable] = await Promise.all([
    modulesEnabledItemsByFlag(db),
    modulesOfTableActiveItems(db),
  ]);
  return [...byFlag, ...byTable];
}

async function modulesEnabledItemsByFlag(
  db: SupabaseClient,
): Promise<Array<(typeof OPTIONAL_MODULES_BY_FLAG)[number]>> {
  try {
    const { data, error } = await db
      .from("platform_config")
      .select("chave, valor")
      .in("chave", Object.values(MODULE_KEY));
    if (error) {
      logger.warn("módulos da instalação: leitura recusada — tratando todos como desligados", {
        codigo: error.code,
        detalhe: error.message,
      });
      return [];
    }
    const rows = (data ?? []) as Array<{ chave: string; valor: string | null }>;
    return OPTIONAL_MODULES_BY_FLAG.filter((m) =>
      rows.some((l) => l.chave === MODULE_KEY[m] && l.valor === ENABLED),
    );
  } catch (error) {
    logger.warn("módulos da instalação: leitura falhou — tratando todos como desligados", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

async function modulesOfTableActiveItems(
  db: SupabaseClient,
): Promise<Array<(typeof MODULES_OF_TABLE)[number]>> {
  try {
    const { data, error } = await db
      .from("modulos_instalados")
      .select("modulo, estado")
      .in("modulo", MODULES_OF_TABLE)
      .eq("estado", "ativo");
    if (error) {


      logger.warn("módulos de tabela: leitura recusada — tratando todos como desligados", {
        codigo: error.code,
        detalhe: error.message,
      });
      return [];
    }
    const rows = (data ?? []) as Array<{ modulo: string }>;
    return MODULES_OF_TABLE.filter((m) => rows.some((l) => l.modulo === m));
  } catch (error) {
    logger.warn("módulos de tabela: leitura falhou — tratando todos como desligados", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

export async function isModuleEnabled(db: SupabaseClient, module: OptionalModule): Promise<boolean> {
  return (await enabledModules(db)).includes(module);
}


export const MODULE_MEMO_MS = 30_000;

const memoOfModule = new Map<OptionalModule, { ligado: boolean; ate: number }>();


export async function isModuleEnabledWithMemo(
  db: SupabaseClient,
  module: OptionalModule,
  now: number = Date.now(),
): Promise<boolean> {
  const memo = memoOfModule.get(module);
  if (memo !== undefined && memo.ate > now) return memo.ligado;
  const enabled = await isModuleEnabled(db, module);
  memoOfModule.set(module, { ligado: enabled, ate: now + MODULE_MEMO_MS });
  return enabled;
}


export async function isBillingEnabledWithMemo(
  db: Pick<pg.Pool, "query">,
  now: number = Date.now(),
): Promise<boolean> {
  const memo = memoOfModule.get("cobranca");
  if (memo !== undefined && memo.ate > now) return memo.ligado;
  let enabled = false;
  try {
    const { rows } = await db.query<{ ligada: boolean }>("select public.fn_cobranca_ligada() as ligada");
    enabled = rows[0]?.ligada === true;
  } catch (error) {
    logger.warn("módulos da instalação: leitura da cobrança falhou — tratando como desligada", {
      codigo: (error as { code?: unknown } | null)?.code,
      detalhe: error instanceof Error ? error.message : String(error),
    });
  }
  memoOfModule.set("cobranca", { ligado: enabled, ate: now + MODULE_MEMO_MS });
  return enabled;
}


export function clearModulesMemo(): void {
  memoOfModule.clear();
}


export const MODULES_NOT_YET_ENABLEABLE: readonly OptionalModule[] = ["campanha_por_email"];


export const INSTALLATION_ONLY_MODULES: readonly OptionalModule[] = ["cobranca", "agencias"];


export async function saveModule(
  db: SupabaseClient,
  module: (typeof OPTIONAL_MODULES_BY_FLAG)[number],
  enabled: boolean,
  actor: string,
): Promise<boolean> {
  const { error } = await db.from("platform_config").upsert(
    {
      chave: MODULE_KEY[module],
      valor: enabled ? ENABLED : DISABLED,
      eh_segredo: false,
      semeado_do_env: false,
      updated_by: actor,
    },
    { onConflict: "chave" },
  );
  if (error) {
    logger.error("módulos da instalação: não deu para gravar", {
      modulo: module,
      codigo: error.code,
      detalhe: error.message,
    });
    return false;
  }
  return true;
}
