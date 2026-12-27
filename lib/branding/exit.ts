

import { DEFAULT_APP_NAME } from "@/lib/branding";
import { env } from "@/lib/env";
import { installationValue } from "@/lib/installation/config";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { bestForegroundOver } from "./contrast";
import { installationBranding } from "./installation";
import { resolveOrganizationBranding } from "./organization";
import { stop } from "./ramp";
import { PRODUCT_SCALE } from "./product-schedule";
import { installationLayer, environmentLayer, resolveLayeredBranding } from "./resolve";

export type OutputBranding = {
  readonly nome: string;

  readonly logoUrl: string | null;
  readonly logoDarkUrl?: string | null;

  readonly accent: string;

  readonly accentFg: string;

  readonly origens: { readonly nome: string; readonly cor: string };
};


const PRODUCT_ACCENT = stop(
  PRODUCT_SCALE.rampaDoProduto,
  PRODUCT_SCALE.claro.indices.accent,
);


export const OUTPUT_NEUTRALS = {

  texto: stop(PRODUCT_SCALE.claro.neutros, 9),

  suave: stop(PRODUCT_SCALE.claro.neutros, 5),

  fundo: stop(PRODUCT_SCALE.claro.neutros, 0),

  linha: stop(PRODUCT_SCALE.claro.neutros, 2),
} as const;


function defaultOfProduct(): OutputBranding {
  return {
    nome: DEFAULT_APP_NAME,
    logoUrl: null,
    accent: PRODUCT_ACCENT,
    accentFg: bestForegroundOver(PRODUCT_ACCENT),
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


export async function outputBranding(
  organizationId: string | null,
  options: { semMemo?: boolean } = {},
): Promise<OutputBranding> {
  try {
    const row = await installationBranding({ semMemo: options.semMemo });
    const brand =
      organizationId === null
        ? resolveLayeredBranding([installationLayer(row), environmentLayer(env)], PRODUCT_SCALE)
        : resolveOrganizationBranding(await organizationSettings(organizationId), row, env);



    const derived = brand.cor?.derivada ?? null;
    const accent = derived?.claro.accent ?? PRODUCT_ACCENT;

    return {
      nome: brand.name,
      logoUrl: brand.logoUrl,
      ...(brand.logoDarkUrl ? { logoDarkUrl: brand.logoDarkUrl } : {}),
      accent,


      accentFg: derived?.claro.accentFg ?? bestForegroundOver(accent),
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


export async function supportEmail(): Promise<string> {
  const { valor: value } = await installationValue("SUPPORT_EMAIL");
  return (value ?? "").trim();
}
