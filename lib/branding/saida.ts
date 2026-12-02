

import { DEFAULT_APP_NAME } from "@/lib/branding";
import { env } from "@/lib/env";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { melhorFrenteSobre } from "./contraste";
import { marcaDaInstalacao } from "./instalacao";
import { resolverMarcaDaOrganizacao } from "./organizacao";
import { stop } from "./rampa";
import { REGUA_DO_PRODUTO } from "./regua-do-produto";
import { camadaDaInstalacao, camadaDoAmbiente, resolverMarca } from "./resolve";

export type MarcaDeSaida = {
  readonly nome: string;

  readonly logoUrl: string | null;
  readonly logoDarkUrl?: string | null;

  readonly accent: string;

  readonly accentFg: string;

  readonly origens: { readonly nome: string; readonly cor: string };
};


const PRODUCT_ACCENT = stop(
  REGUA_DO_PRODUTO.rampaDoProduto,
  REGUA_DO_PRODUTO.claro.indices.accent,
);


export const NEUTROS_DE_SAIDA = {

  texto: stop(REGUA_DO_PRODUTO.claro.neutros, 9),

  suave: stop(REGUA_DO_PRODUTO.claro.neutros, 5),

  fundo: stop(REGUA_DO_PRODUTO.claro.neutros, 0),

  linha: stop(REGUA_DO_PRODUTO.claro.neutros, 2),
} as const;


function defaultOfProduct(): MarcaDeSaida {
  return {
    nome: DEFAULT_APP_NAME,
    logoUrl: null,
    accent: PRODUCT_ACCENT,
    accentFg: melhorFrenteSobre(PRODUCT_ACCENT),
    origens: { nome: "padrao", cor: "padrao" },
  };
}


const noticesRecorded = new Set<string>();

function notifyOnce(key: string, message: string, context: Record<string, unknown>): void {
  if (noticesRecorded.has(key)) return;
  noticesRecorded.add(key);
  logger.warn(message, context);
}


async function organizationSettings(organizationId: string): Promise<unknown> {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) {
    notifyOnce(
      `organizacao|${error.code ?? "?"}`,
      "output branding: couldn't read the organization's branding; the installation's applies",
      { codigo: error.code, detalhe: error.message },
    );
    return null;
  }
  return data?.settings ?? null;
}


export async function marcaDaSaida(
  organizationId: string | null,
  options: { semMemo?: boolean } = {},
): Promise<MarcaDeSaida> {
  try {
    const row = await marcaDaInstalacao({ semMemo: options.semMemo });
    const brand =
      organizationId === null
        ? resolverMarca([camadaDaInstalacao(row), camadaDoAmbiente(env)], REGUA_DO_PRODUTO)
        : resolverMarcaDaOrganizacao(await organizationSettings(organizationId), row, env);



    const derived = brand.cor?.derivada ?? null;
    const accent = derived?.claro.accent ?? PRODUCT_ACCENT;

    return {
      nome: brand.name,
      logoUrl: brand.logoUrl,
      ...(brand.logoDarkUrl ? { logoDarkUrl: brand.logoDarkUrl } : {}),
      accent,


      accentFg: derived?.claro.accentFg ?? melhorFrenteSobre(accent),
      origens: {
        nome: brand.origens.nome,


        cor: derived ? brand.origens.cor : "padrao",
      },
    };
  } catch (errorLocal) {
    notifyOnce("resolucao|excecao", "output branding: resolution failed; the product default applies", {
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return defaultOfProduct();
  }
}


export async function emailDeSuporte(): Promise<string> {
  const { valor: value } = await valorDaInstalacao("SUPPORT_EMAIL");
  return (value ?? "").trim();
}
