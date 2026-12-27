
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
  banco_externo: "MODULE_EXTERNAL_DATABASE",

  fluxos_atendimento: "MODULE_CUSTOMER_SERVICE_FLOWS",


  propostas: "MODULE_PROPOSALS",


  crm_b2b: "MODULE_CRM_B2B",


  cobranca: "MODULE_BILLING",


  login_codex: "MODULE_CODEX_LOGIN",


  setores: "MODULE_SECTORS",


  avisos: "MODULE_NOTICES",


  conferir_whatsapp: "MODULE_VERIFY_WHATSAPP",


  mcp_por_agente: "MODULE_PER_AGENT_MCP",


  cold_call: "MODULE_COLD_CALL",


  status_whatsapp: "MODULE_WHATSAPP_STATUS",


  painel_atendimento: "MODULE_CUSTOMER_SERVICE_DASHBOARD",


  reservas_de_lugar: "MODULE_VENUE_BOOKINGS",


  link_de_pagamento: "MODULE_PAYMENT_LINK",

  canal_bot: "MODULE_BOT_CHANNEL",


  campanha_por_email: "MODULE_EMAIL_CAMPAIGN",


  revisao_por_km: "MODULE_MILEAGE_SERVICE",

  agencias: "MODULE_AGENCIES",


  catalogo_por_feed: "MODULE_CATALOG_FEED",
};

const ENABLED = "enabled";
const DISABLED = "disabled";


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
      .select("key, value")
      .in("key", Object.values(MODULE_KEY));
    if (error) {
      logger.warn("módulos da instalação: leitura recusada — tratando todos como desligados", {
        codigo: error.code,
        detalhe: error.message,
      });
      return [];
    }
    const rows = (data ?? []) as Array<{ key: string; value: string | null }>;
    return OPTIONAL_MODULES_BY_FLAG.filter((m) =>
      rows.some((l) => l.key === MODULE_KEY[m] && l.value === ENABLED),
    );
  } catch (error) {
    logger.warn("módulos da instalação: leitura falhou — tratando todos como desligados", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

const TABLE_MODULE_TO_DB: Record<(typeof MODULES_OF_TABLE)[number], string> = {
  honorarios: "fees",
  financeiro: "finance",
  lista_de_espera: "waitlist",
  cadencias: "cadences",
  ouvidoria: "ombudsman",
};

async function modulesOfTableActiveItems(
  db: SupabaseClient,
): Promise<Array<(typeof MODULES_OF_TABLE)[number]>> {
  try {
    const dbNames = Object.values(TABLE_MODULE_TO_DB);
    const { data, error } = await db
      .from("installed_modules")
      .select("module, status")
      .in("module", dbNames)
      .eq("status", "active");
    if (error) {


      logger.warn("módulos de tabela: leitura recusada — tratando todos como desligados", {
        codigo: error.code,
        detalhe: error.message,
      });
      return [];
    }
    const rows = (data ?? []) as Array<{ module: string }>;
    return MODULES_OF_TABLE.filter((m) => rows.some((l) => l.module === TABLE_MODULE_TO_DB[m]));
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
      key: MODULE_KEY[module],
      value: enabled ? ENABLED : DISABLED,
      is_secret: false,
      seeded_from_env: false,
      updated_by: actor,
    },
    { onConflict: "key" },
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
